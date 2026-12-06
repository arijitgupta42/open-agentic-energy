// The chain screen's logic, on a chain the real runtime wrote: what a card says, the counts,
// the state of each link after a check, and the tamper test on a copy.
import assert from "node:assert/strict";
import test from "node:test";
import { ActionRegistry } from "../../../sites/utility/runtime/actions.js";
import { AgentNetwork } from "../../../sites/utility/runtime/kernel.js";
import { runAgent } from "../../../sites/utility/runtime/runner.js";
import { TraceBus } from "../../../sites/utility/runtime/trace.js";
import { ScriptedModel } from "../../../sites/utility/tests/scripted_model.mjs";
import { Ledger, LedgerVerifier } from "../ledger.js";
import { LedgerChain } from "../ledger-chain.js";

const NETWORK = {
  metadata: {description: "Test network"},
  tools: [
    {name: "front", function: {description: "Front agent"}, instructions: "Delegate to helper.", tools: ["helper"]},
    {name: "helper", function: {description: "Helper agent", parameters: {type: "object", properties: {request: {type: "string"}}, required: ["request"]}}, instructions: "Answer briefly."},
  ],
};

/**
 * Run one turn under a chat id.
 *
 * :param ledger: A ledger already attached to the trace.
 * :param trace: The trace.
 */
async function turn(ledger, trace) {
  const network = new AgentNetwork(NETWORK, "test_network");
  const model = new ScriptedModel([{tool: "helper", arguments: {request: "Hi"}}, {text: "Hello."}, {text: "Done."}]);
  const ctx = {
    network, manifest: {}, actions: new ActionRegistry(), baseOrigin: "http://test.example", displayOrigin: "test.example",
    trace, isTop: true, frontMan: network.findFrontMan(), history: [], llm: model,
    resolveMcp: async () => ({listTools: async () => []}),
  };
  await runAgent(ctx, ctx.frontMan, "Ask the helper.", null, []);
  await ledger.settled();
}

/**
 * Make a ledger with one chat.
 *
 * :return: The ledger.
 */
async function ledgerWithChat() {
  const trace = new TraceBus();
  const ledger = Ledger.attach(trace, {origin: "test.example", network: "test_network", chatOf: () => 2});
  await turn(ledger, trace);
  return ledger;
}

test("the ledger lists the chats that have a chain", async () => {
  const ledger = await ledgerWithChat();
  assert.deepEqual(ledger.chats(), ["2"]);
});

test("each card says what its block records, with no repeated kind word", async () => {
  const blocks = (await ledgerWithChat()).blocks(2);
  assert.equal(LedgerChain.title(blocks[0]), "Chain starts, runtime key published");
  assert.match(LedgerChain.title(blocks.find((block) => block.kind === "signer")), /^Key announced for /);
  assert.equal(LedgerChain.title(blocks.find((block) => block.kind === "agent" && block.name === "front" && block.phase === "start")), "front start");
  assert.equal(LedgerChain.label("remote_call"), "Partner call");
  assert.equal(LedgerChain.label("something_new"), "something_new");
});

test("the summary counts blocks, signers, stops and spans that have not ended", async () => {
  const blocks = (await ledgerWithChat()).blocks(2);
  const summary = LedgerChain.summary(blocks);
  assert.equal(summary.total, blocks.length);
  assert.equal(summary.stops, 0);
  assert.equal(summary.open, 0);
  assert.ok(summary.signers >= 3);
  assert.equal(summary.kinds.reduce((sum, [, count]) => sum + count, 0), blocks.length);
  // Cut the chain before the last end: that span is open.
  const cut = LedgerChain.summary(blocks.slice(0, -1));
  assert.equal(cut.open, 1);
});

test("a link is ok up to the first bad block, bad at it and unknown after it", () => {
  assert.equal(LedgerChain.linkState(null, 3), "unknown");
  assert.equal(LedgerChain.linkState({ok: true, count: 9}, 8), "ok");
  assert.equal(LedgerChain.linkState({ok: false, index: 4}, 3), "ok");
  assert.equal(LedgerChain.linkState({ok: false, index: 4}, 4), "bad");
  assert.equal(LedgerChain.linkState({ok: false, index: 4}, 5), "unknown");
});

test("the detail rows show the hashes that join a block to its neighbours, and never the plain values", async () => {
  const blocks = (await ledgerWithChat()).blocks(2);
  const block = blocks.find((entry) => entry.kind === "agent" && entry.phase === "end");
  const rows = Object.fromEntries(LedgerChain.facts(block));
  assert.equal(rows["Block hash"], block.hash);
  assert.equal(rows["Previous hash"], blocks[block.index - 1].hash);
  assert.ok(rows["Signature"]);
  const text = JSON.stringify(LedgerChain.facts(block));
  assert.ok(block.plain, "the block has plain values kept beside it");
  assert.ok(!text.includes(block.plain.resultSalt), "the salt is not shown");
  const genesis = Object.fromEntries(LedgerChain.facts(blocks[0]));
  assert.match(genesis["Public key"], /^runtime, x = /);
});

test("changing one block of a copy breaks the chain at that block, and the ledger is untouched", async () => {
  const ledger = await ledgerWithChat();
  const blocks = ledger.blocks(2);
  const index = blocks.findIndex((block) => block.kind === "tool" && block.phase === "start");
  blocks[index].name = "changed-after-the-fact";
  const result = await LedgerVerifier.verify(blocks, {root: ledger.root(2)});
  assert.equal(result.ok, false);
  assert.equal(result.index, index);
  assert.equal((await ledger.verify(2)).ok, true);
});
