# Architecture

## One pattern, three sites

Every site follows the hackathon's agentify-website skill (`tools/agentify-website/SKILL.md`):

```text
visitor ── page (index.html, js/app.js) ── App.page: state + operations
              │                               ▲
              │ mounts                        │ same methods
              ▼                               │
        runtime/ (browser) ── website_* tools ── site-actions.js
              │
              ├─ reads agent-manifest.json → <network>.network.json, links.json
              ├─ calls the visitor's LLM router with the visitor's key
              ├─ calls mcp_* tools on the site's own /mcp (read-only, public data)
              ├─ after the visitor agrees, loads a partner's network and runs it here
              └─ after the visitor agrees, asks a partner's A2A server one skill

host (Cloudflare Worker, or scripts/serve-all.mjs locally)
  ├─ every file in sites/<site>/ ── static, with the site's _headers
  ├─ /mcp ── server/ ── the same js/*-data.js and js/*-rules.js as the page
  └─ /a2a and the Agent Card ── server/a2a-sites.mjs ── the same MCP tools
```

- `App.page` (`js/app.js`) holds the state, renders it, and has one method per operation. Buttons, forms and the assistant all call these methods.
- `site-actions.js` registers those methods with the runtime. The names in the manifest's `actions.agentTools` become `website_<name>` tools.
- `<network>.hocon` says which agents exist, what they are told and which tools and partner networks they may call.
- `site.js` boots the runtime, owns the confirmation dialog for each irreversible action, and mounts the extras below.

## Page features

These are the same on every site and none is needed for the page to work.

- The swarm graph. `js/answer-path.js` reads the runtime's trace into one tree per message (agents, actions, MCP tools, partners with the consent decision, model and router). `js/swarm-graph.js` draws it beside the chat over the fixed map in `js/swarm-map.js`: the 11 agents grouped by site, lit while they work, with a tooltip for each agent and call. A test keeps the map equal to the published networks, so drawing it contacts no partner. An A2A call has its own node kind and a dotted line. `js/dev-log.js` makes the runtime's developer log follow the answer on show.
- Voice input (`js/voice-input.js`). A mic button in the chat box puts the browser's own speech recognition into the box. On the first press it asks for on-device recognition. Without it, the page says the audio would go to the browser maker's service and listens only after a second press. It never presses Send and never answers a dialog or a consent card, and it stays hidden where the browser has no recognition.
- Figures (`js/openui.js`). A front agent writes one fenced `openui` block in OpenUI Lang, the statement format of the open source [OpenUI](https://github.com/thesysdev/openui) project (MIT), and the page draws stat tiles, meters, tables and charts from its own small parser. No OpenUI code is loaded, and the model never supplies markup. The numbers in a block are the model's words and the page does not check them against tool results.
- Themes (`js/theme.js`). Pages are dark by default, a switch in the header changes it, and the choice is kept per site in local storage.
- Design (`design.css`). A shared core holds focus rings, form behaviour and chat panels, and each site has its own look: Emberwick a utility statement, Heatwright a spec sheet, Fernbrook a public form. System fonts only, and nothing loads from another host. Logos are SVG (`js/brand-logos.js`).
- Phone layout (`js/mobile.js`, `mobile.css`). The page opens on the chat, a tab bar goes to the page, the swarm and settings, and dialogs become sheets. A laptop never loads `mobile.css`.

## Sites, agents and actions

| Site | Agents | `read` | `write` (undoable) | `irreversible` (confirmed) |
| --- | --- | --- | --- | --- |
| utility | `emberwick_assistant`, `tariff_advisor`, `usage_analyst`, `retrofit_planner` | `get_account_state` | `compare_tariff` | `switch_tariff` |
| installer | `heatwright_assistant`, `heat_pump_engineer`, `solar_designer` | `get_installer_state` | `set_estimate` | `request_survey` |
| grants | `fernbrook_assistant`, `heat_pump_grant_agent`, `solar_starter_agent`, `warm_walls_agent` | `get_grants_state` | `set_eligibility_answers` | `start_application` |

Emberwick and Heatwright also register `website_ask_partner_a2a` (effect `read`), described below. Every agent runs in the visitor's browser, on the visitor's model and key. A specialist cannot see the chat: its caller passes what it needs. Only a front agent may use `write` and `irreversible` actions.

- Emberwick. `tariff_advisor` ranks the tariffs the account can have by the site's own cost estimates and sets apart the one that needs a heat pump. It also gives the submitted site the two-agent network that spec section 6 asks for. `usage_analyst` reads the usage and asks the site's MCP server what a heat pump would cost to run. `retrofit_planner` decides which of Heatwright, Fernbrook and `usage_analyst` a request needs, asks Heatwright first over A2A, then calls Fernbrook and `usage_analyst` in one step so they run together (up to four at once). It sets the figures side by side with each source named and adds none together. Only the planner contacts other sites.
- Heatwright. `heat_pump_engineer` and `solar_designer` each read one product's estimate from the site's MCP server, and the front agent calls both in one step. The engineer also asks Emberwick for running costs over A2A.
- Fernbrook. One agent per grant scheme, routed with AAOSA, Neuro SAN's Determine and Fulfill protocol: the front agent asks every scheme agent whether its scheme fits, then asks only those that said yes to check the answers given, through `check_scheme`. The skill advises against AAOSA for small sites because each round costs model calls. Fernbrook's schemes overlap (a heat pump question can touch the heat pump grant and the insulation voucher), which is the case it names. Emberwick and Heatwright use plain delegation because their specialists have separate jobs.

A full heat pump question takes about 27 model calls and 70 seconds across the three sites. `max_steps` and the runtime's composition budget (four third-party calls per message) bound it. A `website_*` action in a step makes the runtime run that step's calls one at a time (`parallelSafe: false`), so agents that fan out keep site actions out of those steps.

Not used: Neuro SAN's coded tools (the static build refuses them) and private-context allow rules (only the runtime's own chat panel sets `sly_data`).

