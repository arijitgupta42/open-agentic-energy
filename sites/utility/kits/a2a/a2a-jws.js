// Copyright 2026 Open Agentic Energy contributors. Licensed under the Apache License, Version 2.0.
//
// ES256 JSON Web Signatures on WebCrypto, for A2A Agent Cards (A2A 1.0, section 8.4): the
// card, without its `signatures`, is canonicalised with RFC 8785, and a JWS over that text
// is added to `signatures`. Dependency-free: it needs only WebCrypto and btoa/atob, so it
// runs in a Cloudflare Worker, a browser and Node 22 or newer.
import { Jcs } from "./jcs.js";

/**
 * Keys and signatures for Agent Cards.
 */
export class A2aJws {
  /** The JWS header's type, as the A2A specification's examples give it. */
  static TYP = "JOSE";

  /**
   * Make a throwaway signing key pair, held in memory only.
   *
   * :return: {privateKey, jwk, kid}: the CryptoKey, the public JWK and its thumbprint.
   */
  static async generate() {
    const pair = await crypto.subtle.generateKey({name: "ECDSA", namedCurve: "P-256"}, true, ["sign", "verify"]);
    const jwk = A2aJws.publicJwk(await crypto.subtle.exportKey("jwk", pair.publicKey));
    return {privateKey: pair.privateKey, jwk, kid: await A2aJws.thumbprint(jwk)};
  }

  /**
   * Load a signing key from a private JWK, such as a Worker secret holds.
   *
   * :param privateJwk: The private key as a JWK object, or as JSON text.
   * :return: {privateKey, jwk, kid}.
   */
  static async fromPrivateJwk(privateJwk) {
    const source = typeof privateJwk === "string" ? JSON.parse(privateJwk) : privateJwk;
    const privateKey = await crypto.subtle.importKey("jwk", source, {name: "ECDSA", namedCurve: "P-256"}, false, ["sign"]);
    const jwk = A2aJws.publicJwk(source);
    return {privateKey, jwk, kid: await A2aJws.thumbprint(jwk)};
  }

  /**
   * Keep only the public members of a P-256 key.
   *
   * :param jwk: A JWK.
   * :return: {kty, crv, x, y}.
   */
  static publicJwk(jwk) {
    return {kty: jwk.kty, crv: jwk.crv, x: jwk.x, y: jwk.y};
  }

