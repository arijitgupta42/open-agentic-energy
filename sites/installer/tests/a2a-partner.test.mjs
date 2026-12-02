// Heatwright asks Emberwick over A2A (ticket #44), through the runtime's own tool dispatch:
// a scripted model calls website_ask_partner_a2a as heat_pump_engineer, the real action and
// A2aPartner run, and the page's fetch is wired in process to Emberwick's own Worker handler
// (server/worker.mjs). No LLM, no network. Fernbrook stays on the specification's path.
// Amounts are hand-worked, as in server/tests/mcp.test.mjs: 2,975 kWh of electricity and
// 11,770 kWh of gas, a heat pump on Heat Pump Saver, "£145.92 less per year".
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import worker from "../../../server/worker.mjs";
import { ActionRegistry } from "../runtime/actions.js";
import { AgentNetwork } from "../runtime/kernel.js";
import { runAgent } from "../runtime/runner.js";
import { TraceBus } from "../runtime/trace.js";
import { ScriptedModel } from "./scripted_model.mjs";
import { StubDocument } from "./stub_document.mjs";
import { StubOption } from "./stub_option.mjs";

const BASE = "http://localhost:8081";
globalThis.document = StubDocument.fromHtml(await readFile(new URL("../index.html", import.meta.url), "utf8"), `${BASE}/`);
globalThis.Option = StubOption;
const { registerActions } = await import("../site-actions.js");
const { A2aPartner } = await import("../kits/a2a/a2a-partner.js");
const { Ledger, LedgerVerifier } = await import("../kits/ledger/ledger.js");

const NETWORK = "heatwright_installers";
const ASSETS = {fetch: async () => new Response("static file", {status: 200})};
const USAGE = JSON.stringify({electricityKwh: 2975, gasKwh: 11770});

/** A same-site file, as the page reads it. */
async function read(name) {
  return JSON.parse(await readFile(new URL(`../${name}`, import.meta.url), "utf8"));
}

/** Wire A2aPartner to a fresh page whose fetch reaches Emberwick's Worker in process. */
function wire(options = {}) {
  const wired = {requests: [], consents: [], trace: new TraceBus()};
  wired.ledger = new Ledger({origin: new URL(BASE).host, network: NETWORK, chatOf: () => 1});
  A2aPartner.configure({
    read: options.reader || read,
    fetch: async (url, init = {}) => {
      wired.requests.push({url: String(url), method: init.method || "GET", credentials: init.credentials});
      return worker.fetch(new Request(url, init), {SITE: "utility", ASSETS});
    },
    requestConsent: async (info) => {
      wired.consents.push(info);
      return options.decision ?? "allow";
    },
    turn: () => "turn-1",
    note: (fields) => wired.trace.note("a2a", fields),
    record: (call) => wired.ledger.observeA2a(call),
  });
  return wired;
}

/** Run the heat pump engineer with a scripted model that calls the action once. */
async function ask(args, tools = true) {
  const registry = new ActionRegistry();
  await registerActions({register: registry.register.bind(registry, {base: BASE, network: NETWORK})});
  const config = await read(`${NETWORK}.network.json`);
  const model = new ScriptedModel([{tool: "website_ask_partner_a2a", arguments: args}, {text: "Done."}]);
  const network = new AgentNetwork(config, NETWORK);
  const ctx = {
    network, manifest: await read("agent-manifest.json"), actions: tools ? registry : undefined, baseOrigin: BASE, displayOrigin: new URL(BASE).host,
    trace: new TraceBus(), isTop: true, frontMan: network.findFrontMan(), history: [], llm: model,
    confirmWebsiteActions: async () => true, resolveMcp: async () => ({listTools: async () => []}),
  };
  await runAgent(ctx, "heat_pump_engineer", "Running cost for 2,975 kWh electricity and 11,770 kWh gas.", null, []);
  return model;
}