## MCP servers

| Site | Tools at `<origin>/mcp` | Built on |
| --- | --- | --- |
| utility | `list_tariffs`, `estimate_yearly_costs`, `estimate_heat_pump_running_cost` | `AccountData.TARIFFS`, `TariffRules` |
| installer | `list_products`, `estimate` | `InstallData`, `InstallRules.estimate` |
| grants | `list_grants`, `check_eligibility`, `check_scheme` | `GrantData.SCHEMES`, `GrantRules` |

- Read-only and public. No tool writes, takes a name, email, phone number or reference, or returns a customer's account, which lives only in the visitor's page.
- Stateless JSON-RPC over HTTP (`server/mcp-server.mjs`), with CORS `*` because the data is as public as `agent-manifest.json`.
- Each front agent lists its own site's server in `tools`, and each manifest lists its own origin in `allowed_peers`. On its own page an agent uses `website_*` tools. Run by another site it has none and uses `mcp_*` tools, which gives partner replies real data.
- Any MCP client can use them. They are tested with hand-worked amounts and with the runtime's own MCP client in `server/tests/`.

## Cross-site calls

| Caller | Partner | How | Asked for |
| --- | --- | --- | --- |
| utility | `fernbrook_grants` | loaded and run here | which grants could help, from the answers given |
| utility | `heatwright_installers` | A2A | prices and an estimate for the home |
| installer | `fernbrook_grants` | loaded and run here | which grants could help pay for a heat pump |
| installer | `emberwick_energy` | A2A | what a heat pump costs to run |
| grants | `heatwright_installers` | loaded and run here | what fitting costs |

The runtime never offers a partner a call back to the site that called it, so the pairs cannot loop.

### Loading a partner's network (the specification's way)

1. The calling agent proposes the call, and the runtime checks the partner's origin against `allowed_peers`.
2. The visitor sees a consent card with the partner's name, host and the request. Nothing is fetched before they agree.
3. The runtime fetches the partner's manifest, network and `links.json`, and runs its front agent in this browser with only the request text: no chat history and no private context.
4. The partner's model calls go to the caller's router with the visitor's key. The partner never sees the key.
5. The partner's network has none of its own `website_*` tools, so it calls its own `/mcp`. That origin was just approved, so the runtime shows no second card, and the call carries only details from the request on the card.
6. A decline is reported as the visitor's choice. The `partner_rules` text differs from the template in this, and in asking callers to pass non-personal details, so the build warns.

### Asking a partner over A2A

Emberwick's `retrofit_planner` asks Heatwright, and Heatwright's `heat_pump_engineer` asks Emberwick. The partner's own server answers, so none of its agents run in the browser. A2A never replaces the link above: every calling site keeps one load-and-run link.

- The action is `website_ask_partner_a2a({partner, skill, data})`, one definition for both pages (`A2aPartner.action()` in `kits/a2a/a2a-partner.js`). `data` is the skill's input as JSON text, because an action schema cannot hold a free-form object.
- `partner` is a name listed in `links.json` under `a2a.<network>`, with the partner's endpoint and label. Its origin must be in `allowed_peers` of a closed policy, and an http origin is refused unless it is local.
- Before any contact the call is refused for an unlisted partner, an origin outside `allowed_peers`, a request over 140 characters (`<skill> <data>`), or a request with an email address, phone number, reference code or a field named like one. A refusal is `{ok: false, reason, field}`.
- The runtime's consent card shows the partner's origin and the whole request, and the Partner sites menu's choice applies. A decline returns `{ok: false, declined: true}` and sends nothing.
- At most one call per partner and four per visitor message, and a 15-second timeout.
- The page fetches the Agent Card, checks its signature against the key set on the partner's own origin, sends the message, then checks the receipt on the Task against the same key. Requests carry no credential, cookie or header beyond `Content-Type`, `Accept` and `A2A-Version`. A receipt that fails means the answer is not passed on.
- With no `website_*` tools, as when Heatwright's network runs in another site's tab, an agent cannot make the call, and its instructions say so.

