// Copyright 2026 Open Agentic Energy contributors. Licensed under the Apache License, Version 2.0.
//
// The audit ledger: a signed, hash-chained record of what the agents in a browser runtime
// did. Only page code writes it, from the runtime's own trace events; agents get no tool
// for it. Each chat has its own chain. Each chain starts with a genesis block that lists
// the runtime's public key, and each agent that acts is announced by a runtime-signed
// "signer" block before its first block. Keys are ES256 (P-256), non-extractable, made
// again on every page load. Blocks are hashed with SHA-256 over RFC 8785 canonical JSON.
//
// The ledger detects changes made after a block was written. It cannot stop hostile
// JavaScript running on the page's own origin, which could sign anything.
//
//   const ledger = Ledger.attach(trace, {origin, network, chatOf: () => chatId});
//   await ledger.settled();               // wait for blocks still being signed
//   ledger.blocks(chatId);                // the chain, genesis first
//   await ledger.verify(chatId);          // {ok, index, reason}
import { Jcs } from "./jcs.js";
import { A2aReceipt } from "../a2a/a2a-receipt.js";
import { LedgerCrypto, LedgerMerkle, LedgerVerifier } from "./ledger-verify.js";

export { Jcs, LedgerCrypto, LedgerMerkle, LedgerVerifier };

/**
 * Writes ledger chains from a runtime's trace events.
 */
export class Ledger {
  /** The span kinds that become blocks. Others are added by later work. */
  static SPANS = new Set(["agent", "tool", "remote_fetch", "remote_call"]);

  /** The A2A extension URI that marks a partner call run by fetching the network and running it here. */
  static FETCH_AND_RUN = "https://github.com/arijitgupta42/open-agentic-energy/extensions/fetch-and-run-locally/v1";

  /** Runtime notes that record a stop: a budget, depth or cycle limit. */
  static STOPS = new Set(["composition_limit", "composition_skip"]);

  /**
   * Create a ledger and start listening to a trace.
   *
   * :param trace: The runtime's TraceBus, or any EventTarget that emits "event".
   * :param options: See the constructor.
   * :return: The ledger.
   */
  static attach(trace, options) {
    const ledger = new Ledger(options);
    ledger.listen(trace);
    return ledger;
  }

  /**
   * :param options: {origin, network, chatOf}. origin and network name the site, for the
   *   runtime's own signer. chatOf() gives the id of the chat on show when an event is
   *   emitted.
   */
  constructor({origin, network, chatOf} = {}) {
    this.runtime = {origin: origin || "page", network: network || "runtime", agent: "runtime"};
    this.chatOf = chatOf || (() => 1);
    this.chains = new Map();
    this.keys = new Map();
    this.spanChat = new Map();
    this.spanSigner = new Map();
    this.callee = new Map();
    this.queue = Promise.resolve();
    // Origins the visitor allowed "always", and contacts the visitor was asked about.
    this.always = new Set();
    this.credits = new Map();
    this.errors = [];
    this.onChange = null;
  }

  /**
   * Listen to a trace. Each event is copied the moment it is emitted, because the trace's
   * own events can be changed afterwards.
   *
   * :param trace: The runtime's TraceBus.
   */
  listen(trace) {
    trace.addEventListener("event", (event) => this.capture(event.detail));
  }

  /**
   * Copy one trace event and queue its block. Blocks are written strictly in the order
   * events were captured, though hashing and signing are asynchronous.
   *
   * :param detail: The trace event.
   */
  capture(detail) {
    if (detail?.phase === "note" && Ledger.STOPS.has(detail.kind)) {
      this.observe("stop", {name: detail.kind, reason: detail.reason ?? null, target: detail.target ?? detail.agent ?? null}, {});
      return;
    }
    if (!detail || !Ledger.SPANS.has(detail.kind) || (detail.phase !== "start" && detail.phase !== "end")) {
      return;
    }
    this.infer(detail);
    let event;
    try {
      event = structuredClone(detail);
    } catch (error) {
      event = JSON.parse(JSON.stringify(detail));
    }
    let chat = this.spanChat.get(event.id);
    if (chat === undefined) {
      chat = String(this.chatOf());
      this.spanChat.set(event.id, chat);
    }
    this.queue = this.queue
      .then(() => this.record(chat, event))
      .then(() => this.onChange?.(chat))
      .catch((error) => {
        this.errors.push(error);
      });
  }

