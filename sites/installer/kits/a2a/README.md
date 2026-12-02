# A2A kit

A dependency-free A2A 1.0 server and client for agentic-web sites. The server runs wherever a standard `Request` and `Response` handler does: a Cloudflare Worker, Node 22 or newer, or a service worker. It serves a signed Agent Card and a stateless JSON-RPC endpoint, and needs no SDK, no `jose`, no `Buffer` and no bundler. The client half needs an agent runtime like nsDeploy's.

Licensed under the Apache License, Version 2.0. In this repository, `kits/a2a` is the one source: `npm run sync-kits` copies it into each site, and `npm run check` fails when a copy differs. Never edit a copy.

## The server

- A2A 1.0 over the JSON-RPC 2.0 binding only. A request needs the header `A2A-Version: 1.0`, or it gets `VersionNotSupportedError`.
- `SendMessage` runs one skill once and returns a final Task. No task is kept, so `GetTask` and `CancelTask` return `TaskNotFoundError` and `ListTasks` an empty list. Streaming, push notifications and the extended card are declared unsupported, and their methods return the errors the specification names.
- A message with only text gets the list of skills, or runs a skill named exactly if it needs no input.
- A message whose text or data holds the shape of an email address, a phone number or a reference code (`PersonalDetails`) gets a `TASK_STATE_REJECTED` Task with the reason, and nothing runs. The screen cannot recognise a name.
- A body over 16 KB gets HTTP 413, read as a stream so a huge one is never held. Nothing about a request is logged.
- The Agent Card at `/.well-known/agent-card.json` is an ES256 JWS over RFC 8785 canonical JSON, with `alg`, `typ`, `kid` (an RFC 7638 thumbprint) and a `jku` pointing at the key set in `/.well-known/jwks.json`. CORS is open, because the data is public.
- Every Task carries a signed receipt in its metadata (`a2a-receipt.js`), an optional extension the card declares as not required. It is a JWS, signed with the card's key, over the digests of the request and the Task. A caller checks it against the key in the partner's own card, so no key is pinned.

```js
import { A2aServer, A2aJws } from "./kits/a2a/a2a.js";

const server = new A2aServer({
  name: "My site", description: "What it does.", version: "1.0.0",
  organization: "Me", url: "https://example.com", documentationUrl: "https://example.com/docs",
  skills: [{
    id: "estimate", name: "Estimate", description: "...",
    inputSchema: {type: "object", properties: {}, additionalProperties: false},
    validate: (input) => null,            // a sentence naming the problem, or null
    run: async (input, {origin}) => ({}), // a plain object
  }],
});

const key = await A2aJws.generate();      // or A2aJws.fromPrivateJwk(secret)
export default {
  fetch: (request) => A2aServer.handles(new URL(request.url).pathname)
    ? server.handle(request, key) : fetch(request),
};
```

A client sends a data part, `{"skill": "estimate", "input": {...}}`, and reads the answer from the Task's first artifact. `handle(request, key, extra)` passes `extra`, such as `{env, ip}`, to each skill's `run` beside the origin. A skill that declines to run throws `A2aRefusal`, and the Task comes back `TASK_STATE_REJECTED`.

## The client

`a2a-partner.js` lets a page's assistant ask a partner's server. `A2aPartner.configure({read, fetch, requestConsent, turn, note, record})` wires it to the page, and `registry.register(A2aPartner.action())` gives the assistant the action `website_ask_partner_a2a({partner, skill, data})`.

Before any contact it refuses a partner that is not named in `links.json` under `a2a` or not in `allowed_peers`, a request over 140 characters, and personal details. It asks the visitor through the runtime's consent card, allows one call per partner and four per message, checks the partner's signed card, sends the request with no credential, and checks the receipt on the Task. An answer whose receipt fails is not passed on.

## Keys

The signing key is yours to supply: a private JWK held as a secret, or a throwaway made in memory for local work. Never put a key in a file.

## Files

| File | Role |
| --- | --- |
| `a2a.js` | The server: card, JSON-RPC, errors, `SendMessage` |
| `a2a-jws.js` | ES256 key handling, JWS signing and verification, thumbprints |
| `a2a-receipt.js` | Signs a Task's receipt, and checks one against a card key |
| `a2a-partner.js` | The client: asks a partner for one skill after a consent card |
| `personal-details.js` | Screens a request for an email address, phone number or reference code |
| `jcs.js` | RFC 8785 canonical JSON |
| `tests/` | Tests; not copied into sites |
