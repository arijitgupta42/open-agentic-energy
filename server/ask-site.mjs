// "Ask <site>": an extra A2A skill for outside clients. It answers a plain-text question by
// running the site's own published network on the server, with the real runtime's agent
// loop. The model is Workers AI (@cf/openai/gpt-oss-120b) through the Worker's AI binding,
// behind an adapter shaped like the scripted model the tests use. The network gets the
// site's MCP tools in place of its website_* tools, and no partner tools, so it can read
// only this site's public data and reach no other site.
//
// The skill exists only where the Worker has the AI binding (deploy/cloudflare/*.jsonc,
// opt-in). It stops at a share of the free daily Neurons, then answers from the
// deterministic skills with a note, and it is rate limited per address. The sites' own
// agents never use it.
import { A2aRefusal } from "../kits/a2a/a2a.js";
import { AgentNetwork } from "../tools/agentify-website/runtime/kernel.js";
import { runAgent } from "../tools/agentify-website/runtime/runner.js";
import { TraceBus } from "../tools/agentify-website/runtime/trace.js";
import { McpServer } from "./mcp-server.mjs";

/**
 * Thrown by the model adapter when a call would pass the Neurons set aside for one question.
 */
export class AskBudgetExceeded extends Error {}

/**
 * Calls Workers AI as the runtime's model: chat({messages, tools}) answers {content, toolCalls}.
 * It counts the tokens each reply reports, and from them the Neurons the question cost.
 */
export class WorkersAiModel {
  /** The model. */
  static MODEL = "@cf/openai/gpt-oss-120b";

  /** Neurons per million tokens, from Cloudflare's published pricing for this model. */
  static NEURONS_PER_M_INPUT = 31818;
  static NEURONS_PER_M_OUTPUT = 68182;

  /**
   * :param ai: The Worker's AI binding, or anything with run(model, input).
   * :param ceiling: The most Neurons one question may use.
   */
  constructor(ai, ceiling) {
    this.ai = ai;
    this.ceiling = ceiling;
    this.usage = {modelCalls: 0, inputTokens: 0, outputTokens: 0};
  }

  /** The Neurons used so far. */
  get neurons() {
    return (this.usage.inputTokens * WorkersAiModel.NEURONS_PER_M_INPUT + this.usage.outputTokens * WorkersAiModel.NEURONS_PER_M_OUTPUT) / 1e6;
  }

  /**
   * One model call, as the runtime's runner makes it.
   *
   * :param request: {messages, tools}: OpenAI-style messages and tool definitions.
   * :return: {content, toolCalls}: toolCalls are {id, type, function: {name, arguments}}.
   * :raises AskBudgetExceeded: When the question has used its Neurons.
   */
  async chat(request) {
    if (this.neurons >= this.ceiling) {
      throw new AskBudgetExceeded("This question used all the Neurons set aside for it.");
    }
    const input = {messages: request.messages.map(WorkersAiModel.message), max_tokens: 1024};
    if (request.tools?.length) {
      input.tools = request.tools;
    }
    const result = await this.ai.run(WorkersAiModel.MODEL, input);
    const parsed = WorkersAiModel.parse(result, request);
    this.usage.modelCalls += 1;
    this.usage.inputTokens += parsed.usage.inputTokens;
    this.usage.outputTokens += parsed.usage.outputTokens;
    return {content: parsed.content, toolCalls: parsed.toolCalls};
  }

  /**
   * One message in the form Workers AI accepts: its text is a plain string. The runtime may
   * send a list of {type, text} parts, or no text on a message that only calls tools.
   *
   * :param message: A runtime message.
   * :return: A copy whose content is a string.
   */
  static message(message) {
    const content = Array.isArray(message.content)
      ? message.content.map((part) => (typeof part === "string" ? part : part?.text ?? "")).join("")
      : message.content;
    return {...message, content: content ?? ""};
  }

