/**
 * F3 boundary scan (spec firmware-and-bridge task 3.5, Requirements 21.2, 21.3):
 * no file in src/bridge or firmware/ holds a numeric threshold compared with a
 * measurement. Pass or fail numbers live on the cards (`self_test.pass`) and the
 * gates (`expect`) only. Also: src/bridge imports neither src/lab nor
 * src/connect (design Decision 1, Requirement 14.6).
 *
 * Like src/lab/boundary.test.ts, each scan is a pure function over source text and
 * is shown to fail on an in-memory example, so a scan that matches nothing cannot
 * pass silently.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = path.resolve(__dirname, "../..");

function files(dir: string, exts: string[]): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir).sort()) {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) out.push(...files(full, exts));
    else if (exts.some((e) => name.endsWith(e)) && !name.endsWith(".test.ts")) out.push(full);
  }
  return out;
}

function stripComments(src: string): string {
  return src.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " ")).replace(/(^|[^:"'`])\/\/[^\n]*/g, "$1");
}

/** Result fields that carry a measurement (contract section 8 results). */
const MEASURED = "(?:mv|mv_min|mv_max|mvMin|mvMax|noise_pp|noisePp|mean|count|hz|valid|edge_count|edgeCount|echo_us|echoUs|echoes_us|delta|drop)";
const NUM = "-?\\d+(?:\\.\\d+)?";
const OP = "(?:<=|>=|<|>|===|!==|==|!=)";
const THRESHOLD = new RegExp(`\\b(?:\\w+(?:\\.|->))*${MEASURED}\\b\\s*${OP}\\s*${NUM}\\b|\\b${NUM}\\s*${OP}\\s*(?:\\w+(?:\\.|->))*${MEASURED}\\b`, "g");

/**
 * Protocol facts, not pass or fail limits. Each entry: file, the exact text, and why.
 */
const ALLOW: { file: string; text: string; why: string }[] = [
  // C-09: count_pulses.stuck is defined by "no edge counted" (count 0) and no level change.
  { file: "src/bridge/sim-world.ts", text: "count === 0 ? null", why: "C-09: first_edge_ms is null when no edge was counted" },
  { file: "src/bridge/sim-world.ts", text: "count === 0 && !anyRealChange", why: "C-09: stuck only when no edge and no level change" },
  // Plan action params (contract C-13, card runtime.actions): a beep or blink `count` of 0 means "until told off".
  { file: "src/bridge/sketch.ts", text: "(o->count == 0 || t / period < o->count)", why: "count 0 repeats the pattern until another action" },
  { file: "firmware/lib/igor_core/cmd_pulse.cpp", text: "count == 0 && levelStart == levelEnd", why: "C-09: the firmware side of the same definition" },
];

export function thresholds(source: string): string[] {
  return [...stripComments(source).matchAll(THRESHOLD)].map((m) => m[0]);
}

export function forbiddenImports(source: string): string[] {
  const code = stripComments(source);
  return [...code.matchAll(/\bfrom\s*["']([^"']+)["']|\bimport\s*\(\s*["']([^"']+)["']/g)]
    .map((m) => m[1] ?? m[2]!)
    .filter((s) => /(^|\/)(lab|connect)(\/|$)/.test(s));
}

const sources = [
  ...files(path.join(ROOT, "src/bridge"), [".ts"]),
  ...files(path.join(ROOT, "firmware/lib"), [".cpp", ".h"]),
  ...files(path.join(ROOT, "firmware/src"), [".cpp", ".h"]),
].map((f) => ({ name: path.relative(ROOT, f).split(path.sep).join("/"), text: readFileSync(f, "utf8") }));

describe("F3 boundary: no pass or fail number in src/bridge or firmware/", () => {
  it("scans the bridge and the firmware", () => {
    const names = sources.map((s) => s.name);
    expect(names).toContain("src/bridge/judge.ts");
    expect(names).toContain("firmware/lib/igor_core/runtime.cpp");
  });
  it("the scan finds a threshold in an example", () => {
    expect(thresholds("if (res.mv >= 1500) pass();")).toEqual(["res.mv >= 1500"]);
    expect(thresholds("const ok = 400 <= drop;")).toEqual(["400 <= drop"]);
    expect(thresholds("if (r.noise_pp < step.pass.noise) x();")).toEqual([]);
  });
  it("every measured comparison with a number is on the commented allow-list", () => {
    const found: string[] = [];
    for (const s of sources) {
      for (const t of thresholds(s.text)) {
        const allowed = ALLOW.some((a) => a.file === s.name && a.text.includes(t.replace(/\s+/g, " ")));
        if (!allowed) found.push(`${s.name}: ${t}`);
      }
    }
    expect(found).toEqual([]);
    for (const a of ALLOW) expect(sources.find((s) => s.name === a.file)?.text.includes(a.text), `${a.file}: ${a.why}`).toBe(true);
  });
});

describe("src/bridge imports neither src/lab nor src/connect", () => {
  it("the scan finds such an import in an example", () => {
    expect(forbiddenImports('import { simWorldFor } from "../lab";')).toEqual(["../lab"]);
    expect(forbiddenImports('import { x } from "../connect/pin-constants";')).toEqual(["../connect/pin-constants"]);
  });
  it("no bridge file does", () => {
    for (const s of sources.filter((x) => x.name.startsWith("src/bridge/"))) expect(forbiddenImports(s.text), s.name).toEqual([]);
  });
});
