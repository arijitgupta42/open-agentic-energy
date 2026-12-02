// Cloudflare Worker for one site: /mcp is the site's MCP server, /a2a and the Agent Card
// are its A2A server (only on sites that answer A2A), and every other path is
// the site's static folder, served by Workers static assets with its _headers file.
// deploy/cloudflare/<site>.jsonc sets SITE and the ASSETS binding.
import { A2aServer } from "../kits/a2a/a2a.js";
import { SiteA2a } from "./a2a-sites.mjs";
import { MCP_PATH, MCP_SERVERS } from "./sites.mjs";

export default {
  /**
   * :param request: The incoming request.
   * :param env: The Worker's bindings: SITE (a site id) and ASSETS.
   * :return: The response.
   */
  async fetch(request, env) {
    const url = new URL(request.url);
    const server = MCP_SERVERS[env.SITE];
    if (server && url.pathname === MCP_PATH) {
      return server.handle(request);
    }
    const a2a = SiteA2a.server(env.SITE, env);
    if (a2a && A2aServer.handles(url.pathname)) {
      return a2a.handle(request, await SiteA2a.key(env), {env, ip: request.headers.get("CF-Connecting-IP")});
    }
    return env.ASSETS.fetch(request);
  },
};
