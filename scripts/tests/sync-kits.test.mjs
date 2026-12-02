// The kit sync: every site holds an exact copy of each kit's one source.
import assert from "node:assert/strict";
import { appendFile, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { test } from "node:test";
import { Sites } from "../sites.mjs";
import { SyncKits } from "../sync-kits.mjs";

test("every site's copy of every kit matches its source", async () => {
  assert.deepEqual(await SyncKits.problems(), []);
});

test("the ledger and A2A kits each have a source", async () => {
  assert.deepEqual(await SyncKits.names(), ["a2a", "ledger"]);
});

test("a changed copy is reported with its site, kit and file, and a restored copy passes", async () => {
  const site = Sites.LIST[1];
  const file = path.join(Sites.dir(site), "kits", "ledger", "README.md");
  const original = await readFile(file);
  try {
    await appendFile(file, "edited by hand\n");
    const problems = await SyncKits.problems();
    assert.equal(problems.length, 1);
    assert.match(problems[0], /^installer: kits\/ledger differs from its source kits\/ledger in README\.md/);
  } finally {
    await writeFile(file, original);
  }
  assert.deepEqual(await SyncKits.problems(), []);
});
