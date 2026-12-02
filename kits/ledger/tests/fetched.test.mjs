// Seam 1 for what reaches the ledger through the page's fetch, partner spans, runtime
// stops and the blocks the page can only infer. Model-call blocks are also covered by a
// browser test on the scripted router, because scripted-model tests emit no model calls.
import assert from "node:assert/strict";
import test from "node:test";
import { TraceBus } from "../../../sites/utility/runtime/trace.js";
import { Ledger, LedgerCrypto } from "../ledger.js";

/**
 * Make a ledger on a trace, with a fake fetch that the ledger wraps.
 *
 * :param replies: Functions from url to the response text, by path suffix.
 * :return: {ledger, trace, target}: target.fetch is the wrapped fetch.
 */
function setup(replies = {}) {
  const trace = new TraceBus();
  const ledger = Ledger.attach(trace, {origin: "localhost:8080", network: "emberwick_energy", chatOf: () => 1});
  const target = {
    fetch: async (url) => {
      const key = Object.keys(replies).find((suffix) => String(url).endsWith(suffix));
      return new Response(key ? replies[key] : "{}", {status: 200});
    },
  };
  ledger.watchFetch(target);
  return {ledger, trace, target};
}

/**
 * The non-bookkeeping blocks of chat 1, as short texts.
 *
 * :param ledger: The ledger.
 * :return: Texts such as "mcp estimate start".
 */
function seen(ledger) {
  return ledger.blocks(1).filter((block) => !["genesis", "signer"].includes(block.kind)).map((block) => [block.kind, block.name, block.phase || block.decision].filter(Boolean).join(" "));
}

test("an MCP call's end block digests the complete response, not a preview", async () => {
  const long = JSON.stringify({jsonrpc: "2.0", id: 1, result: {content: [{type: "text", text: "x".repeat(5000)}]}});
  const {ledger, target} = setup({"/mcp": long});
  const response = await target.fetch("http://localhost:8081/mcp", {method: "POST", headers: {"Content-Type": "application/json"}, body: JSON.stringify({jsonrpc: "2.0", id: 1, method: "tools/call", params: {name: "estimate", arguments: {measure: "heat-pump"}}})});
  assert.equal((await response.text()).length, long.length, "The runtime still reads the whole response.");
  await new Promise((resolve) => setTimeout(resolve, 20));
  await ledger.settled();
  assert.deepEqual(seen(ledger), ["mcp estimate start", "mcp estimate end"]);
  const end = ledger.blocks(1).find((block) => block.kind === "mcp" && block.phase === "end");
  assert.equal(end.plain.result.length, long.length);
  assert.equal(end.resultDigest, await LedgerCrypto.digest(long, end.plain.resultSalt));
  assert.equal(end.peerOrigin, "localhost:8081");
  assert.equal((await ledger.verify(1)).ok, true);
});

test("a model call is one block with digests and sizes, and no prompt, instruction or key", async () => {
  const {ledger, target} = setup({"/chat/completions": "data: {\"choices\":[{\"delta\":{\"content\":\"Hello there\"}}]}\n\ndata: [DONE]\n\n"});
  const body = JSON.stringify({model: "m", messages: [{role: "system", content: "SECRET INSTRUCTIONS"}, {role: "user", content: "my private question"}]});
  const response = await target.fetch("https://openrouter.ai/api/v1/chat/completions", {method: "POST", headers: {Authorization: "Bearer sk-LIVE-KEY-123"}, body});
  await response.text();
  await new Promise((resolve) => setTimeout(resolve, 20));
  await ledger.settled();
  assert.deepEqual(seen(ledger), ["model openrouter.ai end"]);
  const block = ledger.blocks(1).find((entry) => entry.kind === "model");
  assert.equal(block.requestDigest, await LedgerCrypto.sha256Hex(body));
  assert.equal(block.requestBytes, new TextEncoder().encode(body).length);
  assert.match(block.responseDigest, /^[0-9a-f]{64}$/);
  assert.ok(block.responseBytes > 0);
  assert.equal(block.signer.agent, "runtime");
  const everything = JSON.stringify(ledger.blocks(1));
  for (const secret of ["SECRET INSTRUCTIONS", "my private question", "sk-LIVE-KEY-123", "Hello there"]) {
    assert.ok(!everything.includes(secret), `${secret} must not appear anywhere in the ledger.`);
  }
  assert.equal((await ledger.verify(1)).ok, true);
});

