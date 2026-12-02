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
import { LedgerCrypto, LedgerVerifier } from "./ledger-verify.js";

export { Jcs, LedgerCrypto, LedgerVerifier };

/**
 * Writes ledger chains from a runtime's trace events.
 */
export class Ledger {
  /** The span kinds that become blocks. Others are added by later work. */
  static SPANS = new Set(["agent", "tool"]);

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
    this.queue = Promise.resolve();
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
    if (!detail || !Ledger.SPANS.has(detail.kind) || (detail.phase !== "start" && detail.phase !== "end")) {
      return;
    }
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
    if (event.kind === "agent") {
      signer = this.spanSigner.get(event.id) || {origin: event.origin, network: event.network, agent: event.agent};
      this.spanSigner.set(event.id, signer);
      name = event.agent;
      plain = start
        ? {args: {agent: event.agent, network: event.network, invocation: event.invocation ?? null}}
        : {result: {status: event.status, error: event.error ?? null, answerChars: event.answerChars ?? null}};
    } else {
      signer = this.spanSigner.get(event.parent) || this.runtime;
      name = event.tool;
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
    const field = start ? "args" : "result";
    const salt = Ledger.salt();
    fields[`${field}Digest`] = await LedgerCrypto.digest(plain[field], salt);
    await this.append(chat, fields, signer, {...plain, [`${field}Salt`]: salt});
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
   * :return: The block.
   */
  async append(chat, fields, signer, plain) {
    const chain = await this.chainFor(chat);
    const key = await this.keyFor(signer);
    if (!chain.known.has(key.id)) {
      await this.write(chain, chat, {kind: "signer", at: fields.at, key: {...signer, jwk: key.jwk}}, this.runtime);
      chain.known.add(key.id);
    }
    return this.write(chain, chat, fields, signer, plain);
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
  async write(chain, chat, fields, signer, plain) {
    const index = chain.blocks.length;
    const core = {
      v: 1,
      chat,
      index,
      prev: index === 0 ? LedgerCrypto.ZERO : chain.blocks[index - 1].hash,
      signer: {origin: signer.origin, network: signer.network, agent: signer.agent},
      ...fields,
    };
    const hash = await LedgerCrypto.sha256Hex(Jcs.canonicalize(core));
    const key = await this.keyFor(signer);
    const raw = await crypto.subtle.sign({name: "ECDSA", hash: "SHA-256"}, key.privateKey, new TextEncoder().encode(hash));
    const block = {...core, hash, sig: LedgerCrypto.toBase64Url(new Uint8Array(raw))};
    if (plain) {
      block.plain = plain;
    }
    chain.blocks.push(block);
    return block;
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
   * Check a chat's chain.
   *
   * :param chat: The chat's id.
   * :return: {ok, count} or {ok: false, index, reason}.
   */
  async verify(chat) {
    await this.settled();
    return LedgerVerifier.verify(this.blocks(chat));
  }
}
