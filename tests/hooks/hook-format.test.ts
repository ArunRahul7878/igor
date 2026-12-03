/**
 * Spec connect, tasks 7.3 and 7.4: the hook files match the format in design.md (Kiro IDE 1.0
 * hooks: `version`, `hooks[]` with name, trigger, matcher, action). Format needs checking
 * inside Kiro: the design confirmed it from the documentation, not from a running Kiro.
 * Requirements 16.1 to 16.5, 16.9 to 16.11, 17.1 to 17.10.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = path.resolve(__dirname, "../..");
const read = (p: string): unknown => JSON.parse(readFileSync(path.join(ROOT, p), "utf8"));

interface Hook {
  name: string;
  description?: string;
  trigger: string;
  matcher?: string;
  action: { type: string; command?: string; prompt?: string };
  timeout?: number;
  enabled?: boolean;
}
interface HookFile {
  version: string;
  hooks: Hook[];
}

const HOOK_KEYS = ["name", "description", "trigger", "matcher", "action", "timeout", "enabled"];
const ACTION_KEYS = ["type", "command", "prompt"];

function checkFormat(f: HookFile): void {
  expect(Object.keys(f).sort()).toEqual(["hooks", "version"]);
  expect(f.version).toBe("v1");
  expect(f.hooks.length).toBeGreaterThan(0);
  for (const h of f.hooks) {
    for (const k of Object.keys(h)) expect(HOOK_KEYS, `unknown hook field ${k}`).toContain(k);
    for (const k of Object.keys(h.action)) expect(ACTION_KEYS, `unknown action field ${k}`).toContain(k);
    expect(typeof h.name).toBe("string");
    expect(h.trigger).toBe("PostFileSave");
    expect(["command", "agent"]).toContain(h.action.type);
    if (h.action.type === "command") expect(typeof h.action.command).toBe("string");
    else expect(typeof h.action.prompt).toBe("string");
    if (h.matcher !== undefined) expect(() => new RegExp(h.matcher as string)).not.toThrow();
  }
}

const matches = (h: Hook, p: string): boolean => new RegExp(h.matcher as string).test(p);
const both = (p: string): string[] => [p, p.replace(/\//g, "\\")];

/**
 * Kiro passes PostFileSave hooks an absolute file_path. A probe hook on 2026-12-03 recorded
 * "d:\\Arun Dec 3rd\\igor\\data\\parts\\active-buzzer.json" (lower-case drive, backslashes) for an
 * agent save on Windows. The macOS and Linux roots are assumed forms of the same thing.
 */
