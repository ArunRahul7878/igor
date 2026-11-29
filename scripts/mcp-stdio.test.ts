/** Spec connect, task 6.3: the stdio entry and the Kiro MCP settings. */
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { TOOL_NAMES } from "../src/connect";
import { loadDeps } from "../app/api/mcp/load-library";
import { examplePlan } from "../tests/helpers/connect-fixtures";
import { stdioSession } from "../tests/helpers/mcp-rpc";

const ROOT = path.resolve(__dirname, "..");

describe("stdio entry", () => {
  it("lists the same tools as the route and answers a plan check", async () => {
    const s = await stdioSession(await loadDeps());
    try {
      const list = await s.call("tools/list");
      expect((list.result as { tools: { name: string }[] }).tools.map((t) => t.name).sort()).toEqual([...TOOL_NAMES].sort());
      const r = await s.call("tools/call", { name: "check_plan", arguments: { plan: examplePlan("ultrasonic-no-divider") } });
      const sc = (r.result as { structuredContent: { result: { buildable: boolean } } }).structuredContent;
      expect(sc.result.buildable).toBe(false);
    } finally {
      await s.close();
    }
  });
});

describe(".kiro/settings/mcp.json", () => {
  const text = readFileSync(path.join(ROOT, ".kiro/settings/mcp.json"), "utf8");
  const servers = (JSON.parse(text) as { mcpServers: Record<string, { command: string; args: string[] }> }).mcpServers;

  it("keeps the context7 and playwright entries as they were", () => {
    expect(servers.context7).toEqual({ command: "npx", args: ["-y", "@upstash/context7-mcp@latest"], disabled: false, autoApprove: [] });
    expect(servers.playwright).toEqual({ command: "npx", args: ["-y", "@playwright/mcp@latest"], disabled: false, autoApprove: [] });
  });

  it("adds one igor server that starts the stdio script", () => {
    expect(Object.keys(servers).filter((k) => k === "igor")).toHaveLength(1);
    expect(servers.igor.command).toBe("npx");
    expect(servers.igor.args).toEqual(["tsx", "scripts/mcp-stdio.ts"]);
  });
});
