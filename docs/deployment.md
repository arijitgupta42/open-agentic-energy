# Deployment

## What the sites need from a host

Each site is a static folder: `sites/utility`, `sites/installer`, `sites/grants`. There
is no build step on the host. Each site also answers `/mcp` with its read-only MCP
server (`server/`), so the host must run a little code: the Cloudflare Worker in
`server/worker.mjs` does. A host must give each site:

1. **Its own origin, at the root.** Three origins, such as three subdomains. Not three
   folders of one domain: sites on one origin are not "another origin" to a browser, so
   no consent card appears and the cross-origin checks in spec section 6 are not shown.
   The partner tool's name also comes from the URL's path, and `.well-known/` files are
   only found at a root.
2. **HTTPS.**
3. **`Access-Control-Allow-Origin: *` on the public agent files only:**
   `agent-manifest.json`, `<network>.network.json`, `links.json`, `agent-mcp.json` and
   the two files in `.well-known/`.
4. **This header on `runtime/sandbox-worker.js`:**
   `Content-Security-Policy: default-src 'none'; script-src blob:; connect-src 'none'; worker-src 'none'`
5. **No `X-Frame-Options` and no `frame-ancestors` policy on `bridge/`**, because calling
   sites load `bridge/action-bridge.html` in a hidden frame.
6. **Dot-folders served**, for `.well-known/`.
7. **A Content-Security-Policy on each page** (`/`, `/lab/` and the bridge, with and
   without `.html`), as spec section 4 recommends: scripts and workers only from the
   site, no eval, no plugins, styles from the site plus inline (the runtime adds a
   `<style>` element), requests to the site, any `https:` origin (the visitor's model
   provider and the partners) and loopback, and frames only from the partners in
   `allowed_peers`, whose bridges the runtime loads. The pages may be framed only by
   their own site; the bridge by anyone.

Each site has a `_headers` file with points 3, 4 and 7, in the format Netlify and
Cloudflare Pages read, and `npm run serve` sends the same headers from it.
`npm run origins` rewrites the partner origins in it. For Apache, `tools/agentify-website/references/bundle_and_hosting.md` has the
`.htaccess` equivalent.

## Hosts

- **Cloudflare (what this repository uses).** Cloudflare Pages is now part of Workers:
  each site is a Worker that serves only static assets, at
  `https://<worker>.open-agentic-energy.workers.dev`. The configs are in
  `deploy/cloudflare/`, outside the site folders, so nothing Cloudflare-specific is
  published with a site. Workers reads each site's `_headers`. Deploy from the
  repository root after `npx wrangler@4 login` (on Windows PowerShell, `npx.cmd`):

  ```shell
  npx wrangler@4 deploy --config deploy/cloudflare/utility.jsonc
  npx wrangler@4 deploy --config deploy/cloudflare/installer.jsonc
  npx wrangler@4 deploy --config deploy/cloudflare/grants.jsonc
  ```

  Each Worker runs `server/worker.mjs`: requests that match a file get the static
  file, and `/mcp` gets the site's MCP server (the config's `SITE` variable picks which).
  Workers redirects a `.html` path to the same path without `.html`, on the same
  origin. Do not run `wrangler pages project create` inside a site folder: it writes a
  `wrangler.jsonc` and an `.assetsignore` there, which would then be published.
- **The plain-text A2A skill "Ask <site>"** (`ask_site`) is on, and runs only on Cloudflare.
  It uses Workers AI, which has a free allowance of 10,000 Neurons a day on Workers Free (the
  account is on that plan). Each `deploy/cloudflare/*.jsonc` has the `ai` binding, one KV
  namespace shared by the three sites for the day's count (the allowance belongs to the
  account), and a Rate Limiting binding per address. `npm run spike-neurons -- <Worker
  origin>` measured 190 to 280 Neurons a question (two or three model calls), so
  `ASK_CALL_NEURONS` is 400 and `ASK_DAILY_NEURONS` 8,000 (80% of the allowance), about 35
  questions a day. Past that the skill answers from the deterministic skills with a note.
  Cloudflare's rate limit is approximate: a few more than three questions a minute can pass
  in a burst. Without the bindings the skill is not offered: the card lists it only where
  `AI` is bound.
- **Netlify.** Create three projects from this repository, one per site, each with its
  base or output directory set to `sites/<site>` and no build command. Netlify reads
  `_headers`. This is the route the upstream skill documents.
- **GitHub Pages.** It cannot set custom headers, so it cannot send the worker's
  Content-Security-Policy, and all project sites of one account share one origin. To use
  it you would need a custom subdomain per site, and you would have to confirm with
  `npm run conformance:live -- --env production` that the public files arrive with the
  CORS header. Treat it as unverified.
- **A backend later.** A static host is enough for everything here. If you add an MCP
  server (see "Where to take it next" in `architecture.md`), host it on the same origin
  as its site, behind HTTPS, with CORS for the callers you allow.

## Going to production

1. Create the three hosted sites and note their origins.
2. Put the origins in the `production` block of `origins.json`, in place of the
   `REPLACE-ME` placeholders. Scheme and host only, no path and no final `/`.
3. Rewrite the partner URLs and rebuild:

   ```shell
   npm run origins -- production
   npm test
   node scripts/check-conformance.mjs --production
   ```

4. Commit and deploy. The first time, the owner gives each Worker its A2A signing key:
   `npm run a2a-key -- all` makes each key in memory and pipes it into the Worker's secret
   `A2A_SIGNING_KEY`: the key is never written to a file or shown. Without it the Agent
   Card is signed with a throwaway key whose id changes on every restart.
5. Check the hosted sites. The live check also covers each site's A2A server: the Agent
   Card (signature, CORS, a stable key id), the preflight, and a `SendMessage` whose
   receipt verifies against the card's key.

   ```shell
   npm run conformance:live -- --env production
   node tools/agentify-website/scripts/check_partner.mjs https://<installer host>/heatwright_installers --origin https://<utility host>
   node tools/agentify-website/scripts/check_partner.mjs https://<grants host>/fernbrook_grants --origin https://<utility host>
   node tools/agentify-website/scripts/check_partner.mjs https://<grants host>/fernbrook_grants --origin https://<installer host>
   ```

6. Work through the "Browser" rows of `docs/hackathon/conformance_checklist.md` on the
   hosted sites.

`npm run origins -- local` switches back for local work. The repository holds one state
at a time, so deploy from a commit made in the `production` state: a `production` branch
is the simplest way to keep `dev` on `local`.

## Branches

- `dev` is the default branch, with the `local` origins. CI runs on it. Work is done on a
  branch (`feat/…`, `fix/…`, `docs/…`) made from `dev`, and merged into `dev` with
  `git merge --no-ff`.
- `production` holds the same code with the `production` origins. After a change is on
  `dev`, merge `dev` into `production`, run `npm run origins -- production`, `npm test` and
  `node scripts/check-conformance.mjs --production`, commit, push, then deploy the three
  Workers with `wrangler` when a site, runtime, server or deploy file changed. Never merge
  `production` back into `dev`.
- CLAUDE.md has the same steps as the working rule.

## Being found

The spec needs no registry, but two lists help others find and call the sites: the
[list of agentic websites](https://github.com/cognizant-ai-labs/agentic-web/blob/main/docs/agentic_websites.md),
which takes pull requests, and the [NANDA Index](https://nandaindex.org/). Both ask for
the network URL: the site's origin, then the network name.
