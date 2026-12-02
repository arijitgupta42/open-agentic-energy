// Seam 1: the real runtime's agent loop in Node, with a scripted model, through to the
// verifier. The assertions are on the ledger's output only.
import assert from "node:assert/strict";
import test from "node:test";
import { ActionRegistry } from "../../../sites/utility/runtime/actions.js";
import { AgentNetwork } from "../../../sites/utility/runtime/kernel.js";
import { runAgent } from "../../../sites/utility/runtime/runner.js";
import { TraceBus } from "../../../sites/utility/runtime/trace.js";
import { ScriptedModel } from "../../../sites/utility/tests/scripted_model.mjs";
import { Ledger, LedgerVerifier } from "../ledger.js";

const NETWORK = {
  metadata: {description: "Test network"},
  tools: [
    {name: "front", function: {description: "Front agent"}, instructions: "Delegate to helper.", tools: ["helper"]},
    {name: "helper", function: {description: "Helper agent", parameters: {type: "object", properties: {request: {type: "string"}}, required: ["request"]}}, instructions: "Answer briefly."},
  ],
};

/**
 * Run one turn of the front agent, delegating once to the helper, with the ledger listening.
 *
 * :param chat: The chat id the ledger should record under.
 * :param ledgerOptions: Options for the ledger, besides the chat.
 * :return: {ledger, trace}, after the ledger has settled.
 */
async function runTurn(chat = 1, ledgerOptions = {}) {
  const trace = new TraceBus();
  const ledger = Ledger.attach(trace, {origin: "test.example", network: "test_network", chatOf: () => chat, ...ledgerOptions});
  const network = new AgentNetwork(NETWORK, "test_network");
  const model = new ScriptedModel([
    {tool: "helper", arguments: {request: "What is 2 + 2?"}},
    {text: "Four."},
    {text: "The helper says four."},
  ]);
  const ctx = {
    network, manifest: {}, actions: new ActionRegistry(), baseOrigin: "http://test.example", displayOrigin: "test.example",
    trace, isTop: true, frontMan: network.findFrontMan(), history: [], llm: model,
    resolveMcp: async () => ({listTools: async () => []}),
  };
  const result = await runAgent(ctx, ctx.frontMan, "Ask the helper.", null, []);
  assert.match(result.text, /four/);
  await ledger.settled();
  assert.deepEqual(ledger.errors, []);
  return {ledger, trace};
}

/**
 * The names and phases of a chain's blocks after the genesis and signer blocks.
 *
 * :param blocks: The chain.
 * :return: Texts such as "agent front start".
 */
function actions(blocks) {
  return blocks.filter((block) => block.kind === "agent" || block.kind === "tool").map((block) => `${block.kind} ${block.name} ${block.phase}`);
}

test("a real turn gives a chain that matches its agent and tool spans, in order, and verifies", async () => {
  const {ledger, trace} = await runTurn();
  const blocks = ledger.blocks(1);
  assert.equal(blocks[0].kind, "genesis");
  assert.deepEqual(actions(blocks), [
    "agent front start",
    "tool helper start",
    "agent helper start",
    "agent helper end",
    "tool helper end",
    "agent front end",
  ]);
  // The same spans, from the trace itself: the ledger holds one start and one end each.
  const spans = trace.events.filter((event) => (event.kind === "agent" || event.kind === "tool") && event.phase === "start");
  assert.equal(spans.length, 3);
  const outcome = await ledger.verify(1);
  assert.equal(outcome.ok, true);
  assert.equal(outcome.count, blocks.length);
});

test("each agent signs its own blocks, announced by the runtime before its first block", async () => {
  const {ledger} = await runTurn();
  const blocks = ledger.blocks(1);
  const announced = blocks.filter((block) => block.kind === "signer").map((block) => block.key.agent);
  assert.deepEqual(announced, ["front", "helper"]);
  for (const block of blocks.filter((entry) => entry.kind === "signer")) {
    assert.equal(block.signer.agent, "runtime");
  }
  assert.equal(blocks.find((block) => block.name === "front" && block.phase === "start").signer.agent, "front");
  assert.equal(blocks.find((block) => block.kind === "agent" && block.name === "helper").signer.agent, "helper");
  const delegation = blocks.find((block) => block.kind === "tool" && block.phase === "start");
  assert.equal(delegation.signer.agent, "runtime", "The runtime signs the start of a delegation.");
  assert.equal(delegation.countersigner.agent, "front", "The calling agent countersigns it.");
  assert.equal(blocks.find((block) => block.kind === "tool" && block.phase === "end").signer.agent, "helper", "The called agent signs the result.");
});

