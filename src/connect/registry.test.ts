/** Task 5.1: the registry (Requirements 3.1, 8.1, 8.2, 11.3, 18.1 to 18.3, 18.5 to 18.7). */
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { library, makeCtx, profile } from "../../tests/helpers/connect-fixtures";
import { TOOLS, registeredTools } from "./registry";
import { TOOL_NAMES } from "./schema-docs";

describe("registry", () => {
  it("has exactly the tool names the spec lists, in a fixed order", () => {
    expect(TOOLS.map((t) => t.name)).toEqual([...TOOL_NAMES]);
    expect(registeredTools().map((t) => t.name).sort()).toEqual(
      ["apply_fixes", "check_plan", "create_build", "find_part", "get_board", "get_part", "get_sheets", "pin_sync_check", "validate_part_card"],
    );
  });

  it("states the tool count in the README and lists get_sheets in the README, the connect doc and the Power skill", () => { const root = path.resolve(__dirname, "../.."); const read = (p: string): string => readFileSync(path.join(root, p), "utf8"); expect(read("README.md")).toContain(`Tools (${TOOLS.length}):`); expect(read("README.md")).toContain("`get_sheets`"); expect(read("docs/connect.md")).toContain("`get_sheets`"); expect(read("power/breadboard-verified/skills/igor-workflow/SKILL.md")).toContain("`get_sheets`"); });

  it("has none of the deferred tools", () => {
    const names = TOOLS.map((t) => t.name as string);
    for (const d of ["identify_part", "import_part", "get_build"]) expect(names).not.toContain(d);
  });

  it("gives every tool a plain description and both schemas", () => {
    for (const t of TOOLS) {
      expect(t.description.length).toBeGreaterThan(20);
      expect(t.input).toHaveProperty("$id");
      expect(t.output).toHaveProperty("$id");
    }
  });

  it("never throws, whatever the input", async () => {
    const ctx = await makeCtx();
    for (const t of TOOLS) {
      for (const g of [undefined, null, 0, "x", [], {}, { plan: {} }, { card: undefined }]) {
        const r = t.handler(g, library, profile, ctx);
        expect(Object.keys(r)).toEqual(["igor_version", "data_hash", "unverified", "result"]);
      }
    }
  });
});
