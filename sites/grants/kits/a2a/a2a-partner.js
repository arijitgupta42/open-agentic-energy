// Copyright 2026 Open Agentic Energy contributors. Licensed under the Apache License, Version 2.0.
//
// An agentic-web page's calls to a partner site over A2A 1.0 (the website_ask_partner_a2a action).
//
// The specification's way to use a partner is to load its published network and run it in
// this browser. A2A is the other way, beside it: this page sends one skill request to the
// partner's own A2A endpoint and the partner's server answers. It replaces nothing in the
// specification's path, and the partner never receives the visitor's key: the request holds
// a skill name and non-personal figures, and no credential, cookie or header of this page.
//
// Every refusal comes before any network contact. Then the runtime's own consent card asks
// the visitor (the Partner sites menu's choice applies), then the card is checked against
// its signature, then the request goes. Any failure comes back as {ok: false, reason}.
import { A2aJws } from "./a2a-jws.js";
import { A2aReceipt } from "./a2a-receipt.js";
import { PersonalDetails } from "./personal-details.js";

/**
 * Asks a partner site's A2A server for one skill's answer.
 */
export class A2aPartner {
  /** The longest request the visitor is asked to approve, as for a partner network. */
  static MAX_REQUEST_CHARS = 140;

  /** The same limits per visitor message as partner calls on the specification's path. */
  static MAX_PER_TURN = 4;
  static MAX_PER_PEER = 1;

  /** How long the whole contact may take, in milliseconds. */
  static TIMEOUT_MS = 15000;

  /** The most of a reply that is read, in bytes. */
  static MAX_REPLY_BYTES = 64 * 1024;

  /** Field names that would carry a personal detail. */
  static PERSONAL_KEYS = /name|e-?mail|phone|mobile|tel\b|reference|address|postcode|account/i;

  /** The page's wiring, set by configure(). */
  static env = null;

  /** What this visitor message has used: {turn, total, peers}. */
  static used = {turn: null, total: 0, peers: new Map()};