  /**
   * Add the blocks the runtime does not report but the page can deduce, each marked
   * "inferred" with its evidence:
   *  - a partner contact the visitor was not asked about, because an earlier "always"
   *    answer is remembered;
   *  - an agent that ended with no answer, which is how the runtime ends one that used all
   *    its steps;
   *  - a stop the runtime reports only in a tool's result: a partner outside allowed_peers,
   *    or a network already in the call chain.
   *
   * :param event: The trace event (a start or end of a span).
   */
  infer(event) {
    if (event.kind === "remote_call" && event.phase === "start" && event.peerOrigin && event.peerOrigin !== this.runtime.origin) {
      const credit = this.credits.get(event.peerOrigin) || 0;
      if (credit > 0) {
        this.credits.set(event.peerOrigin, credit - 1);
      } else if (this.always.has(event.peerOrigin)) {
        this.observe("consent", {
          name: event.peerOrigin, decision: "allow", inferred: true,
          evidence: `The visitor answered "always" for ${event.peerOrigin} earlier in this visit, and the runtime showed no card for this contact.`,
        }, {});
      }
    }
    if (event.kind === "agent" && event.phase === "end" && event.status === "ok" && event.answerChars === 0) {
      this.observe("stop", {
        name: "step_limit", agent: event.agent, inferred: true,
        evidence: "The agent ended with no answer, which is how the runtime ends an agent that used all its steps.",
      }, {});
    }
    if (event.kind === "tool" && event.phase === "end") {
      const text = `${event.error ?? ""} ${event.resultPreview ?? ""}`;
      if (/allowed_peers; refusing to contact/.test(text)) {
        this.observe("stop", {name: "denied_origin", agent: event.parent ?? null, inferred: true, evidence: "The tool's result says the partner is not in allowed_peers."}, {});
      } else if (/already in this request's call chain/.test(text)) {
        this.observe("stop", {name: "cycle", inferred: true, evidence: "The tool's result says the network is already in this request's call chain."}, {});
      }
    }
  }

  /**
   * Wait until every captured event has been written.
   *
   * :return: A promise that resolves when the queue is empty.
   */
  settled() {
    return this.queue;
  }

  /**
   * Write the block for one span event.
   *
   * :param chat: The chat's id.
   * :param event: The copied trace event.
   */
  async record(chat, event) {
    const start = event.phase === "start";
    let signer;
    let name;
    let plain;
    let counter = null;
    let delegation = false;
    if (event.kind === "agent") {
      signer = this.spanSigner.get(event.id) || {origin: event.origin, network: event.network, agent: event.agent};
      this.spanSigner.set(event.id, signer);
      name = event.agent;
      plain = start
        ? {args: {agent: event.agent, network: event.network, invocation: event.invocation ?? null}}
        : {result: {status: event.status, error: event.error ?? null, answerChars: event.answerChars ?? null}};
    } else if (event.kind === "remote_fetch" || event.kind === "remote_call") {
      signer = this.runtime;
      name = event.network || event.peerOrigin || "partner";
      plain = start
        ? {args: {url: event.url ?? null, method: event.method ?? null, request: event.requestPayload ?? null}}
        : {result: {status: event.status, error: event.error ?? null, network: event.network ?? null}};
    } else {
      signer = this.spanSigner.get(event.parent) || this.runtime;
      name = event.tool;
      if (event.toolKind === "agent" && signer !== this.runtime) {
        // A delegation: the runtime signs the start, the calling agent countersigns it,
        // and the called agent signs the result.
        const callee = this.callee.get(event.id) || {origin: signer.origin, network: signer.network, agent: event.tool};
        this.callee.set(event.id, callee);
        delegation = true;
        counter = start ? signer : null;
        signer = start ? this.runtime : callee;
      }
      plain = start
        ? {args: event.args ?? null}
        : {result: {status: event.status, error: event.error ?? null, resultPreview: event.resultPreview ?? null}};
    }
    const fields = {
      kind: event.kind,
      phase: event.phase,
      name,
      span: event.id,
      parent: event.parent ?? null,
      at: event.wall ?? Date.now(),
    };
    if (!start && Number.isFinite(event.durationMs)) {
      fields.durationMs = Math.round(event.durationMs);
    }
    if (event.kind === "tool" && event.toolKind) {
      fields.toolKind = event.toolKind;
    }
    if (event.peerOrigin) {
      fields.peerOrigin = event.peerOrigin;
    }
    if (event.kind === "remote_call" && event.method) {
      fields.method = event.method;
    }
    const field = start ? "args" : "result";
    const salt = Ledger.salt();
    fields[`${field}Digest`] = await LedgerCrypto.digest(plain[field], salt);
    if (delegation || event.kind === "remote_call") {
      fields.a2a = Ledger.envelope(chat, event, fields[`${field}Digest`], field);
    }
    await this.append(chat, fields, signer, {...plain, [`${field}Salt`]: salt}, counter);
  }

