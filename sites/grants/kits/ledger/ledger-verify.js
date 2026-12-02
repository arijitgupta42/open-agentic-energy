// Copyright 2026 Open Agentic Energy contributors. Licensed under the Apache License, Version 2.0.
//
// Checks a ledger chain: every hash, link, signature and signer. The page and the
// command-line verifier import this one module, so they cannot disagree. It needs only
// WebCrypto (the browser, and Node 22 or newer). Dependency-free.
import { Jcs } from "./jcs.js";
import { A2aJws } from "../a2a/a2a-jws.js";
import { A2aReceipt } from "../a2a/a2a-receipt.js";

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
 * The Merkle root of a chain's block hashes, as in RFC 6962: a leaf is SHA-256 of 0x00 and
 * the hash text, a node is SHA-256 of 0x01 and its two children, and a list splits at the
 * largest power of two below its length. A short summary of the whole chain that also
 * shows a block cut off the end.
 */
export class LedgerMerkle {
  /**
   * Hash bytes.
   *
   * :param parts: Uint8Arrays to join.
   * :return: The digest, as a Uint8Array.
   */
  static async hash(...parts) {
    const joined = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
    let offset = 0;
    for (const part of parts) {
      joined.set(part, offset);
      offset += part.length;
    }
    return new Uint8Array(await crypto.subtle.digest("SHA-256", joined));
  }

  /**
   * Work out the root.
   *
   * :param hashes: The blocks' hashes, in order.
   * :return: The root as hex. For no blocks, the SHA-256 of nothing.
   */
  static async root(hashes) {
    const bytes = await LedgerMerkle.tree(hashes.map((hash) => new TextEncoder().encode(hash)));
    return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
  }

