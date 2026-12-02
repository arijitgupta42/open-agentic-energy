# Open Agentic Energy

Three linked open agentic websites for the
[Open Agentic Web Challenge](https://cognizant-agenticweb.devpost.com/) (Cognizant, on
Devpost). **Submission deadline: 11 January 2027, 16:00 UTC.**

Everything built here must conform to the hackathon's rules and to the Minimum Viable
Specification for a Worldwide Agentic Web. Both are loaded at the end of this file. When
a change touches agents, manifests, the runtime, linking, keys or hosting, check it
against them before you write code, and say which rule or spec section applies.

## The sites

| Folder | Site (fictional) | Network URL path | Agents | Calls |
| --- | --- | --- | --- | --- |
| `sites/utility` | Emberwick Energy: account, usage, tariffs, switching. **The site to submit.** | `/emberwick_energy` | `emberwick_assistant` (front), `tariff_advisor`, `usage_analyst`, `retrofit_planner` | installer over A2A, grants by load-and-run (from `retrofit_planner`) |
| `sites/installer` | Heatwright Home Energy: heat pump and solar estimates, survey requests | `/heatwright_installers` | `heatwright_assistant` (front), `heat_pump_engineer`, `solar_designer` | grants by load-and-run, utility over A2A (from `heat_pump_engineer`) |
| `sites/grants` | Fernbrook Retrofit Grants: eligibility check, applications | `/fernbrook_grants` | `fernbrook_assistant` (front), `heat_pump_grant_agent`, `solar_starter_agent`, `warm_walls_agent` (AAOSA) | installer by load-and-run (from `fernbrook_assistant`) |

Each site is a self-contained static folder: plain HTML, CSS and JavaScript modules, no
dependencies and no bundler. All data is fictional and lives in page memory. Each site
also answers `/mcp` on its own origin: a read-only MCP server in `server/` over the same
`js/*-data.js` and `js/*-rules.js`, run by the site's Cloudflare Worker and, locally, by
`npm run serve`. Its tools are public data only and never a visitor's own records.

## Commands

Run from the repository root. Node.js 22 or newer.

| Command | What it does |
| --- | --- |
| `npm run build` | Writes each site's `<network>.network.json`, discovery files and `bridge/` from its `.hocon` and manifest |
| `npm test` | Runs every site's tests (real runtime, real page code, scripted model, no LLM), the kits' tests and the MCP servers' tests |
| `npm run test:e2e` | Runs the browser workflow tests in `e2e/`, including the chat colour audit on every site in both themes, with e2e, on a scripted router: no key, no model |
| `npm run check` | Fails when generated files are stale, a runtime or kit copy differs, or a conformance check fails |
| `npm run serve` | Serves the three sites locally with the headers a host must send, and each site's `/mcp` |
| `npm run conformance:live` | Fetches the served sites and checks CORS, the bridge and each A2A server |
| `npm run origins -- <local\|local-ipv6\|production>` | Rewrites partner origins everywhere from `origins.json`, then builds |
| `npm run sync-runtime` | Copies `tools/agentify-website/runtime` into each site |
| `npm run verify-ledger -- <file>` | Checks a downloaded ledger with the same verifier module the page uses |
| `npm run sync-kits` | Copies each kit source under `kits/` into every site's `kits/` |
| `npm run a2a-key -- <site\|all>` | The owner's step: makes a site's A2A signing key and pipes it into the Worker secret, never to disk or screen |
| `npm run spike-neurons -- <origin>` | Measures what an "Ask <site>" question costs in Workers AI Neurons |

After any change to a `.hocon`, an `agent-manifest.json`, a `site-actions.js` or page
code, run `npm run build && npm test && npm run check`. All three must pass before a
commit.

## Branches and releases

`dev` is the default branch and carries the `local` origins. `production` carries the
production origins and is what is deployed. Every change follows the same path:

1. **Branch from `dev`.** Name it `feat/<name>`, `fix/<name>` or `docs/<name>`. Commit
   there, never straight to `dev` or `production`, and name the issue in the message when
   there is one. Run the build, tests and check above before each commit.
   **Update the README's "Compliance with the hackathon rules" section** on the branch
   before it is merged: the date, the branch, any row the change affects, and any count
   it changes (tests, checks, workflows). A change that opens or closes a gap updates
   "Met only in part" and `docs/hackathon/conformance_checklist.md` together.
2. **Merge the branch into `dev`** with `git merge --no-ff`, then push `dev`.
3. **Merge `dev` into `production`.** Run `npm run origins -- production`, `npm test` and
   `node scripts/check-conformance.mjs --production`, commit what the origins step
   changed, then push `production`.
4. **Deploy** when a site, `runtime/`, `server/` or `deploy/` file changed. Pushing
   `production` runs the Deploy workflow, which checks, tests, deploys the three Workers
   and runs the live check. By hand, only from `production`: the three Workers with
   `npx.cmd wrangler@4 deploy --config deploy/cloudflare/<site>.jsonc`, then
   `npm run conformance:live -- --env production`. A change to docs only needs no deploy.
   Check the workflow runs on GitHub after you push.