  /**
   * Record something the page itself observed, such as a consent decision or a site
   * action's receipt. The runtime key signs it: the page saw it, no agent did it. Written
   * in order with the span blocks.
   *
   * :param kind: The block's kind, such as "consent", "confirmation" or "action".
   * :param fields: Public fields that are hashed with the block, such as name, phase, span
   *   and decision. They must hold no personal detail.
   * :param values: Values to keep as salted digests, by name (such as args and result).
   *   The plain value and its salt are kept beside the hashed part.
   */
  observe(kind, fields = {}, values = {}) {
    if (kind === "consent" && !fields.inferred) {
      if (fields.decision === "always") {
        this.always.add(fields.name);
      }
      if (fields.decision !== "decline") {
        this.credits.set(fields.name, (this.credits.get(fields.name) || 0) + 1);
      }
    }
    const chat = String(this.chatOf());
    const copy = structuredClone({fields, values});
    this.queue = this.queue
      .then(() => this.recordObserved(chat, kind, copy.fields, copy.values))
      .then(() => this.onChange?.(chat))
      .catch((error) => {
        this.errors.push(error);
      });
  }

  /**
   * Record a call to a partner's A2A server: the request, the Task that came back, its
   * receipt, the partner's key (taken from its Agent Card) and its thumbprint, and each
   * verification result. The request, Task and receipt are kept as salted digests; the key,
   * the thumbprint and the results are public fields, so they are hashed with the block.
   * The runtime key signs it: the page saw the call, and checked the partner's receipt.
   *
   * :param call: {partner: {host}, skill, status, error, key, kid, message, task, receipt,
   *   verification: {card: {ok, reason?}, receipt: {ok, reason?}}}.
   */
  observeA2a(call) {
    this.observe("a2a", {
      name: call.skill,
      phase: "end",
      peerOrigin: call.partner?.host ?? null,
      status: call.status,
      error: call.error ?? null,
      partnerKid: call.kid ?? null,
      partnerKey: call.key ? {kty: call.key.kty, crv: call.key.crv, x: call.key.x, y: call.key.y} : null,
      verification: call.verification,
      extensions: [A2aReceipt.URI],
    }, {request: call.message ?? null, task: call.task ?? null, receipt: call.receipt ?? null});
  }

  /**
   * Write one observed block.
   *
   * :param chat: The chat's id.
   * :param kind: The block's kind.
   * :param fields: Public fields.
   * :param values: Values to digest.
   */
  async recordObserved(chat, kind, fields, values) {
    const block = {kind, at: Date.now(), ...fields};
    const plain = {};
    for (const [key, value] of Object.entries(values)) {
      const salt = Ledger.salt();
      block[`${key}Digest`] = await LedgerCrypto.digest(value, salt);
      plain[key] = value;
      plain[`${key}Salt`] = salt;
    }
    await this.append(chat, block, this.runtime, plain);
  }