test("Heatwright's engineer asks Emberwick over A2A after one consent card, and the ledger holds the receipt", async () => {
  const wired = wire();
  const entry = (await read("links.json")).a2a[NETWORK].emberwick_energy;
  const model = await ask({partner: "emberwick_energy", skill: "estimate_heat_pump_running_cost", data: USAGE});
  const result = model.toolResults(1)[0].result;
  assert.equal(result.ok, true);
  assert.equal(result.protocol, "A2A 1.0");
  assert.equal(result.answer.cheapestWithHeatPump, "Heat Pump Saver");
  assert.equal(result.answer.yearlyDifference, "£145.92 less per year");
  assert.equal(result.receipt.verified, true);
  assert.equal(wired.consents.length, 1);
  assert.equal(wired.consents[0].peerOrigin, new URL(entry.url).host);
  assert.equal(wired.consents[0].peerLabel, "Emberwick Energy");
  assert.deepEqual(wired.requests.map((request) => `${request.method} ${new URL(request.url).pathname}`), ["GET /.well-known/agent-card.json", "GET /.well-known/jwks.json", "POST /a2a"]);
  assert.ok(wired.requests.every((request) => request.credentials === "omit"));
  await wired.ledger.settled();
  const block = wired.ledger.blocks(1).find((candidate) => candidate.kind === "a2a");
  assert.equal(block.verification.receipt.ok, true);
  const checked = await LedgerVerifier.verifyExport(wired.ledger.export(1, {contents: true}));
  assert.deepEqual(checked.receipts, {ok: true, calls: 1, rechecked: 1, failedAsRecorded: 0});
});

test("a partner outside the allowed peers or not in links.json, and personal details, are refused before any contact; a decline sends nothing", async () => {
  for (const [args, reader, expected] of [
    [{partner: "someone_else", skill: "list_tariffs", data: "{}"}, undefined, /not a partner this site asks over A2A/],
    [{partner: "emberwick_energy", skill: "estimate_heat_pump_running_cost", data: JSON.stringify({electricityKwh: 1, note: "a@b.example"})}, undefined, /email address/],
    [{partner: "emberwick_energy", skill: "list_tariffs", data: "{}"}, async (name) => {
      const manifest = await read("agent-manifest.json");
      return name === "agent-manifest.json" ? {...manifest, allowed_peers: []} : read(name);
    }, /not in this site's allowed peers/],
  ]) {
    const wired = wire({reader});
    const result = await A2aPartner.ask(args);
    assert.equal(result.ok, false);
    assert.match(result.reason, expected);
    assert.equal(wired.requests.length + wired.consents.length, 0, "no contact and no card");
  }
  const declined = wire({decision: "decline"});
  const result = await A2aPartner.ask({partner: "emberwick_energy", skill: "list_tariffs", data: "{}"});
  assert.equal(result.declined, true);
  assert.equal(declined.requests.length, 0);
});

test("Fernbrook is still loaded and run, and Emberwick is no longer a network Heatwright loads", async () => {
  const config = await read(`${NETWORK}.network.json`);
  const front = config.tools.find((tool) => tool.name === "heatwright_assistant");
  assert.ok(front.tools.some((ref) => /\/fernbrook_grants$/.test(ref)), "Fernbrook stays on the specification's path");
  assert.ok(!config.tools.some((tool) => (tool.tools || []).some((ref) => typeof ref === "string" && /\/emberwick_energy$/.test(ref))), "Emberwick is asked by the action");
  const manifest = await read("agent-manifest.json");
  assert.ok(manifest.agentTools === undefined && manifest.actions.agentTools.includes("ask_partner_a2a"));
  const links = (await read("links.json")).a2a[NETWORK];
  assert.ok(manifest.allowed_peers.includes(new URL(links.emberwick_energy.url).origin));
});

test("inside another site's tab Heatwright's network has no website_* tools, is not offered the call and says it cannot make it", async () => {
  wire();
  const model = await ask({partner: "emberwick_energy", skill: "list_tariffs", data: "{}"}, false).catch((error) => error);
  // With no actions registered the model is not offered the A2A tool, so the scripted call fails.
  assert.ok(model instanceof Error || !model.toolNames(0).includes("website_ask_partner_a2a"));
  const config = await read(`${NETWORK}.network.json`);
  const engineer = config.tools.find((tool) => tool.name === "heat_pump_engineer");
  assert.match(engineer.instructions, /With no website_\* tools you cannot ask Emberwick: say so, never claim you did\./);
  assert.ok(engineer.instructions.length < 5000);
});
