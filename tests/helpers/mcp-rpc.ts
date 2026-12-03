/**
 * Test helpers that speak JSON-RPC to the two IGOR MCP transports: the HTTP route handler
 * (a Web Request in, an SSE or JSON Response out) and the stdio server over an in-memory
 * transport. Both return the parsed JSON-RPC response message.
 */
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { buildServer } from "../../scripts/mcp-stdio";
import type { McpDeps } from "../../app/api/mcp/load-library";

export type Rpc = { jsonrpc: "2.0"; id?: number; result?: Record<string, unknown>; error?: { code: number; message: string } };

let nextId = 1;

export function parseRpcBody(text: string): Rpc {
  const data = text.split("\n").find((l) => l.startsWith("data:"));
  return JSON.parse(data !== undefined ? data.slice(5).trim() : text) as Rpc;
}

export async function rpcHttp(
  handler: (req: Request) => Promise<Response>,
  method: string,
  params: Record<string, unknown> = {},
  ip = "203.0.113.7",
): Promise<{ status: number; rpc: Rpc }> {
  const res = await handler(
    new Request("http://localhost/api/mcp", {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream", "x-forwarded-for": ip },
      body: JSON.stringify({ jsonrpc: "2.0", id: nextId++, method, params }),
    }),
  );
  return { status: res.status, rpc: parseRpcBody(await res.text()) };
}

export interface StdioSession {
  call(method: string, params?: Record<string, unknown>): Promise<Rpc>;
  close(): Promise<void>;
}

/** An in-memory stdio session over the same `buildServer` the stdio script serves. */
export function stdioSession(deps: McpDeps): Promise<StdioSession> {
  return stdioSessionFrom(() => buildServer(deps));
}

/** An in-memory stdio session over any server factory (the reloading server of spec mcp-sheets task 10). */
export async function stdioSessionFrom(factory: Parameters<typeof serveStdio>[0]): Promise<StdioSession> {
  const pending = new Map<number, (m: Rpc) => void>();
  const transport = {
    onmessage: undefined as ((m: unknown) => void) | undefined,
    onclose: undefined as (() => void) | undefined,
    onerror: undefined as ((e: Error) => void) | undefined,
    start: async () => {},
    send: async (m: Rpc) => {
      if (m.id !== undefined) pending.get(m.id)?.(m);
    },
    close: async () => {
      transport.onclose?.();
    },
  };
  const handle = serveStdio(factory, { transport: transport as never });
  const call = (method: string, params: Record<string, unknown> = {}): Promise<Rpc> =>
    new Promise((resolve) => {
      const id = nextId++;
      pending.set(id, resolve);
      transport.onmessage?.({ jsonrpc: "2.0", id, method, params });
    });
  await call("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "0" } });
  transport.onmessage?.({ jsonrpc: "2.0", method: "notifications/initialized" });
  return { call, close: () => handle.close() };
}

/** Posts a tools/call body and returns only the status, for bodies the route refuses. */
export async function rpcHttpRaw(handler: (req: Request) => Promise<Response>, params: Record<string, unknown>): Promise<{ status: number }> {
  const res = await handler(
    new Request("http://localhost/api/mcp", {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream", "x-forwarded-for": "203.0.113.9" },
      body: JSON.stringify({ jsonrpc: "2.0", id: nextId++, method: "tools/call", params }),
    }),
  );
  await res.text();
  return { status: res.status };
}
