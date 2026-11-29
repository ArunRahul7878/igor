/**
 * IGOR's MCP server over Streamable HTTP at /api/mcp. Stateless, no login. The work is in
 * handler.ts and src/connect; this file only exports the verbs.
 */
import { createRouteHandler } from "./handler";

const handler = createRouteHandler();

export { handler as GET, handler as POST, handler as DELETE };
