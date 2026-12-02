// Seam 2: the "Ask <site>" A2A skill, through the Worker's fetch handler, with a stand-in for
// the AI binding and for KV. The real runtime's agent loop runs the real published network
// with the site's own MCP tools. No model, no network, no account.
//
// Neurons, worked by hand from Cloudflare's published prices for the model:
//   input  (3,000 + 3,400) tokens x 31,818 per million = 203.6352
//   output (100 + 40) tokens x 68,182 per million      =   9.5455
//   one question                                        = 213.18, shown as 213.2
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { A2aReceipt } from "../../kits/a2a/a2a.js";
import { AskBudget, AskLimiter, WorkersAiModel } from "../ask-site.mjs";
import worker from "../worker.mjs";

const ORIGIN = "https://emberwick.example";
const USAGE = {electricityKwh: 2975, gasKwh: 11770, hasHeatPump: false};

/** The site's static files, as the Worker's ASSETS binding serves them. */
const ASSETS = {
  fetch: async (request) => {
    try {
      return new Response(await readFile(new URL(`../../sites/utility${new URL(request.url).pathname}`, import.meta.url)), {status: 200});
    } catch {
      return new Response("not found", {status: 404});
    }
  },
};

/** A stand-in for KV. */
function kv(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {map, get: async (key) => map.get(key) ?? null, put: async (key, value) => { map.set(key, value); }};
}

/**
 * A stand-in for the AI binding: it replays replies and records every request.
 *
 * :param replies: What env.AI.run returns, in order.
 * :return: {run, inputs}.
 */
function ai(replies) {
  const inputs = [];
  return {inputs, run: async (model, input) => {
    inputs.push({model, input: structuredClone(input)});
    if (inputs.length > replies.length) {
      throw new Error("The stand-in ran out of replies.");
    }
    return replies[inputs.length - 1];
  }};
}

/** A question that takes one tool call and one answer: the usage and the sentence above. */
function replies() {
  return [
    {choices: [{message: {content: "", tool_calls: [{id: "c1", type: "function", function: {name: "mcp_estimate_yearly_costs", arguments: JSON.stringify(USAGE)}}]}}], usage: {prompt_tokens: 3000, completion_tokens: 100}},
    {choices: [{message: {content: "Fixed 12 Month is cheapest at £1,763.71 a year."}}], usage: {prompt_tokens: 3400, completion_tokens: 40}},
  ];
}

/** Ask the site's skill. */
async function ask(env, question, ip = "203.0.113.7") {
  const body = {jsonrpc: "2.0", id: 1, method: "SendMessage", params: {message: {messageId: "m", role: "ROLE_USER", parts: [{data: {skill: "ask_site", input: {question}}, mediaType: "application/json"}]}}};
  const response = await worker.fetch(new Request(`${ORIGIN}/a2a`, {method: "POST", headers: {"Content-Type": "application/json", "A2A-Version": "1.0", "CF-Connecting-IP": ip}, body: JSON.stringify(body)}), {SITE: "utility", ASSETS, ...env});
  return (await response.json()).result.task;
}

/** Start each test with no rate-limit or budget memory. */
function fresh() {
  AskLimiter.windows.clear();
  AskBudget.memory.clear();
}

test("the skill is on the card only where the Worker has the AI binding", async () => {
  fresh();
  const card = async (env) => (await (await worker.fetch(new Request(`${ORIGIN}/.well-known/agent-card.json`), {SITE: "utility", ASSETS, ...env})).json()).skills.map((skill) => skill.id);
  assert.deepEqual(await card({}), ["list_tariffs", "estimate_yearly_costs", "estimate_heat_pump_running_cost"]);
  const withAi = await card({AI: ai([])});
  assert.deepEqual(withAi, ["list_tariffs", "estimate_yearly_costs", "estimate_heat_pump_running_cost", "ask_site"]);
});

