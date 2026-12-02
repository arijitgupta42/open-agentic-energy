// Copyright 2026 Open Agentic Energy contributors. Licensed under the Apache License, Version 2.0.
//
// Checks a ledger chain: every hash, link, signature and signer. The page and the
// command-line verifier import this one module, so they cannot disagree. It needs only
// WebCrypto (the browser, and Node 22 or newer). Dependency-free.
import { Jcs } from "./jcs.js";

/**
 * Hashes, digests and signature checks shared by the writer and the verifier.
 */
export class LedgerCrypto {
  /** The hash that a first block's `prev` holds. */
  static ZERO = "0".repeat(64);

  /**
   * Hash text with SHA-256.
   *
   * :param text: The text, hashed as UTF-8.
   * :return: The digest as lower-case hex.
   */
  static async sha256Hex(text) {
    const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
    return Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, "0")).join("");
  }

  /**
   * Digest a value with a salt, so a short or guessable value cannot be found by hashing guesses.
   *
   * :param value: A JSON value.
   * :param salt: The salt, as text.
   * :return: The digest as hex.
   */
  static digest(value, salt) {
    return LedgerCrypto.sha256Hex(`${salt}:${Jcs.canonicalize(value)}`);
  }

  /**
   * Encode bytes as base64url, without padding.
   *
   * :param bytes: A Uint8Array.
   * :return: The text.
   */
  static toBase64Url(bytes) {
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
  static fromBase64Url(text) {
    const padded = text.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(text.length / 4) * 4, "=");
    return Uint8Array.from(atob(padded), (char) => char.charCodeAt(0));
  }

  /**
   * Check an ES256 signature over a block's hash.
   *
   * :param jwk: The signer's public key, as a JWK.
   * :param hash: The block's hash (the text that was signed).
   * :param signature: The signature, base64url, as WebCrypto writes it (r then s).
   * :return: True when it verifies. False for any bad key or signature.
   */
  static async verifySignature(jwk, hash, signature) {
    try {
      const key = await crypto.subtle.importKey("jwk", jwk, {name: "ECDSA", namedCurve: "P-256"}, false, ["verify"]);
      return await crypto.subtle.verify({name: "ECDSA", hash: "SHA-256"}, key, LedgerCrypto.fromBase64Url(signature), new TextEncoder().encode(hash));
    } catch (error) {
      return false;
    }
  }
}

/**
 * Verifies a chain of ledger blocks.
 */
export class LedgerVerifier {
  /**
   * The part of a block that is hashed: everything except the hash, signature and plain values.
   *
   * :param block: A block.
   * :return: The hashed fields.
   */
  static core(block) {
    const {hash, sig, plain, ...core} = block;
    return core;
  }

  /**
   * Name a signer, as the key registry does.
   *
   * :param signer: {origin, network, agent}.
   * :return: One text for the three parts.
   */
  static keyId(signer) {
    return `${signer?.origin}|${signer?.network}|${signer?.agent}`;
  }

  /**
   * Check a whole chain.
   *
   * :param blocks: The chain, from the genesis block, in order.
   * :return: {ok: true, count} when every block passes. Otherwise {ok: false, index,
   *   reason}: the first bad block's index (or the index it should have had) and why.
   */
  static async verify(blocks) {
    if (!Array.isArray(blocks) || blocks.length === 0) {
      return {ok: false, index: 0, reason: "The chain is empty: there is no genesis block."};
    }
    const keys = new Map();
    let runtimeId = null;
    for (let position = 0; position < blocks.length; position++) {
      const block = blocks[position];
      const fail = (reason) => ({ok: false, index: position, reason});
      if (!block || typeof block !== "object") {
        return fail("The block is not an object.");
      }
      if (block.index !== position) {
        return fail(`The block says it is number ${block.index} but sits at ${position}: a block was removed, added or moved.`);
      }
      const expectedPrev = position === 0 ? LedgerCrypto.ZERO : blocks[position - 1].hash;
      if (block.prev !== expectedPrev) {
        return fail("It does not link to the block before it: a block was changed, removed or moved.");
      }
      let hash;
      try {
        hash = await LedgerCrypto.sha256Hex(Jcs.canonicalize(LedgerVerifier.core(block)));
      } catch (error) {
        return fail("The block cannot be read as canonical JSON.");
      }
      if (hash !== block.hash) {
        return fail("Its hash does not match its contents: the block was edited after it was written.");
      }
      if (position === 0) {
        if (block.kind !== "genesis" || !Array.isArray(block.keys)) {
          return fail("The first block is not a genesis block that lists the signers' keys.");
        }
        for (const entry of block.keys) {
          keys.set(LedgerVerifier.keyId(entry), entry.jwk);
        }
        runtimeId = LedgerVerifier.keyId(block.signer);
      } else if (block.kind === "genesis") {
        return fail("A genesis block can only be the first block.");
      }
      const jwk = keys.get(LedgerVerifier.keyId(block.signer));
      if (!jwk) {
        return fail(`The signer ${LedgerVerifier.keyId(block.signer)} is not listed in the genesis block or announced earlier.`);
      }
      if (!(await LedgerCrypto.verifySignature(jwk, block.hash, block.sig))) {
        return fail("Its signature does not verify against its signer's key: it was not signed by the agent it names.");
      }
      if (block.kind === "signer") {
        if (LedgerVerifier.keyId(block.signer) !== runtimeId) {
          return fail("Only the runtime may announce a signer's key.");
        }
        const id = LedgerVerifier.keyId(block.key);
        if (keys.has(id)) {
          return fail("It announces a key for a signer that already has one.");
        }
        keys.set(id, block.key.jwk);
      }
    }
    return {ok: true, count: blocks.length};
  }
}
