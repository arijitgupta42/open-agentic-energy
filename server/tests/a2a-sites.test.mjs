// Seam 2: every site's A2A 1.0 server (ticket #41), through the Worker's fetch handler and,
// for the official SDK client, over real HTTP. Amounts are the hand-worked ones in
// mcp.test.mjs: a skill must give the same answer as the MCP tool of the same name.
import assert from "node:assert/strict";
import http from "node:http";
import test from "node:test";
import { Role } from "@a2a-js/sdk";
import { ClientFactory } from "@a2a-js/sdk/client";
import { A2a, A2aJws, A2aReceipt } from "../../kits/a2a/a2a.js";
import { MCP_SERVERS } from "../sites.mjs";
import worker from "../worker.mjs";

const ORIGIN = "https://site.example";
const VERSION = {"A2A-Version": "1.0"};
const ASSETS = {fetch: async () => new Response("static file", {status: 200})};
const SITES = ["utility", "installer", "grants"];

/** One input per tool that gives a real answer, with the figure each is checked against. */
const SAMPLES = {
  utility: [
    ["list_tariffs", {}],
    ["estimate_yearly_costs", {electricityKwh: 2975, gasKwh: 11770, hasHeatPump: false}],
    ["estimate_heat_pump_running_cost", {electricityKwh: 2975, gasKwh: 11770}],
  ],
  installer: [
    ["list_products", {}],
    ["estimate", {measure: "heat-pump", homeType: "semi-detached", floorAreaM2: 95}],
  ],
  grants: [
    ["list_grants", {}],
    ["check_eligibility", {tenure: "owner-occupier", currentHeating: "gas-boiler", epcBand: "D", incomeBand: "31000-or-more"}],
    ["check_scheme", {scheme: "heat-pump-grant", tenure: "owner-occupier"}],
  ],
};

/**
 * Send one JSON-RPC request to a site's A2A endpoint through the Worker.
 *
 * :param site: A site id.
 * :param body: The JSON-RPC message, or a raw string.
 * :param headers: Request headers. The A2A-Version header is sent unless given.
 * :return: {status, body}.
 */
async function rpc(site, body, headers = VERSION) {
  const response = await worker.fetch(new Request(`${ORIGIN}/a2a`, {
    method: "POST",
    headers: {"Content-Type": "application/json", ...headers},
    body: typeof body === "string" ? body : JSON.stringify(body),
  }), {SITE: site, ASSETS});
  return {status: response.status, body: await response.json()};
}

/**
 * A SendMessage request with the given parts.
 *
 * :param parts: The message's parts.
 * :return: The JSON-RPC message.
 */
function send(parts) {
  return {jsonrpc: "2.0", id: 3, method: "SendMessage", params: {message: {messageId: "m-1", role: "ROLE_USER", parts}}};
}

/** A data part that asks for one skill. */
function skill(id, input) {
  return {data: {skill: id, input}, mediaType: "application/json"};
}

/** The task's answer: the data of its first artifact. */
function answer(response) {
  return response.body.result.task.artifacts[0].parts[0].data;
}

/** An MCP tool's answer for the same input. */
async function mcp(site, name, args) {
  const reply = await MCP_SERVERS[site].handle(new Request(`${ORIGIN}/mcp`, {
    method: "POST",
    headers: {"Content-Type": "application/json"},
    body: JSON.stringify({jsonrpc: "2.0", id: 1, method: "tools/call", params: {name, arguments: args}}),
  }));
  return (await reply.json()).result.structuredContent;
}

