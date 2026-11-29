/**
 * Module boundary scans for src/compose: it imports only siblings and the public entries of
 * src/parts and src/rules, touches no DOM, clock, randomness or network, never writes trust
 * fields, and never compares a card id with a literal (no per-part code).
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const DIR = path.resolve(__dirname);

function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir).sort()) {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) out.push(...sourceFiles(full));
    else if (name.endsWith(".ts") && !name.endsWith(".test.ts")) out.push(full);
  }
  return out;
}

function stripComments(src: string): string {
  return src.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " ")).replace(/(^|[^:"'`])\/\/[^\n]*/g, "$1");
}

function stripStrings(src: string): string {
  return src.replace(/"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|`(?:[^`\\]|\\.)*`/g, (m) => m[0] + " ".repeat(m.length - 2) + m[0]);
}

const ALLOWED_IMPORT = /^(?:\.\/[A-Za-z0-9_-]+|\.\.\/(?:parts|rules))$/;

export function badImports(source: string): string[] {
  const code = stripComments(source);
  const re = /\b(?:import|export)\b[^;'"`]*?\bfrom\s*["']([^"']+)["']|\bimport\s*["']([^"']+)["']|\bimport\s*\(\s*["']([^"']+)["']|\brequire\s*\(\s*["']([^"']+)["']/g;
  const out: string[] = [];
  for (const m of code.matchAll(re)) {
    const spec = m[1] ?? m[2] ?? m[3] ?? m[4];
    if (!ALLOWED_IMPORT.test(spec)) out.push(spec);
  }
  return out;
}

const FORBIDDEN_WORDS: [string, RegExp][] = [
  ["document", /\bdocument\s*\./],
  ["window", /\bwindow\b/],
  ["fetch", /\bfetch\s*\(/],
  ["Math.random", /\bMath\s*\.\s*random\b/],
  ["Date", /\bDate\b/],
  ["performance.now", /\bperformance\s*\.\s*now\b/],
  ["process", /\bprocess\s*\./],
  ["React", /\bReact\b|\buse(?:State|Effect|Memo|Ref)\s*\(/],
];

export function forbiddenWords(source: string): string[] {
  const code = stripStrings(stripComments(source));
  return FORBIDDEN_WORDS.filter(([, re]) => re.test(code)).map(([w]) => w);
}

export function trustAndIdWrites(source: string): string[] {
  const code = stripComments(source);
  const out: string[] = [];
  if (/\b(?:trust|verified|verified_by|done)\s*(?:\]\s*)?=(?!=)/.test(code)) out.push("assigns trust, verified, verified_by or done");
  if (/\.trust\s*\.\s*\w+\s*=(?!=)/.test(code)) out.push("assigns a trust field");
  if (/\.(?:id|part|action|reading)\s*[!=]==?\s*["'`]|["'`]\s*[!=]==?\s*[\w.]*\.(?:id|part|action|reading)\b/.test(code)) out.push("compares an id with a literal");
  return out;
}

const files = sourceFiles(DIR).map((f) => ({ name: path.relative(DIR, f), text: readFileSync(f, "utf8") }));

describe("src/compose boundary", () => {
  it("scans every source file", () => {
    expect(files.map((f) => f.name)).toContain("index.ts");
    expect(files.map((f) => f.name)).toContain("draft.ts");
  });

  it("imports only siblings and the public entries of parts and rules", () => {
    for (const f of files) expect(badImports(f.text), f.name).toEqual([]);
    expect(badImports('import { x } from "../render/guide";')).toEqual(["../render/guide"]);
    expect(badImports('import { x } from "../rules/roles";')).toEqual(["../rules/roles"]);
    expect(badImports('import { x } from "../planner";')).toEqual(["../planner"]);
  });

  it("uses no DOM, clock, randomness, network or process", () => {
    for (const f of files) expect(forbiddenWords(f.text), f.name).toEqual([]);
    expect(forbiddenWords("const t = Date.now();")).toEqual(["Date"]);
  });

  it("never writes trust and never names a part, reading or action", () => {
    for (const f of files) expect(trustAndIdWrites(f.text), f.name).toEqual([]);
    expect(trustAndIdWrites('if (a.action === "off") {}')).not.toEqual([]);
    expect(trustAndIdWrites("card.trust.verified = true;")).not.toEqual([]);
  });
});