test("it answers a plain-text question with the site's own network and MCP tools only, and counts the Neurons", async () => {
  fresh();
  const store = kv();
  const binding = ai(replies());
  const task = await ask({AI: binding, ASK_KV: store}, "Which tariff is cheapest for 2,975 kWh of electricity and 11,770 kWh of gas, without a heat pump?");
  assert.equal(task.status.state, "TASK_STATE_COMPLETED");
  const answer = task.artifacts[0].parts[0].data;
  assert.equal(answer.ok, true);
  assert.equal(answer.answer, "Fixed 12 Month is cheapest at £1,763.71 a year.");
  assert.deepEqual(answer.usage, {modelCalls: 2, inputTokens: 6400, outputTokens: 140, neurons: 213.2});
  // The model was given only this site's tools: its own agents and mcp_* tools, no website_* tool and no partner.
  const tools = binding.inputs[0].input.tools.map((tool) => tool.function.name);
  assert.ok(tools.includes("mcp_estimate_yearly_costs"));
  assert.ok(tools.every((name) => !name.startsWith("website_")), `no website_* tool: ${tools}`);
  assert.ok(tools.every((name) => !/heatwright|fernbrook/.test(name)), `no partner: ${tools}`);
  assert.equal(binding.inputs[0].model, WorkersAiModel.MODEL);
  // The tool's real result went back to the model: the hand-worked cheapest tariff.
  const toolMessage = binding.inputs[1].input.messages.find((message) => message.role === "tool");
  assert.match(toolMessage.content, /£1,763\.71/);
  // The day's Neurons were counted.
  const [, used] = [...store.map.entries()][0];
  assert.ok(Math.abs(Number(used) - 213.18068) < 0.001);
  // The Task carries the usual signed receipt.
  assert.ok(task.metadata[A2aReceipt.URI]);
});

test("past the day's share, or a question's own share, it answers deterministically with a note and calls no model", async () => {
  fresh();
  const day = new Date().toISOString().slice(0, 10);
  const spent = ai(replies());
  const task = await ask({AI: spent, ASK_KV: kv({[`ask-neurons:${day}`]: "250"}), ASK_DAILY_NEURONS: "200"}, "Which tariff is cheapest?");
  const answer = task.artifacts[0].parts[0].data;
  assert.equal(task.status.state, "TASK_STATE_COMPLETED");
  assert.equal(answer.fallback, true);
  assert.match(answer.note, /daily allowance for plain-text questions is used up\. No model was used/);
  assert.equal(answer.answer.skill, "list_tariffs");
  assert.equal(answer.answer.result.tariffs.length, 4);
  assert.deepEqual(answer.skills.map((skill) => skill.id), ["list_tariffs", "estimate_yearly_costs", "estimate_heat_pump_running_cost"]);
  assert.equal(spent.inputs.length, 0, "the model was never called");
  // A question that passes its own share part way stops there and falls back, and is still counted.
  const store = kv();
  const long = ai(replies());
  const stopped = (await ask({AI: long, ASK_KV: store, ASK_CALL_NEURONS: "100"}, "Which tariff is cheapest?")).artifacts[0].parts[0].data;
  assert.equal(stopped.fallback, true);
  assert.match(stopped.note, /more than its share/);
  assert.equal(long.inputs.length, 1, "one model call, then it stopped");
  assert.ok(Number([...store.map.values()][0]) > 100, "what it used was counted");
});

test("excess questions from one address are refused with a clear reason, and another address is unaffected", async () => {
  fresh();
  const binding = ai(Array.from({length: 12}, () => ({choices: [{message: {content: "ok"}}], usage: {prompt_tokens: 10, completion_tokens: 1}})));
  const env = {AI: binding, ASK_KV: kv()};
  for (let index = 0; index < AskLimiter.ALLOWED; index++) {
    assert.equal((await ask(env, "Hello?")).status.state, "TASK_STATE_COMPLETED", `question ${index + 1}`);
  }
  const refused = await ask(env, "Hello again?");
  assert.equal(refused.status.state, "TASK_STATE_REJECTED");
  assert.match(refused.status.message.parts[0].text, /Too many questions from this address/);
  assert.equal(refused.metadata.reason, "rate-limited");
  assert.equal((await ask(env, "Hello?", "198.51.100.9")).status.state, "TASK_STATE_COMPLETED");
  // With the Rate Limiting binding, the binding decides.
  const bound = {AI: ai([]), ASK_KV: kv(), ASK_RATE: {limit: async ({key}) => ({success: key !== "9.9.9.9"})}};
  assert.equal((await ask(bound, "Hello?", "9.9.9.9")).status.state, "TASK_STATE_REJECTED");
  // The deterministic skills have no such limit.
  for (let index = 0; index < 8; index++) {
    const response = await worker.fetch(new Request(`${ORIGIN}/a2a`, {method: "POST", headers: {"Content-Type": "application/json", "A2A-Version": "1.0"}, body: JSON.stringify({jsonrpc: "2.0", id: 1, method: "SendMessage", params: {message: {messageId: "m", role: "ROLE_USER", parts: [{data: {skill: "list_tariffs", input: {}}, mediaType: "application/json"}]}}})}), {SITE: "utility", ASSETS, AI: ai([])});
    assert.equal((await response.json()).result.task.status.state, "TASK_STATE_COMPLETED");
  }
});

