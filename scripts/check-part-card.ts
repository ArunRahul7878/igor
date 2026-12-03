/**
 * `npm run check:part-card` (spec mcp-sheets, Requirement 19): the whole check for a part card,
 * as one command with no shell chaining, so it runs the same under Windows PowerShell 5.1,
 * cmd.exe and bash. Steps run in order and the first failure stops the run.
 *
 * Each step is its own child process started from an argv array, never from a shell string.
 * When the script runs through `npm run` (the hook and the guide both do), npm and npx are
 * started as `node <npm-cli.js>` / `node <npx-cli.js>` from `npm_execpath`, so no shell and no
 * `.cmd` file is involved: Node refuses to spawn a `.cmd` file without a shell on Windows since
 * the April 2024 security releases. Only when `npm_execpath` is missing (the script started
 * directly with tsx) does Windows fall back to `npm.cmd` / `npx.cmd` through the shell, with
 * fixed arguments.
 */
import { spawnSync } from "node:child_process";
import { basename } from "node:path";

export interface Command {
  command: string;
  args: string[];
  shell: boolean;
}

export interface Step {
  label: string;
  /** "npm" runs `npm run <args[0]>`; "npx" runs `npx <args>`. */
  tool: "npm" | "npx";
  args: string[];
}

const PROPERTY_CONFIG = "vitest.property.config.mts";

/** The four property files the part-card hook ran before this script existed. */
export const PROPERTY_FILES = [
  "tests/property/p11-card-round-trip.property.test.ts",
  "tests/property/p12-imported-gates.property.test.ts",
  "tests/property/trust.property.test.ts",
  "tests/property/add-a-part.property.test.ts",
] as const;

/**
 * The card-related fast test files: the three the part-card hook ran before this script, plus the
 * IGOR prompt test, which fails when generate:prompt was not run after a card change. Not the whole
 * fast suite: on the owner's Windows PC (i3, 8 GB) `test:fast` takes several minutes and a render
 * test times out under load, which would push the hook past its 300 s timeout.
 */
export const FAST_TEST_FILES = [
  "tests/fixtures/parts-structure.test.ts",
  "tests/fixtures/real-data.test.ts",
  "tests/contract/library-index.test.ts",
  "src/connect/igor-prompt.test.ts",
] as const;

const npmRun = (script: string): Step => ({ label: script, tool: "npm", args: ["run", script] });
const property = (file: string): Step => ({
  label: `property ${basename(file).replace(/\.property\.test\.ts$/, "")}`,
  tool: "npx",
  args: ["vitest", "run", "--config", PROPERTY_CONFIG, file],
});

/** Requirement 19.2: this order, with the card fast tests in place of the whole fast suite. Never `npm run test:property` (19.5). */
export const STEPS: readonly Step[] = [
  npmRun("generate:library"),
  npmRun("generate:prompt"),
  npmRun("generate:part-prompt"),
  npmRun("validate:data"),
  { label: "card fast tests", tool: "npx", args: ["vitest", "run", "--config", "vitest.fast.config.mts", ...FAST_TEST_FILES] },
  ...PROPERTY_FILES.map(property),
  npmRun("check:sketches"),
];

/** How to start npm or npx on this machine with no shell where possible. */
export function commandFor(step: Step, env: Readonly<Record<string, string | undefined>> = process.env, platform: NodeJS.Platform = process.platform, node = process.execPath): Command {
  const npmCli = env.npm_execpath;
  if (npmCli !== undefined && /[\\/]npm-cli\.js$/.test(npmCli)) {
    const cli = step.tool === "npm" ? npmCli : npmCli.replace(/npm-cli\.js$/, "npx-cli.js");
    return { command: node, args: [cli, ...step.args], shell: false };
  }
  if (platform === "win32") return { command: `${step.tool}.cmd`, args: step.args, shell: true };
  return { command: step.tool, args: step.args, shell: false };
}

export type Runner = (c: Command) => { status: number | null; error?: Error };

const realRunner: Runner = (c) => spawnSync(c.command, c.args, { stdio: "inherit", shell: c.shell });

/** Runs the steps in order; stops at the first failure. Returns the exit code. */
export function runSteps(steps: readonly Step[], run: Runner = realRunner, log: (line: string) => void = console.log, now: () => number = Date.now): number {
  const start = now();
  for (const [i, step] of steps.entries()) {
    log(`check:part-card: step ${i + 1} of ${steps.length}: ${step.label}`);
    const r = run(commandFor(step));
    if (r.status !== 0) {
      const why = r.error !== undefined ? `could not start (${r.error.message})` : `failed with exit code ${r.status ?? "none"}`;
      log(`check:part-card: FAILED at step ${i + 1} of ${steps.length}, ${step.label}, which ${why}. Fix it and run npm run check:part-card again.`);
      return r.status !== null && r.status !== 0 ? r.status : 1;
    }
  }
  const seconds = Math.round((now() - start) / 1000);
  log(`check:part-card: all ${steps.length} steps passed in ${seconds} s; the part card is ready for review (still unverified until a person checks it).`);
  return 0;
}

if (process.argv[1] !== undefined && /check-part-card\.[cm]?[tj]s$/.test(process.argv[1])) {
  process.exit(runSteps(STEPS));
}
