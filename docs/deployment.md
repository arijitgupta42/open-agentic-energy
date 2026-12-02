# Deployment

## What the sites need from a host

Each site is a static folder: `sites/utility`, `sites/installer`, `sites/grants`. There is no build step on the host. Each site also answers `/mcp` (its read-only MCP server) and `/a2a` (its A2A server), so the host must run a little code. The Cloudflare Worker in `server/worker.mjs` does. A host must give each site:

1. Its own origin, at the root. Three origins, such as three subdomains, not three folders of one domain: sites on one origin are not "another origin" to a browser, so no consent card appears and the cross-origin checks in spec section 6 are not shown. The partner tool's name also comes from the URL's path, and `.well-known/` files are only found at a root.
2. HTTPS.
3. `Access-Control-Allow-Origin: *` on the public agent files only: `agent-manifest.json`, `<network>.network.json`, `links.json`, `agent-mcp.json` and the two files in `.well-known/`.
4. This header on `runtime/sandbox-worker.js`: `Content-Security-Policy: default-src 'none'; script-src blob:; connect-src 'none'; worker-src 'none'`
5. No `X-Frame-Options` and no `frame-ancestors` policy on `bridge/`, because calling sites load `bridge/action-bridge.html` in a hidden frame.
6. Dot-folders served, for `.well-known/`.
7. A Content-Security-Policy on each page (`/`, `/lab/` and the bridge, with and without `.html`), as spec section 4 recommends: scripts and workers only from the site, no eval, no plugins, styles from the site plus inline (the runtime adds a `<style>` element), requests to the site, any `https:` origin (the visitor's model provider and the partners) and loopback, and frames only from the partners in `allowed_peers`. The pages may be framed only by their own site, and the bridge by anyone.

Each site's `_headers` file has points 3, 4 and 7, in the format Netlify and Cloudflare read, and `npm run serve` sends the same headers from it. `npm run origins` rewrites the partner origins in it. For Apache, `tools/agentify-website/references/bundle_and_hosting.md` has the `.htaccess` equivalent.

## Hosts

### Cloudflare (what this repository uses)

Each site is a Worker that serves static assets at `https://<worker>.open-agentic-energy.workers.dev`. The configs are in `deploy/cloudflare/`, outside the site folders, so nothing Cloudflare-specific is published with a site. Workers reads each site's `_headers`. Each Worker runs `server/worker.mjs`: a request that matches a file gets the file, `/mcp` gets the site's MCP server, and `/a2a` and the Agent Card get its A2A server (the config's `SITE` variable picks the site).

Pushing `production` deploys all three through `.github/workflows/deploy-production.yml`, after the checks and tests pass. It needs two repository secrets: `CLOUDFLARE_API_TOKEN` (the "Edit Cloudflare Workers" template) and `CLOUDFLARE_ACCOUNT_ID`. To deploy by hand, from the repository root after `npx wrangler@4 login` (on Windows PowerShell, `npx.cmd`), from the `production` branch:

```shell
npx wrangler@4 deploy --config deploy/cloudflare/utility.jsonc
npx wrangler@4 deploy --config deploy/cloudflare/installer.jsonc
npx wrangler@4 deploy --config deploy/cloudflare/grants.jsonc
```

Never deploy from `dev`: its files hold local origins. Workers redirects a `.html` path to the same path without `.html`. Do not run `wrangler pages project create` inside a site folder: it writes a `wrangler.jsonc` and an `.assetsignore` there, which would then be published.

The A2A signing key is a Worker secret, `A2A_SIGNING_KEY`. The owner installs it once with `npm run a2a-key -- all`, which makes each key in memory and pipes it into the secret, so it is never written to a file or shown. Without it the Agent Card is signed with a throwaway key whose id changes on every restart.

The plain-text A2A skill "Ask <site>" (`ask_site`) uses Workers AI, which has a free allowance of 10,000 Neurons a day on Workers Free. Each config has the `ai` binding, one KV namespace shared by the three sites for the day's count (the allowance belongs to the account) and a Rate Limiting binding per address. `npm run spike-neurons -- <Worker origin>` measured 190 to 280 Neurons a question (two or three model calls), so `ASK_CALL_NEURONS` is 400 and `ASK_DAILY_NEURONS` is 8,000, which is 80% of the allowance and about 35 questions a day. Past that the skill answers from the deterministic skills with a note. Cloudflare's rate limit is approximate, so a few more than three questions a minute can pass in a burst. The card lists the skill only where `AI` is bound.

### Other hosts

- Netlify. Create three projects from this repository, one per site, each with its base directory set to `sites/<site>` and no build command. Netlify reads `_headers`. This is the route the upstream skill documents. It runs no `/mcp` or `/a2a`.
- GitHub Pages cannot set custom headers, so it cannot send the Content-Security-Policy, and all project sites of one account share one origin. Treat it as unverified.

## Going to production

1. Create the three hosted sites and note their origins.
2. Put the origins in the `production` block of `origins.json`, in place of the `REPLACE-ME` placeholders: scheme and host only, no path and no final `/`.
3. Rewrite the partner URLs and rebuild:

   ```shell
   npm run origins -- production
   npm test
   node scripts/check-conformance.mjs --production
   ```

4. Commit, push `production` and deploy. The first time, install the A2A keys.
5. Check the hosted sites. The live check covers CORS and the bridge, and each A2A server: the Agent Card (signature, CORS, a stable key id), the preflight, and a `SendMessage` whose receipt verifies against the card's key.

   ```shell
   npm run conformance:live -- --env production
   node tools/agentify-website/scripts/check_partner.mjs https://<installer host>/heatwright_installers --origin https://<utility host>
   node tools/agentify-website/scripts/check_partner.mjs https://<grants host>/fernbrook_grants --origin https://<utility host>
   node tools/agentify-website/scripts/check_partner.mjs https://<grants host>/fernbrook_grants --origin https://<installer host>
   ```

6. Work through the "Browser" rows of `docs/hackathon/conformance_checklist.md` on the hosted sites.

`npm run origins -- local` switches back for local work. The repository holds one state at a time, so deploy from a commit made in the `production` state.

## Branches

- `dev` is the default branch, with the `local` origins. The CI workflow (`.github/workflows/ci.yml`) runs `npm run check` and `npm test` on every push to it and on pull requests. Work is done on a branch (`feat/…`, `fix/…`, `docs/…`) made from `dev` and merged into `dev` with `git merge --no-ff`.
- `production` holds the same code with the `production` origins. After a change is on `dev`, merge `dev` into `production`, run `npm run origins -- production`, `npm test` and `node scripts/check-conformance.mjs --production`, commit and push. The push deploys. Never merge `production` back into `dev`.
- `CLAUDE.md` has the same steps as the working rule.

The generated files (`*.network.json` and the rest) must be committed with the change that alters them. A line-ending difference is not a change, but a content difference is: `git diff --ignore-space-at-eol` tells them apart. CI fails on a stale generated file.

## Being found

The spec needs no registry, but two lists help others find and call the sites: the [list of agentic websites](https://github.com/cognizant-ai-labs/agentic-web/blob/main/docs/agentic_websites.md), which takes pull requests, and the [NANDA Index](https://nandaindex.org/). Both ask for the network URL: the site's origin, then the network name.
