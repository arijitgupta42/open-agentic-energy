// Copyright 2026 Open Agentic Energy contributors. Licensed under the Apache License, Version 2.0.
//
// Signed receipts for A2A Tasks, an optional A2A extension. A site's server signs each Task
// it returns with the same ES256 key that signs its Agent Card, so a caller (and an auditor
// reading the caller's ledger later) can prove what the partner answered to what request.
// No key is pinned anywhere: the verifier takes the key from the partner's Agent Card.
//
// The receipt is a JWS (flattened JSON) whose payload is canonical JSON naming the request
// and the Task by digest:
//   {v, iss, at, taskId, requestDigest, taskDigest}
//   requestDigest = SHA-256 of the canonical JSON of the message the caller sent
//   taskDigest    = SHA-256 of the canonical JSON of the Task without its receipt
// The receipt sits in the Task's metadata under A2aReceipt.URI. Dependency-free: it needs
// only WebCrypto, so it runs in a Worker, a browser and Node 22 or newer.
import { A2aJws } from "./a2a-jws.js";
import { Jcs } from "./jcs.js";

/**
 * Makes and checks signed receipts.
 */
export class A2aReceipt {
  /** The extension's URI: the Agent Card lists it (not required), and the Task metadata uses it as a key. */
  static URI = "https://github.com/arijitgupta42/open-agentic-energy/extensions/signed-receipt/v1";

  /** What the Agent Card says about the extension. */
  static DECLARATION = {
    uri: A2aReceipt.URI,
    description: "Every Task this server returns carries a receipt in its metadata under this URI: a JWS, signed with the key that signs this Agent Card, over the digests of the request and the Task.",
    required: false,
  };

  /**
   * The SHA-256 digest of a value's canonical JSON.
   *
   * :param value: A JSON value.
   * :return: The digest as lowercase hex.
   */
  static async digest(value) {
    const bytes = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(Jcs.canonicalize(value))));
    return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
  }

  /**
   * A Task without its receipt, which is what the receipt covers.
   *
   * :param task: A Task, with or without a receipt.
   * :return: A copy with the receipt removed. Metadata left empty is dropped.
   */
  static bare(task) {
    const copy = {...task};
    if (copy.metadata && Object.hasOwn(copy.metadata, A2aReceipt.URI)) {
      const {[A2aReceipt.URI]: receipt, ...rest} = copy.metadata;
      if (Object.keys(rest).length) {
        copy.metadata = rest;
      } else {
        delete copy.metadata;
      }
    }
    return copy;
  }

  /**
   * Add a signed receipt to a Task.
   *
   * :param task: The Task, without a receipt.
   * :param message: The message the caller sent, as received.
   * :param key: The signing key, {privateKey, kid}, from A2aJws.
   * :param origin: The server's origin, named in the receipt and in the key set's address.
   * :return: The Task with the receipt in its metadata.
   */
  static async attach(task, message, key, origin) {
    const payload = {
      v: 1,
      iss: origin,
      at: new Date().toISOString(),
      taskId: task.id,
      requestDigest: await A2aReceipt.digest(message),
      taskDigest: await A2aReceipt.digest(task),
    };
    const receipt = await A2aJws.signJws(payload, key, `${origin}/.well-known/jwks.json`);
    return {...task, metadata: {...(task.metadata || {}), [A2aReceipt.URI]: receipt}};
  }

  /**
   * Check a Task's receipt against a key the caller took from the partner's Agent Card.
   *
   * :param task: The Task as received, with its receipt.
   * :param message: The message the caller sent.
   * :param jwk: The partner's public key from its card's key set.
   * :return: {ok: true, kid, taskId} or {ok: false, reason}. A receipt is refused when it is
   *   missing, signed by another key than the card's, altered, or for another request or Task.
   */
  static async verify(task, message, jwk) {
    const receipt = task?.metadata?.[A2aReceipt.URI];
    if (!receipt) {
      return {ok: false, reason: "The Task carries no receipt."};
    }
    const checked = await A2aJws.verifyJws(receipt, jwk);
    if (!checked.ok) {
      return {ok: false, reason: checked.reason};
    }
    const claims = checked.payload;
    if (claims?.v !== 1 || claims.taskId !== task.id) {
      return {ok: false, reason: "The receipt is for another Task."};
    }
    if (claims.requestDigest !== await A2aReceipt.digest(message)) {
      return {ok: false, reason: "The receipt is for another request than the one sent."};
    }
    if (claims.taskDigest !== await A2aReceipt.digest(A2aReceipt.bare(task))) {
      return {ok: false, reason: "The Task was changed after it was signed: its digest does not match the receipt."};
    }
    return {ok: true, kid: checked.kid, taskId: task.id};
  }
}
