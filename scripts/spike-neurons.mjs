// Measure what a typical "Ask <site>" question costs in Workers AI Neurons, so the daily
// allowance and the per-question ceiling are set from a measurement, not a guess.
//
// Run it against a Worker that has the AI binding switched on (docs/deployment.md):
//   npm run spike-neurons -- https://emberwick-energy.example [count]
// Each question spends real Neurons from the account's free 10,000 a day, so it asks few
// (default 5). It sends no credential and no personal detail: only the questions below.
import path from "node:path";
import { fileURLToPath } from "node:url";

/** The questions it sends: a typical range, from one tool call to several. */
const QUESTIONS = [
  "What tariffs do you offer?",
  "Which tariff is cheapest for 2,975 kWh of electricity and 11,770 kWh of gas a year, without a heat pump?",
  "What would a heat pump cost to run for 2,975 kWh of electricity and 11,770 kWh of gas a year?",
  "What does a heat pump cost to fit?",
  "Which grants could help a home owner with a gas boiler?",
];

/**
 * The spike command.
 */
export class SpikeNeurons {
  /** Neurons in the free daily allowance, and the share the skill may use. */
  static FREE_DAILY = 10000;
  static SHARE = 0.8;

  /**
   * Ask one question.
   *
   * :param origin: The Worker's origin.
   * :param question: The question.
   * :return: {neurons, modelCalls, fallback, state}.
   */
  static async ask(origin, question) {
    const body = {jsonrpc: "2.0", id: 1, method: "SendMessage", params: {message: {messageId: crypto.randomUUID(), role: "ROLE_USER", parts: [{data: {skill: "ask_site", input: {question}}, mediaType: "application/json"}]}}};
    const response = await fetch(`${origin}/a2a`, {method: "POST", headers: {"Content-Type": "application/json", "A2A-Version": "1.0"}, body: JSON.stringify(body)});
    const task = (await response.json()).result?.task;
    const data = task?.artifacts?.[0]?.parts?.[0]?.data;
    return {neurons: data?.usage?.neurons ?? 0, modelCalls: data?.usage?.modelCalls ?? 0, fallback: Boolean(data?.fallback), state: task?.status?.state ?? "no task"};
  }

  /**
   * Turn the measurements into a recommendation.
   *
   * :param results: The list from ask(), without fallbacks.
   * :return: {average, highest, perQuestion, perDay}: the mean and highest Neurons used, the
   *   ceiling to set for one question (the highest, with half as much again, rounded up to
   *   the next hundred), and how many average questions fit in the day's share.
   */
  static summarise(results) {
    const used = results.map((result) => result.neurons).filter((neurons) => neurons > 0);
    if (!used.length) {
      return null;
    }
    const average = used.reduce((sum, neurons) => sum + neurons, 0) / used.length;
    const highest = Math.max(...used);
    return {
      average: Math.round(average * 10) / 10,
      highest: Math.round(highest * 10) / 10,
      perQuestion: Math.ceil((highest * 1.5) / 100) * 100,
      perDay: Math.floor((SpikeNeurons.FREE_DAILY * SpikeNeurons.SHARE) / average),
    };
  }

  /**
   * Run the command.
   *
   * :param argv: The command-line arguments after the script name: origin and count.
   */
  static async run(argv) {
    const origin = argv[0];
    const count = Math.min(Number(argv[1]) || 5, QUESTIONS.length);
    if (!origin || !/^https?:\/\/[^/]+$/.test(origin)) {
      console.error("Usage: npm run spike-neurons -- <Worker origin, such as https://emberwick-energy.example> [count]");
      process.exitCode = 2;
      return;
    }
    const results = [];
    for (const question of QUESTIONS.slice(0, count)) {
      const result = await SpikeNeurons.ask(origin, question);
      results.push(result);
      console.log(`${result.fallback ? "fallback" : `${result.neurons} Neurons, ${result.modelCalls} model calls`} (${result.state}): ${question}`);
    }
    const summary = SpikeNeurons.summarise(results.filter((result) => !result.fallback));
    if (!summary) {
      console.error("No question used the model. Is the AI binding switched on for this Worker?");
      process.exitCode = 1;
      return;
    }
    console.log(`\nAverage ${summary.average} Neurons, highest ${summary.highest}.`);
    console.log(`Set ASK_CALL_NEURONS to ${summary.perQuestion}. About ${summary.perDay} questions fit in ${SpikeNeurons.SHARE * 100}% of the free ${SpikeNeurons.FREE_DAILY} Neurons a day (ASK_DAILY_NEURONS ${SpikeNeurons.FREE_DAILY * SpikeNeurons.SHARE}).`);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await SpikeNeurons.run(process.argv.slice(2));
}
