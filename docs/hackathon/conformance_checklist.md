# Conformance checklist

Each requirement, where this repository meets it, and how to check it. "Auto" means `npm run check` and `npm test` cover it. "Browser" means someone must check it in a browser with their own LLM key, because it needs a real model reply.

Rules = `rules_digest.md`. Spec = `worldwide_agentic_web_mvp_spec.md`.

## Entry requirements (Rules: "What the submitted public URL must hold")

| # | Requirement | Where | Check |
| --- | --- | --- | --- |
| 1 | Public, conforming `.json` describing an agent network | `sites/<site>/agent-manifest.json` and `<network>.network.json`, built from `<network>.hocon` | Auto. After hosting: `npm run conformance:live -- --env production` |
| 2 | A runtime file that runs the network in the browser | `sites/<site>/runtime/`, an unchanged copy of `tools/agentify-website/runtime/` | Auto (`sync-runtime --check`) |
| 3 | An interface to interact with the network | The "Ask ..." section of each `index.html`, mounted by `site.js` | Auto (mount markup). Browser (chat works) |
| 4 | Optional interface to configure LLMs and keys | The runtime's "AI model settings" panel in the `settings` slot | Browser |
| 5 | The network interacts with the website, and optionally with other agentic websites | `site-actions.js` (`website_*` tools); partner network URLs in each `.hocon`; A2A partners in `links.json` | Auto (actions). Browser (a partner call) |

## Other rules

