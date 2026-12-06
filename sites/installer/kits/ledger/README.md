# Audit-ledger kit

A dependency-free, tamper-evident audit ledger for any website that runs agents in the browser with the agentic-web runtime. It records what the agents did as a signed hash chain, shows it in a tab, and exports it so anyone can check it without trusting the page.

Licensed under the Apache License, Version 2.0. In this repository, `kits/ledger` is the one source: `npm run sync-kits` copies it into each site, and `npm run check` fails when a copy differs. Never edit a copy. The verifier imports `kits/a2a` to re-check receipts, so copy both kits together.

## What it records

One block per event, in the order the runtime emitted them:

- each agent and tool call, with delegations countersigned by the calling agent;
- consent decisions: allow, allow always, automatic approval, decline;
- the visitor's answer to each confirmation, and each site action's start and full receipt;
- MCP responses in full, and model calls as a SHA-256 digest and a byte size only;
- partner loads and calls, and budget, cycle and denied-origin stops;
- each A2A call (`observeA2a`): the request, the Task and its receipt as digests, the partner's card key and thumbprint, and whether the card and the receipt verified;
- two things the runtime does not report, marked `inferred` with their evidence: a contact allowed by a remembered "always" answer, and an agent that ran out of steps.

Each chat has its own chain. Block 0 lists the runtime's public key. Blocks are hashed with SHA-256 over RFC 8785 canonical JSON and signed with ES256 (WebCrypto), and a chain has an RFC 6962 Merkle root. Digests are salted. The plain values sit beside them and are left out of a default export.

## Use it

```js
import { Ledger } from "./kits/ledger/ledger.js";
import { LedgerView } from "./kits/ledger/ledger-view.js";

const ledger = Ledger.attach(trace, {origin: location.host, network: "my_network", chatOf: () => chatId});
ledger.watchActions(engine.actions);   // site-action receipts and confirmations
ledger.watchFetch(window);             // MCP and model calls; headers are never read
LedgerView.mount(document.querySelector("#panel"), ledger, () => chatId);

// In your consent hook, once the visitor has answered:
ledger.observe("consent", {name: peerOrigin, decision: "allow"}, {args: {requestText}});
```

`trace` is the runtime's `TraceBus`. Attach before the first run, and link `ledger.css`. Only page code writes the ledger: never give an agent a tool for it.

## The chain screen

"Open chain view" in the Ledger tab opens a full-screen view of every chain of the visit: one lane for each chat, one card for each block, each card joined to the next by the hash it carries. Choosing a card shows who signed it and the hashes either side. "Verify" colours each link green up to the first bad block and red at it, and "Change this block in a copy and check" edits one field of a copy of the chain and verifies the copy, so the break can be seen without touching the real ledger. It shows digests and public fields only, never the plain values. `ledger-chain.js` is loaded on first use: if it fails, the tab still works.

## Check it

- In the page, "Verify chain" checks every hash, link, signature, countersignature and the Merkle root, and names the first bad block and why.
- Download the chat. The file holds digests only unless "include contents" is ticked.
- Anywhere: `node scripts/verify-ledger.mjs <file>`. With contents, it also re-checks each A2A receipt. The page and the command line import the same module, `ledger-verify.js`.

## What it proves

It proves that no block was edited, reordered, removed or forged after it was written, and it lets you check what an agent says it did against what ran. It does not stop hostile JavaScript on the page's own origin, which could sign anything. Keys are made on each page load, so it says nothing about an earlier visit. It records after the fact and prevents nothing.

## Files

| File | Role |
| --- | --- |
| `jcs.js` | RFC 8785 canonical JSON |
| `ledger-verify.js` | Hashes, signature checks, Merkle root, receipt re-checks and the verifier |
| `ledger.js` | Capture, keys, chains, export |
| `ledger-view.js`, `ledger.css` | The Ledger tab and its styles |
| `ledger-chain.js` | The full-screen chain view |
| `tests/` | Tests through the real runtime in Node; not copied into sites |
