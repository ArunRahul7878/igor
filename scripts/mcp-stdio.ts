/**
 * The stdio entry for Kiro and any other MCP client that starts a local process (spec
 * connect, task 6.3). It registers exactly the tools the HTTP route registers, from the same
 * `registerAll`, and has no rate limit: the process belongs to one user. Run it with
 * `npm run mcp:stdio`. Build tooling only: wiring, no logic.
 */
import { McpServer } from "@modelcontextprotocol/server";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { registerAll } from "../src/connect/server-wiring";
import { loadDeps, DEFAULT_SITE_URL } from "../app/api/mcp/load-library";
import type { McpDeps } from "../app/api/mcp/load-library";
import { buildSheetsProvider } from "../app/api/mcp/sheets-adapter";
import { context } from "../app/check/library";

export const LOCAL_SITE_BASE = "http://localhost:3000";

/** `IGOR_SITE_URL` trimmed, trailing slashes removed; empty or unset gives the default site. */
export function siteBaseFromEnv(raw: string | undefined): string {
  const cleaned = (raw ?? "").trim().replace(/\/+$/, "");
  return cleaned === "" ? DEFAULT_SITE_URL : cleaned;
}

/** A server with every IGOR tool registered. */
export function buildServer(deps: McpDeps): McpServer {
  const server = new McpServer({ name: "igor", version: deps.ctx.igorVersion });
  registerAll(server, deps);
  return server;
}

export async function main(): Promise<void> {
  const loaded = await loadDeps();
  const siteBase = siteBaseFromEnv(process.env.IGOR_SITE_URL);
  const deps: McpDeps = {
    ...loaded,
    ctx: { ...loaded.ctx, sheets: buildSheetsProvider(context, { siteBase, localSiteBase: LOCAL_SITE_BASE }) },
  };
  serveStdio(() => buildServer(deps));
}

if (process.argv[1] !== undefined && /mcp-stdio\.[cm]?[tj]s$/.test(process.argv[1])) {
  main().catch((e: unknown) => {
    process.stderr.write(`igor mcp: ${e instanceof Error ? e.message : String(e)}\n`);
    process.exit(1);
  });
}