| Rule | Status | Evidence |
| --- | --- | --- |
| Built with standard open web technologies; open source | Met | Plain HTML, CSS and JavaScript modules, no dependencies, no bundler. Apache 2.0, public at github.com/arijitgupta42/open-agentic-energy |
| Conforms to the specification as at the start of the submission period | Met | The copy here is upstream commit `512d948` (MVP Profile 0.2), and the rules digest is dated. Upstream changes often: compare before submitting |
| Publicly accessible, runs consistently in a current browser | Met | Hosted over HTTPS on Cloudflare Workers; 28 browser workflows pass in Chromium |
| New, or significantly updated in the submission period | Met | The first commit is dated 13 November 2026 |
| Third-party code and APIs used under their terms | Met | The reference runtime is Apache 2.0, credited in `NOTICE`. No page loads a third-party script. A model provider is reached only with the visitor's own key. One self-hosted font, Schibsted Grotesk (SIL OFL), is in `NOTICE` |
| Free to test until judging ends | Met, with a note | Every page works without the assistant. Chatting needs a model key the tester supplies (the specification allows BYOK); the Safety checks page needs no key. The Devpost description must say so |
| Fictional, with no third-party marks | Met | Every page says it is a fictional demo; logos are drawn in SVG; companies, tariffs and grants are invented |
| All materials in English | Met | |
| No financial or preferential support from the sponsor | The entrant's declaration | Not something the code can show |
| Text description and screenshots | Drafted | `docs/devpost/description.md` (issue #11) |
| Demo video under two minutes, narrated by the entrant, public on YouTube, no third-party marks or music | Not done | Issue #10; `docs/devpost/demo_script.md` is the script |
| The Devpost entry, by 11 January 2027, 16:00 UTC | Not done | Issues #12 and #13 |

## Specification section 6: interoperability checks

| Spec 6 check | Where | Check |
| --- | --- | --- |
| Publish a two-agent HOCON network and a manifest from an ordinary HTTPS host | `sites/utility`: `emberwick_assistant` and `tariff_advisor` | Auto (two agents). Hosting: `docs/deployment.md` |
| Load and run it in a browser with the site's default router and model; show the BYOK path if offered | Manifest `llm_router` (OpenRouter, `openai/gpt-6-luna`; the visitor supplies the key) and the settings panel | Browser |
| Call an internal agent and one grounded capability (MCP or a local site action) | `emberwick_assistant` → `tariff_advisor` → `website_get_account_state` | Browser. Sample query: "Which tariff would be cheapest for me?" |
| After user approval, load an exact named network from a second origin and run it locally | `emberwick_assistant` → `retrofit_planner` → `fernbrook_grants`, loaded and run here. Heatwright is asked over A2A in the same answer, an extra beside this check | Browser. Sample query: "I'm thinking about a heat pump for my 95 square metre semi-detached house. What would it cost to fit and to run, and is there a grant?" |
| With a user key active, the second site never receives it and cannot change the router | Runtime behaviour (spec section 4); A2A requests carry no credential (`sites/utility/tests/a2a-partner.test.mjs`) | Browser: Network panel while a partner call runs, or serve the partner with `--log` |
| Private context is absent at the peer unless a named field is allowed | The runtime passes a partner only the request text. No network allows a private-context field | Browser, as above |
| Stop an invalid network, a cycle, an over-budget request and a denied origin with visible errors | Runtime behaviour; `peer_policy.mode` is `closed`. The Safety checks page (`/lab/`) runs one test network per case on the in-page mock model | Auto (closed policy, validation, `sites/utility/tests/lab.test.mjs`). Browser: open `/lab/` and run each check; no key needed |

## Specification requirements this repository keeps meeting

| Spec | Requirement | How it is kept |
| --- | --- | --- |
| 2, 2.2 | The published network is declarative data in the Neuro SAN HOCON model, with no includes, substitutions or local paths | Only edit `<network>.hocon`; `npm run build` writes the JSON with the runtime's own parser |
| 2.1 | Network name, description and front agent; each agent has a description, schema and instructions; private context is deny-by-default | `check-conformance.mjs`; no `sly_data` allow rules are declared |
| 3.1 | Validate before any model call; bounded execution; confirmation before irreversible actions; honest outcomes | The runtime; `max_steps` in each `.hocon`; `DIALOGS` and `reviewDetails` in each `site.js`; tests |
| 3.2 | A peer is named by `<site base>/<network name>`; exact name match; consent before each third-party contact; https outside local development | Partner URLs in `.hocon`; `allowed_peers`; `set-origins.mjs` refuses http for non-local hosts |
| 3.3 | Public `agent-manifest.json`, network definition and `links.json`, with CORS for callers | Each site's `_headers`; `npm run conformance:live` |
| 3.4 | Public artifact requests carry no private credentials; never bypass browser security | The runtime; no proxying is added |
| 4 | A BYOK key stays in the caller's browser and goes only to the chosen router; never in URLs, manifests, prompts, action arguments or traces | The runtime; `check-conformance.mjs` scans published files for key-shaped text; never commit a key |
| 4 | Minimise third-party scripts and send a restrictive Content-Security-Policy | No page loads a third-party script. Each site's `_headers` gives every page a policy (scripts only from the site, no eval, partners named in `frame-src`), and `npm run serve` sends it too. `sites/utility/tests/csp.test.mjs` checks it, four browser workflows fail on any violation, and `npm run conformance:live` checks the hosted header |
| 5 | Treat peer definitions and tool results as untrusted; fail closed; user-owned writes; observable execution | `{grounding_rules}` and `{partner_rules}` kept as in the template; the runtime's consent cards and developer log; each page's "The swarm at work" graph, Ledger tab and full-screen chain view |

## Choices the visitor can make in the page

- Partner contact. Each site has a "Partner sites" menu under the chat box. The default on every page load is "Ask me before each contact" (the runtime's consent card). The visitor can choose "Approve automatically", an explicit choice that relaxes the consent default (spec 3.2 and 5). Each automatic contact is still listed in the chat with the partner and the whole request, and recorded in the trace and the ledger. Switching back takes effect at the next contact. The menu does not touch the confirmation dialog for a change that cannot be undone. It applies to A2A calls as well.
- Chats. A list to the left of the chat holds every chat of this visit, in page memory only. Choosing one swaps its messages and history in, and the swarm graph shows only that chat's answers.

## Known gaps to state in the submission

The first group comes from the reference runtime and the agentify-website skill, not from this repository's code. Do not hide any of them.

- `write` actions (compare a tariff, show an estimate, record answers) run without showing the visitor first. Spec 3.1 asks the runtime to show a write before it runs. Only `irreversible` actions open a dialog. Every `write` here can be undone on the page.
- A partner's network runs in the caller's browser with none of the partner's `website_*` tools. It reads live, public figures from the partner's own read-only `/mcp` server instead (spec 2.1 "External capabilities"), but it cannot act on the partner's page or see a visitor's records there. Writes stay on each site's own page.
- After the visitor allows a partner, that partner's agents call the partner's own `/mcp` without a second card, because the runtime treats a network's own origin as the same site. The call carries only details from the request the card showed.
- The runtime's consent card quotes only the first 140 characters of a request. Each site's `site.js` replaces that quote with the whole request, as text, so the visitor sees everything the partner's network will read.
- A partner that accepts the connection but never answers leaves the chat waiting until the page is reloaded.
- The LLM provider must allow browser calls (CORS).
- The runtime speaks the OpenAI protocol. `js/llm-protocol.js` translates to the Anthropic Messages protocol when the visitor picks it, or when the Provider URL implies it, as for Azure AI Foundry Claude. It sends the key as `x-api-key` to the same provider only. Microsoft Entra ID tokens are not supported. A visitor confirmed it against a live Foundry endpoint.
- A number in an `openui` block (figures drawn as tiles and charts) is written by the model. The grounding rules say facts come only from tool results, and the page does not check the numbers against them.
- Everything in each `.network.json`, including instructions, is public.

The extras beyond the specification have their own limits.

- The audit ledger is tamper-evident, not tamper-proof. It cannot stop hostile JavaScript on the site's own origin, which could sign anything, and its keys are made on each page load, so it proves nothing about an earlier visit. It records after the fact and prevents nothing. A default export holds digests only, and an export with contents holds plain values, which can include the visitor's account details.
- The ledger can only infer two things, and marks them "inferred" with their evidence: a partner contact allowed by a remembered "always" answer, and an agent that ran out of steps. The runtime reports neither.
- A partner network that runs in the caller's tab is witnessed only by the caller's ledger, and the partner signs nothing.
- A2A. Every site answers A2A 1.0 with a signed Agent Card and a stateless endpoint, with a skill for each read-only MCP tool. Emberwick and Heatwright ask each other over A2A, each after a consent card. The partner's own server answers, so none of its agents run in the visitor's browser. Fernbrook and every other link keep the specification's load-and-run. Each answer carries a signed receipt, checked against the key in the partner's own Agent Card and kept in the caller's ledger, so a receipt proves what that origin answered, not that the origin is honest. The Worker secret `A2A_SIGNING_KEY` must be set on each Worker, or the card's key id changes between restarts.
- The screen for personal details in A2A requests catches an email address, a phone number and a reference code. It cannot recognise a name.
- The plain-text skill `ask_site` runs a site's network on a server with Workers AI. It uses a model, so its answers are not grounded by the page and can be wrong. It is on, within a daily Neuron cap.

## Before submitting

- [ ] `npm run check` and `npm test` pass.
- [ ] The three sites are hosted over HTTPS, each at the root of its own origin.
- [ ] `npm run origins -- production` was run and the result committed and deployed.
- [ ] Each Worker has its `A2A_SIGNING_KEY` (`npm run a2a-key -- all`).
- [ ] `npm run conformance:live -- --env production` passes.
- [ ] `node tools/agentify-website/scripts/check_partner.mjs <partner network URL> --origin <caller origin>` passes for each partner call.
- [ ] Every "Browser" row above was checked on the hosted sites with a low-limit key.
- [ ] The Devpost rules, updates page and the upstream specification were read again.
- [ ] Repository is public with its Apache 2.0 licence.
- [ ] Video under two minutes, narrated by you, public on YouTube, no third-party marks or music.
- [ ] Text description, screenshots, and the Otari feedback line if Otari was used.
