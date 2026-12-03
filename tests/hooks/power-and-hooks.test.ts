/**
 * Spec connect, task 7.5: the Power and the hooks together, and the limits on what this spec
 * changes under .kiro/. Requirements 16.3, 16.4, 17.6, 17.8, 18.4.
 */
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = path.resolve(__dirname, "../..");
const read = (p: string): string => readFileSync(path.join(ROOT, p), "utf8");
const ls = (p: string): string[] => readdirSync(path.join(ROOT, p)).sort();

describe("what .kiro/ holds", () => {
  it("has the expected top-level entries", () => {
    expect(ls(".kiro")).toEqual(["hooks", "settings", "specs", "steering"]);
  });

  it("keeps hooks to the repo command hooks", () => {
    expect(ls(".kiro/hooks")).toEqual(["part-prompt-on-save.json", "test-firmware-contract-on-save.json", "test-rules-on-save.json", "validate-data-on-save.json", "validate-part-card-on-save.json"]);
  });

  it("keeps settings to mcp.json, and the steering folder as it was", () => {
    expect(ls(".kiro/settings")).toContain("mcp.json");
    expect(ls(".kiro/steering")).toEqual(["add-a-part.md", "electrical-safety.md", "firmware-protocol.md", "parts-library.md", "product.md", "structure.md", "tech.md", "testing.md", "workflow.md"]);
  });

  it("leaves tech.md listing the tools that are deferred", () => {
    const tech = read(".kiro/steering/tech.md");
    for (const t of ["identify_part", "import_part", "get_build"]) expect(tech).toContain(t);
  });
});

describe("the Power and its hook", () => {
  it("ships hooks/pin-sync.json, and the skill tells the person to copy exactly that file", () => {
    const hook = JSON.parse(read("power/breadboard-verified/hooks/pin-sync.json")) as { hooks: { name: string }[] };
    expect(hook.hooks[0].name).toBe("igor-pin-sync");
    expect(read("power/breadboard-verified/skills/igor-workflow/SKILL.md")).toContain("Copy `hooks/pin-sync.json`");
    expect(ls("power/breadboard-verified/hooks")).toEqual(["pin-sync.json"]);
  });

  it("carries no hook the Power would load by itself (the design found no portable hook component)", () => {
    expect(ls("power/breadboard-verified")).not.toContain("hooks.json");
    const plugin = JSON.parse(read("power/breadboard-verified/plugin.json")) as Record<string, unknown>;
    expect(Object.keys(plugin)).not.toContain("hooks");
  });
});