  /**
   * The RFC 7638 thumbprint of a P-256 public key, which names the key.
   *
   * :param jwk: The public JWK.
   * :return: The thumbprint, base64url.
   */
  static async thumbprint(jwk) {
    const text = `{"crv":"${jwk.crv}","kty":"${jwk.kty}","x":"${jwk.x}","y":"${jwk.y}"}`;
    return A2aJws.encode(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text))));
  }

  /**
   * Encode bytes as base64url without padding.
   *
   * :param bytes: A Uint8Array.
   * :return: The text.
   */
  static encode(bytes) {
    let binary = "";
    for (const byte of bytes) {
      binary += String.fromCharCode(byte);
    }
    return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  }

  /**
   * Decode base64url.
   *
   * :param text: The encoded text.
   * :return: A Uint8Array.
   */
  static decode(text) {
    const padded = text.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(text.length / 4) * 4, "=");
    return Uint8Array.from(atob(padded), (char) => char.charCodeAt(0));
  }

  /**
   * Sign an Agent Card.
   *
   * :param card: The card, with or without a `signatures` list (it is replaced).
   * :param key: {privateKey, kid}.
   * :param jku: Where the public key is published as a JWK Set, or null.
   * :return: The card with one signature: {protected, signature}.
   */
  static async signCard(card, key, jku = null) {
    const {signatures, ...body} = card;
    const header = {alg: "ES256", typ: A2aJws.TYP, kid: key.kid};
    if (jku) {
      header.jku = jku;
    }
    const protectedText = A2aJws.encode(new TextEncoder().encode(JSON.stringify(header)));
    const payload = A2aJws.encode(new TextEncoder().encode(Jcs.canonicalize(body)));
    const raw = await crypto.subtle.sign({name: "ECDSA", hash: "SHA-256"}, key.privateKey, new TextEncoder().encode(`${protectedText}.${payload}`));
    return {...body, signatures: [{protected: protectedText, signature: A2aJws.encode(new Uint8Array(raw))}]};
  }

  /**
   * Sign a JSON payload as a flattened JWS: the payload is canonical JSON (RFC 8785).
   *
   * :param payload: The JSON value to sign.
   * :param key: {privateKey, kid}.
   * :param jku: Where the public key is published as a JWK Set, or null.
   * :return: {protected, payload, signature}, each base64url.
   */
  static async signJws(payload, key, jku = null) {
    const header = {alg: "ES256", typ: A2aJws.TYP, kid: key.kid};
    if (jku) {
      header.jku = jku;
    }
    const protectedText = A2aJws.encode(new TextEncoder().encode(JSON.stringify(header)));
    const body = A2aJws.encode(new TextEncoder().encode(Jcs.canonicalize(payload)));
    const raw = await crypto.subtle.sign({name: "ECDSA", hash: "SHA-256"}, key.privateKey, new TextEncoder().encode(`${protectedText}.${body}`));
    return {protected: protectedText, payload: body, signature: A2aJws.encode(new Uint8Array(raw))};
  }

  /**
   * Check a flattened JWS against a public key.
   *
   * :param jws: {protected, payload, signature}.
   * :param jwk: The signer's public JWK.
   * :return: {ok: true, kid, payload} with the parsed payload, or {ok: false, reason}. It is
   *   refused when the key id in the header is not the thumbprint of the key given.
   */
  static async verifyJws(jws, jwk) {
    if (!jws?.protected || !jws?.payload || !jws?.signature) {
      return {ok: false, reason: "The signature is incomplete."};
    }
    let header;
    let payload;
    try {
      header = JSON.parse(new TextDecoder().decode(A2aJws.decode(jws.protected)));
      payload = JSON.parse(new TextDecoder().decode(A2aJws.decode(jws.payload)));
    } catch (error) {
      return {ok: false, reason: "The signature's header or payload cannot be read."};
    }
    if (header.alg !== "ES256" || !header.kid) {
      return {ok: false, reason: "The signature must use ES256 and name a key id."};
    }
    if (header.kid !== await A2aJws.thumbprint(jwk)) {
      return {ok: false, reason: "The signature was made by a different key than the one given: the key ids do not match."};
    }
    try {
      const key = await crypto.subtle.importKey("jwk", A2aJws.publicJwk(jwk), {name: "ECDSA", namedCurve: "P-256"}, false, ["verify"]);
      const valid = await crypto.subtle.verify({name: "ECDSA", hash: "SHA-256"}, key, A2aJws.decode(jws.signature), new TextEncoder().encode(`${jws.protected}.${jws.payload}`));
      return valid ? {ok: true, kid: header.kid, payload} : {ok: false, reason: "The signature does not match its contents."};
    } catch (error) {
      return {ok: false, reason: "The signature or key cannot be read."};
    }
  }

  /**
   * Check a signed Agent Card against a public key.
   *
   * :param card: The card with its `signatures`.
   * :param jwk: The signer's public JWK.
   * :return: {ok: true, kid} or {ok: false, reason}.
   */
  static async verifyCard(card, jwk) {
    const signature = card?.signatures?.[0];
    if (!signature?.protected || !signature?.signature) {
      return {ok: false, reason: "The card carries no signature."};
    }
    let header;
    try {
      header = JSON.parse(new TextDecoder().decode(A2aJws.decode(signature.protected)));
    } catch (error) {
      return {ok: false, reason: "The signature's protected header cannot be read."};
    }
    if (header.alg !== "ES256" || !header.kid) {
      return {ok: false, reason: "The signature must use ES256 and name a key id."};
    }
    if (header.kid !== await A2aJws.thumbprint(jwk)) {
      return {ok: false, reason: "The signature's key id is not the thumbprint of the key given."};
    }
    const {signatures, ...body} = card;
    const payload = A2aJws.encode(new TextEncoder().encode(Jcs.canonicalize(body)));
    try {
      const key = await crypto.subtle.importKey("jwk", A2aJws.publicJwk(jwk), {name: "ECDSA", namedCurve: "P-256"}, false, ["verify"]);
      const valid = await crypto.subtle.verify({name: "ECDSA", hash: "SHA-256"}, key, A2aJws.decode(signature.signature), new TextEncoder().encode(`${signature.protected}.${payload}`));
      return valid ? {ok: true, kid: header.kid} : {ok: false, reason: "The signature does not match the card."};
    } catch (error) {
      return {ok: false, reason: "The signature or key cannot be read."};
    }
  }
}
