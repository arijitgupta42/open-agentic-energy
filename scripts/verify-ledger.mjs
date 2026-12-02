// Check a downloaded ledger from the command line, with the same verifier module the
// page uses (kits/ledger/ledger-verify.js), so the two cannot disagree.
//
// Usage:
//   npm run verify-ledger -- <file>
//
// Exits 0 and says "Verified" for an untouched export. Otherwise it exits 1 and names the
// first bad block and why.
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { LedgerVerifier } from "../kits/ledger/ledger-verify.js";

/**
 * The verify-ledger command.
 */
export class VerifyLedger {
  /**
   * Check one file.
   *
   * :param file: The path of a ledger export.
   * :return: {code, message}: the exit code and the line to print.
   */
  static async check(file) {
    let document;
    try {
      document = JSON.parse(await readFile(file, "utf8"));
    } catch (error) {
      return {code: 2, message: `Cannot read ${file} as JSON: ${error.message}`};
    }
    const outcome = await LedgerVerifier.verifyExport(document);
    if (!outcome.ok) {
      return {code: 1, message: `Block ${outcome.index} failed: ${outcome.reason}`};
    }
    const contents = outcome.contents ? "plain values match their digests" : "digests only";
    const {calls, rechecked, failedAsRecorded} = outcome.receipts;
    const receipts = calls
      ? ` ${calls} A2A call${calls === 1 ? "" : "s"}: ${rechecked} receipt${rechecked === 1 ? "" : "s"} checked again against the partner's card key${failedAsRecorded ? ` (${failedAsRecorded} failed, as recorded)` : ""}${rechecked < calls ? `; ${calls - rechecked} not re-checkable without contents` : ""}.`
      : "";
    return {code: 0, message: `Verified: ${outcome.count} blocks, every hash, link, signature and countersignature, and the Merkle root ${outcome.root.slice(0, 16)}… (${contents}).${receipts}`};
  }

  /**
   * Run the command.
   *
   * :param argv: The command-line arguments after the script name.
   */
  static async run(argv) {
    if (argv.length !== 1) {
      console.error("Usage: npm run verify-ledger -- <ledger file>");
      process.exitCode = 2;
      return;
    }
    const {code, message} = await VerifyLedger.check(argv[0]);
    (code === 0 ? console.log : console.error)(message);
    process.exitCode = code;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await VerifyLedger.run(process.argv.slice(2));
}
