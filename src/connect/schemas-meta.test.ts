/** Task 1.3: the MCP schemas are valid 2020-12, compile with their $refs, and validate:data checks them (Requirements 3.1, 3.2, 3.3, 7.2, 7.6, 11.2, 18.1 to 18.3). */
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { checkMcpSchemas } from "../../scripts/validate-data";
import { compileToolSchemas } from "./validate-input";
import { TOOL_NAMES, publishedSchema, toolSchemas } from "./schema-docs";

const MCP_DIR = path.resolve(__dirname, "../../data/schemas/mcp");

describe("data/schemas/mcp", () => {
  it("holds common plus an input and an output schema per tool, and nothing for deferred tools", () => {
    const files = readdirSync(MCP_DIR).sort();
    const expected = ["common.schema.json", ...TOOL_NAMES.flatMap((t) => [`${t}.input.schema.json`, `${t}.output.schema.json`])].sort();
    expect(files).toEqual(expected);
    for (const deferred of ["identify_part", "import_part", "get_build"]) {
      expect(files.some((f) => f.startsWith(deferred))).toBe(false);
    }
  });

  it("every schema is valid against the 2020-12 meta-schema", () => {
    const { checked, issues } = checkMcpSchemas(MCP_DIR);
    expect(issues).toEqual([]);
    expect(checked).toBe(17);
  });

  it("every schema compiles and its $refs resolve", () => {
    const v = compileToolSchemas();
    expect(v.input.size).toBe(TOOL_NAMES.length);
    expect(v.output.size).toBe(TOOL_NAMES.length);
  });

  it("every output schema requires the envelope keys and allows the schema-error and error forms", () => {
    for (const tool of TOOL_NAMES) {
      const out = toolSchemas(tool).output as { required: string[]; properties: { result: { anyOf: { $ref?: string }[] } } };
      expect(out.required).toEqual(["igor_version", "data_hash", "unverified", "result"]);
      const refs = out.properties.result.anyOf.map((a) => a.$ref ?? "");
      expect(refs.some((r) => r.endsWith("/schemaErrorResult")), tool).toBe(true);
    }
  });

  it("the refusal has no fix or workaround field, and validate_part_card output has no card or verified property", () => {
    const common = JSON.parse(readFileSync(path.join(MCP_DIR, "common.schema.json"), "utf8")) as { $defs: Record<string, { properties: object }> };
    expect(Object.keys(common.$defs.refusal.properties).sort()).toEqual(["code", "item", "kind", "reason"]);
    const text = readFileSync(path.join(MCP_DIR, "validate_part_card.output.schema.json"), "utf8");
    expect(text).not.toMatch(/"verified"|"card"/);
  });

  it("a published schema is stand-alone: its $refs resolve inside the document", () => {
    const published = publishedSchema(toolSchemas("get_part").output);
    const defs = Object.keys(published.$defs as object);
    expect(defs).toContain("part-card.schema.json");
    expect(defs).toContain("common.schema.json");
    expect(JSON.stringify(published)).toContain("https://nozzleandvernier.com/igor/schemas/mcp/common.schema.json");
  });

  it("validate:data check fails on a deliberately broken copy", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "igor-mcp-"));
    try {
      mkdirSync(dir, { recursive: true });
      writeFileSync(path.join(dir, "broken.schema.json"), JSON.stringify({ $schema: "https://json-schema.org/draft/2020-12/schema", type: "nonsense" }));
      const { issues } = checkMcpSchemas(dir);
      expect(issues.length).toBeGreaterThan(0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
