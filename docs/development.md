# Development

## Run it

Node.js 22 or newer. The sites need nothing installed. The A2A server tests use the official A2A SDK, and the browser tests use e2e: install both with `npm ci`.

```shell
npm run build
npm test
npm run check
npm run serve
```

| Site | Local address | Network URL |
| --- | --- | --- |
| Emberwick Energy | http://127.0.0.1:8080/ | `http://127.0.0.1:8080/emberwick_energy` |
| Heatwright Home Energy | http://localhost:8081/ | `http://localhost:8081/heatwright_installers` |
| Fernbrook Retrofit Grants | http://localhost:8082/ | `http://localhost:8082/fernbrook_grants` |

Open each site at exactly that address. `127.0.0.1` and `localhost` are different origins to a browser, and the partner URLs in the networks use these names.

`npm run serve` puts a small front server on each site's port: `/mcp` goes to the site's MCP server, `/a2a` and the Agent Card to its A2A server (signed with a throwaway key), and everything else to the skill's `serve_site.mjs` on the same port plus 10000. Try one from a terminal:

```shell
curl -s -X POST -H "Content-Type: application/json" -d "{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"tools/list\"}" http://localhost:8082/mcp
```

With the servers running, `npm run conformance:live` checks CORS, the bridge and each A2A server. This checks a partner call the way a caller makes it:

```shell
node tools/agentify-website/scripts/check_partner.mjs http://localhost:8081/heatwright_installers --origin http://127.0.0.1:8080
```

## Try it with a key

1. Use a key with a low spending limit. The settings panel fills in [OpenRouter](https://openrouter.ai) with `openai/gpt-6-luna`, but a visitor can choose any router, model and key, such as OpenAI, Anthropic or a local server. The provider must allow browser calls (CORS) and the model must make tool calls.
2. The runtime speaks the OpenAI chat-completions protocol. For a provider that speaks only the Anthropic Messages protocol, such as Claude on Azure AI Foundry, open Advanced settings and enter the Provider URL (`https://<resource>.services.ai.azure.com/anthropic`), your Foundry API key, and your deployment name as the model. Provider protocol is set to Detect and picks Anthropic Messages for that URL. The page translates the request in `js/llm-protocol.js`, sends the key as `x-api-key` to your endpoint only, and does not support Microsoft Entra ID tokens.
3. Under the assistant, open AI model settings, paste the key and choose Save and start. Never paste a key into a chat, a file or a terminal.
4. Try the sample queries in the site's `agent-manifest.json`.
5. Afterwards, choose Delete setup under Advanced settings and close the tab.

On `127.0.0.1` and `localhost` the runtime also keeps saved setups, key included, in a cookie for the host name on every port, so the installer and the grants site (both on `localhost`) share a key. To give each site its own host name on a machine with an IPv6 loopback address:

```shell
npm run origins -- local-ipv6    # the grants site moves to http://[::1]:8082
node scripts/serve-all.mjs local-ipv6
```

Run `npm run origins -- local` to go back. Commit only the `local` state.

## Change things

Finish every change with `npm run build && npm test && npm run check`.

An agent's instructions or tools. Edit `sites/<site>/<network>.hocon` and keep the shared rule blocks as they are. The build prints each agent's instruction length, which must stay under 5,000 characters. If you change `metadata.sample_queries`, copy them to `agent-manifest.json`: the build fails when the lists differ.

Site data or a business rule. Edit `js/*-data.js` or `js/*-rules.js`, and update the hand-worked amounts in `tests/site_config.mjs`.

An MCP tool. Edit `server/tools/<site>.mjs`, call only that site's data and rules modules, keep it read-only with no personal field, list it in the front agent's MCP entry in the `.hocon`, and add hand-worked amounts to `server/tests/mcp.test.mjs`. It becomes an A2A skill on its own.

An action.
1. Add the operation as a method of the page class in `js/app.js`, and make the page's own button or form call it.
2. Register it in `site-actions.js` with a schema and the right effect.
3. Add its name to `actions.agentTools` in `agent-manifest.json`.
4. Add a "How to work" line that names `website_<name>` in the `.hocon`. For a `write`, say to call it "only when the visitor asks".
5. For an `irreversible` action, add its read-only check, its `DIALOGS` words and its `reviewDetails` in `site.js`.
6. Add tests. `tools/agentify-website/references/site_actions.md` lists what to test.

A partner call. For a network that runs in the visitor's browser, follow "Call a partner site" in `tools/agentify-website/references/linking.md`: the exact network URL in the agent's `tools`, a `link_labels` entry, the origin in `allowed_peers`, a "How to work" line, and a link in `js/partner-links.js`. For an A2A partner, list it in `links.json` under `a2a`, put its origin in `allowed_peers`, and add a "How to work" line that names `website_ask_partner_a2a`. Add `links.json` to the site's `originFiles` in `scripts/sites.mjs`.

A shared kit. Edit `kits/ledger` or `kits/a2a`, then run `npm run sync-kits`. Never edit a copy under `sites/*/kits/`.

A site. Copy the smallest site (`sites/grants`), rename the network everywhere (the `.hocon` file name, the manifest, `links.json`, `_headers`, `tests/site_config.mjs`), add it to `scripts/sites.mjs` and to every environment in `origins.json`, and run `npm run sync-runtime`.

The runtime or the skill. Do not edit them here. Replace `tools/agentify-website` with the upstream folder, update the commit in `NOTICE` and `docs/hackathon/README.md`, run `npm run sync-runtime`, then build and test.

## A2A and the ledger

The shared code is in `kits/a2a` (server, client, receipts) and `kits/ledger`. Each site's A2A skills are its MCP tools (`server/a2a-sites.mjs`), and Emberwick and Heatwright register the action `website_ask_partner_a2a` from `A2aPartner.action()`.

- Check a downloaded ledger, and re-check the A2A receipts in an export with contents: `npm run verify-ledger -- <file>`.
- Install a site's A2A signing key in its Worker (the owner's step): `npm run a2a-key -- all`.
- Measure what an "Ask <site>" question costs in Workers AI Neurons: `npm run spike-neurons -- <Worker origin>`. The skill's setup is in `deployment.md`.

