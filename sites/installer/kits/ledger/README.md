# Audit-ledger kit

One source for the tamper-evident audit ledger used by every site in this repository.
`npm run sync-kits` copies this folder to `sites/<site>/kits/ledger/`. Never edit a copy:
change this folder, then sync. `npm run check` fails when a copy differs.

Licensed under Apache 2.0.