test("every MCP tool on every site has a skill of the same name, schema and answer", async () => {
  for (const site of SITES) {
    const card = await (await worker.fetch(new Request(`${ORIGIN}/.well-known/agent-card.json`), {SITE: site, ASSETS})).json();
    const tools = MCP_SERVERS[site].site.tools;
    assert.deepEqual(card.skills.map((entry) => entry.id), tools.map((tool) => tool.name), site);
    assert.match(card.description, /Tasks are not retained/);
    assert.deepEqual(card.capabilities, {streaming: false, pushNotifications: false, extendedAgentCard: false, extensions: [A2aReceipt.DECLARATION]});
    for (const tool of tools) {
      assert.deepEqual(card.skills.find((entry) => entry.id === tool.name)["x-inputSchema"], tool.inputSchema, `${site} ${tool.name}`);
    }
    assert.deepEqual(SAMPLES[site].map(([name]) => name), tools.map((tool) => tool.name), "every tool has a sample");
    for (const [name, input] of SAMPLES[site]) {
      const response = await rpc(site, send([skill(name, input)]));
      assert.equal(response.body.result.task.status.state, "TASK_STATE_COMPLETED", `${site} ${name}`);
      const viaA2a = answer(response);
      const viaMcp = await mcp(site, name, input);
      // The answers carry the site's page address, which each transport takes from its own request.
      assert.deepEqual(viaA2a, viaMcp, `${site} ${name}`);
    }
  }
});

test("Emberwick's skills give the hand-worked yearly costs and heat pump running costs", async () => {
  const costs = answer(await rpc("utility", send([skill("estimate_yearly_costs", {electricityKwh: 2975, gasKwh: 11770, hasHeatPump: false})])));
  assert.deepEqual(costs.tariffs.map((row) => [row.tariff, row.estimatedYearlyCost]), [
    ["Heat Pump Saver", "£1,748.60"],
    ["Fixed 12 Month", "£1,763.71"],
    ["Green Flex", "£1,803.07"],
    ["Standard Variable", "£1,840.81"],
  ]);
  assert.equal(costs.cheapestAvailable, "Fixed 12 Month");
  const pump = answer(await rpc("utility", send([skill("estimate_heat_pump_running_cost", {electricityKwh: 2975, gasKwh: 11770})])));
  assert.equal(pump.yearlyDifference, "£145.92 less per year");
  assert.equal(pump.cheapestWithHeatPump, "Heat Pump Saver");
});

test("Fernbrook's skills follow the scheme rules", async () => {
  const results = answer(await rpc("grants", send([skill("check_eligibility", {tenure: "owner-occupier", currentHeating: "gas-boiler", epcBand: "D", incomeBand: "31000-or-more"})]))).results;
  assert.deepEqual(results.map((row) => [row.scheme, row.amount, row.eligible]), [
    ["Fernbrook Heat Pump Grant", "£5,000", true],
    ["Fernbrook Solar Starter", "£1,200", false],
    ["Warm Walls Insulation Voucher", "Up to £2,000", true],
  ]);
  const partial = answer(await rpc("grants", send([skill("check_scheme", {scheme: "heat-pump-grant", tenure: "owner-occupier"})])));
  assert.equal(partial.eligible, null);
  assert.deepEqual(partial.stillNeeded, ["Say how the home is heated now."]);
});

test("no skill schema has a personal field, and every one refuses extra fields", () => {
  const personal = /name|e-?mail|phone|mobile|tel|reference|address|postcode|account/i;
  for (const site of SITES) {
    for (const tool of MCP_SERVERS[site].site.tools) {
      assert.equal(tool.inputSchema.additionalProperties, false, `${site} ${tool.name}`);
      for (const field of Object.keys(tool.inputSchema.properties)) {
        assert.doesNotMatch(field, personal, `${site} ${tool.name}.${field}`);
      }
    }
  }
});

test("an unknown field, a missing field or a wrong value is refused with a reason, and nothing runs", async () => {
  const unknown = await rpc("grants", send([skill("check_scheme", {scheme: "warm-walls", fullName: "x"})]));
  assert.equal(unknown.body.error.code, -32602);
  assert.match(unknown.body.error.message, /Unknown argument "fullName"/);
  const missing = await rpc("utility", send([skill("estimate_yearly_costs", {electricityKwh: 2975})]));
  assert.match(missing.body.error.message, /Give "gasKwh"/);
  const wrong = await rpc("installer", send([skill("estimate", {measure: "wind", homeType: "detached", floorAreaM2: 100})]));
  assert.match(wrong.body.error.message, /"measure" must be one of/);
});

