// Seam 2: Heatwright's A2A 1.0 server, through the Worker's fetch handler and over real
// HTTP with the official A2A JS SDK client (a dev dependency only). Amounts are worked out
// by hand, as in mcp.test.mjs: a 95 m2 semi-detached house needs 95 x 70 W = 6,650 W, so
// the smallest pump of at least that output is the 8 kW one, at £9,200 to £11,200.
import assert from "node:assert/strict";
import http from "node:http";
import test from "node:test";
import { Role } from "@a2a-js/sdk";
import { ClientFactory } from "@a2a-js/sdk/client";
import { A2aJws, A2aReceipt } from "../../kits/a2a/a2a.js";
import { MCP_SERVERS } from "../sites.mjs";
import worker from "../worker.mjs";

const ORIGIN = "https://heatwright.example";
const ENV = {SITE: "installer", ASSETS: {fetch: async () => new Response("static file", {status: 200})}};
const VERSION = {"A2A-Version": "1.0"};

/**
 * Send one JSON-RPC request to the endpoint through the Worker.
 *
 * :param body: The JSON-RPC message, or a raw string.
 * :param headers: Request headers. The A2A-Version header is sent unless given.
 * :return: {status, headers, body}.
 */
async function rpc(body, headers = VERSION) {
  const response = await worker.fetch(new Request(`${ORIGIN}/a2a`, {
    method: "POST",
    headers: {"Content-Type": "application/json", ...headers},
    body: typeof body === "string" ? body : JSON.stringify(body),
  }), ENV);
  return {status: response.status, headers: response.headers, body: await response.json()};
}

/**
 * A SendMessage request for one skill.
 *
 * :param skill: The skill id.
 * :param input: The skill's input.
 * :return: The JSON-RPC message.
 */
function sendMessage(skill, input) {
  return {
    jsonrpc: "2.0",
    id: 7,
    method: "SendMessage",
    params: {message: {messageId: "m-1", role: "ROLE_USER", parts: [{data: {skill, input}, mediaType: "application/json"}]}},
  };
}

test("the Agent Card is A2A 1.0, signed with ES256, and the signature verifies against the published key", async () => {
  const response = await worker.fetch(new Request(`${ORIGIN}/.well-known/agent-card.json`), ENV);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("Access-Control-Allow-Origin"), "*");
  const card = await response.json();
  assert.equal(card.name, "Heatwright Home Energy");
  assert.deepEqual(card.supportedInterfaces[0], {url: `${ORIGIN}/a2a`, protocolBinding: "JSONRPC", protocolVersion: "1.0"});
  assert.deepEqual(card.capabilities, {streaming: false, pushNotifications: false, extendedAgentCard: false, extensions: [{uri: A2aReceipt.URI, description: A2aReceipt.DECLARATION.description, required: false}]});
  assert.deepEqual(card.skills.map((skill) => skill.id), ["list_products", "estimate"]);
  assert.match(card.description, /Tasks are not retained/);
  const header = JSON.parse(new TextDecoder().decode(A2aJws.decode(card.signatures[0].protected)));
  assert.equal(header.alg, "ES256");
  assert.equal(header.typ, "JOSE");
  assert.match(header.kid, /^[A-Za-z0-9_-]{43}$/);
  assert.equal(header.jku, `${ORIGIN}/.well-known/jwks.json`);
  const jwks = await (await worker.fetch(new Request(header.jku), ENV)).json();
  assert.equal(jwks.keys[0].kid, header.kid);
  assert.deepEqual(await A2aJws.verifyCard(card, jwks.keys[0]), {ok: true, kid: header.kid});
  // Any change to the card breaks the signature.
  const forged = {...card, name: "Someone else"};
  assert.equal((await A2aJws.verifyCard(forged, jwks.keys[0])).ok, false);
});

test("SendMessage returns a completed Task whose answer is the MCP tool's result for the same input", async () => {
  const input = {measure: "heat-pump", homeType: "semi-detached", floorAreaM2: 95};
  const {status, body} = await rpc(sendMessage("estimate", input));
  assert.equal(status, 200);
  assert.equal(body.id, 7);
  const task = body.result.task;
  assert.equal(task.status.state, "TASK_STATE_COMPLETED");
  assert.match(task.id, /^[0-9a-f-]{36}$/);
  assert.match(task.contextId, /^[0-9a-f-]{36}$/);
  const answer = task.artifacts[0].parts[0].data;
  assert.equal(answer.ok, true);
  assert.equal(answer.estimate.product, "8 kW air-source heat pump");
  assert.equal(answer.estimate.estimatedHeatLoss, "6.7 kW");
  assert.equal(answer.estimate.priceRange, "£9,200 to £11,200");
  // The same input to the MCP tool gives the same answer.
  const mcp = await MCP_SERVERS.installer.handle(new Request(`${ORIGIN}/mcp`, {
    method: "POST",
    headers: {"Content-Type": "application/json"},
    body: JSON.stringify({jsonrpc: "2.0", id: 1, method: "tools/call", params: {name: "estimate", arguments: input}}),
  }));
  assert.deepEqual(answer, (await mcp.json()).result.structuredContent);
});

test("a skill refuses what the page refuses, as a completed task with the page's reason", async () => {
  const {body} = await rpc(sendMessage("estimate", {measure: "solar", homeType: "flat", floorAreaM2: 60}));
  assert.deepEqual(body.result.task.artifacts[0].parts[0].data, {ok: false, reason: "We do not fit solar panels on flats, because the roof is usually shared.", field: "homeType"});
});