## Tests

`npm test` runs every test with no model. Each site's `tests/agentified.test.mjs` is the skill's test template with its blanks filled from `site_config.mjs`. It loads the real runtime and page code against a small DOM stand-in and a scripted model, and checks that the network is valid and keeps its safety rules, that each write changes exactly what it should, that an irreversible action is hidden without a confirmation handler, that declining changes nothing, and that the dialog shows the real call. The `kits/` tests cover the ledger and A2A code, and `server/tests/` covers the MCP and A2A servers, including the official SDK client over real HTTP.

The tests do not show how well a model follows the instructions. That needs a browser check with a key.

### Browser workflow tests

`npm run test:e2e` runs 27 workflows in Chromium with [e2e](https://github.com/e2e-inc/e2e), a development dependency (Apache 2.0). It starts `npm run serve` itself or reuses a server already on those ports, and turns off e2e's usage telemetry (`scripts/run-e2e.mjs`). The first time, install the browser with `npx @e2e-dev/web install chromium`.

A server left running from an earlier change serves old server code, which can fail workflows that call A2A. Stop it before you run them.

The assistant's model is `e2e/scripted-router.mjs`, routed inside the browser in place of OpenRouter. It answers each agent from a fixed script and repeats only figures that came back from real tool calls. The real runtime, networks, consent cards, partner sites, MCP and A2A servers all run, with no key and no cost.

| File | Covers |
| --- | --- |
| `pages.e2e.mjs` | Each page works alone: compare and switch a tariff, an estimate, an eligibility check |
| `assistant.e2e.mjs` | No key; the heat pump question across all three sites with consent cards, lit agents and the key going only to the router; a declined partner; a tariff switch waiting for the dialog; Heatwright asking Emberwick over A2A |
| `safety.e2e.mjs` | The four runtime stops and the four ledger tamper checks |
| `ledger.e2e.mjs` | The Ledger tab: chain verifies, partners and consent recorded, no key, readable in both themes, linked to the graph |
| `chats.e2e.mjs` | Several chats, automatic approval of partners, the growing chat box, Enter and Shift+Enter |
| `voice.e2e.mjs` | The mic fills the chat box on the device and sends nothing; suggested requests |
| `figures.e2e.mjs` | Figures drawn as tiles and charts; the dark and light themes |
| `mobile.e2e.mjs` | The phone layout, and the heat pump question on a phone |
| `chat-colours.e2e.mjs` | Every chat element is readable on every site in both themes (WCAG 4.5:1) |
| `chat-forms.e2e.mjs` | Forms in the chat are dropdowns only, with no personal field |
| `chat-scroll.e2e.mjs` | A long answer leaves the chat on the visitor's message |

The scripted router knows each agent by a phrase from its instructions. If you rename an agent or reword its first line, update `e2e/scripted-router.mjs`.