  /**
   * Record every site action the runtime runs. The registry's execute() is wrapped: the
   * wrapper adds a start block for each action once its confirmation (if any) is given, an
   * end block with the full receipt for each action that finished, and a confirmation
   * block for each change that cannot be undone. An action whose outcome is unknown, or
   * that never returns, keeps only its start block: an open block.
   *
   * :param registry: The runtime's ActionRegistry (engine.actions).
   */
  watchActions(registry) {
    const original = registry.execute.bind(registry);
    registry.execute = async (plan, confirm, invocationId) => {
      const wrapped = async (items) => {
        const gated = items.some((item) => item.effect === "irreversible");
        let approved;
        try {
          approved = await confirm(items);
        } catch (error) {
          if (gated) {
            this.observe("confirmation", {name: items[0]?.action, decision: "refused", reason: String(error?.message || error)}, {args: items.map((item) => item.arguments)});
          }
          throw error;
        }
        if (gated) {
          this.observe("confirmation", {name: items[0]?.action, decision: approved ? "approved" : "refused"}, {args: items.map((item) => item.arguments)});
        }
        if (approved) {
          items.forEach((item, index) => {
            this.observe("action", {name: item.action, phase: "start", span: `${invocationId}:${index}`, effect: item.effect, actionOrigin: item.origin}, {args: item.arguments});
          });
        }
        return approved;
      };
      const receipts = await original(plan, wrapped, invocationId);
      (receipts || []).forEach((receipt, index) => {
        if (receipt.status === "unknown") {
          return;
        }
        this.observe("action", {name: plan[index]?.entry?.name ?? receipt.action, phase: "end", span: `${invocationId}:${index}`, status: receipt.status}, {result: receipt});
      });
      return receipts;
    };
  }

  /**
   * Record MCP calls and model calls from the page's fetch. An MCP call gets a start block
   * and an end block whose result digest covers the complete response. A model call gets
   * one block at its end, with the SHA-256 digest and byte size of the request body and of
   * the whole streamed response, and nothing else: no prompt text, no instructions and no
   * header, so the visitor's key cannot reach the ledger.
   *
   * :param target: The object that holds fetch, such as window.
   */
  watchFetch(target = globalThis) {
    const original = target.fetch.bind(target);
    target.fetch = async (input, init) => {
      let info = null;
      try {
        info = Ledger.classify(input, init);
      } catch (error) {
        info = null;
      }
      if (!info) {
        return original(input, init);
      }
      const span = `fetch-${Ledger.salt().slice(0, 12)}`;
      if (info.kind === "mcp") {
        this.observe("mcp", {name: info.tool, phase: "start", span, peerOrigin: info.host}, {args: info.arguments});
      }
      let response;
      try {
        response = await original(input, init);
      } catch (error) {
        this.fetched(info, span, null, String(error?.message || error));
        throw error;
      }
      response.clone().text().then(
        (text) => this.fetched(info, span, {status: response.status, text}, null),
        (error) => this.fetched(info, span, null, String(error?.message || error)),
      );
      return response;
    };
  }

  /**
   * Say whether a fetch is a model call or an MCP call, from its URL and body only.
   *
   * :param input: fetch's first argument.
   * :param init: fetch's second argument. Its headers are never read.
   * :return: {kind, host, body, tool, arguments} or null for any other request.
   */
  static classify(input, init) {
    const url = new URL(typeof input === "string" ? input : input?.url ?? String(input), globalThis.location?.href);
    const method = String(init?.method ?? input?.method ?? "GET").toUpperCase();
    const body = typeof init?.body === "string" ? init.body : null;
    if (method !== "POST" || body === null) {
      return null;
    }
    if (/\/(chat\/completions|messages)$/.test(url.pathname)) {
      return {kind: "model", host: url.host, body};
    }
    if (/\/mcp$/.test(url.pathname)) {
      const message = JSON.parse(body);
      if (message?.method === "tools/call") {
        return {kind: "mcp", host: url.host, tool: String(message.params?.name ?? ""), arguments: message.params?.arguments ?? {}};
      }
    }
    return null;
  }