  /**
   * The Merkle tree hash of a list of leaves.
   *
   * :param leaves: Uint8Arrays.
   * :return: The hash, as a Uint8Array.
   */
  static async tree(leaves) {
    if (leaves.length === 0) {
      return LedgerMerkle.hash(new Uint8Array(0));
    }
    if (leaves.length === 1) {
      return LedgerMerkle.hash(new Uint8Array([0]), leaves[0]);
    }
    let split = 1;
    while (split * 2 < leaves.length) {
      split *= 2;
    }
    return LedgerMerkle.hash(new Uint8Array([1]), await LedgerMerkle.tree(leaves.slice(0, split)), await LedgerMerkle.tree(leaves.slice(split)));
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
    const {hash, sig, countersig, plain, ...core} = block;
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

  /** The format name an exported ledger carries. */
  static FORMAT = "agentic-web-ledger";

  /**
   * Check a downloaded ledger: the chain, its Merkle root and, when it carries them, that
   * each plain value matches the digest in its block.
   *
   * :param document: The parsed export: {format, version, chat, root, includesContents, blocks}.
   * :return: {ok, count, root, contents} or {ok: false, index, reason}. contents is true
   *   when plain values were present and all matched.
   */
  static async verifyExport(document) {
    if (!document || document.format !== LedgerVerifier.FORMAT || document.version !== 1 || !Array.isArray(document.blocks)) {
      return {ok: false, index: 0, reason: `This is not a ledger export: expected format "${LedgerVerifier.FORMAT}", version 1.`};
    }
    if (!document.includesContents && document.blocks.some((block) => block.plain !== undefined)) {
      return {ok: false, index: document.blocks.findIndex((block) => block.plain !== undefined), reason: "The export says it holds digests only, but a block carries plain values."};
    }
    const outcome = await LedgerVerifier.verify(document.blocks, {root: document.root});
    if (!outcome.ok) {
      return outcome;
    }
    if (document.includesContents) {
      const mismatch = await LedgerVerifier.verifyContents(document.blocks);
      if (mismatch) {
        return mismatch;
      }
    }
    const receipts = await LedgerVerifier.verifyReceipts(document.blocks);
    if (!receipts.ok) {
      return receipts;
    }
    return {...outcome, contents: Boolean(document.includesContents), receipts};
  }

  /**
   * Check the blocks of A2A calls. Each names the partner's key by its thumbprint, and the
   * key itself, which came from the partner's Agent Card: the thumbprint must be that key's.
   * With contents, the receipt on each Task is verified again against that key, and the
   * result must be what the block recorded at the time. A call recorded as failed, and
   * failing again, is correct, not a fault: the ledger reported the failure honestly.
   *
   * :param blocks: The chain, with plain values when the export has them.
   * :return: {ok: true, calls, rechecked, failedAsRecorded} or {ok: false, index, reason}.
   *   calls counts the A2A blocks; rechecked those whose receipt could be checked again.
   */
  static async verifyReceipts(blocks) {
    const found = {ok: true, calls: 0, rechecked: 0, failedAsRecorded: 0};
    for (const block of blocks) {
      if (block.kind !== "a2a") {
        continue;
      }
      found.calls += 1;
      const fail = (reason) => ({ok: false, index: block.index, reason});
      if (block.partnerKey) {
        if (await A2aJws.thumbprint(block.partnerKey) !== block.partnerKid) {
          return fail("The partner's key in the block is not the key its thumbprint names.");
        }
      }
      const recorded = block.verification?.receipt?.ok === true;
      if (!block.plain || block.plain.task == null || block.plain.request == null || !block.partnerKey) {
        continue;
      }
      const {task, request, receipt} = block.plain;
      if (receipt != null && Jcs.canonicalize(receipt) !== Jcs.canonicalize(task?.metadata?.[A2aReceipt.URI] ?? null)) {
        return fail("The receipt kept beside the call is not the one on its Task.");
      }
      const verdict = await A2aReceipt.verify(task, request, block.partnerKey);
      if (verdict.ok !== recorded) {
        return fail(recorded
          ? `The call was recorded with a verified receipt, but checking it again fails: ${verdict.reason}`
          : "The call was recorded with a receipt that failed to verify, but it verifies now: the record or the receipt was changed.");
      }
      found.rechecked += 1;
      if (!verdict.ok) {
        found.failedAsRecorded += 1;
      }
    }
    return found;
  }

  /**
   * Check that each plain value kept beside a block matches the digest inside it.
   *
   * :param blocks: The chain, with plain values.
   * :return: null when every value matches, or {ok: false, index, reason} for the first that does not.
   */
  static async verifyContents(blocks) {
    for (const block of blocks) {
      // Every value kept beside a block has its own digest in the block: args and result for
      // a span, and for an A2A call the request, the Task and the receipt.
      for (const field of Object.keys(block.plain || {}).filter((name) => !name.endsWith("Salt"))) {
        const digest = await LedgerCrypto.digest(block.plain[field], block.plain[`${field}Salt`]);
        if (digest !== block[`${field}Digest`]) {
          return {ok: false, index: block.index, reason: `The plain ${field} does not match the digest in the block: the contents were changed.`};
        }
      }
    }
    return null;
  }

  /**
   * Check a whole chain.
   *
   * :param blocks: The chain, from the genesis block, in order.
   * :param options: {root}: the Merkle root the writer kept. When given, it must match the
   *   blocks, which shows a block cut off the end or added to it.
   * :return: {ok: true, count} when every block passes. Otherwise {ok: false, index,
   *   reason}: the first bad block's index (or the index it should have had) and why.
   */
  static async verify(blocks, options = {}) {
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
      if (block.countersigner) {
        if (!block.countersig) {
          return fail("It names a calling agent that must countersign it, and the countersignature is missing.");
        }
        const counterKey = keys.get(LedgerVerifier.keyId(block.countersigner));
        if (!counterKey || !(await LedgerCrypto.verifySignature(counterKey, block.hash, block.countersig))) {
          return fail("Its countersignature does not verify against the calling agent's key.");
        }
      } else if (block.countersig) {
        return fail("It carries a countersignature that its hashed fields do not call for.");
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
    if (options.root !== undefined) {
      const root = await LedgerMerkle.root(blocks.map((block) => block.hash));
      if (root !== options.root) {
        return {ok: false, index: blocks.length - 1, reason: "The Merkle root does not match the blocks: a block was removed from the end, added after the root was written, or the root was changed."};
      }
    }
    return {ok: true, count: blocks.length, root: await LedgerMerkle.root(blocks.map((block) => block.hash))};
  }
}
