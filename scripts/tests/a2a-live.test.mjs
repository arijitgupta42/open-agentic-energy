// The A2A parts of the live conformance check, and the key installer, with no network and no
// Cloudflare account: the live check runs against each site's own Worker handler in process,
// and the installer against a stand-in for `wrangler secret put`.
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import test from "node:test";
import { A2aJws } from "../../kits/a2a/a2a-jws.js";
import worker from "../../server/worker.mjs";
import { Conformance } from "../check-conformance.mjs";
import { InstallA2aKey } from "../install-a2a-key.mjs";

const ORIGIN = "https://site.example";
const ASSETS = {fetch: async () => new Response("static file", {status: 200})};

/** A fetch that goes to one site's Worker in process. */
function toWorker(site, env = {}) {
  return (url, init = {}) => worker.fetch(new Request(url, init), {SITE: site, ASSETS, ...env});
}

test("the live A2A checks pass for every site, with a key that stays the same", async () => {
  const pair = await crypto.subtle.generateKey({name: "ECDSA", namedCurve: "P-256"}, true, ["sign", "verify"]);
  const A2A_SIGNING_KEY = JSON.stringify(await crypto.subtle.exportKey("jwk", pair.privateKey));
  for (const site of ["utility", "installer", "grants"]) {
    const results = await Conformance.a2aChecks(ORIGIN, toWorker(site, {A2A_SIGNING_KEY}));
    assert.equal(results.length, 4, site);
    for (const result of results) {
      assert.equal(result.ok, true, `${site}: ${result.note}`);
    }
  }
});

test("without a Worker secret the key id changes, and the live check says so", async () => {
  // Each fetch to a fresh in-memory key would differ; here one throwaway key is shared, so make the second differ.
  let calls = 0;
  const fetcher = async (url, init) => {
    const response = await toWorker("installer")(url, init);
    if (String(url).endsWith("/agent-card.json") && ++calls === 2) {
      const card = await response.json();
      const other = await A2aJws.generate();
      return new Response(JSON.stringify(await A2aJws.signCard(card, other, `${ORIGIN}/.well-known/jwks.json`)), {status: 200});
    }
    return response;
  };
  const results = await Conformance.a2aChecks(ORIGIN, fetcher);
  assert.equal(results.find((result) => /same on a second fetch/.test(result.note)).ok, false);
});

test("a card whose signature does not verify, a missing preflight and a Task with a bad receipt each fail", async () => {
  const altered = async (url, init) => {
    const response = await toWorker("grants")(url, init);
    if (String(url).endsWith("/agent-card.json")) {
      const card = await response.json();
      card.name = "Someone else";
      return new Response(JSON.stringify(card), {status: 200, headers: response.headers});
    }
    return response;
  };
  assert.equal((await Conformance.a2aChecks(ORIGIN, altered))[0].ok, false);
  const noPreflight = async (url, init) => (init?.method === "OPTIONS" ? new Response(null, {status: 404}) : toWorker("grants")(url, init));
  assert.equal((await Conformance.a2aChecks(ORIGIN, noPreflight)).find((result) => /preflight/.test(result.note)).ok, false);
  const badReceipt = async (url, init) => {
    const response = await toWorker("grants")(url, init);
    if (init?.method === "POST") {
      const body = await response.json();
      body.result.task.artifacts = [{artifactId: "x", parts: [{text: "changed"}]}];
      return new Response(JSON.stringify(body), {status: 200});
    }
    return response;
  };
  assert.equal((await Conformance.a2aChecks(ORIGIN, badReceipt)).find((result) => /SendMessage/.test(result.note)).ok, false);
});

/** A stand-in for the child process `wrangler secret put`. */
function fakeWrangler(exitCode = 0) {
  const seen = {commands: [], inputs: []};
  const start = (command, args, options) => {
    const child = new EventEmitter();
    let text = "";
    child.stdin = {end: (chunk) => { text += chunk ?? ""; seen.inputs.push(text); setImmediate(() => child.emit("close", exitCode)); }};
    seen.commands.push({command, args, options});
    return child;
  };
  return {start, seen};
}

test("the key installer sends the private key to wrangler's standard input and nowhere else", async () => {
  const printed = [];
  const original = console.log;
  console.log = (...args) => printed.push(args.join(" "));
  const wrangler = fakeWrangler();
  let result;
  try {
    result = await InstallA2aKey.install("installer", {start: wrangler.start});
  } finally {
    console.log = original;
  }
  assert.equal(result.code, 0);
  const [{args, options}] = wrangler.seen.commands;
  assert.deepEqual(args, ["wrangler@4", "secret", "put", "A2A_SIGNING_KEY", "--config", "deploy/cloudflare/installer.jsonc"]);
  assert.equal(options.stdio[0], "pipe");
  const jwk = JSON.parse(wrangler.seen.inputs[0]);
  assert.ok(jwk.d && jwk.x && jwk.y && jwk.kty === "EC", "a private key");
  // It is a working signing key, and the printed id is its public thumbprint.
  const loaded = await A2aJws.fromPrivateJwk(wrangler.seen.inputs[0]);
  assert.equal(loaded.kid, result.kid);
  // The private part is in no argument, no environment variable and nothing printed.
  const everywhere = JSON.stringify([args, options.env ?? null, printed]);
  assert.ok(!everywhere.includes(jwk.d));
  assert.deepEqual(printed, []);
});

test("it refuses an unknown site before making any key, and reports a wrangler failure", async () => {
  const wrangler = fakeWrangler();
  await assert.rejects(InstallA2aKey.install("elsewhere", {start: wrangler.start}), /Give one of utility, installer, grants or all/);
  assert.equal(wrangler.seen.commands.length, 0);
  const failing = fakeWrangler(1);
  assert.equal((await InstallA2aKey.install("grants", {start: failing.start})).code, 1);
});