## A2A server

Every site answers A2A 1.0 (`kits/a2a`, one source copied into each site).

- The Agent Card at `/.well-known/agent-card.json` is built from the site's MCP tools (`server/a2a-sites.mjs`) and signed with ES256 over RFC 8785 JSON. The JWS header names the key (`kid`, an RFC 7638 thumbprint) and its key set (`/.well-known/jwks.json`). It declares no streaming, push notifications or extended card.
- `/a2a` is JSON-RPC 2.0. `SendMessage` takes a data part `{skill, input}`, checks the input with the MCP tool's own check, runs the tool and returns a final Task. A request without `A2A-Version: 1.0` gets `VersionNotSupportedError`. The server keeps nothing: `GetTask` and `CancelTask` return `TaskNotFoundError`, `ListTasks` an empty page, and the streaming, push and extended-card methods the errors the specification names.
- Text-only messages get the list of skills, or run a skill named exactly if it needs no input. Every text part and every string in a data part is screened for an email address, phone number or reference code (`PersonalDetails`); a match returns `TASK_STATE_REJECTED` and runs nothing. The screen cannot recognise a name. A body over 16 KB gets HTTP 413, and nothing about a request is logged.
- Every Task carries a receipt in its metadata: a JWS, signed with the card's key, over the digests of the request and the Task (`kits/a2a/a2a-receipt.js`). The card lists the extension as not required.
- "Ask <site>" (`ask_site`) is an extra skill that runs the site's network on the server with the real runtime's agent loop (`server/ask-site.mjs`). The model is Workers AI `@cf/openai/gpt-oss-120b` behind an adapter shaped like the tests' scripted model. The network gets the site's MCP tools in place of `website_*` and no partner, so it reads only that site's public data. It stops at 80% of the free 10,000 Neurons a day and then answers from the deterministic skills with a note, stops a question at its own share, and is rate limited per address. It exists only where the Worker has the AI binding, and the sites' own agents never ask it.
- The signing key is the Worker secret `A2A_SIGNING_KEY`. Without one, as under `npm run serve`, a throwaway key is made in memory.
- `server/tests/a2a.test.mjs` runs the Worker's fetch handler and the official A2A JS SDK client over real HTTP.

## The audit ledger

Every site keeps a signed, hash-chained record of what its agents did (`kits/ledger`, one source copied into each site). The page works if it fails to load.

- Page code attaches the ledger at boot (`site.js`, `mountLedger`) and copies each trace event the moment it is emitted. It wraps three public extension points, so the vendored runtime is never edited: the action registry's `execute` (every `website_*` receipt and each confirmation), the consent hook (every decision) and `fetch` (MCP responses in full, model calls as a digest and byte size, request headers never read). The page also records each A2A call (`observeA2a`).
- Each chat has its own chain. Block 0 is a genesis block listing the runtime's public key, and a runtime-signed block announces each agent's key before its first block. A block holds its index, the previous hash, its kind, its signer, span ids, times and salted digests of its arguments and results. Plain values sit beside the hashed part and are left out of a default export.
- SHA-256 over RFC 8785 canonical JSON, ES256 through WebCrypto with one non-extractable key per agent plus a runtime key, made again on each page load. A delegation's start is signed by the runtime and countersigned by the calling agent, and its end by the called agent. Each chain has an RFC 6962 Merkle root, which also shows a block cut off the end.
- Delegations and load-and-run calls carry an A2A Message and Task envelope (digests only). An A2A call's block holds the request, Task and receipt as digests, the partner's key and thumbprint, and each verification result.
- The runtime does not report a contact allowed by a remembered "always" answer or an agent that ran out of steps. The page deduces both and marks them "inferred", with their evidence.
- The Ledger tab lists the blocks, links them to graph nodes both ways and verifies the chain. A download holds the chain, keys and root. `npm run verify-ledger -- <file>` checks it with the same module, and re-checks each receipt from an export with contents.
- It detects an edit, reordering, removal or forgery made after a block was written. It does not stop hostile JavaScript on the site's own origin, which could sign anything, and the keys live only in page memory, so a ledger proves nothing about an earlier visit.

## Where to take it next

1. A hosted page that takes any agentic site's URL and runs `scripts/check-conformance.mjs` against it, as a shared tool for the community.
2. Hand-off links that pass non-personal context, such as home type and floor area, to the partner's own page.
3. Listing the sites on the upstream list of agentic websites and the NANDA Index (issue #16).
