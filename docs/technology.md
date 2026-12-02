# Technology at a glance

A map of the technologies in this repository and how each is used. For depth, see `architecture.md`, `development.md` and `deployment.md`. Update this page in any change that adds or alters a technology.

## The shape of it

Three fictional sites (Emberwick Energy, Heatwright Home Energy, Fernbrook Retrofit Grants) form one swarm. Each is a static folder of plain HTML, CSS and JavaScript modules, with no dependencies and no bundler. Each runs its own AI agents in the visitor's browser, calls the visitor's chosen AI provider with the visitor's own key, and can ask the other two sites for help after the visitor agrees.

```text
visitor ─ page ─ App.page (state + operations) ─ site actions (website_*)
            └─ runtime (vendored) ─ agents from the .hocon network
                  ├─ visitor's LLM router (key stays in the browser)
                  ├─ own site's /mcp (read-only public data)
                  ├─ partner's network, fetched and run here after consent
                  └─ partner's A2A server, asked one skill after consent
```

## Agent technology

| Technology | What it does here | How it is implemented |
| --- | --- | --- |
| Agentic web specification (MVP 0.2) | The standard every site conforms to | Rules in `docs/hackathon/`; `scripts/check-conformance.mjs` checks them |
| Neuro SAN HOCON | The agent network's source: agents, instructions, tools | One `<network>.hocon` per site; the build writes the resolved, data-only `<network>.network.json` |
| Agentify runtime (vendored) | Parses networks, runs the agent loop, asks consent | `tools/agentify-website/runtime`, copied into each site by `npm run sync-runtime`; never edited |
| AAOSA | Fernbrook's routing: ask every scheme agent, then fulfil those that said yes | `Determine` and `Fulfill` modes in the grants network |
| Agent manifest, `links.json`, peer policy | Public description of a site's networks, partners and allowed origins | `agent-manifest.json` per site, `closed` peer policy, `allowed_peers` list |
| Site actions (`website_*`) | Let agents read and change the page | `site-actions.js` registers the same `App.page` methods the buttons call; effects are `read`, `write` or `irreversible` |
| Confirmation dialogs | The visitor, not the model, confirms changes that cannot be undone | `DIALOGS` and `reviewDetails` in each `site.js`, with a read-only check function |
| MCP over JSON-RPC (`/mcp`) | Read-only public tools for agents and partners | `server/` answers `/mcp` over each site's own `js/*-data.js` and `js/*-rules.js` |
| Loading a partner's network | A partner's network runs in the caller's browser | Exact network URL in the agent's `tools`, consent card first, request under 140 characters with no personal details |
| Bridge (`bridge/`) | Lets other agent sites run this site's actions | Generated `action-bridge.html` and `.well-known/` discovery files |
| Bring-your-own-key inference | The visitor's AI provider, model and key | The runtime's settings panel; the key goes only to the chosen router |
| Provider protocol choice (`js/llm-protocol.js`) | Works with Anthropic Messages endpoints such as Claude on Azure AI Foundry | Wraps the page's `fetch`: translates the runtime's OpenAI-style request and streamed reply; key sent as `x-api-key` to the same provider only |

## Page technology

| Technology | What it does here | How it is implemented |
| --- | --- | --- |
| Page object (`js/app.js`) | One set of rules per site | State plus one method per operation; operations refuse with `{ok: false, reason, field}` |
| Data and rules modules | Business facts and calculations | `js/*-data.js` and `js/*-rules.js`, shared by page, assistant and MCP server |
| Answer path (`js/answer-path.js`) | Turns the runtime's trace into one tree per visitor message | Reads trace events; nothing is sent anywhere |
| Swarm graph (`js/swarm-graph.js`, `js/swarm-map.js`) | "The swarm at work": the 11 agents lit as they work, with tooltips | SVG and DOM drawn in the page from the answer path |
| Developer log (`js/dev-log.js`) | Raw trace, scoped to the answer on show | Filters over the runtime's own log |
| Chat sessions (`js/chat-sessions.js`) | A list of this visit's chats | Page memory only; swaps messages and history |
| Partner approval menu (`js/partner-approval.js`) | Ask before each partner contact, or approve automatically | Defaults to asking on every load; automatic contacts stay listed in the chat and trace |
| Live chat (`js/live-chat.js`) | Steps and the answer as it is written | Reads trace events and stream chunks |
| Generative figures (`js/openui.js`) | Stat tiles, meters, tables and charts from a model's `openui` block | Own small parser and renderer for OpenUI Lang, checked against a fixed library; the model never supplies markup |
| Chat forms (`js/chat-forms.js`) | Keeps forms in the chat to dropdowns, with no personal fields | Rewrites each runtime form as it appears |
| Prompt hints, chat box, scroll (`js/prompt-hints.js`, `js/chat-box.js`, `js/chat-scroll.js`) | Suggested follow-ups, a growing input, long answers held at their start | Small DOM modules attached after boot |
| Voice input (`js/voice-input.js`) | Speak a request | Browser Web Speech API, on-device when possible; only fills the box, never sends |
| Themes (`js/theme.js`) | Dark by default, light switch | `data-theme` on `<html>` and CSS variables; choice kept in local storage per site |
| Design (`design.css`, `ground.css`, `variant.css`, `js/brand-logos.js`) | Each site's own look from a shared core | System fonts only; logos drawn in SVG |
| Phone layout (`mobile.css`, `js/mobile.js`) | One screen at a time with a tab bar | Linked for screens up to 760px; same page and rules |
| Safety checks page (`/lab/`) | Shows invalid network, cycle, over-budget and denied-origin stops, and four ledger tamper checks | Test networks run on an in-page mock model; no key |