  /**
   * Read a Workers AI reply. The documented output schema of this model is empty, so the
   * usual shapes are accepted: an OpenAI-style `choices[0].message`, or `response` and
   * `tool_calls` at the top. Tool arguments may be JSON text or an object.
   *
   * :param result: What env.AI.run returned.
   * :param request: The request, used to estimate tokens when the reply reports none.
   * :return: {content, toolCalls, usage: {inputTokens, outputTokens}}.
   */
  static parse(result, request) {
    const message = result?.choices?.[0]?.message ?? {};
    let content = message.content ?? result?.response ?? "";
    if (Array.isArray(content)) {
      content = content.map((part) => (typeof part === "string" ? part : part?.text ?? "")).join("");
    }
    const raw = message.tool_calls ?? result?.tool_calls ?? [];
    const toolCalls = raw.map((call, index) => {
      const args = call.function?.arguments ?? call.arguments ?? {};
      return {
        id: call.id || `call_${index}_${call.function?.name ?? call.name}`,
        type: "function",
        function: {name: call.function?.name ?? call.name, arguments: typeof args === "string" ? args : JSON.stringify(args)},
      };
    });
    const usage = result?.usage ?? result?.response?.usage ?? {};
    const estimate = (value) => Math.ceil(JSON.stringify(value ?? "").length / 4);
    return {
      content: String(content ?? ""),
      toolCalls,
      usage: {
        inputTokens: usage.prompt_tokens ?? usage.input_tokens ?? estimate(request?.messages) + estimate(request?.tools),
        outputTokens: usage.completion_tokens ?? usage.output_tokens ?? estimate(content) + estimate(raw),
      },
    };
  }
}

/**
 * The day's Neurons, kept in KV (env.ASK_KV) when the Worker has it, and in memory otherwise.
 */
export class AskBudget {
  /** In-memory totals by day, used without KV. They last as long as the isolate does. */
  static memory = new Map();

  /** The share of the free 10,000 Neurons a day this skill may use: about 80%. */
  static DEFAULT_DAILY = 8000;

  /** The most Neurons one question may use. Set from the spike's measurement. */
  static DEFAULT_PER_QUESTION = 1500;

  /**
   * :param env: The Worker's bindings: ASK_KV, ASK_DAILY_NEURONS, ASK_CALL_NEURONS.
   * :param now: A Date, for the day (UTC).
   */
  constructor(env = {}, now = new Date()) {
    this.kv = env.ASK_KV ?? null;
    this.key = `ask-neurons:${now.toISOString().slice(0, 10)}`;
    this.daily = Number(env.ASK_DAILY_NEURONS) || AskBudget.DEFAULT_DAILY;
    this.perQuestion = Number(env.ASK_CALL_NEURONS) || AskBudget.DEFAULT_PER_QUESTION;
  }

  /**
   * :return: The Neurons used today.
   */
  async used() {
    if (this.kv) {
      return Number(await this.kv.get(this.key)) || 0;
    }
    return AskBudget.memory.get(this.key) || 0;
  }

  /**
   * Add what a question used.
   *
   * :param neurons: The Neurons it used.
   */
  async add(neurons) {
    const total = (await this.used()) + neurons;
    if (this.kv) {
      await this.kv.put(this.key, String(total), {expirationTtl: 172800});
    } else {
      AskBudget.memory.set(this.key, total);
    }
  }

  /**
   * :return: True when the day's share is used up.
   */
  async spent() {
    return (await this.used()) >= this.daily;
  }
}

/**
 * A rate limit per client address, for this skill only: the Worker's Rate Limiting binding
 * (env.ASK_RATE) when it has one, a small in-memory window otherwise.
 */
export class AskLimiter {
  /** In-memory windows by address. */
  static windows = new Map();

  /** Without the binding: this many questions per address in this many milliseconds. */
  static ALLOWED = 5;
  static WINDOW_MS = 10 * 60 * 1000;

  /**
   * :param env: The Worker's bindings.
   */
  constructor(env = {}) {
    this.binding = env.ASK_RATE ?? null;
  }

