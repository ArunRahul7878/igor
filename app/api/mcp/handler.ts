/**
 * The HTTP handler behind `route.ts`, built by a factory so tests can inject the limiter, the
 * clock and the library. Order of checks: the per-IP token bucket (429), then the body cap
 * (413); only then does the MCP handler see the request. No login, no cookie, no key, no AI
 * call, no database. Nothing here is electrical or parts logic.
 */
import { createMcpHandler } from "mcp-handler";
import { MAX_BODY_BYTES, TokenBucketLimiter } from "../../../src/connect/limiter";
import { registerAll } from "../../../src/connect/server-wiring";
import { loadDeps } from "./load-library";
import type { McpDeps } from "./load-library";

export interface HandlerOptions {
  limiter?: TokenBucketLimiter;
  /** Milliseconds since the epoch. The limiter itself calls no clock. */
  now?: () => number;
  deps?: () => Promise<McpDeps>;
}

function clientIp(req: Request): string {
  const forwarded = req.headers.get("x-forwarded-for");
  if (forwarded !== null && forwarded.trim() !== "") return forwarded.split(",")[0].trim();
  return req.headers.get("x-real-ip")?.trim() || "unknown";
}

const tooLarge = (): Response =>
  Response.json({ error: `The request body is larger than ${MAX_BODY_BYTES} bytes.` }, { status: 413 });

/**
 * Reads the body up to the cap. Returns null when it is larger. The body is only buffered
 * as bytes; it is not parsed here.
 */
async function readCapped(req: Request): Promise<Uint8Array | null> {
  if (req.body === null) return new Uint8Array(0);
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAX_BODY_BYTES) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.byteLength;
  }
  return out;
}

export function createRouteHandler(options: HandlerOptions = {}): (req: Request) => Promise<Response> {
  const limiter = options.limiter ?? new TokenBucketLimiter();
  const now = options.now ?? (() => Date.now());
  const getDeps = options.deps ?? loadDeps;
  /**
   * The library and its provider are loaded once (`getDeps` is memoized). The MCP handler is
   * built per request so each result links to the origin the request came in on. Hosted
   * results carry no `local_url`: `withSiteBase` is called with the origin only.
   */
  const mcpHandler = async (req: Request): Promise<(req: Request) => Promise<Response>> => {
    const deps = await getDeps();
    const origin = new URL(req.url).origin;
    const sheets = deps.ctx.sheets?.withSiteBase(origin);
    const perRequest: McpDeps = { ...deps, ctx: { ...deps.ctx, sheets } };
    return createMcpHandler((server) => registerAll(server, perRequest), { serverInfo: { name: "igor", version: deps.ctx.igorVersion } });
  };

  return async (req: Request): Promise<Response> => {
    const taken = limiter.take(clientIp(req), now());
    if (!taken.allowed) {
      return Response.json(
        { error: "Too many requests. Wait and try again." },
        { status: 429, headers: { "Retry-After": String(taken.retryAfterSec) } },
      );
    }
    const declared = Number(req.headers.get("content-length"));
    if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) return tooLarge();
    let forward = req;
    if (req.method !== "GET" && req.method !== "HEAD" && req.method !== "DELETE") {
      const bytes = await readCapped(req);
      if (bytes === null) return tooLarge();
      forward = new Request(req.url, { method: req.method, headers: req.headers, body: bytes as BodyInit });
    }
    return (await mcpHandler(req))(forward);
  };
}
