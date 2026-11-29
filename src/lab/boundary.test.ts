/**
 * Module boundary and trust scans for src/lab (spec 5, virtual-lab, task 2.5).
 * Requirements 3.4, 4.7, 10.1, 10.2, 10.6, 10.7, 11.3, 11.5.
 *
 * Each scan is a pure function over source text, and each is shown to fail on
 * an in-memory example, so a scan that matches nothing cannot pass silently.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const LAB_DIR = path.resolve(__dirname);

function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir).sort()) {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) out.push(...sourceFiles(full));
    else if (name.endsWith(".ts") && !name.endsWith(".test.ts")) out.push(full);
  }
  return out;
}

/** Blank out comments, keeping strings (import specifiers live in strings). */
function stripComments(src: string): string {
  return src.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " ")).replace(/(^|[^:"'`])\/\/[^\n]*/g, "$1");
}

/** Blank out string contents too, for scans of code words. */
function stripStrings(src: string): string {
  return src.replace(/"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|`(?:[^`\\]|\\.)*`/g, (m) => m[0] + " ".repeat(m.length - 2) + m[0]);
}

/** Allowed import specifiers: a sibling file, or the public entry of parts, rules or planner. */
const ALLOWED_IMPORT = /^(?:\.\/[A-Za-z0-9_-]+|\.\.\/(?:parts|rules|planner))$/;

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

/** Writes to trust fields, and comparisons of an id with a literal. */
export function trustAndIdWrites(source: string): string[] {
  const code = stripComments(source);
  const out: string[] = [];
  if (/\b(?:trust|verified|verified_by|done)\s*(?:\]\s*)?=(?!=)/.test(code)) out.push("assigns trust, verified, verified_by or done");
  if (/\.trust\s*\.\s*\w+\s*=(?!=)/.test(code)) out.push("assigns a trust field");
  if (/\.id\s*[!=]==?\s*["'`]|["'`]\s*[!=]==?\s*[\w.]*\.id\b/.test(code)) out.push("compares an id with a literal");
  return out;
}

const files = sourceFiles(LAB_DIR).map((f) => ({ name: path.relative(LAB_DIR, f), text: readFileSync(f, "utf8") }));

describe("src/lab boundary", () => {
  it("scans every lab source file", () => {
    expect(files.map((f) => f.name)).toContain("index.ts");
  });

  it("imports only sibling files and the public entries of parts, rules and planner", () => {
    for (const f of files) expect(badImports(f.text), f.name).toEqual([]);
    expect(badImports('import { x } from "../render/guide";')).toEqual(["../render/guide"]);
    expect(badImports('import { evaluateGate } from "../rules/gates/evaluate";')).toEqual(["../rules/gates/evaluate"]);
    expect(badImports('import React from "react";')).toEqual(["react"]);
    expect(badImports('import { readFileSync } from "node:fs";')).toEqual(["node:fs"]);
  });

  it("uses no DOM, clock, randomness, network or process", () => {
    for (const f of files) expect(forbiddenWords(f.text), f.name).toEqual([]);
    expect(forbiddenWords("const t = Date.now();")).toEqual(["Date"]);
    expect(forbiddenWords("const r = Math.random();")).toEqual(["Math.random"]);
    expect(forbiddenWords("await fetch(url);")).toEqual(["fetch"]);
  });

  it("never writes trust or a hand check, and never compares an id with a literal", () => {
    for (const f of files) expect(trustAndIdWrites(f.text), f.name).toEqual([]);
    expect(trustAndIdWrites("card.trust.verified = true;")).not.toEqual([]);
    expect(trustAndIdWrites('if (part.id === "led-5mm") {}')).not.toEqual([]);
    expect(trustAndIdWrites("check.done = true;")).not.toEqual([]);
  });
});
