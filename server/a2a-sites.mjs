// Each site's A2A server: the kit's A2aServer over the site's own read-only MCP tools, so
// a skill gives the same answer as the MCP tool of the same name, from the same data and
// rules modules (CLAUDE.md rules 5 and 13). Every site in A2A_SERVERS answers A2A.
import { A2aJws, A2aServer } from "../kits/a2a/a2a.js";
import { McpServer } from "./mcp-server.mjs";
import { GRANTS } from "./tools/grants.mjs";
import { INSTALLER } from "./tools/installer.mjs";
import { UTILITY } from "./tools/utility.mjs";

/**
 * Builds a site's A2A server and finds its signing key.
 */
export class SiteA2a {
  /** The throwaway key used when the Worker has no secret, made once per run in memory. */
  static throwaway = null;

  /** Keys loaded from a secret, by the secret's text, so each isolate loads one once. */
  static loaded = new Map();

  /**
   * Make an A2A server from a site's MCP definition.
   *
   * :param site: A site's MCP definition, {name, title, version, instructions, tools}.
   * :param details: {description, organization, url, documentationUrl}.
   * :return: The A2aServer. Each MCP tool becomes a skill of the same name and schema.
   */
  static build(site, details) {
    return new A2aServer({
      name: site.title,
      description: `${details.description} Public, read-only and fictional. Tasks are not retained: each answer is final when it is returned.`,
      version: site.version,
      organization: details.organization,
      url: details.url,
      documentationUrl: details.documentationUrl,
      skills: site.tools.map((tool) => ({
        id: tool.name,
        name: tool.title,
        description: tool.description,
        inputSchema: tool.inputSchema,
        validate: (input) => McpServer.checkArguments(tool.inputSchema, input),
        run: (input, context) => tool.run(input, {page: `${context.origin}/`}),
      })),
    });
  }

  /**
   * Find the key that signs Agent Cards. A Worker secret named A2A_SIGNING_KEY (a private
   * JWK as JSON) gives a stable key. Without it, the key is made in memory and lasts as long
   * as the process, which is what `npm run serve` wants.
   *
   * :param env: The Worker's bindings, or an empty object.
   * :return: {privateKey, jwk, kid}.
   */
  static async key(env = {}) {
    const secret = env?.A2A_SIGNING_KEY;
    if (secret) {
      if (!SiteA2a.loaded.has(secret)) {
        SiteA2a.loaded.set(secret, A2aJws.fromPrivateJwk(secret));
      }
      return SiteA2a.loaded.get(secret);
    }
    SiteA2a.throwaway ??= A2aJws.generate();
    return SiteA2a.throwaway;
  }
}

/** One A2A server per site id. Every site answers A2A. */
export const A2A_SERVERS = {
  utility: SiteA2a.build(UTILITY, {
    description: "Emberwick Energy, a fictional energy supplier: its tariffs, a yearly cost estimate for a usage you give, and what a heat pump would cost to run.",
    organization: "Emberwick Energy (fictional demo)",
    url: "https://github.com/arijitgupta42/open-agentic-energy",
    documentationUrl: "https://github.com/arijitgupta42/open-agentic-energy/blob/dev/docs/architecture.md",
  }),
  grants: SiteA2a.build(GRANTS, {
    description: "Fernbrook Retrofit Grants, a fictional grant body: its schemes and conditions, and which schemes a household could apply for from four answers.",
    organization: "Fernbrook Retrofit Grants (fictional demo)",
    url: "https://github.com/arijitgupta42/open-agentic-energy",
    documentationUrl: "https://github.com/arijitgupta42/open-agentic-energy/blob/dev/docs/architecture.md",
  }),
  installer: SiteA2a.build(INSTALLER, {
    description: "Heatwright Home Energy, a fictional installer of heat pumps and solar panels: what it fits, with indicative prices, and an estimate for one home.",
    organization: "Heatwright Home Energy (fictional demo)",
    url: "https://github.com/arijitgupta42/open-agentic-energy",
    documentationUrl: "https://github.com/arijitgupta42/open-agentic-energy/blob/dev/docs/architecture.md",
  }),
};