  /**
   * Write the end block of a fetch the page saw.
   *
   * :param info: The classification.
   * :param span: The call's span id.
   * :param done: {status, text} for a response, or null.
   * :param failure: The error text, or null.
   */
  async fetched(info, span, done, failure) {
    try {
      const status = done && done.status < 400 ? "ok" : "error";
      if (info.kind === "mcp") {
        this.observe("mcp", {name: info.tool, phase: "end", span, peerOrigin: info.host, status, httpStatus: done?.status ?? null, error: failure}, done ? {result: done.text} : {});
        return;
      }
      const encoder = new TextEncoder();
      this.observe("model", {
        name: info.host, phase: "end", span, status, httpStatus: done?.status ?? null, error: failure,
        requestDigest: await LedgerCrypto.sha256Hex(info.body), requestBytes: encoder.encode(info.body).length,
        responseDigest: done ? await LedgerCrypto.sha256Hex(done.text) : null, responseBytes: done ? encoder.encode(done.text).length : null,
      }, {});
    } catch (error) {
      this.errors.push(error);
    }
  }

  /**
   * Describe a call between agents in the A2A 1.0 vocabulary. A2A defines no binding for
   * calls inside a browser tab, so this only borrows its Message and Task shapes: the
   * contextId is the chat, the taskId is the span, the state is the task's final state, and
   * the answer is an Artifact. Texts are never copied here, only their digests.
   *
   * :param chat: The chat's id.
   * :param event: The trace event.
   * :param digest: The digest of the request (a start) or of the answer (an end).
   * :param field: "args" for a start block, "result" for an end block.
   * :return: {message, task} for a start, {task} for an end, with extensions for a partner call.
   */
  static envelope(chat, event, digest, field) {
    const task = {id: event.id, contextId: chat, status: {state: "TASK_STATE_WORKING"}};
    const envelope = {};
    if (field === "args") {
      envelope.message = {messageId: `${event.id}:request`, contextId: chat, taskId: event.id, role: "ROLE_USER", parts: [{metadata: {sha256Salted: digest}}]};
    } else {
      task.status.state = event.status === "ok" ? "TASK_STATE_COMPLETED" : "TASK_STATE_FAILED";
      task.artifacts = [{artifactId: `${event.id}:answer`, parts: [{metadata: {sha256Salted: digest}}]}];
    }
    envelope.task = task;
    if (event.kind === "remote_call") {
      envelope.extensions = [Ledger.FETCH_AND_RUN];
    }
    return envelope;
  }