test("a personal detail in the question never reaches the model, and no credential is in what the model is sent", async () => {
  fresh();
  const binding = ai(replies());
  const task = await ask({AI: binding, ASK_KV: kv()}, "My email is sam@example.com: which tariff is cheapest?");
  assert.equal(task.status.state, "TASK_STATE_REJECTED");
  assert.match(task.status.message.parts[0].text, /email address/);
  assert.equal(binding.inputs.length, 0);
  const clean = ai(replies());
  await ask({AI: clean, ASK_KV: kv()}, "Which tariff is cheapest for 2,975 kWh of electricity and 11,770 kWh of gas?");
  assert.doesNotMatch(JSON.stringify(clean.inputs), /authorization|api[-_ ]?key|bearer/i);
});

test("a question that is too long, or has an unknown field, is refused before anything runs", async () => {
  fresh();
  const binding = ai(replies());
  const call = (input) => worker.fetch(new Request(`${ORIGIN}/a2a`, {method: "POST", headers: {"Content-Type": "application/json", "A2A-Version": "1.0"}, body: JSON.stringify({jsonrpc: "2.0", id: 1, method: "SendMessage", params: {message: {messageId: "m", role: "ROLE_USER", parts: [{data: {skill: "ask_site", input}, mediaType: "application/json"}]}}})}), {SITE: "utility", ASSETS, AI: binding}).then((response) => response.json());
  assert.match((await call({question: "x".repeat(501)})).error.message, /1 to 500 characters/);
  assert.match((await call({question: "hi", name: "x"})).error.message, /Unknown argument "name"/);
  assert.equal(binding.inputs.length, 0);
});

test("the model adapter reads the usual reply shapes and estimates tokens when none are reported", () => {
  const request = {messages: [{role: "user", content: "hello"}], tools: []};
  const a = WorkersAiModel.parse({response: "plain", usage: {input_tokens: 5, output_tokens: 2}}, request);
  assert.deepEqual([a.content, a.usage], ["plain", {inputTokens: 5, outputTokens: 2}]);
  const b = WorkersAiModel.parse({tool_calls: [{name: "mcp_list_tariffs", arguments: {}}]}, request);
  assert.deepEqual(b.toolCalls.map((call) => [call.function.name, call.function.arguments]), [["mcp_list_tariffs", "{}"]]);
  const c = WorkersAiModel.parse({choices: [{message: {content: [{type: "text", text: "a"}, {type: "text", text: "b"}]}}]}, request);
  assert.equal(c.content, "ab");
  assert.ok(c.usage.inputTokens > 0 && c.usage.outputTokens > 0, "estimated from the text");
});

test("the answer drops the page's figures block and chat-box suggestion, which a client cannot use", async () => {
  fresh();
  const reply = ["Fixed 12 Month is cheapest.", "", "```openui", "root = Stat(\"x\", 1)", "```", "", "<next>Shall I compare them?</next>"].join("\n");
  const task = await ask({AI: ai([{choices: [{message: {content: reply}}], usage: {prompt_tokens: 10, completion_tokens: 5}}]), ASK_KV: kv()}, "Which tariff is cheapest?");
  assert.equal(task.artifacts[0].parts[0].data.answer, "Fixed 12 Month is cheapest.");
});

test("messages go to Workers AI with their text as plain strings, as it requires", async () => {
  fresh();
  const binding = ai([{choices: [{message: {content: "ok"}}], usage: {prompt_tokens: 10, completion_tokens: 1}}]);
  await new WorkersAiModel(binding, 1000).chat({messages: [
    {role: "system", content: [{type: "text", text: "You help."}, {type: "text", text: " Briefly."}]},
    {role: "assistant", content: null, tool_calls: [{id: "c", type: "function", function: {name: "mcp_list_tariffs", arguments: "{}"}}]},
    {role: "tool", tool_call_id: "c", content: "{}"},
  ], tools: []});
  const sent = binding.inputs[0].input.messages;
  assert.deepEqual(sent.map((message) => message.content), ["You help. Briefly.", "", "{}"]);
  assert.ok(sent.every((message) => typeof message.content === "string"));
});
