/** Spec mcp-sheets, task 11.2: the check:part-card step list and runner, with a stubbed spawn. */
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { existsSync } from "node:fs";
import { FAST_TEST_FILES, PROPERTY_FILES, STEPS, commandFor, runSteps } from "./check-part-card";
import type { Command } from "./check-part-card";

const ROOT = path.resolve(__dirname, "..");
const pkg = JSON.parse(readFileSync(path.join(ROOT, "package.json"), "utf8")) as { scripts: Record<string, string> };

describe("check:part-card steps", () => {
  it("is an npm script run by tsx, with no chaining operator", () => {
    expect(pkg.scripts["check:part-card"]).toBe("tsx scripts/check-part-card.ts");
    expect(pkg.scripts["check:part-card"]).not.toMatch(/&&|;|\|/);
  });

  it("runs the steps in the order Requirement 19.2 sets", () => {
    expect(STEPS.map((s) => s.label)).toEqual([
      "generate:library",
      "generate:prompt",
      "generate:part-prompt",
      "validate:data",
      "card fast tests",
      "property p11-card-round-trip",
      "property p12-imported-gates",
      "property trust",
      "property add-a-part",
      "check:sketches",
    ]);
    for (const s of STEPS.filter((x) => x.tool === "npm")) expect(pkg.scripts, s.args[1]).toHaveProperty(s.args[1]);
  });

  it("runs only the card fast test files with the fast config, not the whole fast suite", () => {
    const fast = STEPS[4];
    expect(fast.tool).toBe("npx");
    expect(fast.args).toEqual(["vitest", "run", "--config", "vitest.fast.config.mts", ...FAST_TEST_FILES]);
    expect(FAST_TEST_FILES).toContain("src/connect/igor-prompt.test.ts");
    for (const f of FAST_TEST_FILES) expect(existsSync(path.join(ROOT, f)), f).toBe(true);
    expect(STEPS.some((s) => s.args.includes("test:fast"))).toBe(false);
  });

  it("runs each property file with npx vitest and the property config, never test:property", () => {
    const props = STEPS.filter((s) => s.label.startsWith("property "));
    expect(props.map((s) => s.args)).toEqual(PROPERTY_FILES.map((f) => ["vitest", "run", "--config", "vitest.property.config.mts", f]));
    expect(STEPS.some((s) => s.args.includes("test:property"))).toBe(false);
  });

  it("starts npm and npx through node and npm_execpath with no shell when npm started the script", () => {
    const env = { npm_execpath: "C:\\nodejs\\node_modules\\npm\\bin\\npm-cli.js" };
    const npm = commandFor(STEPS[0], env, "win32", "node.exe");
    expect(npm).toEqual({ command: "node.exe", args: ["C:\\nodejs\\node_modules\\npm\\bin\\npm-cli.js", "run", "generate:library"], shell: false });
    const npx = commandFor(STEPS[5], env, "win32", "node.exe");
    expect(npx.shell).toBe(false);
    expect(npx.args[0]).toMatch(/npx-cli\.js$/);
    expect(npx.args.slice(1, 3)).toEqual(["vitest", "run"]);
  });

  it("falls back to npm.cmd through the shell on Windows and plain npm elsewhere", () => {
    expect(commandFor(STEPS[0], {}, "win32")).toEqual({ command: "npm.cmd", args: ["run", "generate:library"], shell: true });
    expect(commandFor(STEPS[5], {}, "win32").command).toBe("npx.cmd");
    expect(commandFor(STEPS[0], {}, "linux")).toEqual({ command: "npm", args: ["run", "generate:library"], shell: false });
  });
});

describe("check:part-card runner", () => {
  const run = (failAt: number | null) => {
    const ran: Command[] = [];
    const lines: string[] = [];
    let t = 0;
    const code = runSteps(
      STEPS,
      (c) => {
        ran.push(c);
        return { status: failAt !== null && ran.length === failAt ? 2 : 0 };
      },
      (l) => lines.push(l),
      () => (t += 5000),
    );
    return { code, ran, lines };
  };

  it("stops at a failing step 3, prints its name and exits non-zero", () => {
    const r = run(3);
    expect(r.ran).toHaveLength(3);
    expect(r.code).not.toBe(0);
    const last = r.lines[r.lines.length - 1];
    expect(last).toContain("FAILED at step 3 of 10, generate:part-prompt");
    expect(r.lines.filter((l) => l.includes("passed"))).toEqual([]);
  });

  it("prints one summary line and exits 0 when every step passes", () => {
    const r = run(null);
    expect(r.code).toBe(0);
    expect(r.ran).toHaveLength(STEPS.length);
    expect(r.lines.filter((l) => /all 10 steps passed/.test(l))).toHaveLength(1);
    expect(r.lines[r.lines.length - 1]).toMatch(/all 10 steps passed/);
  });

  it("treats a step that could not start as a failure", () => {
    const lines: string[] = [];
    const code = runSteps(STEPS, () => ({ status: null, error: new Error("spawn EINVAL") }), (l) => lines.push(l));
    expect(code).toBe(1);
    expect(lines[lines.length - 1]).toContain("could not start (spawn EINVAL)");
  });
});
