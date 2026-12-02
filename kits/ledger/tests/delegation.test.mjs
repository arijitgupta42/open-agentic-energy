// Seam 1: countersigned delegations, A2A envelopes and the Merkle root, from a real turn.
import assert from "node:assert/strict";
import test from "node:test";
import { ActionRegistry } from "../../../sites/utility/runtime/actions.js";
import { AgentNetwork } from "../../../sites/utility/runtime/kernel.js";
import { runAgent } from "../../../sites/utility/runtime/runner.js";
import { TraceBus } from "../../../sites/utility/runtime/trace.js";
import { ScriptedModel } from "../../../sites/utility/tests/scripted_model.mjs";
import { Ledger, LedgerMerkle, LedgerVerifier } from "../ledger.js";

const NETWORK = {
  metadata: {description: "Test network"},
  tools: [
    {name: "front", function: {description: "Front agent"}, instructions: "Delegate to helper.", tools: ["helper"]},
    {name: "helper", function: {description: "Helper agent", parameters: {type: "object", properties: {request: {type: "string"}}, required: ["request"]}}, instructions: "Answer briefly."},
  ],
};

/**
 * Run one delegating turn with the ledger listening.
 *
 * :return: {ledger, trace}, settled.
 */
async function turn() {
  const trace = new TraceBus();
  const ledger = Ledger.attach(trace, {origin: "test.example", network: "test_network", chatOf: () => 7});
  const network = new AgentNetwork(NETWORK, "test_network");
  const ctx = {
    network, manifest: {}, actions: new ActionRegistry(), baseOrigin: "http://test.example", displayOrigin: "test.example",
    trace, isTop: true, frontMan: network.findFrontMan(), history: [], llm: new ScriptedModel([{tool: "helper", arguments: {request: "2 + 2?"}}, {text: "Four."}, {text: "Four."}]),
    resolveMcp: async () => ({listTools: async () => []}),
  };
  await runAgent(ctx, ctx.frontMan, "Ask.", null, []);
  await ledger.settled();
  return {ledger, trace};
}

test("a delegation start carries the caller countersignature and its end the called agent signature", async () => {
  const {ledger} = await turn();
  const blocks = ledger.blocks(7);
  const start = blocks.find((block) => block.kind === "tool" && block.phase === "start");
  const end = blocks.find((block) => block.kind === "tool" && block.phase === "end");
  assert.equal(start.countersigner.agent, "front");
  assert.ok(start.countersig);
  assert.equal(end.signer.agent, "helper");
  assert.equal(end.countersig, undefined);
  assert.equal((await ledger.verify(7)).ok, true);
});

test("removing a countersignature, or forging one with the wrong key, fails Verify with a reason", async () => {
  const {ledger} = await turn();
  const index = ledger.blocks(7).findIndex((block) => block.countersig);
  const removed = ledger.blocks(7);
  delete removed[index].countersig;
  let outcome = await LedgerVerifier.verify(removed);
  assert.deepEqual([outcome.ok, outcome.index], [false, index]);
  assert.match(outcome.reason, /countersignature is missing/);
  const forged = ledger.blocks(7);
  forged[index].countersig = forged[index + 1].sig;
  outcome = await LedgerVerifier.verify(forged);
  assert.deepEqual([outcome.ok, outcome.index], [false, index]);
  assert.match(outcome.reason, /countersignature does not verify/);
});

test("delegation blocks carry A2A 1.0 Message and Task envelopes with TASK_STATE_ and ROLE_ values", async () => {
  const {ledger} = await turn();
  const blocks = ledger.blocks(7);
  const start = blocks.find((block) => block.kind === "tool" && block.phase === "start");
  const end = blocks.find((block) => block.kind === "tool" && block.phase === "end");
  assert.equal(start.a2a.message.role, "ROLE_USER");
  assert.equal(start.a2a.message.contextId, "7", "The contextId is the chat.");
  assert.equal(start.a2a.message.taskId, start.span, "The taskId is the span.");
  assert.equal(start.a2a.task.status.state, "TASK_STATE_WORKING");
  assert.equal(end.a2a.task.status.state, "TASK_STATE_COMPLETED");
  assert.equal(end.a2a.task.id, end.span);
  assert.equal(end.a2a.task.artifacts.length, 1, "The answer is an Artifact.");
  assert.equal(end.a2a.task.artifacts[0].parts[0].metadata.sha256Salted, end.resultDigest);
  assert.ok(!JSON.stringify(blocks.map((block) => block.a2a)).includes("2 + 2"), "The envelope holds digests, never the text.");
  const other = blocks.find((block) => block.kind === "agent" && block.phase === "start");
  assert.equal(other.a2a, undefined, "Agent spans keep their own shape.");
});