test("a missing or wrong A2A-Version gets VersionNotSupportedError", async () => {
  for (const headers of [{}, {"A2A-Version": "0.3"}]) {
    const {body} = await rpc(sendMessage("list_products", {}), headers);
    assert.equal(body.error.code, -32009);
    assert.equal(body.error.data[0].reason, "VERSION_NOT_SUPPORTED");
    assert.equal(body.error.data[0].domain, "a2a-protocol.org");
    assert.equal(body.result, undefined);
  }
});

test("bad requests get the JSON-RPC errors, and input that breaks the schema is refused before the skill runs", async () => {
  assert.equal((await rpc("not json")).body.error.code, -32700);
  assert.equal((await rpc({jsonrpc: "2.0", id: 1})).body.error.code, -32600);
  assert.equal((await rpc({jsonrpc: "2.0", id: 1, method: "Nope", params: {}})).body.error.code, -32601);
  assert.equal((await rpc(sendMessage("estimate", {measure: "heat-pump"}))).body.error.code, -32602);
  assert.equal((await rpc(sendMessage("no_such_skill", {}))).body.error.code, -32602);
  assert.equal((await rpc({jsonrpc: "2.0", id: 1, method: "SendMessage", params: {message: {messageId: "m", role: "ROLE_USER", parts: [{data: {note: "no skill named"}, mediaType: "application/json"}]}}})).body.error.code, -32602);
});

test("tasks are not kept, and streaming, push notifications and the extended card are refused with the named errors", async () => {
  const call = async (method) => (await rpc({jsonrpc: "2.0", id: 1, method, params: {id: "x"}})).body;
  assert.equal((await call("GetTask")).error.code, -32001);
  assert.equal((await call("CancelTask")).error.code, -32001);
  assert.deepEqual((await call("ListTasks")).result.tasks, []);
  assert.equal((await call("SendStreamingMessage")).error.code, -32004);
  assert.equal((await call("CreateTaskPushNotificationConfig")).error.code, -32003);
  assert.equal((await call("GetExtendedAgentCard")).error.code, -32007);
});

test("the preflight allows Content-Type, A2A-Version and A2A-Extensions, from any origin", async () => {
  const response = await worker.fetch(new Request(`${ORIGIN}/a2a`, {method: "OPTIONS", headers: {Origin: "https://client.example", "Access-Control-Request-Method": "POST"}}), ENV);
  assert.equal(response.status, 204);
  assert.equal(response.headers.get("Access-Control-Allow-Origin"), "*");
  assert.equal(response.headers.get("Access-Control-Allow-Methods"), "POST, OPTIONS");
  assert.equal(response.headers.get("Access-Control-Allow-Headers"), "Content-Type, A2A-Version, A2A-Extensions");
  const post = await rpc(sendMessage("list_products", {}));
  assert.equal(post.headers.get("Access-Control-Allow-Origin"), "*");
});

test("other paths still reach the static files, and a Worker with no A2A server does not answer A2A", async () => {
  const page = await worker.fetch(new Request(`${ORIGIN}/index.html`), ENV);
  assert.equal(await page.text(), "static file");
  const other = await worker.fetch(new Request(`${ORIGIN}/.well-known/agent-card.json`), {...ENV, SITE: "unknown-site"});
  assert.equal(await other.text(), "static file");
});

test("a signing key from the Worker's secret is stable, and signs the same key id every time", async () => {
  const pair = await crypto.subtle.generateKey({name: "ECDSA", namedCurve: "P-256"}, true, ["sign", "verify"]);
  const secret = JSON.stringify(await crypto.subtle.exportKey("jwk", pair.privateKey));
  const env = {...ENV, A2A_SIGNING_KEY: secret};
  const kids = [];
  for (let index = 0; index < 2; index++) {
    const card = await (await worker.fetch(new Request(`${ORIGIN}/.well-known/agent-card.json`), env)).json();
    kids.push(JSON.parse(new TextDecoder().decode(A2aJws.decode(card.signatures[0].protected))).kid);
  }
  assert.equal(kids[0], kids[1]);
  const throwaway = await (await worker.fetch(new Request(`${ORIGIN}/.well-known/agent-card.json`), ENV)).json();
  assert.notEqual(JSON.parse(new TextDecoder().decode(A2aJws.decode(throwaway.signatures[0].protected))).kid, kids[0]);
});

test("the official A2A JS SDK client resolves the card and sends a message over real HTTP", async () => {
  const server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) {
      chunks.push(chunk);
    }
    const origin = `http://${req.headers.host}`;
    const hasBody = req.method !== "GET" && req.method !== "HEAD";
    const response = await worker.fetch(new Request(new URL(req.url, origin), {method: req.method, headers: req.headers, body: hasBody ? Buffer.concat(chunks) : undefined}), ENV);
    res.writeHead(response.status, Object.fromEntries(response.headers));
    res.end(Buffer.from(await response.arrayBuffer()));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const base = `http://127.0.0.1:${server.address().port}`;
    const client = await new ClientFactory().createFromUrl(base);
    const task = await client.sendMessage({
      tenant: "",
      message: {
        messageId: "sdk-1", contextId: "", taskId: "", role: Role.ROLE_USER, extensions: [], referenceTaskIds: [], metadata: undefined,
        parts: [{content: {$case: "data", value: {skill: "estimate", input: {measure: "heat-pump", homeType: "semi-detached", floorAreaM2: 95}}}, metadata: undefined, filename: "", mediaType: "application/json"}],
      },
      configuration: undefined,
      metadata: undefined,
    });
    assert.equal(task.status.state, 3, "TASK_STATE_COMPLETED");
    const data = task.artifacts[0].parts[0].content;
    assert.equal(data.$case, "data");
    assert.equal(data.value.estimate.priceRange, "£9,200 to £11,200");
  } finally {
    server.close();
  }
});
