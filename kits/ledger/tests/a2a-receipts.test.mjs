// Seam 1: the ledger block of a call to a partner's A2A server holds the request, the Task,
// the receipt, the partner's key and thumbprint and each verification result, and the
// verifier (the page's and the command line's, one module) checks them again.
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { VerifyLedger } from "../../../scripts/verify-ledger.mjs";
import { A2aJws } from "../../a2a/a2a-jws.js";
import { A2aReceipt } from "../../a2a/a2a-receipt.js";
import { Ledger, LedgerVerifier } from "../ledger.js";

const MESSAGE = {messageId: "m-1", role: "ROLE_USER", parts: [{data: {skill: "estimate", input: {measure: "heat-pump"}}, mediaType: "application/json"}]};
const TASK = {id: "t-1", contextId: "c-1", status: {state: "TASK_STATE_COMPLETED"}, artifacts: [{artifactId: "a", parts: [{data: {ok: true}}]}]};

/**
 * Write one A2A call into a fresh ledger.
 *
 * :param options: {tamperTask, lie}: change the Task after it was signed, or record a
 *   verified receipt that does not verify.
 * :return: {ledger, key}.
 */
async function call(options = {}) {
  const key = await A2aJws.generate();
  const signed = await A2aReceipt.attach(TASK, MESSAGE, key, "https://partner.example");
  const task = options.tamperTask ? {...signed, artifacts: [{artifactId: "a", parts: [{data: {ok: true, price: "£1"}}]}]} : signed;
  const verdict = await A2aReceipt.verify(task, MESSAGE, key.jwk);
  const ledger = new Ledger({origin: "test.example", network: "test_network", chatOf: () => 1});
  ledger.observeA2a({
    partner: {host: "partner.example"},
    skill: "estimate",
    status: verdict.ok ? "ok" : "error",
    error: verdict.ok ? null : verdict.reason,
    key: {...key.jwk, kid: key.kid},
    kid: key.kid,
    message: MESSAGE,
    task,
    receipt: task.metadata[A2aReceipt.URI],
    verification: {card: {ok: true}, receipt: options.lie ? {ok: true, kid: key.kid} : (verdict.ok ? {ok: true, kid: verdict.kid} : {ok: false, reason: verdict.reason})},
  });
  await ledger.settled();
  return {ledger, key};
}

/** The A2A block of a ledger. */
function block(ledger) {
  return ledger.blocks(1).find((entry) => entry.kind === "a2a");
}

/** Check an export with the command-line verifier. */
async function cli(document) {
  const folder = await mkdtemp(path.join(tmpdir(), "ledger-a2a-"));
  try {
    const file = path.join(folder, "ledger.json");
    await writeFile(file, JSON.stringify(document));
    return await VerifyLedger.check(file);
  } finally {
    await rm(folder, {recursive: true, force: true});
  }
}

test("the block holds the key, its thumbprint and each verification, and digests of the request, Task and receipt", async () => {
  const {ledger, key} = await call();
  const entry = block(ledger);
  assert.equal(entry.name, "estimate");
  assert.equal(entry.partnerKid, key.kid);
  assert.equal(await A2aJws.thumbprint(entry.partnerKey), key.kid);
  assert.deepEqual(entry.verification, {card: {ok: true}, receipt: {ok: true, kid: key.kid}});
  assert.deepEqual(entry.extensions, [A2aReceipt.URI]);
  for (const name of ["request", "task", "receipt"]) {
    assert.match(entry[`${name}Digest`], /^[0-9a-f]{64}$/, name);
  }
  assert.equal((await ledger.verify(1)).ok, true, "the chain still verifies");
});

test("an export with contents is checked again, and the command line says how many receipts it checked", async () => {
  const {ledger} = await call();
  const full = ledger.export(1, {contents: true});
  const outcome = await LedgerVerifier.verifyExport(full);
  assert.equal(outcome.ok, true);
  assert.deepEqual(outcome.receipts, {ok: true, calls: 1, rechecked: 1, failedAsRecorded: 0});
  const said = await cli(full);
  assert.equal(said.code, 0);
  assert.match(said.message, /1 A2A call: 1 receipt checked again against the partner's card key/);
  // Digests only: the key and thumbprint are still checked, the receipt cannot be.
  const thin = await cli(ledger.export(1));
  assert.equal(thin.code, 0);
  assert.match(thin.message, /1 not re-checkable without contents/);
});

test("a tampered receipt is recorded as a failed verification, and checking the export again agrees", async () => {
  const {ledger} = await call({tamperTask: true});
  const entry = block(ledger);
  assert.equal(entry.verification.receipt.ok, false);
  assert.match(entry.verification.receipt.reason, /changed after it was signed/);
  assert.equal(entry.status, "error");
  const outcome = await LedgerVerifier.verifyExport(ledger.export(1, {contents: true}));
  assert.equal(outcome.ok, true, "the failure was recorded honestly, so the ledger is sound");
  assert.equal(outcome.receipts.failedAsRecorded, 1);
  assert.match((await cli(ledger.export(1, {contents: true}))).message, /1 failed, as recorded/);
});

test("a record that claims a verified receipt that does not verify is caught", async () => {
  const {ledger} = await call({tamperTask: true, lie: true});
  const outcome = await LedgerVerifier.verifyExport(ledger.export(1, {contents: true}));
  assert.equal(outcome.ok, false);
  assert.match(outcome.reason, /recorded with a verified receipt, but checking it again fails/);
  assert.equal((await cli(ledger.export(1, {contents: true}))).code, 1);
});

test("editing the Task, the request, the recorded result or the key in an export is caught", async () => {
  const {ledger} = await call();
  const edit = (change) => {
    const document = ledger.export(1, {contents: true});
    change(document.blocks.find((entry) => entry.kind === "a2a"));
    return LedgerVerifier.verifyExport(document);
  };
  assert.match((await edit((entry) => { entry.plain.task.artifacts[0].parts[0].data.ok = false; })).reason, /plain task does not match the digest/);
  assert.match((await edit((entry) => { entry.plain.request.messageId = "m-2"; })).reason, /plain request does not match the digest/);
  assert.match((await edit((entry) => { entry.verification.receipt.ok = false; })).reason, /hash does not match/);
  assert.match((await edit((entry) => { entry.partnerKey.x = entry.partnerKey.y; })).reason, /hash does not match/);
  // The key changed together with the hash and signature: the thumbprint no longer matches.
  const other = await A2aJws.generate();
  const document = ledger.export(1, {contents: true});
  const entry = document.blocks.find((candidate) => candidate.kind === "a2a");
  entry.partnerKey = {kty: other.jwk.kty, crv: other.jwk.crv, x: other.jwk.x, y: other.jwk.y};
  assert.equal((await LedgerVerifier.verifyReceipts(document.blocks)).ok, false);
});