test("a failed delegation ends in TASK_STATE_FAILED", async () => {
  const trace = new TraceBus();
  const ledger = Ledger.attach(trace, {origin: "t", network: "n", chatOf: () => 1});
  const caller = trace.start("agent", {origin: "t", network: "n", agent: "front"});
  const call = trace.start("tool", {parent: caller, origin: "t", tool: "helper", toolKind: "agent", args: {}});
  trace.end(call, {status: "error", error: "boom"});
  trace.end(caller, {answerChars: 3});
  await ledger.settled();
  const end = ledger.blocks(1).find((block) => block.kind === "tool" && block.phase === "end");
  assert.equal(end.a2a.task.status.state, "TASK_STATE_FAILED");
  assert.equal((await ledger.verify(1)).ok, true);
});

test("a partner call on the specification path carries the fetch-and-run-locally extension", async () => {
  const trace = new TraceBus();
  const ledger = Ledger.attach(trace, {origin: "localhost:8080", network: "n", chatOf: () => 1});
  const call = trace.start("remote_call", {origin: "localhost:8080", peerOrigin: "localhost:8081", method: "fetch-and-run-locally", network: "heatwright_installers", requestPayload: {user_message: {text: "price"}}});
  trace.end(call, {});
  await ledger.settled();
  const blocks = ledger.blocks(1).filter((block) => block.kind === "remote_call");
  for (const block of blocks) {
    assert.deepEqual(block.a2a.extensions, [Ledger.FETCH_AND_RUN]);
  }
  assert.equal(blocks[0].a2a.message.role, "ROLE_USER");
  assert.equal(blocks[1].a2a.task.status.state, "TASK_STATE_COMPLETED");
});

test("the Merkle root is kept, shown, and checked: a block cut off the end fails Verify", async () => {
  const {ledger} = await turn();
  const root = ledger.root(7);
  assert.match(root, /^[0-9a-f]{64}$/);
  const blocks = ledger.blocks(7);
  assert.equal(await LedgerMerkle.root(blocks.map((block) => block.hash)), root);
  assert.equal((await LedgerVerifier.verify(blocks, {root})).ok, true);
  const truncated = blocks.slice(0, -1);
  assert.equal((await LedgerVerifier.verify(truncated)).ok, true, "The hash chain alone cannot see a missing last block.");
  const outcome = await LedgerVerifier.verify(truncated, {root});
  assert.equal(outcome.ok, false);
  assert.match(outcome.reason, /Merkle root does not match/);
  const changed = await LedgerVerifier.verify(blocks, {root: "0".repeat(64)});
  assert.equal(changed.ok, false);
});

test("the Merkle root follows RFC 6962 for small trees", async () => {
  const text = (value) => new TextEncoder().encode(value);
  const hex = (bytes) => Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
  const leaf = (value) => LedgerMerkle.hash(new Uint8Array([0]), text(value));
  const node = (left, right) => LedgerMerkle.hash(new Uint8Array([1]), left, right);
  assert.equal(await LedgerMerkle.root([]), hex(await LedgerMerkle.hash(new Uint8Array(0))));
  assert.equal(await LedgerMerkle.root(["a"]), hex(await leaf("a")));
  assert.equal(await LedgerMerkle.root(["a", "b"]), hex(await node(await leaf("a"), await leaf("b"))));
  const left = await node(await leaf("a"), await leaf("b"));
  assert.equal(await LedgerMerkle.root(["a", "b", "c"]), hex(await node(left, await leaf("c"))));
});
