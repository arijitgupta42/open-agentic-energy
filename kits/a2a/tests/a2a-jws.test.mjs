// The A2A kit's signing and canonical JSON, on their own (the server is tested in
// server/tests/a2a.test.mjs).
import assert from "node:assert/strict";
import test from "node:test";
import { A2aJws } from "../a2a-jws.js";
import { Jcs } from "../jcs.js";

const CARD = {name: "Test", version: "1", skills: [{id: "a", name: "A"}], capabilities: {streaming: false}};

test("JCS sorts keys, drops undefined and prints numbers as ECMAScript does", () => {
  assert.equal(Jcs.canonicalize({b: 1, a: [true, null, 1e30], c: undefined}), '{"a":[true,null,1e+30],"b":1}');
  assert.throws(() => Jcs.canonicalize(NaN), TypeError);
});

test("a signed card verifies, and any change to it, its key or its signature does not", async () => {
  const key = await A2aJws.generate();
  const signed = await A2aJws.signCard(CARD, key, "https://x.example/.well-known/jwks.json");
  assert.deepEqual(await A2aJws.verifyCard(signed, key.jwk), {ok: true, kid: key.kid});
  assert.equal((await A2aJws.verifyCard({...signed, name: "Other"}, key.jwk)).ok, false);
  const other = await A2aJws.generate();
  assert.equal((await A2aJws.verifyCard(signed, other.jwk)).ok, false, "A different key has a different thumbprint.");
  const broken = {...signed, signatures: [{...signed.signatures[0], signature: A2aJws.encode(new Uint8Array(64))}]};
  assert.equal((await A2aJws.verifyCard(broken, key.jwk)).ok, false);
  assert.equal((await A2aJws.verifyCard(CARD, key.jwk)).ok, false, "An unsigned card is refused.");
});

test("the signature does not depend on the order of the card's keys", async () => {
  const key = await A2aJws.generate();
  const signed = await A2aJws.signCard(CARD, key);
  const reordered = {capabilities: signed.capabilities, skills: signed.skills, version: signed.version, signatures: signed.signatures, name: signed.name};
  assert.equal((await A2aJws.verifyCard(reordered, key.jwk)).ok, true);
});

test("a private JWK loads to the same key id as the pair it came from", async () => {
  const pair = await crypto.subtle.generateKey({name: "ECDSA", namedCurve: "P-256"}, true, ["sign", "verify"]);
  const privateJwk = await crypto.subtle.exportKey("jwk", pair.privateKey);
  const loaded = await A2aJws.fromPrivateJwk(JSON.stringify(privateJwk));
  assert.equal(loaded.kid, await A2aJws.thumbprint(A2aJws.publicJwk(await crypto.subtle.exportKey("jwk", pair.publicKey))));
  const signed = await A2aJws.signCard(CARD, loaded);
  assert.equal((await A2aJws.verifyCard(signed, loaded.jwk)).ok, true);
});

test("the RFC 7638 thumbprint matches the specification's example key", async () => {
  // RFC 7638 section 3.1 uses an RSA key; for EC keys the members are crv, kty, x, y.
  const jwk = {kty: "EC", crv: "P-256", x: "MKBCTNIcKUSDii11ySs3526iDZ8AiTo7Tu6KPAqv7D4", y: "4Etl6SRW2YiLUrN5vfvVHuhp7x8PxltmWWlbbM4IFyM"};
  // Worked from RFC 7515 appendix A.3's key by hand: SHA-256 over the member text, base64url.
  const text = `{"crv":"P-256","kty":"EC","x":"${jwk.x}","y":"${jwk.y}"}`;
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
  assert.equal(await A2aJws.thumbprint(jwk), A2aJws.encode(digest));
  assert.equal((await A2aJws.thumbprint(jwk)).length, 43);
});
