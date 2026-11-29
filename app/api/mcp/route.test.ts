/**
 * Spec connect, task 6.2: the transport checks that come before any tool runs.
 * Requirements 3.x, 4.x. No network: the handler is called with Web Requests.
 */
import { describe, expect, it, vi } from "vitest";
import { createRouteHandler } from "./handler";
import { MAX_BODY_BYTES, TokenBucketLimiter } from "../../../src/connect/limiter";
import { rpcHttp } from "../../../tests/helpers/mcp-rpc";

const post = (body: BodyInit, headers: Record<string, string> = {}): Request =>
  new Request("http://localhost/api/mcp", {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json, text/event-stream", "x-forwarded-for": "198.51.100.1", ...headers },
    body,
  });

describe("route: body cap", () => {
  it("answers 413 for a body of 65 537 bytes and never reaches the MCP handler", async () => {
    const deps = vi.fn(async () => {
      throw new Error("the MCP handler must not be built");
    });
    const handler = createRouteHandler({ deps });
    const res = await handler(post("x".repeat(MAX_BODY_BYTES + 1)));
    expect(res.status).toBe(413);
    expect(deps).not.toHaveBeenCalled();
  });

  it("answers 413 from the declared length alone", async () => {
    const handler = createRouteHandler({ deps: async () => { throw new Error("no"); } });
    const res = await handler(post("{}", { "content-length": String(MAX_BODY_BYTES + 1) }));
    expect(res.status).toBe(413);
  });
});

describe("route: rate limit", () => {
  it("answers 429 with Retry-After once the bucket is empty, with an injected clock", async () => {
    const limiter = new TokenBucketLimiter({ capacity: 2, refillPerSec: 1 / 3, maxBuckets: 10 });
    const handler = createRouteHandler({ limiter, now: () => 1_000 });
    const first = await handler(post("{"));
    const second = await handler(post("{"));
    const third = await handler(post("{"));
    expect([first.status, second.status]).not.toContain(429);
    expect(third.status).toBe(429);
    expect(Number(third.headers.get("retry-after"))).toBeGreaterThan(0);
  });

  it("limits each address on its own", async () => {
    const limiter = new TokenBucketLimiter({ capacity: 1, refillPerSec: 1 / 3, maxBuckets: 10 });
    const handler = createRouteHandler({ limiter, now: () => 5 });
    await handler(post("{", { "x-forwarded-for": "192.0.2.1" }));
    expect((await handler(post("{", { "x-forwarded-for": "192.0.2.1" }))).status).toBe(429);
    expect((await handler(post("{", { "x-forwarded-for": "192.0.2.2" }))).status).not.toBe(429);
  });
});

describe("route: protocol errors", () => {
  it("answers invalid JSON with a JSON-RPC error, not a tool result", async () => {
    const handler = createRouteHandler();
    const res = await handler(post("{not json"));
    const body = (await res.json()) as { error?: { code: number } };
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(typeof body.error?.code).toBe("number");
  });

  it("answers an unknown tool name with a JSON-RPC error", async () => {
    const { rpc } = await rpcHttp(createRouteHandler(), "tools/call", { name: "no_such_tool", arguments: {} });
    expect(rpc.error?.code).toBe(-32602);
    expect(rpc.error?.message).toContain("no_such_tool");
  });

  it("answers an input that breaks the schema with a structured schema_error result", async () => {
    const { rpc } = await rpcHttp(createRouteHandler(), "tools/call", { name: "check_plan", arguments: { plan: 5 } });
    const result = rpc.result as { isError?: boolean; structuredContent: { result: { kind: string; issues: unknown[] } } };
    expect(result.structuredContent.result.kind).toBe("schema_error");
    expect(result.structuredContent.result.issues.length).toBeGreaterThan(0);
    expect(result.isError).toBe(true);
  });
});