test("other requests pass through the wrapper untouched and unrecorded", async () => {
  const {ledger, target} = setup({"/agent-manifest.json": "{\"networks\":[]}"});
  const response = await target.fetch("http://localhost:8081/agent-manifest.json");
  assert.equal(await response.text(), "{\"networks\":[]}");
  await ledger.settled();
  assert.deepEqual(seen(ledger), []);
});

test("a partner load and a partner call on the specification's path name the partner's origin and network", async () => {
  const {ledger, trace} = setup();
  const load = trace.start("remote_fetch", {origin: "localhost:8080", peerOrigin: "localhost:8081", url: "http://localhost:8081/heatwright_installers"});
  trace.end(load, {network: "heatwright_installers", peerOrigin: "localhost:8081"});
  const call = trace.start("remote_call", {origin: "localhost:8080", peerOrigin: "localhost:8081", method: "fetch-and-run-locally", network: "heatwright_installers", requestPayload: {user_message: {text: "Price a heat pump"}}});
  trace.end(call, {responsePreview: "ok"});
  await ledger.settled();
  const blocks = ledger.blocks(1).filter((block) => block.kind === "remote_fetch" || block.kind === "remote_call");
  assert.deepEqual(blocks.map((block) => `${block.kind} ${block.phase}`), ["remote_fetch start", "remote_fetch end", "remote_call start", "remote_call end"]);
  for (const block of blocks) {
    assert.equal(block.peerOrigin, "localhost:8081");
    assert.equal(block.signer.agent, "runtime");
  }
  assert.equal(blocks[2].name, "heatwright_installers");
  assert.equal(blocks[2].method, "fetch-and-run-locally");
  assert.equal((await ledger.verify(1)).ok, true);
});

test("budget, cycle and denied-origin stops are runtime-signed blocks", async () => {
  const {ledger, trace} = setup();
  trace.note("composition_limit", {origin: "localhost:8080", target: "http://localhost:8082/fernbrook_grants", reason: "remote call budget of 4 reached"});
  const cycle = trace.start("tool", {parent: null, origin: "localhost:8080", tool: "heatwright_installers", args: {}});
  trace.end(cycle, {resultPreview: "Skipped Heatwright: that network is already in this request's call chain. Continue."});
  const denied = trace.start("tool", {parent: null, origin: "localhost:8080", tool: "elsewhere", args: {}});
  trace.end(denied, {status: "error", error: "Policy: evil.example is not in emberwick_energy's allowed_peers; refusing to contact it."});
  await ledger.settled();
  const stops = ledger.blocks(1).filter((block) => block.kind === "stop");
  assert.deepEqual(stops.map((block) => block.name), ["composition_limit", "cycle", "denied_origin"]);
  assert.equal(stops[0].reason, "remote call budget of 4 reached");
  for (const stop of stops) {
    assert.equal(stop.signer.agent, "runtime");
  }
  assert.equal((await ledger.verify(1)).ok, true);
});

test("a contact allowed by a remembered always, and a step-limit stop, are marked inferred with evidence", async () => {
  const {ledger, trace} = setup();
  // The visitor answers "always" once. The first call has its consent block; the second has none.
  ledger.observe("consent", {name: "localhost:8081", decision: "always", automatic: false, consentFor: "network"}, {});
  for (let index = 0; index < 2; index++) {
    const call = trace.start("remote_call", {origin: "localhost:8080", peerOrigin: "localhost:8081", method: "fetch-and-run-locally", network: "heatwright_installers"});
    trace.end(call, {});
  }
  const agent = trace.start("agent", {origin: "localhost:8080", agent: "tariff_advisor", network: "emberwick_energy"});
  trace.end(agent, {answerChars: 0});
  await ledger.settled();
  const blocks = ledger.blocks(1);
  const inferred = blocks.filter((block) => block.inferred);
  assert.deepEqual(inferred.map((block) => `${block.kind} ${block.name}`), ["consent localhost:8081", "stop step_limit"]);
  assert.match(inferred[0].evidence, /always/);
  assert.match(inferred[1].evidence, /step/);
  const observed = blocks.filter((block) => block.kind === "consent" && !block.inferred);
  assert.equal(observed.length, 1);
  assert.ok(blocks.indexOf(inferred[0]) > blocks.findIndex((block) => block.kind === "remote_call"), "The inferred block sits before the second call, after the first.");
  assert.equal((await ledger.verify(1)).ok, true);
});