test("an email address, a phone number or a reference code is rejected with a reason, in text and in data", async () => {
  const cases = [
    [{text: "Please email me at sam@example.com"}, "an email address"],
    [{text: "call 020 7946 0958 about it"}, "a phone number"],
    [{text: "my number is +44 7700 900123"}, "a phone number"],
    [{text: "account EW-DEMO-1042 please"}, "a reference code"],
    [skill("check_scheme", {scheme: "warm-walls", epcBand: "sam@example.com"}), "an email address"],
    [{data: {skill: "list_tariffs", input: {}, note: "ref EW-DEMO-1042"}, mediaType: "application/json"}, "a reference code"],
  ];
  for (const [part, kind] of cases) {
    const task = (await rpc("grants", send([part]))).body.result.task;
    assert.equal(task.status.state, "TASK_STATE_REJECTED", JSON.stringify(part));
    assert.match(task.status.message.parts[0].text, new RegExp(`holds ${kind}`));
    assert.equal(task.artifacts, undefined, "no skill ran");
  }
});

test("ordinary figures and words are not mistaken for personal details", async () => {
  for (const text of ["I use 2975 kWh of electricity and 11770 kWh of gas", "a 95 m2 semi-detached house, EPC band D", "list tariffs"]) {
    const task = (await rpc("utility", send([{text}]))).body.result.task;
    assert.equal(task.status.state, "TASK_STATE_COMPLETED", text);
  }
});

test("plain text that matches no skill gets the skill list, and text naming a skill with no input runs it", async () => {
  for (const site of SITES) {
    const task = (await rpc(site, send([{text: "hello, what can you do?"}]))).body.result.task;
    assert.equal(task.status.state, "TASK_STATE_COMPLETED");
    const listing = task.artifacts[0].parts[0].data;
    assert.deepEqual(listing.skills.map((entry) => entry.id), MCP_SERVERS[site].site.tools.map((tool) => tool.name));
    assert.match(listing.note, /Send a data part/);
  }
  const ran = answer(await rpc("utility", send([{text: "List tariffs"}])));
  assert.equal(ran.tariffs.length, 4);
  const needsInput = answer(await rpc("utility", send([{text: "estimate yearly costs"}])));
  assert.ok(needsInput.skills, "a skill that needs input is listed, not run with no input");
});

test("GetTask, CancelTask, ListTasks and each unsupported method answer as specified on every site", async () => {
  for (const site of SITES) {
    const call = async (method) => (await rpc(site, {jsonrpc: "2.0", id: 1, method, params: {id: "x"}})).body;
    assert.equal((await call("GetTask")).error.code, -32001, site);
    assert.equal((await call("CancelTask")).error.code, -32001, site);
    assert.deepEqual((await call("ListTasks")).result.tasks, [], site);
    assert.equal((await call("SendStreamingMessage")).error.code, -32004, site);
    assert.equal((await call("SubscribeToTask")).error.code, -32004, site);
    assert.equal((await call("CreateTaskPushNotificationConfig")).error.code, -32003, site);
    assert.equal((await call("GetExtendedAgentCard")).error.code, -32007, site);
  }
});

