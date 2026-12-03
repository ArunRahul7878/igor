/**
 * Hook verification test for `.kiro/hooks/part-prompt-on-save.json`
 * (spec own-parts, Task 10.2, Requirement 2.11).
 */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = path.resolve(__dirname, "../../..");
const HOOK_PATH = path.join(ROOT, ".kiro", "hooks", "part-prompt-on-save.json");
const PKG_PATH = path.join(ROOT, "package.json");
const GITIGNORE_PATH = path.join(ROOT, ".gitignore");

interface HookEntry {
  name: string;
  trigger: string;
  matcher?: string;
  action: { type: string; command?: string };
}

interface HookFile {
  version: string;
  hooks: HookEntry[];
}

describe(".kiro/hooks/part-prompt-on-save.json", () => {
  it("parses cleanly, matches files under src/ownparts/prompt/ with / or \\, and runs generate:part-prompt plus src/ownparts tests", () => {
    expect(existsSync(HOOK_PATH)).toBe(true);
    const hookFile = JSON.parse(readFileSync(HOOK_PATH, "utf8")) as HookFile;
    expect(hookFile.version).toBe("v1");
    expect(hookFile.hooks).toHaveLength(1);

    const hook = hookFile.hooks[0];
    expect(hook.trigger).toBe("PostFileSave");
    expect(hook.action.type).toBe("command");
    expect(typeof hook.matcher).toBe("string");

    const re = new RegExp(hook.matcher as string);
    expect(re.test("src/ownparts/prompt/part-prompt.ts")).toBe(true);
    expect(re.test("src\\ownparts\\prompt\\part-prompt.ts")).toBe(true);
    expect(re.test("src/ownparts/index.ts")).toBe(false);
    expect(re.test("docs/part-prompt.md")).toBe(false);

    const cmd = hook.action.command ?? "";
    expect(cmd).toContain("generate:part-prompt");
    expect(cmd).toContain("src/ownparts");

    const pkg = JSON.parse(readFileSync(PKG_PATH, "utf8")) as {
      scripts: Record<string, string>;
    };
    expect(pkg.scripts["generate:part-prompt"]).toBe("tsx scripts/gen-part-prompt.ts");
  });

  it("does not add .kiro to .gitignore", () => {
    const gitignore = readFileSync(GITIGNORE_PATH, "utf8");
    const lines = gitignore.split(/\r?\n/).map((l) => l.trim());
    expect(lines.some((l) => l === ".kiro" || l === ".kiro/" || l === "/.kiro" || l === "/.kiro/")).toBe(false);
  });
});
