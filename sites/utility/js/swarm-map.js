// The swarm this site belongs to: the 11 agents of the three linked demo sites, grouped
// by the site that publishes them, and who may call whom.
//
// It is a fixed copy of what the three published networks say, so the page can draw the
// whole swarm without contacting a partner site before the visitor agrees (spec 3.2,
// "Consent"). sites/utility/tests/swarm-graph.test.mjs checks it against each site's
// .network.json, so a changed network fails the tests until this file follows.
//
// This file is the same on all three sites.

/**
 * The swarm's sites, agents and calls, as plain data.
 */
export class SwarmMap {
  /**
   * The three sites, in the order the graph draws them. logo is the shape js/brand-logos.js
   * draws for the site. color is each site's own brand colour, as in its styles.css. glow is a lighter shade of it for the graph's dark
   * background.
   */
  static SITES = [
    {network: "emberwick_energy", name: "Emberwick Energy", logo: "ember", color: "#9a3412", glow: "#fb923c"},
    {network: "heatwright_installers", name: "Heatwright Home Energy", logo: "fan", color: "#0f5132", glow: "#34d399"},
    {network: "fernbrook_grants", name: "Fernbrook Retrofit Grants", logo: "leaf", color: "#3730a3", glow: "#a5b4fc"},
  ];

  /**
   * Every agent: its network, its name there, a short label for the graph and one plain
   * line on its job, which the tooltip shows. The front agent of each network is the one other sites reach.
   */
  static AGENTS = [
    {network: "emberwick_energy", name: "emberwick_assistant", label: "Assistant", front: true, does: "Answers you and hands work to the specialists."},
    {network: "emberwick_energy", name: "tariff_advisor", label: "Tariffs", does: "Works out which tariff suits this account."},
    {network: "emberwick_energy", name: "usage_analyst", label: "Usage", does: "Reads the account's usage, month by month."},
    {network: "emberwick_energy", name: "retrofit_planner", label: "Retrofit", does: "Plans a heat pump or solar upgrade with the installer and grants partners."},
    {network: "heatwright_installers", name: "heatwright_assistant", label: "Assistant", front: true, does: "Answers for the installer and hands work to its engineers."},
    {network: "heatwright_installers", name: "heat_pump_engineer", label: "Heat pump", does: "Sizes and prices an air-source heat pump for one home."},
    {network: "heatwright_installers", name: "solar_designer", label: "Solar", does: "Picks and prices a solar panel system for one home."},
    {network: "fernbrook_grants", name: "fernbrook_assistant", label: "Assistant", front: true, does: "Asks each grant scheme whether you fit, then puts the answers together."},
    {network: "fernbrook_grants", name: "heat_pump_grant_agent", label: "Heat pump grant", does: "Knows the heat pump grant scheme and checks eligibility."},
    {network: "fernbrook_grants", name: "solar_starter_agent", label: "Solar Starter", does: "Knows the Solar Starter scheme and checks eligibility."},
    {network: "fernbrook_grants", name: "warm_walls_agent", label: "Warm Walls", does: "Knows the Warm Walls insulation scheme and checks eligibility."},
  ];

  /**
   * Who may call whom, as [caller, called] keys. A call into another network always
   * reaches its front agent, and the visitor is asked first.
   */
  static CALLS = [
    ["emberwick_energy/emberwick_assistant", "emberwick_energy/tariff_advisor"],
    ["emberwick_energy/emberwick_assistant", "emberwick_energy/usage_analyst"],
    ["emberwick_energy/emberwick_assistant", "emberwick_energy/retrofit_planner"],
    ["emberwick_energy/retrofit_planner", "emberwick_energy/usage_analyst"],
    ["emberwick_energy/retrofit_planner", "heatwright_installers/heatwright_assistant"],
    ["emberwick_energy/retrofit_planner", "fernbrook_grants/fernbrook_assistant"],
    ["heatwright_installers/heatwright_assistant", "heatwright_installers/heat_pump_engineer"],
    ["heatwright_installers/heatwright_assistant", "heatwright_installers/solar_designer"],
    ["heatwright_installers/heatwright_assistant", "fernbrook_grants/fernbrook_assistant"],
    ["heatwright_installers/heat_pump_engineer", "emberwick_energy/emberwick_assistant"],
    ["fernbrook_grants/fernbrook_assistant", "fernbrook_grants/heat_pump_grant_agent"],
    ["fernbrook_grants/fernbrook_assistant", "fernbrook_grants/solar_starter_agent"],
    ["fernbrook_grants/fernbrook_assistant", "fernbrook_grants/warm_walls_agent"],
    ["fernbrook_grants/fernbrook_assistant", "heatwright_installers/heatwright_assistant"],
  ];