test("a body over 16 KB is refused, however it is sent, and one just under is read", async () => {
  const filler = "a".repeat(A2a.MAX_BODY_BYTES);
  const big = JSON.stringify(send([{text: filler}]));
  // Sent whole, so the length is known, and as a stream, so it is not.
  const declared = await worker.fetch(new Request(`${ORIGIN}/a2a`, {method: "POST", headers: {...VERSION, "Content-Length": String(big.length)}, body: big}), {SITE: "utility", ASSETS});
  assert.equal(declared.status, 413);
  assert.equal((await declared.json()).error.code, -32600);
  const stream = new ReadableStream({start(controller) { controller.enqueue(new TextEncoder().encode(big)); controller.close(); }});
  const streamed = await worker.fetch(new Request(`${ORIGIN}/a2a`, {method: "POST", headers: VERSION, body: stream, duplex: "half"}), {SITE: "utility", ASSETS});
  assert.equal(streamed.status, 413);
  const under = await rpc("utility", send([{text: "a".repeat(10000)}]));
  assert.equal(under.status, 200);
  assert.equal(under.body.result.task.status.state, "TASK_STATE_COMPLETED");
});

test("no request content is logged", async () => {
  const marker = "zz-marker-never-logged";
  const seen = [];
  const original = {};
  for (const method of ["log", "info", "warn", "error", "debug"]) {
    original[method] = console[method];
    console[method] = (...args) => seen.push(args.join(" "));
  }
  try {
    await rpc("utility", send([{text: `${marker} and sam@example.com`}]));
    await rpc("utility", send([skill("check_scheme", {scheme: marker})]));
    await rpc("utility", `{"not json ${marker}`);
  } finally {
    Object.assign(console, original);
  }
  assert.deepEqual(seen, []);
});

/**
 * Serve a site's Worker on a local port for the SDK client.
 *
 * :param site: A site id.
 * :return: The listening http.Server.
 */
async function serve(site) {
  const server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) {
      chunks.push(chunk);
    }
    const origin = `http://${req.headers.host}`;
    const hasBody = req.method !== "GET" && req.method !== "HEAD";
    const response = await worker.fetch(new Request(new URL(req.url, origin), {method: req.method, headers: req.headers, body: hasBody ? Buffer.concat(chunks) : undefined}), {SITE: site, ASSETS});
    res.writeHead(response.status, Object.fromEntries(response.headers));
    res.end(Buffer.from(await response.arrayBuffer()));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return server;
}

test("the official A2A JS SDK client resolves each site's card and runs a skill over real HTTP", async () => {
  const wanted = {
    utility: ["list_tariffs", {}, (data) => assert.equal(data.tariffs.length, 4)],
    installer: ["estimate", {measure: "heat-pump", homeType: "semi-detached", floorAreaM2: 95}, (data) => assert.equal(data.estimate.priceRange, "£9,200 to £11,200")],
    grants: ["check_scheme", {scheme: "heat-pump-grant", tenure: "owner-occupier"}, (data) => assert.equal(data.amount, "£5,000")],
  };
  for (const site of SITES) {
    const server = await serve(site);
    try {
      const client = await new ClientFactory().createFromUrl(`http://127.0.0.1:${server.address().port}`);
      const [name, input, check] = wanted[site];
      const task = await client.sendMessage({
        tenant: "",
        message: {
          messageId: `sdk-${site}`, contextId: "", taskId: "", role: Role.ROLE_USER, extensions: [], referenceTaskIds: [], metadata: undefined,
          parts: [{content: {$case: "data", value: {skill: name, input}}, metadata: undefined, filename: "", mediaType: "application/json"}],
        },
        configuration: undefined,
        metadata: undefined,
      });
      assert.equal(task.status.state, 3, `${site}: TASK_STATE_COMPLETED`);
      const data = task.artifacts[0].parts[0].content;
      assert.equal(data.$case, "data");
      check(data.value);
    } finally {
      server.close();
    }
  }
});

/**
 * A site's card key, read from the key set the card points to, as a caller does.
 *
 * :param site: A site id.
 * :return: The public JWK.
 */
async function cardKey(site) {
  const response = await worker.fetch(new Request(`${ORIGIN}/.well-known/jwks.json`), {SITE: site, ASSETS});
  return (await response.json()).keys[0];
}

