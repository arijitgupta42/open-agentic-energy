# Architecture

## One pattern, three sites

Every site follows the hackathon's agentify-website skill
(`tools/agentify-website/SKILL.md`):

```text
visitor ── page (index.html, js/app.js) ── App.page: state + operations
              │                               ▲
              │ mounts                        │ same methods
              ▼                               │
        runtime/ (browser) ── website_* tools ── site-actions.js
              │
              ├─ reads agent-manifest.json → <network>.network.json, links.json
              ├─ calls the visitor's LLM router with the visitor's key
              ├─ calls mcp_* tools on a site's own /mcp (read-only, public data)
              └─ after the visitor agrees, fetches a partner's public files and runs
                 the partner's network here, in this browser

host (Cloudflare Worker, or scripts/serve-all.mjs locally)
  ├─ every file in sites/<site>/ ── static, with the site's _headers
  └─ /mcp ── server/ ── the same js/*-data.js and js/*-rules.js as the page
```

- **The page object** (`App.page` in `js/app.js`) holds the state, renders it, and has
  one method per operation. Buttons, forms and the assistant all call these methods.
- **Site actions** (`site-actions.js`) register those methods with the runtime. The names
  in the manifest's `actions.agentTools` become `website_<name>` tools.
- **The network** (`<network>.hocon`) says which agents exist, what they are told and
  which tools and partner networks they may call.
