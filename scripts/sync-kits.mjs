// Copy each shared kit from kits/<name>/ into every site, or check that the copies match.
//
// Usage:
//   node scripts/sync-kits.mjs           copy kits/<name> to sites/<site>/kits/<name>
//   node scripts/sync-kits.mjs --check   fail when a site's copy differs from its source
//
// Each site carries its own copy so that it can be hosted as a plain folder. Never edit
// a site's kits/ by hand: change the source under kits/, then run this.
import { cp, readdir, rm } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Sites } from "./sites.mjs";
import { SyncRuntime } from "./sync-runtime.mjs";

/**
 * Keeps each site's kits/<name>/ identical to the one source under kits/.
 */
export class SyncKits {
  /** The folder that holds one source folder per kit. */
  static SOURCE = path.join(Sites.ROOT, "kits");

  /**
   * Say whether a file of a kit is copied into a site. A kit's own tests stay with the source.
   *
   * :param file: The path inside the kit.
   * :return: False for anything under a tests folder.
   */
  static isShipped(file) {
    return !file.split(/[\\/]/).includes("tests");
  }

  /**
   * List the kits that have a source folder.
   *
   * :return: The kit names, sorted.
   */
  static async names() {
    const entries = await readdir(SyncKits.SOURCE, {withFileTypes: true});
    return entries.filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort();
  }

  /**
   * List the files that differ between a site's copy of a kit and its source.
   *
   * :param site: An entry of Sites.LIST.
   * :param name: The kit name.
   * :return: The relative paths that are missing, extra or changed.
   */
  static async differences(site, name) {
    const source = new Map([...await SyncRuntime.digests(path.join(SyncKits.SOURCE, name))].filter(([file]) => SyncKits.isShipped(file)));
    let copy = new Map();
    try {
      copy = await SyncRuntime.digests(path.join(Sites.dir(site), "kits", name));
    } catch (error) {
      // A missing folder differs in every file.
    }
    const different = [];
    for (const file of new Set([...source.keys(), ...copy.keys()])) {
      if (source.get(file) !== copy.get(file)) {
        different.push(file);
      }
    }
    return different.sort();
  }

  /**
   * List every kit copy that differs from its source.
   *
   * :return: Messages naming the site, kit and files, empty when all match.
   */
  static async problems() {
    const problems = [];
    for (const site of Sites.LIST) {
      for (const name of await SyncKits.names()) {
        const different = await SyncKits.differences(site, name);
        if (different.length > 0) {
          problems.push(`${site.id}: kits/${name} differs from its source kits/${name} in ${different.join(", ")}. Run npm run sync-kits.`);
        }
      }
    }
    return problems;
  }

  /**
   * Copy or check every kit for every site.
   *
   * :param argv: The command-line arguments after the script name.
   */
  static async run(argv) {
    if (argv.includes("--check")) {
      const problems = await SyncKits.problems();
      problems.forEach((problem) => console.error(problem));
      if (problems.length === 0) {
        console.log("Kit copies match their sources.");
      }
      process.exitCode = problems.length === 0 ? 0 : 1;
      return;
    }
    for (const site of Sites.LIST) {
      for (const name of await SyncKits.names()) {
        const different = await SyncKits.differences(site, name);
        if (different.length === 0) {
          console.log(`${site.id}: kits/${name} matches.`);
          continue;
        }
        const target = path.join(Sites.dir(site), "kits", name);
        await rm(target, {recursive: true, force: true});
        await cp(path.join(SyncKits.SOURCE, name), target, {recursive: true, filter: (from) => SyncKits.isShipped(path.relative(path.join(SyncKits.SOURCE, name), from))});
        console.log(`${site.id}: copied kits/${name} (${different.length} file(s) differed).`);
      }
    }
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await SyncKits.run(process.argv.slice(2));
}