  /**
   * Count one question from an address.
   *
   * :param ip: The client's address, or null.
   * :param now: The time in milliseconds.
   * :return: True when the question may go ahead.
   */
  async allow(ip, now = Date.now()) {
    const key = ip || "unknown";
    if (this.binding) {
      return Boolean((await this.binding.limit({key})).success);
    }
    const recent = (AskLimiter.windows.get(key) || []).filter((time) => now - time < AskLimiter.WINDOW_MS);
    if (recent.length >= AskLimiter.ALLOWED) {
      AskLimiter.windows.set(key, recent);
      return false;
    }
    recent.push(now);
    AskLimiter.windows.set(key, recent);
    return true;
  }
}

/**
 * Builds and runs the "Ask <site>" skill of one site.
 */
export class AskSite {
  /** The skill's id. A site's own agents never call it. */
  static ID = "ask_site";

  /** The longest question, in characters. */
  static MAX_QUESTION = 500;

  /**
   * Make the skill for a site.
   *
   * :param siteId: The site's id.
   * :param site: The site's MCP definition, {title, tools}.
   * :param networkName: The site's network name, whose .network.json the skill runs.
   * :param server: The site's McpServer, whose tools the network gets.
   * :return: A skill for A2aServer: {id, name, description, inputSchema, validate, run}.
   */
  static skill(siteId, site, networkName, server) {
    const inputSchema = {
      type: "object",
      properties: {question: {type: "string", maxLength: AskSite.MAX_QUESTION, description: `A question for ${site.title}, in plain text.`}},
      required: ["question"],
      additionalProperties: false,
    };
    return {
      id: AskSite.ID,
      name: `Ask ${site.title}`,
      description: `Answers a plain-text question by running ${site.title}'s own agent network on the server, with only this site's public, read-only tools. Uses a small daily allowance, then falls back to the other skills. Do not include names, contact details or reference codes.`,
      tags: ["plain-text", "read-only", "public-data", "llm"],
      inputSchema,
      validate: (input) => {
        const problem = McpServer.checkArguments(inputSchema, input);
        if (problem) {
          return problem;
        }
        if (typeof input.question !== "string" || input.question.trim() === "" || input.question.length > AskSite.MAX_QUESTION) {
          return `"question" must be text of 1 to ${AskSite.MAX_QUESTION} characters.`;
        }
        return null;
      },
      run: (input, context) => AskSite.answer(server, site, networkName, input.question.trim(), context),
    };
  }

  /**
   * Answer one question, within the rate limit and the day's Neurons.
   *
   * :param server: The site's McpServer.
   * :param site: The site's MCP definition.
   * :param networkName: The site's network name.
   * :param question: The question.
   * :param context: {origin, env, ip}.
   * :return: {ok, answer, source, usage} or, past the day's share, a deterministic answer
   *   with a note and fallback true.
   * :raises A2aRefusal: When the address asked too often.
   */
  static async answer(server, site, networkName, question, context) {
    const env = context.env ?? {};
    if (!env.AI) {
      throw new A2aRefusal("This skill is not switched on for this site.", "unavailable");
    }
    if (!(await new AskLimiter(env).allow(context.ip))) {
      throw new A2aRefusal("Too many questions from this address. Try again in a few minutes.", "rate-limited");
    }
    const budget = new AskBudget(env);
    if (await budget.spent()) {
      return AskSite.fallback(site, context.origin, "The daily allowance for plain-text questions is used up.");
    }
    const model = new WorkersAiModel(env.AI, budget.perQuestion);
    try {
      const text = await AskSite.run(server, networkName, question, model, context);
      return {
        ok: true,
        answer: text,
        source: `${site.title}'s agent network, run on the server with Workers AI (${WorkersAiModel.MODEL}) and this site's read-only tools only.`,
        usage: {modelCalls: model.usage.modelCalls, inputTokens: model.usage.inputTokens, outputTokens: model.usage.outputTokens, neurons: Math.round(model.neurons * 10) / 10},
      };
    } catch (error) {
      if (error instanceof AskBudgetExceeded) {
        return AskSite.fallback(site, context.origin, "This question needed more than its share of the allowance.");
      }
      // Say what went wrong, briefly: the client can retry or use the other skills.
      return {ok: false, reason: `The question could not be answered: ${String(error?.message || error).slice(0, 200)}`, usage: {modelCalls: model.usage.modelCalls, neurons: Math.round(model.neurons * 10) / 10}};
    } finally {
      if (model.neurons > 0) {
        await budget.add(model.neurons).catch(() => {});
      }
    }
  }

