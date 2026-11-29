/**
 * Spec connect, task 6.4: a full MCP session against the route handler in process:
 * initialize, tools/list, a plan check and a fix. Requirements 3, 4, 5, 8.
 */
import { describe, expect, it } from "vitest";
import { createRouteHandler } from "./handler";
import { TokenBucketLimiter } from "../../../src/connect/limiter";
import { TOOL_NAMES } from "../../../src/connect";
import { examplePlan } from "../../../tests/helpers/connect-fixtures";
import { rpcHttp } from "../../../tests/helpers/mcp-rpc";

const handler = createRouteHandler({ limiter: new TokenBucketLimiter({ capacity: 1000, refillPerSec: 1000, maxBuckets: 10 }) });

interface Tool {
  name: string;
  inputSchema?: Record<string, unknown>;
  outputSchema?: Record<string, unknown>;
}
interface Structured {
  igor_version: string;
  data_hash: string;
  unverified: unknown[];
  result: { buildable?: boolean; problems?: { severity: string; code: string }[]; plan?: { parts: { ref: string }[] }; kind?: string };
}
const structured = (rpc: { result?: Record<string, unknown> }): Structured => (rpc.result as { structuredContent: Structured }).structuredContent;

describe("MCP session over the route", () => {
  it("initializes and lists exactly the IGOR tools, each with both schemas", async () => {
    const init = await rpcHttp(handler, "initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "0" } });
    expect(init.status).toBe(200);
    expect((init.rpc.result as { serverInfo: { name: string } }).serverInfo.name).toBe("igor");
    const list = await rpcHttp(handler, "tools/list");
    const tools = (list.rpc.result as { tools: Tool[] }).tools;
    expect(tools.map((t) => t.name).sort()).toEqual([...TOOL_NAMES].sort());
    for (const t of tools) {
      expect(t.inputSchema, t.name).toBeDefined();
      expect(t.outputSchema, t.name).toBeDefined();
    }
  });

  it("lists no deferred or extra tools, and the list does not depend on the caller", async () => {
    const a = (await rpcHttp(handler, "tools/list", {}, "192.0.2.10")).rpc.result;
    const b = (await rpcHttp(handler, "tools/list", {}, "192.0.2.11")).rpc.result;
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
    expect((a as { tools: Tool[] }).tools).toHaveLength(TOOL_NAMES.length);
  });

  it("check_plan finds the missing divider, and apply_fixes adds it", async () => {
    const plan = examplePlan("ultrasonic-no-divider");
    const checked = structured((await rpcHttp(handler, "tools/call", { name: "check_plan", arguments: { plan } })).rpc);
    expect(checked.result.buildable).toBe(false);
    expect(checked.result.problems?.some((p) => p.severity === "blocker")).toBe(true);
    expect(checked.unverified.length).toBeGreaterThan(0);
    expect(checked.data_hash).toMatch(/^[0-9a-f]{64}$/);

    const fixed = structured((await rpcHttp(handler, "tools/call", { name: "apply_fixes", arguments: { plan } })).rpc);
    expect(fixed.result.buildable).toBe(true);
    expect(fixed.result.problems?.some((p) => p.severity === "blocker")).toBe(false);
    expect(fixed.result.plan?.parts.length).toBeGreaterThan(plan.parts.length);
  });

  it("a pin-sync case that must fail returns mismatches, not an error", async () => {
    const plan = examplePlan("ultrasonic-no-divider");
    const out = structured(
      (await rpcHttp(handler, "tools/call", { name: "pin_sync_check", arguments: { plan, kind: "arduino", source: "const int U1_ECHO_PIN = 4;\nconst int U1_TRIG_PIN = 5;\n" } })).rpc,
    );
    const result = out.result as unknown as { in_sync: boolean; mismatches: { severity: string; source_value: number | null; plan_value: number }[] };
    expect(result.in_sync).toBe(false);
    expect(result.mismatches.length).toBeGreaterThan(0);
    expect(result.mismatches.every((m) => m.severity === "blocker")).toBe(true);
  });
});
