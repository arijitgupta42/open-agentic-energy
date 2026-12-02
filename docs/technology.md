# Technology at a glance

A short map of what this repository uses and how. Longer detail: `architecture.md`,
`development.md`, `deployment.md`. This page is updated with every change that adds or
alters a technology.

| Technology | What it does here | How it is used |
| --- | --- | --- |
| Plain HTML, CSS, JavaScript modules | Each site is a static folder | No bundler and no dependencies; pages load only their own scripts |
| Agentify runtime (vendored) | Runs agent networks in the browser | Copied into each site by `npm run sync-runtime`; never edited |
| Neuro SAN HOCON | The agent network's source | One `.hocon` per site; the build writes the resolved `.network.json` |
| Agent manifest, `links.json` | Public description of a site's networks and partners | Generated or hand-kept per site; served with CORS |
| Site actions (`website_*`) | Lets agents read and change the page | `site-actions.js` registers the same methods the buttons call |
| MCP (`/mcp`) | Read-only public data for agents and partners | `server/` over each site's own data and rules modules |
| Cloudflare Workers | Hosts static files and `/mcp` | One Worker per site, configured in `deploy/cloudflare/` |
| Bring-your-own-key inference | The visitor's LLM key | Kept in the browser; sent only to the chosen router |
| Shared kits (`kits/`) | One source for code every site needs | `npm run sync-kits` copies each kit into every site; `npm run check` fails on drift |
| Node test runner | Tests with no LLM | Real runtime and page code against a scripted model |
| Browser workflow tests (`e2e/`) | Checks pages in a real browser | Run on a scripted router, no key |

## Planned (spec #30)

- **Audit ledger** (`kits/ledger`): a signed, hash-chained record of what each agent did,
  verifiable in the page and from the command line. SHA-256 over RFC 8785 canonical JSON,
  ES256 signatures through WebCrypto.
- **A2A 1.0** (`kits/a2a`): a signed Agent Card and a stateless JSON-RPC endpoint on each
  site, added beside the specification's load-and-run-locally peer protocol.
