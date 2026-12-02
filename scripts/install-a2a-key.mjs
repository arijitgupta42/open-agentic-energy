// Make a site's A2A signing key and put it straight into the Worker's secret store, so the
// key is never written to a file, printed, or typed into a chat. The account owner runs it.
//
//   npm run a2a-key -- <utility|installer|grants|all>
//
// It makes an ES256 key pair in memory, starts `wrangler secret put A2A_SIGNING_KEY` for the
// site's Worker, and writes the private key to that command's standard input: not to its
// arguments, its environment, a file or this terminal. It prints only the key's public
// thumbprint, which is the key id the Agent Card then carries. Running it again replaces the
// key and changes the key id.
import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { A2aJws } from "../kits/a2a/a2a-jws.js";

/**
 * The a2a-key command.
 */
export class InstallA2aKey {
  /** The sites, by the name of their Worker config in deploy/cloudflare/. */
  static SITES = ["utility", "installer", "grants"];

  /**
   * Make a key and give it to wrangler through its standard input.
   *
   * :param site: A site id.
   * :param options: {start}: starts a child process; for tests. Defaults to child_process.spawn.
   * :return: {code, kid}: wrangler's exit code and the key's public thumbprint.
   * :raises Error: For a site this repository does not have.
   */
  static async install(site, {start = spawn} = {}) {
    if (!InstallA2aKey.SITES.includes(site)) {
      throw new Error(`Give one of ${InstallA2aKey.SITES.join(", ")} or all.`);
    }
    const pair = await crypto.subtle.generateKey({name: "ECDSA", namedCurve: "P-256"}, true, ["sign", "verify"]);
    const privateJwk = JSON.stringify(await crypto.subtle.exportKey("jwk", pair.privateKey));
    const {kid} = await A2aJws.fromPrivateJwk(privateJwk);
    const windows = process.platform === "win32";
    const child = start(windows ? "npx.cmd" : "npx", ["wrangler@4", "secret", "put", "A2A_SIGNING_KEY", "--config", `deploy/cloudflare/${site}.jsonc`], {stdio: ["pipe", "inherit", "inherit"], shell: windows});
    child.stdin.end(privateJwk);
    const code = await new Promise((resolve) => child.on("close", resolve));
    return {code, kid};
  }

  /**
   * Run the command.
   *
   * :param argv: The command-line arguments after the script name: a site or "all".
   */
  static async run(argv) {
    const wanted = argv[0] === "all" ? InstallA2aKey.SITES : [argv[0]];
    if (!argv[0] || wanted.some((site) => !InstallA2aKey.SITES.includes(site))) {
      console.error(`Usage: npm run a2a-key -- <${InstallA2aKey.SITES.join("|")}|all>`);
      process.exitCode = 2;
      return;
    }
    for (const site of wanted) {
      const {code, kid} = await InstallA2aKey.install(site);
      console.log(code === 0 ? `${site}: key installed. Its id is ${kid}.` : `${site}: wrangler failed with exit code ${code}; no key was kept.`);
      if (code !== 0) {
        process.exitCode = 1;
        return;
      }
    }
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await InstallA2aKey.run(process.argv.slice(2));
}