const PROBED_PATH = "d:\\Arun Dec 3rd\\igor\\data\\parts\\active-buzzer.json";
const ROOTS = ["d:\\Arun Dec 3rd\\igor\\", "C:\\Users\\HP\\igor\\", "/Users/arun/igor/", "/home/arun/igor/"];
const rooted = (p: string): string[] => ROOTS.map((r) => (r.includes("\\") ? r + p.replace(/\//g, "\\") : r + p));

describe("the pin-sync hook", () => {
  const f = read("power/breadboard-verified/hooks/pin-sync.json") as HookFile;
  const h = f.hooks[0];

  it("has the confirmed format and is one agent hook on PostFileSave", () => {
    checkFormat(f);
    expect(f.hooks).toHaveLength(1);
    expect(h.action.type).toBe("agent");
  });

  it("matches firmware sources and the plan, with either path separator, and nothing else", () => {
    for (const p of ["firmware/main.ino", "src/a.h", "x.cpp", "tool.py", "hardware/igor-plan.json"]) for (const q of both(p)) expect(matches(h, q), q).toBe(true);
    for (const p of ["README.md", "data/parts/led-5mm.json", "hardware/other.json"]) for (const q of both(p)) expect(matches(h, q), q).toBe(false);
  });

  it("tells the agent to call pin_sync_check, report blockers, stop and wait for acknowledge or override", () => {
    const prompt = h.action.prompt as string;
    expect(prompt).toContain("pin_sync_check");
    expect(prompt).toContain("blocker");
    expect(prompt).toMatch(/acknowledge or override/);
    expect(prompt).toMatch(/stop work/);
    expect(prompt).toMatch(/even if a later save removes the mismatch/);
  });
});

describe("the repo command hooks", () => {
  const pkg = read("package.json") as { scripts: Record<string, string> };
  // noRelative: refused as a relative path only. Under an absolute root the matcher cannot tell
  // <root>/src/data/x.json from a workspace whose root is <root>/src, so it matches.
  const cases: { file: string; yes: string[]; no: string[]; noRelative?: string[]; commands: string[] }[] = [
    { file: ".kiro/hooks/validate-data-on-save.json", yes: ["data/parts/led-5mm.json", "data/plans/examples/a.igor.json"], no: ["README.md", "data/readme.md"], noRelative: ["src/data/x.json"], commands: ["npm run validate:data"] },
    { file: ".kiro/hooks/test-rules-on-save.json", yes: ["src/rules/index.ts", "data/recipes/r.json"], no: ["src/parts/index.ts", "docs/rules/a.md"], commands: ["npm run test:property"] },
    {
      file: ".kiro/hooks/test-firmware-contract-on-save.json",
      yes: ["docs/contracts/bridge.md", "src/bridge/codec.ts", "firmware/main.ino"],
      no: ["src/rules/index.ts", "README.md"],
      commands: ["npx vitest run tests/contract", "npm run firmware:test"],
    },
    {
      file: ".kiro/hooks/part-prompt-on-save.json",
      yes: ["src/ownparts/prompt/part-prompt.ts"],
      no: ["src/ownparts/index.ts", "docs/part-prompt.md"],
      commands: ["npm run generate:part-prompt"],
    },
    {
      file: ".kiro/hooks/validate-part-card-on-save.json",
      yes: ["data/parts/led-5mm.json"],
      no: ["data/parts/sub/x.json", "data/parts/notes.md", "data/plans/examples/a.igor.json", "src/parts/index.ts"],
      commands: ["npm run check:part-card"],
    },
  ];

  for (const c of cases) {
    it(`${c.file}: format, command, and matcher with / and \\, relative and absolute`, () => {
      const f = read(c.file) as HookFile;
      checkFormat(f);
      expect(f.hooks).toHaveLength(1);
      const h = f.hooks[0];
      expect(h.action.type).toBe("command");
      for (const cmd of c.commands) expect(h.action.command).toContain(cmd);
      for (const p of c.yes) for (const q of [...both(p), ...rooted(p)]) expect(matches(h, q), q).toBe(true);
      for (const p of c.no) for (const q of [...both(p), ...rooted(p)]) expect(matches(h, q), q).toBe(false);
      for (const p of c.noRelative ?? []) for (const q of both(p)) expect(matches(h, q), q).toBe(false);
      for (const part of (h.action.command as string).split("&&").map((s) => s.trim())) {
        const m = /^npm run ([\w:-]+)$/.exec(part);
        if (m !== null) expect(pkg.scripts[m[1]], `script ${m[1]}`).toBeDefined();
      }
    });
  }

  it("leaves no old-format *.kiro.hook file in .kiro/hooks", () => {
    const names = readdirSync(path.join(ROOT, ".kiro/hooks"));
    expect(names.filter((n) => n.endsWith(".kiro.hook"))).toEqual([]);
    expect(names.sort()).toEqual([
      "part-prompt-on-save.json",
      "test-firmware-contract-on-save.json",
      "test-rules-on-save.json",
      "validate-data-on-save.json",
      "validate-part-card-on-save.json",
    ]);
  });

  it("validate-part-card-on-save runs only npm run check:part-card, with a 300 second timeout (spec mcp-sheets, Requirement 20)", () => {
    const f = read(".kiro/hooks/validate-part-card-on-save.json") as HookFile;
    const h = f.hooks[0];
    expect(h.action.command).toBe("npm run check:part-card");
    for (const op of ["&&", ";", "|"]) expect(h.action.command).not.toContain(op);
    expect(h.timeout).toBe(300);
    expect(pkg.scripts["check:part-card"]).toBe("tsx scripts/check-part-card.ts");
  });

  it("validate-part-card-on-save matches the exact path Kiro sent in the 2026-12-03 probe", () => {
    const h = (read(".kiro/hooks/validate-part-card-on-save.json") as HookFile).hooks[0];
    expect(matches(h, PROBED_PATH)).toBe(true);
  });

  it("leaves .kiro/hooks-paused as it was (it does not exist in this repository)", () => {
    expect(existsSync(path.join(ROOT, ".kiro/hooks-paused"))).toBe(false);
  });
});