- **The mount** (`site.js`) boots the runtime and owns the confirmation dialog for each
  irreversible action. It also reads the runtime's trace into one tree per message
  (`js/answer-path.js`, the same file on every site): agent and site, actions, MCP
  tools, partner networks with the consent decision, model and router.
  From those turns it draws "The swarm at work" beside the chat (`js/swarm-graph.js`
  over the fixed map in `js/swarm-map.js`, both the same on every site): the 11 agents
  grouped by site, lit while they work, with what each did in a tooltip. The map is a
  copy of the three published networks, checked by a test, so drawing it contacts no
  partner. `js/dev-log.js` makes the runtime's developer log follow the answer on show in the
  graph, with filters.
  And it adds voice input (`js/voice-input.js`, also the same on every site): a small
  mic button inside the end of the runtime's chat box (a waveform while it listens) that puts the browser's own speech recognition
  into the chat box. On the first press it asks for on-device recognition
  (`SpeechRecognition.available()`, then a one-time `install()` and `processLocally`).
  Without it, it says the audio would go to the browser maker's service and listens only
  after a second press. The check waits for a press because asking on page load crashes
  the page in some Chromium builds (seen in e2e's headless Chromium). It never presses
  Send and never answers a dialog or a consent card.
  It stays hidden when the browser has no speech recognition or the runtime did not boot.
- **Figures** (`js/openui.js`, the same on every site). A front agent shows costs, usage
  and other figures by writing one fenced `openui` block in OpenUI Lang, the compact
  statement format of the open source [OpenUI](https://github.com/thesysdev/openui)
  project (MIT): `root = Stack([cost, chart])`, `cost = Stat("Yearly cost", 1180, "£")`.
  The page reads it with its own small parser and draws stat tiles (with an optional trend line), meters, tables, bar, line and
  donut charts and callouts from DOM and SVG made in the page. Bars lie down when their
  names are long and few, and charts are sized to the chat's width so their text stays
  readable on a laptop. No OpenUI code is copied or
  loaded, so the page keeps its rules: no dependencies, no third-party scripts. Every
  value is checked against `OpenUi.LIBRARY` and the limits in `OpenUi.LIMITS`; the model
  never supplies markup, so it cannot run code or restyle the page. A block that cannot be
  read stays as the plain text it was; one wrong part is replaced by a short note and the
  rest is still drawn. `js/live-chat.js` draws a block as it is written (OpenUI Lang is
  made to stream), and each chart carries its numbers in a table for anyone who cannot see
  the picture. The prompt (`figure_rules` in each `.hocon`, the same text on every site)
  lists the same components; `tests/openui.test.mjs` fails when they differ. The numbers in
  a block are the model's words; the grounding rules say facts come only from tool results
  (CLAUDE.md rule 4), and the page does not check a number against them. Tables and charts from `render_cruse` still work, but the prompt no
  longer describes them.
- **Themes** (`js/theme.js`, the same on every site). Every page is dark by default: its
  `<html>` carries `data-theme="dark"`, so it is dark before any script runs. A switch in
  the header flips it to light and back, and the choice is kept in this browser's local
  storage for that site only. `styles.css` takes its colours from variables (`--surface`,
  `--ink`, `--line`, `--brand-ink`, `--brand-solid` and so on), with a dark set under
  `:root[data-theme="dark"]`. The chat's `--ns-*` variables follow them, and the figures
  use the same variables with their own palette.
- **The design** (`design.css` on each site, linked after `styles.css`). A small shared core, the same
  text on all three sites (a test keeps it so), holds the mechanics: focus rings, form and button
  behaviour, raised chat panels, and one entrance for the top of the page. After it, each site has
  its own identity, built as a different kind of document. Emberwick is a utility statement (a
  serif, a glowing line under the header, an account summary laid out like a receipt, tariffs as
  rate cards). Heatwright is a spec sheet (an engineering sans, a blueprint grid that fades out,
  plates with crop marks, a fan for a mark). Fernbrook is a public form (a humanist sans over a
  book serif, schemes as notices with a spine, a seal and a leaf, buttons that press down). It
  uses system fonts only and loads nothing from another host (rule 8). Each site's logo (an ember,
  a fan, a leaf) is also drawn in SVG by `js/brand-logos.js` for the swarm graph, its tooltips, the
  chat header and the favicon, so no emoji stands in for a logo; the manifest brand keeps one plain
  character that the page swaps for the logo. `styles.css` keeps the
  base colours and layout; `mobile.css` loads after the design on phones.
- **The phone layout** (`js/mobile.js` and `mobile.css`, the same on every site). It is the
  same page, runtime and rules as on a laptop (rule 5): `mobile.css` is linked with
  `media="(max-width: 760px)"`, so a laptop never loads it, and the script only decides which
  screen is on show. On a phone the page opens on the chat, full height with its input above
  the keyboard (`--m-vh` follows `visualViewport`), and a tab bar at the bottom goes to the
  site's own page (named by `data-m-label` on `<main>`), `Swarm` (the map, and the developer
  log when it is on) and `Settings` (what goes to the AI provider, and the AI model settings,
  where the key is entered). A "Chats" button opens this visit's chats as a sheet from the
  bottom. The confirmation dialogs are sheets too, buttons are at least 44px tall and fields
  16px so a phone does not zoom. A status line stays on show while the assistant is loading or
  could not load, so the chat is never silently empty (rule 9), and a "Fictional demo" notice
  stays over the chat (rule 10). Charts are sized from the chat's width and a table keeps its
  first column in view as it scrolls. Without the script, the page is the stacked desktop page.
- **The MCP server** (`server/`) answers `/mcp` on each site's own origin with read-only
  tools over that site's public data. It imports the page's own data and rules modules,
  so a page, its assistant and its MCP tools give the same answers (CLAUDE.md rule 5).

## The audit ledger

Every site keeps a signed, hash-chained record of what its agents did (`kits/ledger`, one
source copied into each site; see `technology.md`). It is an extra: the page works if it
fails to load.