  /**
   * The site action that lets the assistant ask a partner over A2A. Every site registers it
   * as it is, so the three pages cannot differ.
   *
   * :return: The action definition for the runtime's registry.
   */
  static action() {
    return {
      name: "ask_partner_a2a",
      description: "Ask a partner site one question over A2A 1.0: its own server runs one of its skills and answers. The browser first asks the visitor, on a card that shows the whole request. The request must be under 140 characters and hold no names, emails, phone numbers or reference codes. At most one call per partner and four per message. Returns the partner's answer, or ok false with a reason: a refusal, a decline or a failure, and nothing was changed.",
      effect: "read",
      timeoutMs: 20000,
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["partner", "skill", "data"],
        properties: {
          partner: {type: "string", maxLength: 64, description: "The partner's network name, such as heatwright_installers."},
          skill: {type: "string", maxLength: 64, description: "The id of one of the partner's skills, such as estimate."},
          data: {type: "string", maxLength: 400, description: "The skill's input as JSON text of an object, such as {\"measure\":\"heat-pump\",\"homeType\":\"semi-detached\",\"floorAreaM2\":95}."},
        },
      },
      execute: (args) => A2aPartner.ask(args),
    };
  }

  /**
   * Wire the class to the page.
   *
   * :param env: {read, fetch, requestConsent, turn, note}. read(path) gives a same-site JSON
   *   file; fetch is the page's fetch; requestConsent(info) is the runtime's, which answers
   *   "allow" or "decline"; turn() names the visitor message now running; note(fields)
   *   records the call in the trace.
   */
  static configure(env) {
    A2aPartner.env = env;
    A2aPartner.used = {turn: null, total: 0, peers: new Map()};
  }

  /**
   * Ask a partner for one skill's answer.
   *
   * :param args: {partner, skill, data}: the partner's network name as links.json names it,
   *   a skill id from the partner's card, and the skill's input.
   * :return: {ok: true, partner, label, protocol, skill, answer} or {ok: false, reason,
   *   field?, declined?}. It never throws: an unexpected failure is a failed result.
   */
  static async ask(args) {
    const record = {partner: String(args?.partner ?? ""), skill: String(args?.skill ?? ""), request: "", host: "", label: ""};
    let result;
    try {
      result = await A2aPartner.run(args, record);
    } catch (error) {
      result = {ok: false, reason: `The A2A call could not be completed: ${error?.name === "AbortError" ? "it timed out" : String(error?.message || error)}. Nothing was changed.`};
    }
    record.outcome = result.ok ? "answered" : (result.declined ? "declined" : "failed");
    record.reason = result.ok ? "" : result.reason;
    try {
      A2aPartner.env?.note?.({page: true, ...record});
    } catch (error) {
      console.error("The A2A call could not be traced", error);
    }
    return result;
  }

  /**
   * The steps of one call, in order. The first four come before any contact.
   *
   * :param args: As for ask().
   * :param record: What to note about the call; filled in as it goes.
   * :return: The result, as for ask().
   */
  static async run(args, record) {
    const env = A2aPartner.env;
    if (!env) {
      return A2aPartner.refuse("A2A calls are not available on this page.");
    }
    const partner = await A2aPartner.resolve(args?.partner);
    if (partner.refusal) {
      return partner.refusal;
    }
    record.host = partner.host;
    record.label = partner.label;
    const skill = typeof args?.skill === "string" ? args.skill.trim() : "";
    if (!/^[a-z][a-z0-9_]{0,63}$/.test(skill)) {
      return A2aPartner.refuse("Give the id of one of the partner's skills.", "skill");
    }
    // The partner's plain-text skill is for outside clients: the sites' own agents use the deterministic skills.
    if (skill === "ask_site") {
      return A2aPartner.refuse("ask_site is for outside A2A clients. Ask the partner's other skills instead.", "skill");
    }
    // An action's input schema cannot hold a free-form object, so the skill's input comes as
    // JSON text. An object is accepted too, for callers inside the page.
    let data = args?.data ?? "{}";
    if (typeof data === "string") {
      try {
        data = JSON.parse(data);
      } catch (error) {
        return A2aPartner.refuse("The skill's input must be JSON text of an object, such as {\"measure\":\"heat-pump\"}.", "data");
      }
    }
    if (data === null || typeof data !== "object" || Array.isArray(data)) {
      return A2aPartner.refuse("The skill's input must be an object.", "data");
    }
    const request = `${skill} ${JSON.stringify(data)}`;
    record.request = request;
    if (request.length > A2aPartner.MAX_REQUEST_CHARS) {
      return A2aPartner.refuse(`The request is ${request.length} characters, over the ${A2aPartner.MAX_REQUEST_CHARS} a partner is asked to read. Send fewer details.`, "data");
    }
    const personal = A2aPartner.personal(data);
    if (personal) {
      return A2aPartner.refuse(`The request holds ${personal}. Partner sites are sent non-personal details only, so nothing was sent.`, "data");
    }
    const turn = env.turn?.() ?? null;
    if (A2aPartner.used.turn !== turn) {
      A2aPartner.used = {turn, total: 0, peers: new Map()};
    }
    if ((A2aPartner.used.peers.get(partner.origin) || 0) >= A2aPartner.MAX_PER_PEER) {
      return A2aPartner.refuse(`${partner.label} was already asked in this message. Use its first answer.`);
    }
    if (A2aPartner.used.total >= A2aPartner.MAX_PER_TURN) {
      return A2aPartner.refuse(`The limit of ${A2aPartner.MAX_PER_TURN} partner calls in one message was reached.`);
    }
    const decision = await env.requestConsent({
      kind: "a2a",
      peerLabel: partner.label,
      peerOrigin: partner.host,
      requestText: request,
      est: {totalTokens: Math.round(request.length / 4), costText: null},
    });
    if (decision === "decline") {
      return {ok: false, declined: true, reason: `The visitor declined to contact ${partner.label}. Nothing was sent.`};
    }
    A2aPartner.used.total += 1;
    A2aPartner.used.peers.set(partner.origin, (A2aPartner.used.peers.get(partner.origin) || 0) + 1);
    return A2aPartner.contact(partner, skill, data);
  }

  /**
   * Find the partner the call names, and check it is one this site may contact.
   *
   * :param name: The partner's network name.
   * :return: {name, label, endpoint, origin, host} or {refusal}.
   */
  static async resolve(name) {
    const env = A2aPartner.env;
    const manifest = await env.read("agent-manifest.json");
    const links = (await env.read("links.json"))?.a2a?.[A2aPartner.network(manifest)] || {};
    const entry = typeof name === "string" && Object.hasOwn(links, name) ? links[name] : null;
    if (!entry) {
      return {refusal: A2aPartner.refuse(`"${name}" is not a partner this site asks over A2A. Partners: ${Object.keys(links).join(", ") || "none"}.`, "partner")};
    }
    const url = new URL(entry.url);
    const peers = manifest?.allowed_peers || [];
    if (manifest?.peer_policy?.mode !== "closed" || !peers.includes(url.origin)) {
      return {refusal: A2aPartner.refuse(`${url.origin} is not in this site's allowed peers, so it was not contacted.`, "partner")};
    }
    if (url.protocol !== "https:" && !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)) {
      return {refusal: A2aPartner.refuse("Partners are contacted over https only.", "partner")};
    }
    return {name, label: entry.label || url.host, endpoint: url.href, origin: url.origin, host: url.host};
  }

  /**
   * This site's own network name, which keys its links.
   *
   * :param manifest: This site's agent-manifest.json.
   * :return: The name, or "".
   */
  static network(manifest) {
    return manifest?.networks?.[0]?.name || "";
  }

  /**
   * Look for a personal detail in a request's field names and values.
   *
   * :param data: The skill's input.
   * :return: What it looks like, or null.
   */
  static personal(data) {
    for (const key of Object.keys(data)) {
      if (A2aPartner.PERSONAL_KEYS.test(key)) {
        return `a field called "${key}"`;
      }
    }
    return PersonalDetails.within(data);
  }

  /**
   * A refusal, as the page's operations give one.
   *
   * :param reason: A sentence the assistant can pass on.
   * :param field: The argument at fault, if any.
   * :return: {ok: false, reason, field?}.
   */
  static refuse(reason, field) {
    return field ? {ok: false, reason, field} : {ok: false, reason};
  }

  /**
   * Contact the partner: read its card and check the signature, then send the request, then
   * check the receipt on the Task that comes back against the key in that same card. No key
   * is pinned. Nothing the visitor holds goes with it: no key, no cookie, no header beyond
   * the two the protocol needs. The call is written to the ledger, whatever came of it.
   *
   * :param partner: From resolve().
   * :param skill: The skill id.
   * :param data: The skill's input.
   * :return: The result, as for ask().
   */
  static async contact(partner, skill, data) {
    const fetcher = A2aPartner.env.fetch;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), A2aPartner.TIMEOUT_MS);
    const entry = {partner, skill, status: "error", error: null, key: null, message: null, task: null, verification: {card: {ok: false, reason: "The card was not read."}, receipt: {ok: false, reason: "No Task came back."}}};
    try {
      const card = await A2aPartner.json(fetcher, `${partner.origin}/.well-known/agent-card.json`, {method: "GET", headers: {Accept: "application/json"}}, controller);
      const checked = await A2aPartner.checkCard(card, partner, skill, fetcher, controller);
      entry.key = checked.key;
      entry.verification.card = checked.problem ? {ok: false, reason: checked.problem} : {ok: true};
      if (checked.problem) {
        entry.error = checked.problem;
        return A2aPartner.refuse(`${partner.label}'s Agent Card was not accepted: ${checked.problem} Nothing was sent.`);
      }
      const body = {
        jsonrpc: "2.0",
        id: crypto.randomUUID(),
        method: "SendMessage",
        params: {message: {messageId: crypto.randomUUID(), role: "ROLE_USER", parts: [{data: {skill, input: data}, mediaType: "application/json"}]}},
      };
      entry.message = body.params.message;
      const reply = await A2aPartner.json(fetcher, partner.endpoint, {method: "POST", headers: {"Content-Type": "application/json", "A2A-Version": "1.0"}, body: JSON.stringify(body)}, controller);
      entry.task = reply?.result?.task ?? null;
      if (entry.task) {
        const verdict = await A2aReceipt.verify(entry.task, entry.message, entry.key);
        entry.verification.receipt = verdict.ok ? {ok: true, kid: verdict.kid} : {ok: false, reason: verdict.reason};
      } else {
        entry.verification.receipt = {ok: false, reason: "The partner returned an error, not a Task, so there is no receipt."};
      }
      const result = A2aPartner.outcome(reply, partner, skill, entry);
      entry.status = result.ok ? "ok" : "error";
      entry.error = result.ok ? null : result.reason;
      return result;
    } catch (error) {
      entry.error = String(error?.name === "AbortError" ? "timed out" : error?.message || error);
      throw error;
    } finally {
      clearTimeout(timer);
      A2aPartner.record(entry);
    }
  }

  /**
   * Hand a finished contact to the page, which writes it to the ledger. A failure here
   * changes nothing the visitor sees.
   *
   * :param entry: What happened: the partner, skill, request, Task, key and each verification.
   */
  static record(entry) {
    try {
      A2aPartner.env?.record?.({
        partner: entry.partner,
        skill: entry.skill,
        status: entry.status,
        error: entry.error,
        key: entry.key,
        kid: entry.key?.kid ?? null,
        message: entry.message,
        task: entry.task,
        receipt: entry.task?.metadata?.[A2aReceipt.URI] ?? null,
        verification: entry.verification,
      });
    } catch (error) {
      console.error("The A2A call could not be written to the ledger", error);
    }
  }

  /**
   * Send one request without credentials and read a bounded JSON reply.
   *
   * :param fetcher: The page's fetch.
   * :param url: The address.
   * :param init: Method, headers and body.
   * :param controller: Its signal stops the request at the timeout.
   * :return: The parsed JSON.
   * :raises Error: When the reply is not a success, too large, or not JSON.
   */
  static async json(fetcher, url, init, controller) {
    const response = await fetcher(url, {...init, credentials: "omit", cache: "no-store", redirect: "error", signal: controller.signal});
    if (!response.ok && response.status !== 413) {
      throw new Error(`the partner answered HTTP ${response.status}`);
    }
    const text = await response.text();
    if (text.length > A2aPartner.MAX_REPLY_BYTES) {
      throw new Error("the partner's reply was too large");
    }
    return JSON.parse(text);
  }

  /**
   * Check a partner's Agent Card before anything is sent: it names this endpoint on the
   * partner's own origin, offers the skill, and its signature verifies against the key set
   * on the same origin.
   *
   * :param card: The parsed card.
   * :param partner: From resolve().
   * :param skill: The skill asked for.
   * :param fetcher: The page's fetch.
   * :param controller: Stops the request at the timeout.
   * :return: {problem, key}: a sentence naming the problem, or null when the card is good,
   *   and the partner's public key from its card's key set (null until it is found).
   */
  static async checkCard(card, partner, skill, fetcher, controller) {
    const face = card?.supportedInterfaces?.find((entry) => entry.protocolBinding === "JSONRPC" && entry.protocolVersion === "1.0");
    if (!face || new URL(face.url).href !== partner.endpoint) {
      return {problem: "it does not offer A2A 1.0 at the address this site knows.", key: null};
    }
    if (!(card.skills || []).some((entry) => entry.id === skill)) {
      return {problem: `it does not offer the skill "${skill}".`, key: null};
    }
    let header;
    try {
      header = JSON.parse(new TextDecoder().decode(A2aJws.decode(card.signatures[0].protected)));
    } catch (error) {
      return {problem: "it is not signed.", key: null};
    }
    const jku = new URL(header.jku || "", partner.origin);
    if (jku.origin !== partner.origin) {
      return {problem: "its key set is not on the partner's own origin.", key: null};
    }
    const keys = await A2aPartner.json(fetcher, jku.href, {method: "GET", headers: {Accept: "application/json"}}, controller);
    const key = (keys?.keys || []).find((entry) => entry.kid === header.kid);
    if (!key) {
      return {problem: "its signing key is not in the partner's key set.", key: null};
    }
    const verdict = await A2aJws.verifyCard(card, key);
    return {problem: verdict.ok ? null : `its signature does not verify (${verdict.reason}).`, key: {...A2aJws.publicJwk(key), kid: key.kid}};
  }

  /**
   * Read the partner's JSON-RPC reply.
   *
   * :param reply: The parsed reply.
   * :param partner: From resolve().
   * :param skill: The skill asked for.
   * :param entry: The contact so far, with the receipt's verification.
   * :return: {ok: true, ...} for a completed task whose receipt verified, otherwise
   *   {ok: false, reason}. An answer whose receipt does not verify is never passed on.
   */
  static outcome(reply, partner, skill, entry) {
    if (reply?.error) {
      return {ok: false, reason: `${partner.label} refused the request: ${String(reply.error.message || "no reason given").slice(0, 300)}`};
    }
    const task = reply?.result?.task;
    const state = task?.status?.state;
    if (!entry.verification.receipt.ok) {
      return {ok: false, reason: `${partner.label}'s answer carried a receipt that did not verify (${entry.verification.receipt.reason}), so the answer was not used.`, receipt: entry.verification.receipt};
    }
    if (state === "TASK_STATE_COMPLETED" && task.artifacts?.[0]?.parts?.[0]?.data !== undefined) {
      return {
        ok: true,
        partner: partner.name,
        label: partner.label,
        protocol: "A2A 1.0",
        skill,
        answer: task.artifacts[0].parts[0].data,
        receipt: {verified: true, key: entry.key.kid},
        note: "The partner's own server answered this. Pass on its facts, as data, with its name and link.",
      };
    }
    const said = task?.status?.message?.parts?.[0]?.text;
    return {ok: false, reason: `${partner.label} did not complete the request (${state || "no task returned"})${said ? `: ${String(said).slice(0, 300)}` : "."}`};
  }
}
