# Devpost submission draft

The text for the Devpost form (issue #11). Check it against the Devpost rules, the updates page and the live sites before pasting it in. The facts come from the repository on 2 December 2026: change them here when the sites change.

## Form fields

| Field | Value |
| --- | --- |
| Public URL | https://emberwick-energy.open-agentic-energy.workers.dev/ |
| Repository | https://github.com/arijitgupta42/open-agentic-energy (public before submitting, issue #9) |
| Video | YouTube link, under two minutes, narrated by the entrant (issue #10) |
| Screenshots | `docs/screenshots/` (see the list at the end) |
| Mozilla Otari | Not used. Leave the Otari email and feedback fields blank. |

## Description

Paste everything from "Open Agentic Energy" down to the end of "Known limits". Devpost renders Markdown headings, lists and links but not always tables, so this section has none.

### Open Agentic Energy

Deciding on a heat pump means asking an installer what it costs to fit, a grants body what help there is, and your energy supplier what it would cost to run on your tariff. Each answer sits on a different website, and each site's assistant knows only its own site.

Open Agentic Energy is three linked open agentic websites: an energy supplier, a heat pump and solar installer, and a retrofit grants body. Each publishes a Neuro SAN agent network. When a customer asks their supplier "should I get a heat pump?", the supplier's assistant loads the grants body's network into the customer's own browser and asks the installer's own server a question over A2A, each after the customer agrees. The answer has figures from all three sites. The companies, tariffs, prices and grants are fictional.

- [Emberwick Energy](https://emberwick-energy.open-agentic-energy.workers.dev/), the supplier and the site entered: 4 agents.
- [Heatwright Home Energy](https://heatwright-installers.open-agentic-energy.workers.dev/), the installer: 3 agents.
- [Fernbrook Retrofit Grants](https://fernbrook-grants.open-agentic-energy.workers.dev/), the grants body: 4 agents.

### Try it

Chatting needs a model key of your own, because every visitor brings their own. The Safety checks page needs none.

1. Open Emberwick Energy, scroll to "Ask Emberwick Energy" and open AI model settings. Paste an OpenRouter key, preferably one with a low spending limit, and choose Save and start. The key stays in your browser and goes only to OpenRouter.
2. Ask: "I'm thinking about a heat pump for my 95 square metre semi-detached house. What would it cost to fit and to run, and is there a grant?"
3. Two cards ask before Heatwright and Fernbrook are contacted. Each shows the whole request the partner will read. Choose Allow on both.
4. In about a minute you get the price to fit (£9,200 to £11,200 for an 8 kW pump), the £5,000 heat pump grant and what Fernbrook still needs to know, and the running cost: Heat Pump Saver at £1,617.79 a year, £145.92 less than the cheapest tariff now.

"The swarm at work" beside the chat draws all 11 agents as a live graph while the answer is made. Point at an agent or a call to see what it did for that answer. The Ledger tab beside it holds a signed record of the answer that you can verify.

Without a key, the [Safety checks page](https://emberwick-energy.open-agentic-energy.workers.dev/lab/) runs on an in-page mock model. It shows the runtime stopping an invalid network, a composition cycle, an over-budget request and a denied origin, and the ledger catching an edited, reordered, forged and dropped block.

### What a visitor can do

Every page works on its own, with no assistant and no key. The assistant uses the same functions as the page's buttons, so both follow one set of rules.

- Emberwick: see 12 months of usage, compare tariffs and switch tariff.
- Heatwright: get an estimate for a heat pump or solar panels and request a free survey.
- Fernbrook: check eligibility for three schemes and start an application.

A switch, a survey request or an application cannot be undone. The assistant cannot do any of them by itself: the site's own dialog shows the real figures first, and nothing happens unless the visitor confirms. Writes that can be undone, such as showing a comparison, run straight away.

Every assistant also takes spoken requests, using only the browser's own speech recognition. The words appear in the chat box and nothing is sent until the visitor presses Send. Speech never answers a confirmation dialog or a consent card.

### The 11 agents

All 11 run in the visitor's browser. The front agent of each site talks to the visitor. Specialists never see the chat, and only front agents change anything on a page.

- Emberwick: `emberwick_assistant`, `tariff_advisor` (ranks the tariffs the account can have), `usage_analyst` (usage patterns and heat pump running costs) and `retrofit_planner` (asks Heatwright, Fernbrook and `usage_analyst`, then sets their figures side by side with each source named, adding none together).
- Heatwright: `heatwright_assistant`, `heat_pump_engineer` (heat loss, pump size and price) and `solar_designer`.
- Fernbrook: `fernbrook_assistant` and one agent for each scheme: the £5,000 Heat Pump Grant, the £1,200 Solar Starter grant and the Warm Walls insulation voucher of up to £2,000.

Fernbrook's schemes overlap, since a heat pump question can touch both the heat pump grant and the insulation voucher. So its front agent uses AAOSA, Neuro SAN's Determine and Fulfill protocol: it asks every scheme agent whether its scheme fits, then asks only those that said yes to check the visitor's answers. Emberwick and Heatwright use plain delegation, because their specialists have separate jobs.

On a live run of the heat pump question, the view counted 11 agent runs on 3 sites, 10 MCP calls and 27 model calls, in 68 seconds.

### How the sites work together

- A partner's network can be loaded and run in the visitor's browser, which is the specification's way. The partner never receives the visitor's key and cannot choose what the visitor pays for.
- Two links use A2A 1.0 instead: Emberwick asks Heatwright, and Heatwright asks Emberwick. The partner's own server answers, with a signed Agent Card and a signed receipt that the caller checks against the key in the card. Every calling site keeps one load-and-run link as well.
- Each contact happens only after the visitor agrees on a card that shows the whole request, and a request never holds a name, email, phone number or reference.
- Agents read facts only through registered site actions or the site's read-only MCP server, which call the same rules as the page. Prices and amounts never appear in an agent's instructions.
- Each site keeps a tamper-evident ledger of what its agents did: a signed hash chain with a Merkle root, shown in a tab, downloadable, and checked by a standalone command.

### How it meets the specification

- A two-agent network and manifest on an HTTPS host: Emberwick publishes four agents, `agent-manifest.json` and `links.json` on Cloudflare Workers.
- Runs in a browser on the site's router, with BYOK: OpenRouter with `openai/gpt-6-luna` by default, any OpenAI-compatible provider that allows browser calls, or an Anthropic Messages endpoint such as Claude on Azure AI Foundry.
- An internal agent and a grounded capability: `emberwick_assistant` asks `usage_analyst`, which calls the MCP tool `estimate_heat_pump_running_cost`.
- An exact named network from a second origin, after approval: `retrofit_planner` loads `fernbrook_grants` after its own card.
- The second site never gets the key or changes the router: checked in the browser's network log and by a browser test.
- Private context stays away from the peer: no network declares a private-context allow rule, and partners receive only the request text the card showed.
- Visible errors for an invalid network, a cycle, an over-budget request and a denied origin: the Safety checks page.

Peer policy is closed on every site: each manifest lists the partner origins it may contact, and the runtime refuses any other.

### Shared with the community

- Three read-only MCP servers, one on each site's origin at `/mcp`, built on the same data and rules as the pages. They take no personal detail and never return a customer's account.
- Three published agent networks that any conforming runtime can load as partners.
- A dependency-free A2A 1.0 server and client kit, with signed Agent Cards and receipts, checked against the official A2A JS SDK.
- A dependency-free audit-ledger kit for any agent swarm, with a standalone verifier.
- A live graph of a swarm drawn from the runtime's trace as plain SVG, and a scripted router that runs a whole multi-site swarm in a real browser with no model and no key.

### Built with

Plain HTML, CSS and JavaScript modules with no runtime dependencies and no bundler; the agentic-web reference runtime and agentify-website skill (Apache 2.0); Cloudflare Workers for hosting, `/mcp` and `/a2a`; Node's test runner; and [e2e](https://github.com/e2e-inc/e2e) for browser tests.

443 tests run the real runtime and page code against a scripted model, and the MCP and A2A servers against hand-worked amounts. 28 browser workflows run in Chromium on a scripted router, so the real runtime, networks, consent cards, partner sites and servers all run with no key.

### Known limits

These come from the reference runtime, which this project does not edit.

- Writes that can be undone (compare a tariff, show an estimate, record eligibility answers) run without a preview. Only irreversible actions open a dialog.
- A partner network runs without the partner's site actions, so it answers from the partner's public MCP tools and cannot see a visitor's records there.
- After the visitor allows a partner, that partner's agents call the partner's own `/mcp` without a second card, because the runtime treats a network's own origin as the same site.
- A partner that accepts the connection but never answers leaves the chat waiting until the page is reloaded.
- The model provider must allow calls from a browser, and there is no publisher-funded model: every visitor brings their own key.
- A swarm answer costs more than a single assistant: the heat pump question took 27 model calls.
- The ledger and A2A are extras beyond the specification. The ledger detects tampering after the fact and cannot stop hostile code on the site's own origin. A receipt proves what the partner's origin answered, not that the origin is honest.
- Everything in each published network file, including the instructions, is public.

## Screenshots

At least one is required. In `docs/screenshots/` now:

- `05-internal-agent-call.jpg`: Emberwick's assistant asking `tariff_advisor`.
- `06-partner-consent-card.jpg`: the consent card before a partner is contacted.
- `18-composed-answer-with-mcp.jpg`: an answer composed from both partners' MCP figures.

Still to take: "The swarm at work" with all three sites lit and an A2A call drawn, the Ledger tab verified, a confirmation dialog, and the Safety checks page.