- **Capture.** Page code attaches the ledger at boot, before any run (`site.js`,
  `mountLedger`). It copies each trace event the moment it is emitted, because the trace's
  own events can be changed afterwards. It also wraps three public extension points, so
  the vendored runtime is never edited: the action registry's `execute` (every `website_*`
  receipt, in full, and the visitor's answer to each confirmation), the page's consent hook
  (every decision: allow, always, automatic from the Partner sites menu, decline) and
  `fetch` (MCP responses in full; model calls as a digest and byte size, with request
  headers never read, so the visitor's key cannot reach the ledger).
- **Blocks.** Each chat has its own chain. Block 0 is a genesis block that lists the
  runtime's public key; a runtime-signed "signer" block announces each agent's key before
  its first block. A block holds its index, the previous block's hash, its kind, its
  signer (origin, network, agent), span ids, times and salted digests of its arguments and
  results. The plain values and salts sit beside the hashed part and are left out of a
  default export.
- **Hashing and signing.** SHA-256 over RFC 8785 (JCS) canonical JSON. ES256 (P-256)
  through WebCrypto, one non-extractable key per agent plus a runtime key, all made again
  on every page load. A delegation's start is signed by the runtime and countersigned by
  the calling agent; its end is signed by the called agent. Each chain has an RFC 6962
  Merkle root, which also shows a block cut off the end.
- **A2A vocabulary.** Delegations and partner calls on the specification's path carry an
  A2A 1.0 Message and Task envelope (contextId is the chat, taskId is the span, the answer
  is an Artifact, digests only). A2A defines no binding for calls inside a tab, so the
  ledger claims nothing more.
- **Inferred blocks.** The runtime does not report a contact allowed by a remembered
  "always" answer, nor an agent that ran out of steps. The page deduces both and marks
  them "inferred", with their evidence.
- **Checking.** The Ledger tab in "The swarm at work" lists the blocks, links them to
  graph nodes both ways and verifies the chain. A download holds the chain, its keys and
  the Merkle root; `npm run verify-ledger -- <file>` checks it with the same module
  (`kits/ledger/ledger-verify.js`). The Safety checks page shows four tamper checks fail.
- **Threat model.** It detects an edit, reordering, removal or forgery made after a block
  was written, and the gap between what an agent says it did and what ran. It does not stop
  hostile JavaScript on the site's own origin, which could sign anything; the
  Content-Security-Policy and data-only partner networks keep that risk small. The keys live
  only in page memory, so a ledger proves nothing about a previous visit.

## A2A

Every site answers A2A 1.0 (`kits/a2a`, one source copied into every site). It sits beside
the specification's peer protocol and replaces nothing.

- **The card.** `/.well-known/agent-card.json` is built from the site's MCP tool definitions
  (`server/a2a-sites.mjs`) and signed on each request with ES256 over RFC 8785 JSON. The
  JWS header names the key (`kid`, an RFC 7638 thumbprint) and its key set
  (`/.well-known/jwks.json`). It declares no streaming, push notifications or extended card,
  and says tasks are not retained.
- **The endpoint.** `/a2a` is JSON-RPC 2.0. `SendMessage` takes a data part
  `{skill, input}`, checks the input with the MCP tool's own check, runs the tool and returns a
  final Task whose artifact holds the tool's result. A request without `A2A-Version: 1.0`
  gets `VersionNotSupportedError`. The server keeps nothing: `GetTask` and `CancelTask`
  return `TaskNotFoundError`, `ListTasks` an empty page, and streaming, push notification
  and extended-card methods the errors the specification names.
- **Plain text and personal details.** A message with only text gets the list of skills (or
  runs a skill named exactly, if it needs no input). Every text part and every string in a
  data part is screened for the shape of an email address, a phone number or a reference
  code (`PersonalDetails` in `kits/a2a/a2a.js`); a match returns a `TASK_STATE_REJECTED`
  task with the reason and runs nothing. Skill schemas have no personal field and refuse
  extra ones. The screen cannot recognise a name. A body over 16 KB gets HTTP 413, read
  as a stream so a huge body is never held, and nothing about a request is logged.
- **Receipts.** Every Task carries a receipt in its metadata: a JWS, signed with the card's
  key, over the digests of the request and the Task (`kits/a2a/a2a-receipt.js`). The card
  lists the extension as not required. The caller checks the card, then the receipt against
  the key in that card; a bad receipt or a different key fails, and the answer is not
  passed on. Each call is written to the caller's ledger as an `a2a` block: the request,
  Task and receipt as digests, the partner's key and thumbprint, and each result. The
  verifier checks the receipt again from an export with contents.
- **"Ask <site>".** An extra skill, `ask_site`, only where the Worker has the Workers AI
  binding (`server/ask-site.mjs`): it runs the site's own network on the server with the real
  runtime's agent loop. The model is `@cf/openai/gpt-oss-120b` behind an adapter shaped like
  the tests' scripted model. The network gets the site's MCP tools in place of `website_*`,
  and no partner, so it reads only that site's public data. It stops at about 80% of the
  free 10,000 Neurons a day (then answers from the deterministic skills, with a note),
  stops a question at its own share, and is rate limited per address. It is for outside
  clients: the sites' own agents never ask it (`A2aPartner` refuses it).
- **Where it runs.** In the Cloudflare Worker (`server/worker.mjs`) and under
  `npm run serve` (`scripts/serve-all.mjs`). The signing key is the Worker secret
  `A2A_SIGNING_KEY` (a private JWK); without one, as locally, a throwaway key is made in
  memory.
- **Tests.** `server/tests/a2a.test.mjs` runs the Worker's fetch handler and the official
  A2A JS SDK client (a dev dependency only) over real HTTP.

## Sites, agents and actions

| Site | Agents | `read` | `write` (undoable) | `irreversible` (confirmed) |
| --- | --- | --- | --- | --- |
| utility | `emberwick_assistant`, `tariff_advisor`, `usage_analyst`, `retrofit_planner` | `get_account_state` | `compare_tariff` | `switch_tariff` |
| installer | `heatwright_assistant`, `heat_pump_engineer`, `solar_designer` | `get_installer_state` | `set_estimate` | `request_survey` |
| grants | `fernbrook_assistant`, `heat_pump_grant_agent`, `solar_starter_agent`, `warm_walls_agent` | `get_grants_state` | `set_eligibility_answers` | `start_application` |

`tariff_advisor` is a specialist with its own workflow: it reads the account, ranks the
tariffs the account can have by the site's own cost estimates, and sets apart the tariff
that needs a heat pump. That is the hook into the other two sites. It also gives the
submitted site the two-agent network that spec section 6 asks an implementation to show.

### The swarm

Each network is a small Neuro SAN swarm. Every agent runs in the visitor's browser, on
the visitor's model and key. A specialist cannot see the chat: its caller passes what it
needs in the request. Only the front agent of each site may use `write` and
`irreversible` actions; specialists read.

- **Emberwick.** `usage_analyst` reads the account's usage and asks the site's own MCP
  server what a heat pump would cost to run on each tariff
  (`estimate_heat_pump_running_cost`). `retrofit_planner` decides which of Heatwright,
  `fernbrook_grants` and `usage_analyst` a request needs. It asks Heatwright first, over A2A
  (below), in a step of its own, because a site action runs alone; then it calls
  `fernbrook_grants` and `usage_analyst` in one step. The runtime runs those two at the
  same time (`runner.js`, `executeToolCalls`, up to four), and asks for consent one partner
  card at a time (`engine.js`, `requestConsent`). The planner puts the figures side by
  side, each with its source, and adds none together. Only the planner contacts partner
  sites.
- **Heatwright.** `heat_pump_engineer` and `solar_designer` each read one product's
  estimate from the site's MCP server. Asked about both, the front agent calls both in
  one step.
- **Fernbrook.** One agent per grant scheme, routed with AAOSA, Neuro SAN's
  Determine and Fulfill protocol: the front agent asks every scheme agent at once whether
  its scheme fits the request (`mode: "Determine"`), then asks only those that said yes
  to check the answers given (`mode: "Fulfill"`), through `check_scheme`, which decides
  one scheme from only the answers it needs. The skill advises against AAOSA for small
  sites because each round costs model calls; here the schemes overlap (a heat pump
  question can touch the heat pump and the insulation scheme), which is the case it names.

Cost. A full heat pump question took 27 to 28 model calls across the three sites in
live runs, and about 70 seconds, against about 10 calls before. `max_steps` and the
runtime's composition budget (four third-party calls per message) still bound it. A
`website_*` action in a step makes the runtime run every call in that step one at a time
(`runner.js`, `parallelSafe: false`), so the agents that fan out keep site actions out
of those steps.

Not used. Neuro SAN's coded tools (`class`) and private context (`sly_data` allow rules)
are in the runtime, but the agentify-website build refuses `class` tools in a static
bundle, and only the runtime's own chat panel sets `sly_data`, so a site cannot hand a
field to a partner without changing the vendored runtime (CLAUDE.md rule 2).

## MCP servers

| Site | Tools at `<origin>/mcp` | Built on |
| --- | --- | --- |
| utility | `list_tariffs`, `estimate_yearly_costs`, `estimate_heat_pump_running_cost` | `AccountData.TARIFFS` and `HEAT_PUMP_ESTIMATE`, `TariffRules.annualCostPence`, `heatPumpUsage` and `electricOnlyCostPence` |
| installer | `list_products`, `estimate` | `InstallData`, `InstallRules.estimate` |
| grants | `list_grants`, `check_eligibility`, `check_scheme` | `GrantData.SCHEMES`, `GrantRules.checkAnswers`, `assess` and `assessScheme` |

- **Read-only and public.** No tool writes, takes a name, email, phone number or
  reference, or returns a customer's account: Emberwick's account lives only in the
  visitor's page. Writes stay `website_*` actions on the site's own page, with its dialog.
- **Stateless JSON-RPC over HTTP** (`server/mcp-server.mjs`): `initialize`, `ping`,
  `tools/list` and `tools/call`, answered as plain JSON. CORS is `*` because the data is
  as public as `agent-manifest.json` and no credential is accepted (spec 3.4).
- **Each front agent lists its own site's server** in its `tools`, as do the specialists that read it, and each manifest lists
  its own origin in `allowed_peers`, which the closed peer policy needs for any MCP call.
  On its own page an agent uses its `website_*` tools. Run by another site, it has none of
  those and uses its `mcp_*` tools instead: that is what gives partner replies real data.
- **Any MCP client can use them**, not only these agents. They are tested with hand-worked
  amounts and with the runtime's own MCP client in `server/tests/`.

## Cross-site calls

| Caller | Partner network | Asked for | Partner answers from |
| --- | --- | --- | --- |
| utility | `heatwright_installers`, over A2A (below) | prices and an estimate for the home | its A2A skills `list_products`, `estimate` |
| utility | `fernbrook_grants` | which grants could help, with eligibility answers given | `mcp_list_grants`, `mcp_check_eligibility` |
| installer | `fernbrook_grants` | which grants could help pay for a heat pump | `mcp_list_grants`, `mcp_check_eligibility` |
| installer | `emberwick_energy`, over A2A (below) | what a heat pump costs to run | its A2A skill `estimate_heat_pump_running_cost` |

The runtime never offers a partner a call back to the site that called it, so the
utility ↔ installer pair cannot loop (`runtime/runner.js`, `buildToolTable`).

### A2A calls between sites

Two links use A2A 1.0, so the partner's own server answers: Emberwick's `retrofit_planner`
asks Heatwright, and Heatwright's `heat_pump_engineer` asks Emberwick. Every other link
(Emberwick and Heatwright to Fernbrook, Fernbrook to Heatwright) loads the partner's network
and runs it in the visitor's browser, the specification's protocol, so the heat pump question
shows both side by side. With no `website_*` tools, as when Heatwright's network runs in
another site's tab, an agent cannot make the A2A call, and its instructions say so.

- **The action.** `website_ask_partner_a2a({partner, skill, data})`, effect `read`, one
  definition for both pages: `A2aPartner.action()` in `kits/a2a/a2a-partner.js`, which also
  holds every check. `data` is the skill's input as JSON text, because an action's schema cannot
  hold a free-form object.
- **The partner is named, not addressed.** `partner` is a name that `links.json` lists under
  `a2a.<network>`, with the partner's A2A endpoint and label. Its origin must also be in
  `allowed_peers` of a `closed` policy, and an http origin is refused unless it is local.
- **Refused before any contact.** A name that is not listed, an origin outside
  `allowed_peers`, a request over 140 characters (`<skill> <data>`), and a request holding
  an email address, phone number or reference code, or a field named like one. Each comes
  back as `{ok: false, reason, field}`.
- **Consent.** The runtime's own consent card (`engine.requestConsent`) shows the partner's
  origin and the whole request. The Partner sites menu's choice applies, and the card's
  answer is traced and written to the ledger like a partner network's. A decline returns
  `{ok: false, declined: true}` and nothing is sent.
- **Limits.** One call per partner and four per visitor message, counted by the page for
  the message now running (a `run` span), and a 15-second timeout. They sit beside the
  runtime's own per-message budget for loaded networks, which counts those calls only.
- **The contact.** The Agent Card is fetched, its signature is checked against the key set
  on the partner's own origin, and only then is the message sent. Requests carry no
  credentials, cookies or header beyond `Content-Type`, `Accept` and `A2A-Version`: the
  visitor's key is never in one.
- **The graph.** The answer path has a node of its own kind, `a2a`. The graph draws the call
  to Heatwright's front agent with a dotted line and labels the site "partner · answered
  over A2A": none of Heatwright's agents run in the browser, so none light up.

What happens on a call (spec section 3.2, `tools/agentify-website/references/linking.md`):

1. The calling agent proposes the call. The runtime checks the partner's origin against
   the caller's `allowed_peers`.
2. The visitor sees a consent card with the partner's name, host and the start of the
   request. Nothing is fetched before they agree.
3. The runtime fetches the partner's manifest, network and `links.json` (public, CORS),
   and runs the partner's front agent in this browser with only the request text: no
   chat history and no private context.
4. The partner's model calls go to the caller's router with the visitor's key. The
   partner site never sees the key.
5. The partner's network has none of its own site's `website_*` tools here. It calls its
   own site's `/mcp` instead, and answers with that site's real figures and rules. That
   call goes to the origin the visitor just approved, so the runtime shows no second card
   (`runtime/runner.js`, `requiresThirdPartyApproval`), and it carries only details that
   were in the request on the card. `check_partner.mjs` notes this as a warning.
6. A decline is reported as the visitor's choice, not as a partner that did not answer.
   The `partner_rules` text differs from the template in this, and in asking callers to
   pass the non-personal details a partner needs, so the build warns that it differs.

## Where to take it next

Ideas, roughly in order of value for the judging criteria:

1. **Show the path of each answer** (issue #17): which agent on which site used which
   tool, from the runtime's trace, for judges and visitors.
2. **A shared tool for the community.** `scripts/check-conformance.mjs` already checks a
   site against the rules and the spec. Turned into a hosted page that takes any agentic
   site's URL, it is the kind of shared tool the Potential Impact criterion rewards.
3. **Hand-off links.** Let a caller pass non-personal context in a link to the partner's
   page, such as home type and floor area, so the partner's own assistant starts with it.
4. **Richer presentation.** Use the runtime's chart component for monthly usage and
   tariff comparisons.
5. **Register the sites.** Add them to the upstream list of agentic websites and to the
   NANDA Index once they are hosted.
