# Open Agentic Energy

Deciding on a heat pump means asking an installer what it costs to fit, a grants body what help there is, and your energy supplier what it would cost to run on your tariff. Each answer sits on a different website, and each site's assistant knows only its own site.

This repository holds three linked open agentic websites for the [Open Agentic Web Challenge](https://cognizant-agenticweb.devpost.com/): an energy supplier, a heat pump and solar installer, and a retrofit grants body. Each publishes a Neuro SAN agent network. When a customer asks their supplier "should I get a heat pump?", the supplier's assistant loads the grants body's network into the customer's browser and asks the installer's own server a question over A2A, each after the customer agrees. The answer has figures from all three sites. The companies, tariffs, prices and grants are fictional.

| Logo | Site | Live | Network |
| --- | --- | --- | --- |
| <img src="sites/utility/favicon.svg" width="28" height="28" alt="Emberwick's ember logo"> | Emberwick Energy, the supplier (the site entered) | [emberwick-energy](https://emberwick-energy.open-agentic-energy.workers.dev/) | `emberwick_energy`, 4 agents |
| <img src="sites/installer/favicon.svg" width="28" height="28" alt="Heatwright's fan logo"> | Heatwright Home Energy, the installer | [heatwright-installers](https://heatwright-installers.open-agentic-energy.workers.dev/) | `heatwright_installers`, 3 agents |
| <img src="sites/grants/favicon.svg" width="28" height="28" alt="Fernbrook's leaf logo"> | Fernbrook Retrofit Grants, the grants body | [fernbrook-grants](https://fernbrook-grants.open-agentic-energy.workers.dev/) | `fernbrook_grants`, 4 agents |

## Try it

1. Open [Emberwick Energy](https://emberwick-energy.open-agentic-energy.workers.dev/), scroll to "Ask Emberwick Energy" and open AI model settings. Paste an OpenRouter key, preferably one with a low spending limit, and choose Save and start. The key stays in your browser and goes only to OpenRouter. Other providers work too: see [docs/development.md](docs/development.md).
2. Ask: *I'm thinking about a heat pump for my 95 square metre semi-detached house. What would it cost to fit and to run, and is there a grant?*
3. Two cards ask before Heatwright and Fernbrook are contacted. Each shows the whole request the partner will read. Choose Allow on both.
4. In about a minute you get the fitting price (£9,200 to £11,200 for an 8 kW pump), the £5,000 heat pump grant and what Fernbrook still needs to know, and the running cost (Heat Pump Saver at £1,617.79 a year, £145.92 less than the cheapest tariff now).

"The swarm at work" beside the chat draws the 11 agents as a live graph while the answer is made. Point at an agent or a call for a plain account of what it did, and open the Ledger tab for a signed record you can verify, or open the full-screen chain view to see every block of every chat joined hash to hash.

Without a key, the [Safety checks page](https://emberwick-energy.open-agentic-energy.workers.dev/lab/) runs on an in-page mock model and shows the runtime stopping an invalid network, a composition cycle, an over-budget request and a denied origin. It also shows the ledger catching four kinds of tampering.

## How it works

- Each site publishes its agents as declarative data: HOCON in `sites/*/*.hocon`, resolved to JSON. The reference runtime, an unedited copy of the hackathon's own, runs the network in the visitor's browser with the visitor's key.
- Agents read facts only through the page's own functions (site actions) or the site's read-only MCP server at `/mcp`. Prices and amounts never appear in an agent's instructions.
- The assistant cannot switch a tariff, request a survey or start an application by itself. The site's own dialog shows the real figures first, and nothing happens unless the visitor confirms.
- Partners are reached two ways, each after a consent card. The specification's way loads the partner's network and runs it in the visitor's browser, so the partner never sees the key. A2A 1.0 asks the partner's own server for one skill and checks its signed Agent Card and the signed receipt on the answer. Emberwick and Heatwright ask each other over A2A. Every site that calls another also keeps a load-and-run link, which the specification requires.
- Every page works with no assistant and no key.

The agents, actions and cross-site calls are in [docs/architecture.md](docs/architecture.md), and the technologies behind them in [docs/technology.md](docs/technology.md).

## Compliance with the hackathon rules

**Last checked: 6 December 2026**, on `feat/ledger-chain-view` (a restyled Ledger tab and a full-screen chain view; no row changes, one more browser workflow and six more tests), against the [official rules](https://cognizant-agenticweb.devpost.com/rules) and [updates](https://cognizant-agenticweb.devpost.com/updates) as read that day, and the specification as it stood when the submission period opened. Earlier branches are in `git log`.

The hosted sites meet every requirement the rules set for the submitted URL and every check in section 6 of the specification. Stage one of judging is a pass or fail on those. Two MUSTs in section 3.1 are met only in part, and two things are not done yet.

| Where | Status |
| --- | --- |
| Entry requirements (public network `.json`, runtime, interface, optional key settings, working with other sites) | Met |
| Specification section 6 (all seven checks) | Met |
| Section 3.1: show the destination and arguments before a write | In part. Irreversible actions do. Writes the visitor can undo on the page (a comparison, an estimate) run without a preview |
| Section 3.1: finite limits on elapsed time | In part. Steps, calls and concurrency are bounded, but a partner that accepts the connection and never answers leaves the chat waiting until the page is reloaded |
| Demo video, under two minutes, narrated by the entrant | Not done yet (issue #10, script in `docs/devpost/demo_script.md`) |
| The Devpost entry, by 11 January 2027, 16:00 UTC | Not done yet (issues #12 and #13, text in `docs/devpost/description.md`) |

Both partial MUSTs come from the reference runtime, which this project does not edit. The audit ledger and A2A are extras beyond the specification, and their limits are listed with the others in the [conformance checklist](docs/hackathon/conformance_checklist.md), which maps every requirement to where it is met and how to check it.

How it was checked:

- `npm run check`: 50 conformance checks on the built files.
- `npm run conformance:live -- --env production`: 80 checks on the hosted sites: CORS, manifests, networks, the bridge, each page's Content-Security-Policy, and each site's A2A Agent Card, preflight and signed `SendMessage`.
- `check_partner.mjs` on every cross-site call from its real caller.
- `npm test` (443 tests) and `npm run test:e2e` (28 browser workflows in Chromium), all passing.
- Browser checks with a live key (OpenRouter, `openai/gpt-6-luna`), recorded on issues #4 to #8.

Every branch updates this section before it merges into `dev`: the date, the branch, any row it affects, and any count it changes. Before submitting, read the Devpost rules and updates again and compare the specification with upstream.

## Shared with the community

- Three read-only MCP servers, one on each site's origin at `/mcp`, built on the same data and rules as the pages. They take no personal detail and never return a customer's account.
- Three published agent networks that any conforming runtime can load as partners.
- [`kits/a2a`](kits/a2a/README.md): a dependency-free A2A 1.0 server and client with signed Agent Cards and receipts, checked against the official A2A JS SDK.
- [`kits/ledger`](kits/ledger/README.md): a dependency-free audit ledger for an agent swarm, with a standalone verifier (`npm run verify-ledger`).
- `js/swarm-graph.js` and `js/answer-path.js`: draw a swarm as a live graph from the runtime's trace, as plain SVG.
- `e2e/scripted-router.mjs`: runs a whole multi-site swarm in a real browser with no model and no key.

## Run it locally

Node.js 22 or newer. The sites need nothing installed. The tests of the A2A servers use the official A2A SDK (`npm ci`), and the browser tests use e2e.

```shell
npm run build      # write the published network files
npm test           # 443 tests, no LLM
npm run test:e2e   # 28 browser workflows on a scripted model
npm run check      # generated files, runtime copies and conformance
npm run serve      # the three sites, each with /mcp and /a2a
```

Then open http://127.0.0.1:8080/ (supplier), http://localhost:8081/ (installer) and http://localhost:8082/ (grants), and add your own key in AI model settings to chat.

## Documentation

- [CLAUDE.md](CLAUDE.md): the rules for working in this repository.
- [docs/architecture.md](docs/architecture.md): sites, agents, actions, cross-site calls.
- [docs/technology.md](docs/technology.md): each technology and how it is used.
- [docs/development.md](docs/development.md): local setup, trying with a key, changing things, tests.
- [docs/deployment.md](docs/deployment.md): hosting and going to production.
- [docs/hackathon/](docs/hackathon/README.md): the rules digest, the specification and the conformance checklist.

## Licence

Apache 2.0. See [LICENSE](LICENSE) and [NOTICE](NOTICE). The browser runtime, build scripts and templates under `tools/agentify-website/` and each site's `runtime/` come from [cognizant-ai-labs/agentic-web](https://github.com/cognizant-ai-labs/agentic-web) and [nsdeploy](https://github.com/cognizant-ai-lab/nsdeploy), both Apache 2.0.
