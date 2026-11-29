/** Task 1.1: the MCP packages are pinned exactly and the scripts exist (Requirements 13.3, 14.7, 17.7, 19.1, 19.4). */
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const pkg = JSON.parse(readFileSync(path.resolve(__dirname, "../../package.json"), "utf8")) as {
  dependencies: Record<string, string>;
  devDependencies: Record<string, string>;
  scripts: Record<string, string>;
};

describe("package.json for connect", () => {
  it("pins mcp-handler and the MCP server package exactly", () => {
    for (const name of ["mcp-handler", "@modelcontextprotocol/server"]) {
      const v = pkg.dependencies[name];
      expect(v, name).toMatch(/^\d+\.\d+\.\d+$/);
    }
  });

  it("adds no other MCP dependency", () => {
    const all = Object.keys({ ...pkg.dependencies, ...pkg.devDependencies });
    expect(all.filter((n) => n.includes("modelcontextprotocol") || n.includes("mcp"))).toEqual([
      "@modelcontextprotocol/server",
      "mcp-handler",
    ]);
  });

  it("has the scripts the spec names", () => {
    for (const s of ["mcp:stdio", "generate:prompt", "validate:data", "test:property", "firmware:test"]) {
      expect(pkg.scripts[s], s).toBeTypeOf("string");
    }
    expect(pkg.scripts["mcp:stdio"]).toBe("tsx scripts/mcp-stdio.ts");
    expect(pkg.scripts["generate:prompt"]).toBe("tsx scripts/gen-igor-prompt.ts");
  });
});
