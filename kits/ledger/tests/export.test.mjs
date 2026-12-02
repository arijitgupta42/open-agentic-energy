// Seam 1: a real turn's ledger, exported and checked by the page's verifier module and by
// the command-line verifier, which import the same file.
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { ActionRegistry } from "../../../sites/utility/runtime/actions.js";
import { AgentNetwork } from "../../../sites/utility/runtime/kernel.js";
import { runAgent } from "../../../sites/utility/runtime/runner.js";
import { TraceBus } from "../../../sites/utility/runtime/trace.js";
import { ScriptedModel } from "../../../sites/utility/tests/scripted_model.mjs";
import { VerifyLedger } from "../../../scripts/verify-ledger.mjs";
import { Ledger, LedgerVerifier } from "../ledger.js";

const NETWORK = {
  metadata: {description: "Test network"},
  tools: [
    {name: "front", function: {description: "Front agent"}, instructions: "Delegate to helper.", tools: ["helper"]},
    {name: "helper", function: {description: "Helper agent", parameters: {type: "object", properties: {request: {type: "string"}}, required: ["request"]}}, instructions: "Answer briefly."},
  ],
};
const PRIVATE = "my account number is 12345678";

/**
 * Run one delegating turn whose request holds a private detail.
 *
 * :return: The settled ledger, chat 3.
 */
async function turn() {
  const trace = new TraceBus();
  const ledger = Ledger.attach(trace, {origin: "test.example", network: "test_network", chatOf: () => 3});
  const network = new AgentNetwork(NETWORK, "test_network");
  const ctx = {
    network, manifest: {}, actions: new ActionRegistry(), baseOrigin: "http://test.example", displayOrigin: "test.example",
    trace, isTop: true, frontMan: network.findFrontMan(), history: [], llm: new ScriptedModel([{tool: "helper", arguments: {request: PRIVATE}}, {text: "Done."}, {text: "Done."}]),
    resolveMcp: async () => ({listTools: async () => []}),
  };
  await runAgent(ctx, ctx.frontMan, "Ask.", null, []);
  await ledger.settled();
  return ledger;
}

/**
 * Write an export to a temporary file and check it with the command-line verifier.
 *
 * :param document: The export, possibly edited.
 * :return: {code, message}.
 */
async function cli(document) {
  const folder = await mkdtemp(path.join(tmpdir(), "ledger-"));
  try {
    const file = path.join(folder, "ledger.json");
    await writeFile(file, JSON.stringify(document));
    return await VerifyLedger.check(file);
  } finally {
    await rm(folder, {recursive: true, force: true});
  }
}

test("a default export holds no plain value, yet still verifies", async () => {
  const ledger = await turn();
  const exported = ledger.export(3);
  assert.equal(exported.includesContents, false);
  assert.ok(exported.blocks.every((block) => block.plain === undefined));
  assert.ok(!JSON.stringify(exported).includes(PRIVATE), "The private detail is not in the file.");
  const outcome = await LedgerVerifier.verifyExport(exported);
  assert.equal(outcome.ok, true);
  assert.equal(outcome.contents, false);
  assert.equal(outcome.count, exported.blocks.length);
});

test("an export with contents holds the plain values, each matching its digest", async () => {
  const ledger = await turn();
  const exported = ledger.export(3, {contents: true});
  assert.ok(JSON.stringify(exported).includes(PRIVATE));
  const outcome = await LedgerVerifier.verifyExport(exported);
  assert.equal(outcome.ok, true);
  assert.equal(outcome.contents, true);
  assert.equal(await LedgerVerifier.verifyContents(exported.blocks), null);
});

test("a plain value changed in an export with contents fails with the block named", async () => {
  const ledger = await turn();
  const exported = ledger.export(3, {contents: true});
  const index = exported.blocks.findIndex((block) => block.plain?.args?.request === PRIVATE);
  exported.blocks[index].plain.args.request = "my account number is 99999999";
  const outcome = await LedgerVerifier.verifyExport(exported);
  assert.equal(outcome.ok, false);
  assert.equal(outcome.index, index);
  assert.match(outcome.reason, /plain args does not match the digest/);
});

test("an export that says digests only but carries plain values is refused", async () => {
  const ledger = await turn();
  const exported = ledger.export(3, {contents: true});
  exported.includesContents = false;
  const outcome = await LedgerVerifier.verifyExport(exported);
  assert.equal(outcome.ok, false);
  assert.match(outcome.reason, /digests only/);
});

test("the command-line verifier passes an untouched export and fails an edited one with the page's reason", async () => {
  const ledger = await turn();
  const exported = ledger.export(3);
  const passed = await cli(exported);
  assert.equal(passed.code, 0);
  assert.match(passed.message, /^Verified: \d+ blocks/);

  const edited = structuredClone(exported);
  const index = edited.blocks.findIndex((block) => block.kind === "tool" && block.phase === "end");
  edited.blocks[index].durationMs = 123456;
  const failed = await cli(edited);
  const page = await LedgerVerifier.verifyExport(edited);
  assert.equal(failed.code, 1);
  assert.equal(failed.message, `Block ${page.index} failed: ${page.reason}`);
  assert.equal(page.index, index);

  const truncated = structuredClone(exported);
  truncated.blocks.pop();
  const cut = await cli(truncated);
  assert.equal(cut.code, 1);
  assert.match(cut.message, /Merkle root does not match/);
});

test("the command-line verifier reports a file that is not a ledger", async () => {
  const folder = await mkdtemp(path.join(tmpdir(), "ledger-"));
  try {
    const file = path.join(folder, "bad.json");
    await writeFile(file, "not json");
    assert.equal((await VerifyLedger.check(file)).code, 2);
    await writeFile(file, JSON.stringify({hello: "world"}));
    const outcome = await VerifyLedger.check(file);
    assert.equal(outcome.code, 1);
    assert.match(outcome.message, /not a ledger export/);
    assert.equal((await readFile(file, "utf8")).length > 0, true);
  } finally {
    await rm(folder, {recursive: true, force: true});
  }
});

test("the page and the command line import one verifier module", async () => {
  const cliSource = await readFile(new URL("../../../scripts/verify-ledger.mjs", import.meta.url), "utf8");
  const pageSource = await readFile(new URL("../ledger.js", import.meta.url), "utf8");
  assert.match(cliSource, /from "\.\.\/kits\/ledger\/ledger-verify\.js"/);
  assert.match(pageSource, /from "\.\/ledger-verify\.js"/);
});