  /**
   * Calls made over A2A 1.0, as "caller>called" keys: the called site's own server answers
   * and none of its agents run in this browser. Each site's links.json names its own.
   */
  static A2A = new Set([
    "emberwick_energy/retrofit_planner>heatwright_installers/heatwright_assistant",
    "heatwright_installers/heat_pump_engineer>emberwick_energy/emberwick_assistant",
  ]);

  /**
   * Whether a call goes over A2A rather than loading the partner's network here.
   *
   * :param from: The caller's key.
   * :param to: The called agent's key.
   * :return: True for an A2A call.
   */
  static viaA2a(from, to) {
    return SwarmMap.A2A.has(`${from}>${to}`);
  }

  /**
   * What each site action and MCP tool does, as a plain phrase that starts with a verb:
   * "read the account". The names are as AnswerPath gives them, without "website_" or
   * "mcp_". sites/utility/tests/swarm-graph.test.mjs checks every tool has words.
   */
  static TOOLS = {
    get_account_state: "read the account",
    compare_tariff: "show a tariff comparison on the page",
    switch_tariff: "switch the tariff",
    ask_partner_a2a: "ask a partner site over A2A",
    list_tariffs: "look up the tariffs",
    estimate_yearly_costs: "work out yearly costs",
    estimate_heat_pump_running_cost: "work out heat pump running costs",
    get_installer_state: "read the installer's page",
    estimate: "work out an estimate",
    set_estimate: "put an estimate on the page",
    request_survey: "book a survey",
    list_products: "look up the products",
    get_grants_state: "read the grants page",
    list_grants: "look up the grants",
    check_eligibility: "check eligibility",
    check_scheme: "check the scheme's rules",
    set_eligibility_answers: "fill in the eligibility answers",
    start_application: "start an application",
  };

  /** Verbs whose past tense is not the verb with "ed". */
  static PAST = {read: "read", put: "put"};

  /**
   * Say what a tool does, in plain words.
   *
   * :param name: The tool's name, as AnswerPath gives it.
   * :param done: True for the past tense: "read the account", "booked a survey".
   * :return: The phrase. A tool not in TOOLS reads "use" and its name in words.
   */
  static toolWords(name, done = false) {
    const plain = String(name || "").replace(/^(website_|mcp_)/, "");
    const words = Object.hasOwn(SwarmMap.TOOLS, plain) ? SwarmMap.TOOLS[plain] : `use ${plain.replace(/_/g, " ")}`;
    if (!done) {
      return words;
    }
    const [verb, ...rest] = words.split(" ");
    const past = Object.hasOwn(SwarmMap.PAST, verb) ? SwarmMap.PAST[verb] : `${verb}${verb.endsWith("e") ? "d" : "ed"}`;
    return [past, ...rest].join(" ");
  }

  /**
   * Name an agent across the swarm.
   *
   * :param network: The agent's network name.
   * :param name: The agent's name in that network.
   * :return: The key, such as "emberwick_energy/tariff_advisor".
   */
  static key(network, name) {
    return `${network}/${name}`;
  }

  /**
   * Find an agent by its key.
   *
   * :param key: A key from key().
   * :return: The agent, or null when the swarm has none by that key.
   */
  static agent(key) {
    return SwarmMap.AGENTS.find((agent) => SwarmMap.key(agent.network, agent.name) === key) || null;
  }

  /**
   * Find a site by its network name.
   *
   * :param network: The network name.
   * :return: The site, or null.
   */
  static site(network) {
    return SwarmMap.SITES.find((site) => site.network === network) || null;
  }

  /**
   * Give the key of a network's front agent.
   *
   * :param network: The network name.
   * :return: The key, or "" when the swarm has no such network.
   */
  static front(network) {
    const agent = SwarmMap.AGENTS.find((candidate) => candidate.network === network && candidate.front);
    return agent ? SwarmMap.key(agent.network, agent.name) : "";
  }
}