test("arguments and results are digested, with the plain values and salts beside them", async () => {
  const {ledger} = await runTurn();
  const call = ledger.blocks(1).find((block) => block.kind === "tool" && block.phase === "start");
  assert.match(call.argsDigest, /^[0-9a-f]{64}$/);
  assert.deepEqual(call.plain.args, {request: "What is 2 + 2?"});
  assert.equal(call.argsDigest, await (await import("../ledger-verify.js")).LedgerCrypto.digest(call.plain.args, call.plain.argsSalt));
});

test("changing any hashed field makes Verify fail and name the block", async () => {
  const {ledger} = await runTurn();
  const blocks = ledger.blocks(1);
  const target = blocks.findIndex((block) => block.kind === "tool" && block.phase === "end");
  blocks[target].durationMs = 99999;
  const outcome = await LedgerVerifier.verify(blocks);
  assert.equal(outcome.ok, false);
  assert.equal(outcome.index, target);
  assert.match(outcome.reason, /hash does not match/);
});

test("reordering two blocks makes Verify fail at the first moved block", async () => {
  const {ledger} = await runTurn();
  const blocks = ledger.blocks(1);
  [blocks[3], blocks[4]] = [blocks[4], blocks[3]];
  const outcome = await LedgerVerifier.verify(blocks);
  assert.equal(outcome.ok, false);
  assert.equal(outcome.index, 3);
});

test("removing a block makes Verify fail where the gap is", async () => {
  const {ledger} = await runTurn();
  const blocks = ledger.blocks(1);
  blocks.splice(4, 1);
  const outcome = await LedgerVerifier.verify(blocks);
  assert.equal(outcome.ok, false);
  assert.equal(outcome.index, 4);
  assert.match(outcome.reason, /removed|link/);
});

test("a block re-signed with another agent's key fails, even with its hash and links rewritten", async () => {
  const {ledger} = await runTurn();
  const blocks = ledger.blocks(1);
  const {Jcs, LedgerCrypto} = await import("../ledger.js");
  const target = blocks.findIndex((block) => block.kind === "agent" && block.name === "helper" && block.phase === "start");
  // Claim the helper's block was written by the front agent, and repair the hash and the chain after it.
  blocks[target].signer = {...blocks[target].signer, agent: "front"};
  let previous = blocks[target - 1].hash;
  for (let index = target; index < blocks.length; index++) {
    blocks[index].prev = previous;
    previous = await LedgerCrypto.sha256Hex(Jcs.canonicalize(LedgerVerifier.core(blocks[index])));
    blocks[index].hash = previous;
  }
  const outcome = await LedgerVerifier.verify(blocks);
  assert.equal(outcome.ok, false);
  assert.equal(outcome.index, target);
  assert.match(outcome.reason, /signature does not verify/);
});

test("each chat has its own chain, with its own genesis block", async () => {
  const trace = new TraceBus();
  let chat = 1;
  const ledger = Ledger.attach(trace, {origin: "test.example", network: "test_network", chatOf: () => chat});
  for (const id of [1, 2]) {
    chat = id;
    const network = new AgentNetwork(NETWORK, "test_network");
    const ctx = {
      network, manifest: {}, actions: new ActionRegistry(), baseOrigin: "http://test.example", displayOrigin: "test.example",
      trace, isTop: true, frontMan: network.findFrontMan(), history: [], llm: new ScriptedModel([{text: `Answer ${id}.`}]),
      resolveMcp: async () => ({listTools: async () => []}),
    };
    await runAgent(ctx, ctx.frontMan, "Hello", null, []);
  }
  await ledger.settled();
  for (const id of [1, 2]) {
    const blocks = ledger.blocks(id);
    assert.equal(blocks[0].kind, "genesis");
    assert.equal(blocks[0].chat, String(id));
    assert.deepEqual(actions(blocks), ["agent front start", "agent front end"]);
    assert.equal((await ledger.verify(id)).ok, true);
  }
  assert.notEqual(ledger.blocks(1)[0].hash, ledger.blocks(2)[0].hash);
});

test("a trace event changed after it was emitted does not change the ledger", async () => {
  const {ledger, trace} = await runTurn();
  const before = ledger.blocks(1);
  for (const event of trace.events) {
    event.tool = "forged";
    event.args = {forged: true};
  }
  assert.deepEqual(ledger.blocks(1), before);
  assert.equal((await ledger.verify(1)).ok, true);
});
