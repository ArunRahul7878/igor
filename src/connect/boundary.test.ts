/**
 * Module boundary and trust scans for src/connect (spec connect, task 6.6; Requirements 3.6,
 * 8.x, 10.x, 13.x). Each scan is a pure function over source text, and each is shown to fail
 * on an in-memory example, so a scan that matches nothing cannot pass silently.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const CONNECT_DIR = path.resolve(__dirname);
const ROOT = path.resolve(CONNECT_DIR, "../..");
const SRC = path.join(ROOT, "src");

function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir).sort()) {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) out.push(...sourceFiles(full));
    else if (/\.tsx?$/.test(name) && !name.endsWith(".test.ts") && !name.endsWith(".test.tsx")) out.push(full);
  }
  return out;
}

function stripComments(src: string): string {
  return src.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " ")).replace(/(^|[^:"'`])\/\/[^\n]*/g, "$1");
}

function stripStrings(src: string): string {
  return src.replace(/"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|`(?:[^`\\]|\\.)*`/g, (m) => m[0] + " ".repeat(m.length - 2) + m[0]);
}

export function importSpecs(source: string): string[] {
  const code = stripComments(source);
  const re = /\b(?:import|export)\b[^;'"`]*?\bfrom\s*["']([^"']+)["']|\bimport\s*["']([^"']+)["']|\bimport\s*\(\s*["']([^"']+)["']|\brequire\s*\(\s*["']([^"']+)["']/g;
  return [...code.matchAll(re)].map((m) => m[1] ?? m[2] ?? m[3] ?? m[4]);
}

const PURE_ENTRIES = ["parts", "rules", "planner"].map((d) => path.join(SRC, d));
const PACKAGES_BY_FILE: Record<string, string[]> = {
  "validate-input.ts": ["ajv/dist/2020", "ajv-formats"],
  "schema-docs.ts": ["ajv/dist/2020", "ajv-formats"],
  "server-wiring.ts": ["@modelcontextprotocol/server"],
};

/**
 * Imports of `file` that the boundary does not allow. A file inside src/connect may import
 * a file inside src/connect, the index of src/parts, src/rules or src/planner, a JSON file
 * under data/schemas, and the packages listed for it. Nothing else.
 */
export function badImports(file: string, source: string): string[] {
  const bad: string[] = [];
  for (const spec of importSpecs(source)) {
    if (spec.startsWith(".")) {
      const target = path.resolve(path.dirname(file), spec);
      const inConnect = target === CONNECT_DIR || target.startsWith(CONNECT_DIR + path.sep);
      const pure = PURE_ENTRIES.includes(target);
      const schema = target.startsWith(path.join(ROOT, "data", "schemas") + path.sep) && spec.endsWith(".json");
      if (!inConnect && !pure && !schema) bad.push(spec);
    } else if (!(PACKAGES_BY_FILE[path.basename(file)] ?? []).includes(spec)) {
      bad.push(spec);
    }
  }
  return bad;
}

/** Words a tool, the envelope, the pin-sync reader and the prompt generator must not use. */
const FORBIDDEN_WORDS: [string, RegExp][] = [
  ["fetch", /\bfetch\s*\(/],
  ["Date", /\bDate\b/],
  ["performance", /\bperformance\s*\./],
  ["Math.random", /\bMath\s*\.\s*random\b/],
  ["crypto.randomUUID", /\brandomUUID\b/],
  ["process", /\bprocess\s*\./],
  ["fs", /\breadFileSync\b|\bwriteFileSync\b|\bfs\s*\./],
  ["document", /\bdocument\s*\./],
  ["window", /\bwindow\b/],
];

export function forbiddenWords(source: string): string[] {
  const code = stripStrings(stripComments(source));
  return FORBIDDEN_WORDS.filter(([, re]) => re.test(code)).map(([w]) => w);
}

export function trustWrites(source: string): string[] {
  const code = stripComments(source);
  const out: string[] = [];
  if (/\b(?:verified|verified_by|done)\s*(?:\]\s*)?=(?!=)/.test(code)) out.push("assigns verified, verified_by or done");
  if (/\.trust\s*\.\s*\w+\s*=(?!=)|(?<!\bconst\s)(?<!\blet\s)\btrust\s*=(?!=)/.test(code)) out.push("assigns a trust field");
  if (/\bverified\s*:\s*true\b|\blevel\s*:\s*["']verified["']/.test(code)) out.push("builds a verified value");
  return out;
}

const rel = (f: string): string => path.relative(CONNECT_DIR, f).split(path.sep).join("/");
const files = sourceFiles(CONNECT_DIR).map((f) => ({ file: f, name: rel(f), text: readFileSync(f, "utf8") }));
const PURE_SET = (n: string): boolean => n.startsWith("tools/") || ["envelope.ts", "pin-sync.ts", "igor-prompt.ts", "igor-prompt-text.ts", "unverified.ts", "results.ts", "validate-input.ts"].includes(n);

describe("src/connect boundary", () => {
  it("scans the tools, the envelope and the transport wiring", () => {
    const names = files.map((f) => f.name);
    for (const n of ["index.ts", "envelope.ts", "pin-sync.ts", "server-wiring.ts", "tools/check-plan.ts", "tools/pin-sync-check.ts"]) expect(names).toContain(n);
  });

  it("imports only connect files, the entries of parts, rules and planner, schema JSON and the listed packages", () => {
    for (const f of files) expect(badImports(f.file, f.text), f.name).toEqual([]);
    const probe = path.join(CONNECT_DIR, "tools", "x.ts");
    expect(badImports(probe, 'import { x } from "../../render/guide";')).toEqual(["../../render/guide"]);
    expect(badImports(probe, 'import { x } from "../../rules/gates/evaluate";')).toEqual(["../../rules/gates/evaluate"]);
    expect(badImports(probe, 'import { x } from "../../lab";')).toEqual(["../../lab"]);
    expect(badImports(probe, 'import { readFileSync } from "node:fs";')).toEqual(["node:fs"]);
    expect(badImports(probe, 'import { McpServer } from "@modelcontextprotocol/server";')).toEqual(["@modelcontextprotocol/server"]);
    expect(badImports(probe, 'import { x } from "../../parts";')).toEqual([]);
  });

  it("imports the MCP SDK from server-wiring.ts only", () => {
    const users = files.filter((f) => importSpecs(f.text).some((s) => s.startsWith("@modelcontextprotocol/") || s === "mcp-handler")).map((f) => f.name);
    expect(users).toEqual(["server-wiring.ts"]);
  });

  it("uses no clock, randomness, network, file access or process in the pure files", () => {
    const scanned = files.filter((f) => PURE_SET(f.name));
    expect(scanned.length).toBeGreaterThan(10);
    for (const f of scanned) expect(forbiddenWords(f.text), f.name).toEqual([]);
    expect(forbiddenWords("const t = Date.now();")).toEqual(["Date"]);
    expect(forbiddenWords("const r = Math.random();")).toEqual(["Math.random"]);
    expect(forbiddenWords("await fetch(url);")).toEqual(["fetch"]);
    expect(forbiddenWords("const id = crypto.randomUUID();")).toEqual(["crypto.randomUUID"]);
    expect(forbiddenWords("process.env.X")).toEqual(["process"]);
    expect(forbiddenWords("readFileSync(p)")).toEqual(["fs"]);
    expect(forbiddenWords('const s = "Date fetch(";')).toEqual([]);
  });

  it("never writes trust, verified, verified_by or a hand check", () => {
    for (const f of files) {
      expect(trustWrites(f.text), f.name).toEqual([]);
    }
    expect(trustWrites("card.trust.verified = true;")).not.toEqual([]);
    expect(trustWrites("x.verified_by = 'me';")).not.toEqual([]);
    expect(trustWrites("check.done = true;")).not.toEqual([]);
    expect(trustWrites("const t = { verified: true };")).not.toEqual([]);
    expect(trustWrites("trust = {};")).not.toEqual([]);
    expect(trustWrites("if (t.verified === true) {}")).toEqual([]);
    expect(trustWrites("const trust = card.trust;")).toEqual([]);
  });

  it("is imported by nothing in parts, rules, planner or lab", () => {
    for (const dir of ["parts", "rules", "planner", "lab"]) {
      const d = path.join(SRC, dir);
      for (const f of sourceFiles(d)) {
        const bad = importSpecs(readFileSync(f, "utf8")).filter((s) => /(^|\/)connect(\/|$)/.test(s));
        expect(bad, path.relative(SRC, f)).toEqual([]);
      }
    }
  });

  it("limits the route and the stdio script to the public entries of src", () => {
    const entries = [
      path.join(ROOT, "app/api/mcp/handler.ts"),
      path.join(ROOT, "app/api/mcp/load-library.ts"),
      path.join(ROOT, "app/api/mcp/route.ts"),
      path.join(ROOT, "scripts/mcp-stdio.ts"),
    ];
    const allowed = new Set([path.join(SRC, "connect"), path.join(SRC, "connect/server-wiring"), path.join(SRC, "connect/limiter"), path.join(SRC, "parts")]);
    for (const f of entries) {
      for (const spec of importSpecs(readFileSync(f, "utf8"))) {
        if (!spec.startsWith(".")) continue;
        const target = path.resolve(path.dirname(f), spec);
        if (target.startsWith(SRC + path.sep)) expect(allowed.has(target), `${path.relative(ROOT, f)} imports ${spec}`).toBe(true);
      }
    }
  });
});