Do steps 2 to 4 once the branch is finished, as the normal end of a change: they are not
a separate question to ask each time. Never merge `production` back into `dev`.

The build writes generated files with LF endings, so they can show as modified when only
their line endings differ. Leave those out of the commit, but check first with
`git diff --ignore-space-at-eol`: a file that differs in content must be committed, or
CI fails on a stale generated file. Discard the line-ending noise before a branch switch
that would otherwise refuse.

## Rules for working in this repository

1. **Follow the skill.** `tools/agentify-website/SKILL.md` and its `references/` are the
   hackathon's own method for building these sites. Read the relevant reference before
   changing a network (`network_design.md`), an action (`site_actions.md`), linking
   (`linking.md`) or hosting (`bundle_and_hosting.md`).
2. **Never edit generated or vendored files by hand:** `sites/*/runtime/`,
   `sites/*/bridge/`, `sites/*/*.network.json`, `sites/*/agent-mcp.json`,
   `sites/*/.well-known/`, `sites/*/kits/` (copies of the sources under `kits/`), and
   everything under `tools/agentify-website/`. Change the `.hocon` or the manifest and
   rebuild. To update the runtime, replace `tools/agentify-website` from upstream and run
   `npm run sync-runtime`. To change a kit, edit its one source, `kits/ledger` or
   `kits/a2a`, and run `npm run sync-kits`: `npm run check` fails when a copy differs.
3. **The `.hocon` is the source of truth** for a network. Its name is the file name, and
   it must match the manifest, `links.json`, `scripts/sites.mjs` and the tests. Keep the
   template's `{grounding_rules}`, `{peer_rules}`, `{partner_rules}` and `{cruse_rules}`
   wording: the build and the tests check it. Keep each agent's instructions under
   5,000 characters.
4. **Never fabricate.** No `demo_mode`, no invented prices, IDs or statuses in
   instructions. Agents read facts through a `website_*` read action. Site data stays in
   `js/*-data.js`, rules in `js/*-rules.js`, never in instructions or `site-actions.js`.
5. **One set of rules per site.** The page's own buttons and the assistant's actions call
   the same methods of `App.page`. Operations refuse by returning
   `{ok: false, reason, field}` and change nothing; they throw only on unexpected
   failures; they never move focus or reset a form.
6. **Effects.** `read` changes nothing. `write` is only for changes the visitor can undo
   on the page. Anything else is `irreversible`: it needs a read-only check function, a
   `DIALOGS` entry and `reviewDetails` in `site.js`, and `expectedVersion`. When unsure,
   use `irreversible`.