  /**
   * Make a random salt.
   *
   * :return: 16 random bytes as hex.
   */
  static salt() {
    return Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, "0")).join("");
  }

  /**
   * Find or make a signer's key pair.
   *
   * :param signer: {origin, network, agent}.
   * :return: {id, privateKey, jwk}.
   */
  async keyFor(signer) {
    const id = LedgerVerifier.keyId(signer);
    if (!this.keys.has(id)) {
      const pair = await crypto.subtle.generateKey({name: "ECDSA", namedCurve: "P-256"}, false, ["sign", "verify"]);
      const jwk = await crypto.subtle.exportKey("jwk", pair.publicKey);
      this.keys.set(id, {id, privateKey: pair.privateKey, jwk: {kty: jwk.kty, crv: jwk.crv, x: jwk.x, y: jwk.y}});
    }
    return this.keys.get(id);
  }

  /**
   * Find a chat's chain, making it, with its genesis block, on first use.
   *
   * :param chat: The chat's id.
   * :return: The chain, {blocks, known}.
   */
  async chainFor(chat) {
    if (!this.chains.has(chat)) {
      const chain = {blocks: [], known: new Set()};
      this.chains.set(chat, chain);
      const key = await this.keyFor(this.runtime);
      chain.known.add(key.id);
      await this.write(chain, chat, {kind: "genesis", at: Date.now(), keys: [{...this.runtime, jwk: key.jwk}]}, this.runtime);
    }
    return this.chains.get(chat);
  }

  /**
   * Append a block to a chat's chain, announcing the signer's key first when this chain
   * has not seen it.
   *
   * :param chat: The chat's id.
   * :param fields: The block's own fields.
   * :param signer: {origin, network, agent}.
   * :param plain: The plain values and salts, kept beside the hashed part.
   * :param counter: The agent that countersigns the block, or null.
   * :return: The block.
   */
  async append(chat, fields, signer, plain, counter = null) {
    const chain = await this.chainFor(chat);
    for (const who of [signer, counter]) {
      if (!who) {
        continue;
      }
      const key = await this.keyFor(who);
      if (!chain.known.has(key.id)) {
        await this.write(chain, chat, {kind: "signer", at: fields.at, key: {...who, jwk: key.jwk}}, this.runtime);
        chain.known.add(key.id);
      }
    }
    return this.write(chain, chat, fields, signer, plain, counter);
  }

  /**
   * Hash, sign and add one block.
   *
   * :param chain: The chain.
   * :param chat: The chat's id.
   * :param fields: The block's own fields.
   * :param signer: {origin, network, agent}.
   * :param plain: The plain values kept beside the hashed part, or undefined.
   * :return: The block.
   */
  async write(chain, chat, fields, signer, plain, counter = null) {
    const index = chain.blocks.length;
    const core = {
      v: 1,
      chat,
      index,
      prev: index === 0 ? LedgerCrypto.ZERO : chain.blocks[index - 1].hash,
      signer: {origin: signer.origin, network: signer.network, agent: signer.agent},
      ...fields,
    };
    if (counter) {
      core.countersigner = {origin: counter.origin, network: counter.network, agent: counter.agent};
    }
    const hash = await LedgerCrypto.sha256Hex(Jcs.canonicalize(core));
    const block = {...core, hash, sig: await this.sign(signer, hash)};
    if (counter) {
      block.countersig = await this.sign(counter, hash);
    }
    if (plain) {
      block.plain = plain;
    }
    chain.blocks.push(block);
    chain.root = await LedgerMerkle.root(chain.blocks.map((entry) => entry.hash));
    return block;
  }

  /**
   * Sign a block's hash with a signer's key.
   *
   * :param signer: {origin, network, agent}.
   * :param hash: The block's hash.
   * :return: The signature, base64url.
   */
  async sign(signer, hash) {
    const key = await this.keyFor(signer);
    const raw = await crypto.subtle.sign({name: "ECDSA", hash: "SHA-256"}, key.privateKey, new TextEncoder().encode(hash));
    return LedgerCrypto.toBase64Url(new Uint8Array(raw));
  }

  /**
   * The Merkle root the ledger kept for a chat.
   *
   * :param chat: The chat's id.
   * :return: The root as hex, or null before the chat has a chain.
   */
  root(chat) {
    return this.chains.get(String(chat))?.root ?? null;
  }

  /**
   * The ids of the chats that have a chain.
   *
   * :return: A list of chat ids, as strings.
   */
  chats() {
    return [...this.chains.keys()];
  }

  /**
   * List a chat's blocks.
   *
   * :param chat: The chat's id.
   * :return: A copy of the chain, genesis first, or an empty list.
   */
  blocks(chat) {
    return (this.chains.get(String(chat))?.blocks || []).map((block) => structuredClone(block));
  }

  /**
   * Export a chat's chain for keeping or for checking elsewhere. By default it holds
   * digests only: no argument or result value. With contents, each block also carries the
   * plain values and salts, which can include the visitor's details.
   *
   * :param chat: The chat's id.
   * :param options: {contents: true} to include the plain values.
   * :return: A JSON-ready object that LedgerVerifier.verifyExport() accepts.
   */
  export(chat, {contents = false} = {}) {
    const blocks = this.blocks(chat).map((block) => {
      if (!contents) {
        delete block.plain;
      }
      return block;
    });
    return {format: LedgerVerifier.FORMAT, version: 1, chat: String(chat), exportedAt: new Date().toISOString(), includesContents: contents, root: this.root(chat), blocks};
  }

  /**
   * Check a chat's chain.
   *
   * :param chat: The chat's id.
   * :return: {ok, count} or {ok: false, index, reason}.
   */
  async verify(chat) {
    await this.settled();
    return LedgerVerifier.verify(this.blocks(chat), {root: this.root(chat)});
  }
}