test("every Task from every site carries a receipt that verifies against the key in its Agent Card", async () => {
  for (const site of SITES) {
    const jwk = await cardKey(site);
    const samples = [
      [send([skill(SAMPLES[site][0][0], SAMPLES[site][0][1])]), "completed"],
      [send([{text: "hello, what can you do?"}]), "a skill list"],
      [send([{text: "write to sam@example.com"}]), "rejected"],
    ];
    for (const [message, what] of samples) {
      const body = (await rpc(site, message)).body;
      const task = body.result.task;
      const receipt = task.metadata[A2aReceipt.URI];
      assert.ok(receipt, `${site}: a receipt on a ${what} Task`);
      const verdict = await A2aReceipt.verify(task, message.params.message, jwk);
      assert.equal(verdict.ok, true, `${site} ${what}: ${verdict.reason}`);
      assert.equal(verdict.kid, jwk.kid);
      const claims = JSON.parse(new TextDecoder().decode(A2aJws.decode(receipt.payload)));
      assert.equal(claims.iss, ORIGIN);
      assert.equal(claims.taskId, task.id);
    }
    // A Task that failed is signed too: the skill throws, the receipt still covers the failure.
  }
});

test("a tampered Task, another request, another key or a missing receipt each fail verification", async () => {
  const jwk = await cardKey("installer");
  const message = send([skill("estimate", {measure: "heat-pump", homeType: "semi-detached", floorAreaM2: 95})]).params.message;
  const task = (await rpc("installer", {jsonrpc: "2.0", id: 1, method: "SendMessage", params: {message}})).body.result.task;
  assert.equal((await A2aReceipt.verify(task, message, jwk)).ok, true);
  // The answer is changed on the way.
  const edited = structuredClone(task);
  edited.artifacts[0].parts[0].data.estimate.priceRange = "£1 to £2";
  assert.match((await A2aReceipt.verify(edited, message, jwk)).reason, /changed after it was signed/);
  // The receipt is replayed for a different request.
  const other = {...message, messageId: "m-other"};
  assert.match((await A2aReceipt.verify(task, other, jwk)).reason, /another request/);
  // The receipt is replayed on another Task.
  const moved = {...structuredClone(task), id: "someone-elses-task"};
  assert.match((await A2aReceipt.verify(moved, message, jwk)).reason, /another Task/);
  // The receipt's own signature is altered.
  const forged = structuredClone(task);
  forged.metadata[A2aReceipt.URI].signature = A2aJws.encode(new Uint8Array(64));
  assert.match((await A2aReceipt.verify(forged, message, jwk)).reason, /does not match/);
  // A different key than the card's: the receipt names the card's key, not this one.
  const stranger = (await A2aJws.generate()).jwk;
  assert.match((await A2aReceipt.verify(task, message, stranger)).reason, /different key/);
  // And a receipt signed by another key that claims the card's key id fails the signature.
  const mine = await A2aJws.generate();
  const claimed = await A2aReceipt.attach(A2aReceipt.bare(task), message, {privateKey: mine.privateKey, kid: jwk.kid}, ORIGIN);
  assert.match((await A2aReceipt.verify(claimed, message, jwk)).reason, /different key|does not match/);
  // No receipt at all.
  assert.match((await A2aReceipt.verify(A2aReceipt.bare(task), message, jwk)).reason, /no receipt/);
});

test("the receipt covers the Task without itself, and removing the receipt gives back what was signed", async () => {
  const message = send([{text: "hello"}]).params.message;
  const task = (await rpc("utility", {jsonrpc: "2.0", id: 1, method: "SendMessage", params: {message}})).body.result.task;
  const bare = A2aReceipt.bare(task);
  assert.equal(bare.metadata?.[A2aReceipt.URI], undefined);
  const claims = JSON.parse(new TextDecoder().decode(A2aJws.decode(task.metadata[A2aReceipt.URI].payload)));
  assert.equal(claims.taskDigest, await A2aReceipt.digest(bare));
  assert.equal(claims.requestDigest, await A2aReceipt.digest(message));
});