7. **Partners.** A partner is its exact network URL in the calling agent's `tools`, a
   `link_labels` entry, its origin in `allowed_peers`, and its origin in `frame-src` of
   each page's Content-Security-Policy in `_headers`. Keep `peer_policy.mode`
   `"closed"`. Change origins only through `origins.json` and `npm run origins`. A
   request to a partner never holds a name, email, phone number or reference code, and
   stays under 140 characters. A partner's network gets none of its own site's
   `website_*` tools here; it answers from its own site's read-only `/mcp` tools instead.
   A partner asked over A2A instead (`website_ask_partner_a2a`, from Emberwick's planner and
   Heatwright's engineer) is named in `links.json` under `a2a`, and its origin is in
   `allowed_peers` and `frame-src`; the same limits and consent card apply. Keep at least
   one load-and-run link per site that calls another: A2A never replaces it.
   Two sentences of `partner_rules` differ from the template on purpose (non-personal
   details in the request; a decline is the visitor's choice), so the build warns.
8. **Keys and privacy.** Never put a key, token or personal data in any file, URL,
   prompt, action argument or log. Never ask the user to paste a key into a chat. The
   visitor's key belongs in the runtime's settings panel only. Load no third-party
   scripts on any page, and keep each page's Content-Security-Policy in `_headers` as
   restrictive as `sites/utility/tests/csp.test.mjs` requires.
9. **Each page must work without the assistant.** If the runtime fails to boot, the page
   says so and stays usable.
10. **Stay honest in the product.** Every site says it is a fictional demo. Do not use
    real company names, logos, real tariffs or real grant schemes. Do not present the
    fictional grants as real ones.
11. **Tests are part of every change.** Put a site's values and hand-worked expected
    amounts in `sites/<site>/tests/site_config.mjs`. `agentified.test.mjs` is the same
    file on every site: change all three copies together, or not at all.
12. **Open source.** The repository is Apache 2.0, as the rules require open source.
    Keep `NOTICE` up to date when third-party code is added.
13. **MCP tools.** A site's MCP tools live in `server/tools/<site>.mjs`, are read-only,
   take no name, email, phone number or reference, return no visitor's records, and call
   the site's own data and rules modules. Each front agent lists its own `<origin>/mcp`
   in `tools` and each manifest its own origin in `allowed_peers`. Put hand-worked
   amounts in `server/tests/`.
14. **A2A** (`kits/a2a`, `server/a2a-sites.mjs`). A site's A2A skills mirror its read-only
    MCP tools: the same schemas, the same data and rules modules, and no other capability.
    A request carries no credential and no personal detail, and the server keeps no task
    and logs no request content. Every Task carries a signed receipt, which the caller
    checks against the key in the partner's own Agent Card and keeps in its ledger. The
    visitor's key is never sent to an A2A server, and the visitor sees a consent card
    before each A2A call to another origin. The plain-text skill `ask_site` is for outside
    clients only: it runs a site's network with its MCP tools and no partner. The signing
    key is a Worker secret, never a file; locally it is a throwaway made in memory. A2A
    sits beside the specification's load-and-run-locally protocol and never replaces it
    where spec section 6 needs it.
15. **The audit ledger** (`kits/ledger`, copied into every site). Only page code writes it,
    from what the runtime did: agents get no tool for it, and nothing in an agent's
    instructions may claim to write it. Model requests and responses are recorded as a
    digest and a byte size only, never as text, and no request header is read. An export
    carries digests unless the visitor ticks "include contents". It is tamper-evident,
    not tamper-proof: say so wherever it is described. Every new event kind needs a
    verifier test (`kits/ledger/tests/`) before it ships.

## Layout

```text
CLAUDE.md                     this file
origins.json                  each site's origin per environment
kits/ledger, kits/a2a         one source for each shared kit, copied into every site
server/a2a-sites.mjs          each site's A2A server, built from its MCP tools
scripts/                      build-all, serve-all, set-origins, sync-runtime, sync-kits, check-conformance, install-a2a-key, spike-neurons
server/                       each site's read-only MCP server (/mcp) and the Cloudflare Worker entry
deploy/cloudflare/            one Worker config per site: static assets plus /mcp
docs/hackathon/               the rules digest, the specification and the checklist (loaded below)
docs/architecture.md          sites, agents, actions and cross-site calls
docs/development.md           local setup, trying with a key, adding a site or an action
docs/deployment.md            hosting, headers and going to production
tools/agentify-website/       vendored hackathon skill: runtime, build scripts, templates, references
sites/<site>/
  index.html, styles.css      the page, with the assistant section
  js/app.js                   the page object (App.page): state reader and operations
  js/*-data.js, js/*-rules.js demo data and business rules
  site-actions.js             registers the operations as website_* tools
  site.js                     boots the runtime; greeting and confirmation dialogs
  <network>.hocon             the agent network's source
  agent-manifest.json         the public manifest
  links.json                  the public peer-link map
  _headers                    CORS and CSP headers for static hosts
  tests/                      Node tests
  (generated) <network>.network.json, agent-mcp.json, .well-known/, bridge/
  (copied) runtime/, kits/
```

## What a conforming submission needs

The short form. The full text is in the three files loaded below.

- The submitted public URL holds: a public conforming `.json` describing the agent
  network; a runtime that runs it in the browser; an interface to use it; optionally an
  LLM and key settings interface; and the network working with the website and,
  optionally, with other agentic websites.
- Spec section 6 asks an implementation to show: a two-agent network and manifest on an
  HTTPS host; the network running in a browser on the default router, and BYOK if
  offered; an internal agent call and a grounded capability; a named network loaded from
  a second origin after the visitor agrees; that the second site never gets the key or
  changes the router; that private context does not reach the peer unless allowed; and
  visible errors for an invalid network, a cycle, an over-budget request and a denied
  origin.
- Judges score technology, design, potential impact (shared tools count) and the quality
  of the idea, equally.
- The video is under two minutes, narrated by the entrant, with no third-party
  trademarks or music.

Known gaps to state openly are listed in `docs/hackathon/conformance_checklist.md`.

## Agent skills

### Issue tracker

Issues and specs are GitHub issues on `arijitgupta42/open-agentic-energy`, through the
`gh` CLI. See `docs/agents/issue-tracker.md`.

### Triage labels

The five default roles, each label named after its role: `needs-triage`, `needs-info`,
`ready-for-agent`, `ready-for-human`, `wontfix`. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: one `GLOSSARY.md` and `docs/adr/` at the root, created only when a term or
decision is settled. See `docs/agents/domain.md`.

## Hackathon rules and specification

The rules say an entry conforms to the specification as it stood when the submission
period opened on 11 November 2026. The copy below is upstream commit `512d948` of
12 November 2026. Upstream changes often: see `docs/hackathon/README.md` before relying
on a detail that may have moved.

@docs/hackathon/rules_digest.md

@docs/hackathon/conformance_checklist.md

@docs/hackathon/worldwide_agentic_web_mvp_spec.md
