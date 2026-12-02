// Seam 1: what the page observed (consent, confirmation, site-action receipts) reaches
// the ledger from the real action registry, runtime-signed, and the chain still verifies.
import assert from "node:assert/strict";
import test from "node:test";
import { ActionRegistry } from "../../../sites/utility/runtime/actions.js";
import { TraceBus } from "../../../sites/utility/runtime/trace.js";
import { Ledger } from "../ledger.js";

const SCOPE = {base: "http://test.example", network: "test_network"};

/**
 * Make a registry with one action of each effect, and a ledger watching it.
 *
 * :return: {registry, ledger, ref}: ref(name) gives an action's reference.
 */
function setup() {
  const registry = new ActionRegistry();
  const object = (properties) => ({type: "object", properties, additionalProperties: false});
  registry.register(SCOPE, {name: "read_state", description: "Read", effect: "read", inputSchema: object({}), execute: async () => ({tariff: "standard"})});
  registry.register(SCOPE, {name: "compare", description: "Compare", effect: "write", inputSchema: object({id: {type: "string"}}), execute: async ({id}) => ({shown: id})});
  registry.register(SCOPE, {name: "switch", description: "Switch", effect: "irreversible", inputSchema: object({id: {type: "string"}}), execute: async ({id}) => ({switched: id})});
  registry.register(SCOPE, {name: "hang", description: "Never returns", effect: "irreversible", timeoutMs: 100, inputSchema: object({}), execute: () => new Promise(() => {})});
  const ledger = Ledger.attach(new TraceBus(), {origin: "test.example", network: "test_network", chatOf: () => 1});
  ledger.watchActions(registry);
  const ref = (name) => [...registry.entries.values()].find((entry) => entry.name === name).ref;
  return {registry, ledger, ref};
}

/**
 * Run one action the way the runner does: irreversible actions are confirmed, others are not.
 *
 * :param context: The result of setup().
 * :param name: The action name.
 * :param args: The arguments.
 * :param answer: What the visitor answers when asked: true, false, or an Error to throw.
 * :return: The receipts, or null when declined.
 */
async function run({registry, ref}, name, args, answer = true) {
  const plan = registry.prepare({kind: "action", action: ref(name), arguments: args});
  const confirm = plan[0].entry.effect === "irreversible"
    ? async () => {
      if (answer instanceof Error) {
        throw answer;
      }
      return answer;
    }
    : async () => true;
  return registry.execute(plan, confirm, `call-${name}`);
}

/**
 * The blocks after the genesis and signer blocks, as short texts.
 *
 * :param ledger: The ledger.
 * :return: Texts such as "action read_state start".
 */
function seen(ledger) {
  return ledger.blocks(1).filter((block) => !["genesis", "signer"].includes(block.kind)).map((block) => [block.kind, block.name, block.phase || block.decision].join(" "));
}

test("a site action gets a start block and an end block with the full receipt, signed by the runtime", async () => {
  const context = setup();
  await run(context, "compare", {id: "green-flex"});
  await context.ledger.settled();
  assert.deepEqual(context.ledger.errors, []);
  assert.deepEqual(seen(context.ledger), ["action compare start", "action compare end"]);
  const [start, end] = context.ledger.blocks(1).filter((block) => block.kind === "action");
  assert.equal(start.signer.agent, "runtime");
  assert.equal(end.signer.agent, "runtime");
  assert.equal(start.span, end.span);
  assert.deepEqual(start.plain.args, {id: "green-flex"});
  assert.equal(end.plain.result.status, "succeeded");
  assert.deepEqual(end.plain.result.result, {shown: "green-flex"});
  assert.match(end.resultDigest, /^[0-9a-f]{64}$/);
  assert.equal((await context.ledger.verify(1)).ok, true);
});

test("an approved irreversible action records the visitor's answer, then the action", async () => {
  const context = setup();
  await run(context, "switch", {id: "fixed-12"}, true);
  await context.ledger.settled();
  assert.deepEqual(seen(context.ledger), ["confirmation switch approved", "action switch start", "action switch end"]);
  assert.equal(context.ledger.blocks(1).find((block) => block.kind === "confirmation").signer.agent, "runtime");
  assert.equal((await context.ledger.verify(1)).ok, true);
});

test("a refused irreversible action records the refusal and no action", async () => {
  const context = setup();
  assert.equal(await run(context, "switch", {id: "fixed-12"}, false), null);
  await context.ledger.settled();
  assert.deepEqual(seen(context.ledger), ["confirmation switch refused"]);
  assert.equal((await context.ledger.verify(1)).ok, true);
});

test("a check that refuses before the dialog is recorded as a refusal with its reason", async () => {
  const context = setup();
  await assert.rejects(run(context, "switch", {id: "x"}, new Error("You are already on that tariff.")));
  await context.ledger.settled();
  const refusal = context.ledger.blocks(1).find((block) => block.kind === "confirmation");
  assert.equal(refusal.decision, "refused");
  assert.equal(refusal.reason, "You are already on that tariff.");
  assert.deepEqual(seen(context.ledger), ["confirmation switch refused"]);
});

test("an action whose outcome is unknown keeps an open start block", async () => {
  const context = setup();
  const receipts = await run(context, "hang", {}, true);
  assert.equal(receipts[0].status, "unknown");
  await context.ledger.settled();
  assert.deepEqual(seen(context.ledger), ["confirmation hang approved", "action hang start"]);
  assert.equal((await context.ledger.verify(1)).ok, true);
});

test("each consent outcome is one runtime-signed block that names the partner and the decision", async () => {
  const {ledger} = setup();
  for (const [decision, automatic] of [["allow", false], ["always", false], ["allow", true], ["decline", false]]) {
    ledger.observe("consent", {name: "http://localhost:8081", decision, automatic, consentFor: "network"}, {args: {peerOrigin: "http://localhost:8081", requestText: "Price a heat pump"}});
  }
  await ledger.settled();
  const blocks = ledger.blocks(1).filter((block) => block.kind === "consent");
  assert.deepEqual(blocks.map((block) => [block.decision, block.automatic]), [["allow", false], ["always", false], ["allow", true], ["decline", false]]);
  for (const block of blocks) {
    assert.equal(block.name, "http://localhost:8081");
    assert.equal(block.signer.agent, "runtime");
  }
  assert.equal((await ledger.verify(1)).ok, true);
});