  /**
   * Run the site's network with the real runtime's agent loop.
   *
   * :param server: The site's McpServer.
   * :param networkName: The network's name.
   * :param question: The question.
   * :param model: The model adapter.
   * :param context: {origin, env}.
   * :return: The front agent's answer text.
   */
  static async run(server, networkName, question, model, context) {
    const origin = context.origin;
    const config = await AskSite.load(context.env, origin, `${networkName}.network.json`);
    const manifest = await AskSite.load(context.env, origin, "agent-manifest.json");
    const names = new Set(config.tools.map((entry) => entry.name));
    // Keep each agent's own agents and this site's MCP server; drop every partner network.
    for (const entry of config.tools) {
      entry.tools = (entry.tools || []).filter((ref) => typeof ref === "string" && (names.has(ref) || /\/mcp$/.test(ref))).map((ref) => (names.has(ref) ? ref : `${origin}/mcp`));
    }
    const network = new AgentNetwork(config, networkName);
    const request = new Request(`${origin}/mcp`);
    const client = {
      url: `${origin}/mcp`,
      listTools: async () => server.dispatch("tools/list", {}, request).tools,
      callTool: async (name, args) => {
        const result = server.dispatch("tools/call", {name, arguments: args || {}}, request);
        const text = (result.content || []).map((part) => part.text).join("\n");
        return result.isError ? `MCP tool error: ${text}` : text;
      },
    };
    const ctx = {
      network, manifest, baseOrigin: origin, displayOrigin: new URL(origin).host, trace: new TraceBus(), isTop: true,
      frontMan: network.findFrontMan(), history: [], llm: model, resolveMcp: async () => client,
    };
    const result = await runAgent(ctx, ctx.frontMan, question, null, []);
    return AskSite.plain(String(result.text || ""));
  }

  /**
   * Take out what the site's own page draws and a client cannot: an `openui` block of
   * figures and the <next> suggestion for the chat box. What is left is Markdown text.
   *
   * :param text: The front agent's answer.
   * :return: The text without them.
   */
  static plain(text) {
    return text
      .replace(/```openui[\s\S]*?```/g, "")
      .replace(/<next>[\s\S]*?<\/next>/g, "")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
  }

  /**
   * Read one of the site's own published files through the Worker's static assets.
   *
   * :param env: The Worker's bindings, with ASSETS.
   * :param origin: The site's origin.
   * :param file: The file's name.
   * :return: The parsed JSON.
   */
  static async load(env, origin, file) {
    const response = await env.ASSETS.fetch(new Request(`${origin}/${file}`));
    if (!response.ok) {
      throw new Error(`The site's ${file} could not be read.`);
    }
    return JSON.parse(await response.text());
  }

  /**
   * The answer when the model is not used: a note, the other skills, and the first
   * deterministic answer that needs no input, such as the list of tariffs.
   *
   * :param site: The site's MCP definition.
   * :param origin: The site's origin.
   * :param why: The sentence that says why.
   * :return: {ok: true, fallback: true, note, skills, answer}.
   */
  static fallback(site, origin, why) {
    const free = site.tools.find((tool) => !(tool.inputSchema.required || []).length);
    return {
      ok: true,
      fallback: true,
      note: `${why} No model was used. Here is the deterministic answer of the skill ${free?.name ?? "list"} and the skills that answer the same questions.`,
      skills: site.tools.map((tool) => ({id: tool.name, name: tool.title, description: tool.description, inputSchema: tool.inputSchema})),
      answer: free ? {skill: free.name, result: free.run({}, {page: `${origin}/`})} : null,
    };
  }
}