## Hosting and security

| Technology | What it does here | How it is implemented |
| --- | --- | --- |
| Cloudflare Workers | Serve each site's static files, `/mcp` and `/a2a` | One config per site in `deploy/cloudflare/`; entry in `server/worker.mjs` |
| `_headers` | CORS for public artifacts and a restrictive Content-Security-Policy | Per site; scripts only from the site, no eval, partners named in `frame-src`; checked by `csp.test.mjs` |
| `origins.json` | Each site's origin per environment | `npm run origins -- <local\|local-ipv6\|production>` rewrites partner origins everywhere |
| Local server (`npm run serve`) | Serves all three sites with the headers a host must send | `scripts/serve-all.mjs` |
| GitHub Actions | Check every push to `dev`, and deploy every push to `production` | `.github/workflows/ci.yml` and `deploy-production.yml` |
| Branches | `dev` carries local origins; `production` is deployed | See `CLAUDE.md` |

## Build, test and checks

| Technology | What it does here | How it is implemented |
| --- | --- | --- |
| Build (`npm run build`) | Writes network JSON, discovery files and bridge | `scripts/build-all.mjs` over the vendored skill's scripts |
| Node test runner (`npm test`) | Tests with no model | Real runtime and page code against a scripted model, plus the MCP and A2A servers |
| Browser tests (`npm run test:e2e`) | Workflows in a real browser, including a colour audit in both themes | `e2e/` on a scripted router; no key |
| Drift checks (`npm run check`) | Fails on stale generated files, differing runtime or kit copies, or a failed conformance check | `build-all --check`, `sync-runtime --check`, `sync-kits --check`, `check-conformance` |
| Shared kits (`kits/`) | One source for code every site needs | `npm run sync-kits` copies each kit into every site's `kits/` |
| Live check (`npm run conformance:live`) | Fetches the hosted sites and checks CORS, the bridge and each A2A server | `scripts/check-conformance.mjs --live` |

## Audit ledger (`kits/ledger`)

| Technology | What it does here | How it is implemented |
| --- | --- | --- |
| Hash chain | Makes edits, reordering and removal visible | Each block holds the hash of the one before; SHA-256 over RFC 8785 canonical JSON (`jcs.js`) |
| ES256 signatures (WebCrypto) | Shows which agent wrote each block | One non-extractable P-256 key per agent plus a runtime key, made on each page load; delegations are countersigned |
| Merkle root (RFC 6962) | One short value for the whole chat; shows a block cut off the end | `LedgerMerkle` in `ledger-verify.js` |
| Capture | Records what the runtime did without editing it | Trace listener, action-registry wrapper, consent hook and `fetch` wrapper (`ledger.js`, wired in `site.js`) |
| A2A Message and Task envelopes | Standard vocabulary for agent-to-agent blocks | Digests only; borrowed shapes, no network binding |
| A2A call blocks | Record what a partner answered | `observeA2a`: request, Task and receipt as digests, the partner's key and each verification |
| Verifier | Checks a chain in the page or from the command line, and re-checks receipts | One module, `ledger-verify.js`, used by the page and `npm run verify-ledger` |
| Ledger tab (`ledger-view.js`) | Lists blocks, links them to graph nodes, verifies, downloads | Drawn with `textContent` only, linked to the swarm graph by agent name |

## A2A (`kits/a2a`)

| Technology | What it does here | How it is implemented |
| --- | --- | --- |
| A2A 1.0, JSON-RPC binding | Lets any A2A client talk to a site | `A2aServer` in `kits/a2a/a2a.js`: `SendMessage` runs one skill and returns a final Task; no task is kept |
| Signed Agent Card | Lets a client check the card came from the site | ES256 JWS over RFC 8785 JSON (`a2a-jws.js`); `kid` is an RFC 7638 thumbprint; key set at `/.well-known/jwks.json` |
| Skills | What a client can ask | One per MCP tool, same schema and same data and rules modules (`server/a2a-sites.mjs`) |
| Signed receipts | Prove what a partner answered to which request | `a2a-receipt.js`: a JWS over request and Task digests, checked against the card's key |
| `website_ask_partner_a2a` | Lets Emberwick's planner ask Heatwright, and Heatwright's engineer ask Emberwick | `A2aPartner` in `kits/a2a/a2a-partner.js`: allowed-peer, 140-character and personal-detail checks, the runtime's consent card, per-message limits, a timeout, and card and receipt checks |
| Personal-detail screen | Keeps an email address, phone number or reference code out of requests | `PersonalDetails` in `kits/a2a/personal-details.js`; it cannot recognise a name |
| "Ask <site>" skill | Lets an outside client ask a site a plain-text question | `server/ask-site.mjs`: the site's network on the server with the real agent loop, Workers AI `gpt-oss-120b`, MCP tools only, a daily Neuron cap and a per-address rate limit |
| Signing key | Proves the card's origin | Worker secret `A2A_SIGNING_KEY`, installed by `npm run a2a-key`; a throwaway made in memory locally |
| Official A2A JS SDK | Proves real interoperability | Dev dependency only; used in `server/tests/a2a.test.mjs` and `a2a-sites.test.mjs` |
