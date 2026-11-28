/**
 * Module boundary scans for src/rules.
 * Requirements 1.4, 19.2, 19.3, 19.4.
 *
 * Three scans read the source text of every file in src/rules:
 *  1. imports: only src/parts/index or files inside src/rules;
 *  2. no comparison of a card, recipe or board id with a string literal;
 *  3. no numeric literal that is an electrical limit, outside the three
 *     files that are allowed to hold numbers.
 * Each scan is a pure function over text, so each can be shown to fail on an
 * in-memory fixture.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = path.resolve(__dirname, "..", "..");
const RULES_DIR = path.join(ROOT, "src", "rules");
const PARTS_DIR = path.join(ROOT, "src", "parts");
const DATA_DIR = path.join(ROOT, "data");

/** Files that may hold numbers (requirement 19.4). */
const NUMBER_FILES = new Set(["defaults.ts", "interval.ts", "corners.ts"]);
/** Numeric literals that are never an electrical limit. */
const ALLOWED_NUMBERS = new Set(["0", "1", "2", "10", "100", "1000"]);

function listSourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir).sort()) {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) out.push(...listSourceFiles(full));
    else if (name.endsWith(".ts") && !name.endsWith(".test.ts")) out.push(full);
  }
  return out;
}

/** Blank out comments, keeping line structure. String contents are kept. */
function stripComments(src: string): string {
  let out = "";
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    const n = src[i + 1];
    if (c === '"' || c === "'" || c === "`") {
      let j = i + 1;
      while (j < src.length && src[j] !== c) j += src[j] === "\\" ? 2 : 1;
      out += src.slice(i, j + 1);
      i = j + 1;
    } else if (c === "/" && n === "/") {
      while (i < src.length && src[i] !== "\n") i++;
    } else if (c === "/" && n === "*") {
      const end = src.indexOf("*/", i + 2);
      const stop = end === -1 ? src.length : end + 2;
      out += src.slice(i, stop).replace(/[^\n]/g, " ");
      i = stop;
    } else {
      out += c;
      i++;
    }
  }
  return out;
}

/** Blank out string literal contents (quotes kept), after comments are gone. */
function stripStrings(src: string): string {
  return src.replace(/"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|`(?:[^`\\]|\\.)*`/g, (m) =>
    m[0] + " ".repeat(m.length - 2) + m[0],
  );
}

// ---------------------------------------------------------------- scan 1

export function scanImports(file: string, source: string): string[] {
  const code = stripComments(source);
  const specs: string[] = [];
  const re =
    /\b(?:import|export)\b[^;'"`]*?\bfrom\s*["']([^"']+)["']|\bimport\s*["']([^"']+)["']|\bimport\s*\(\s*["']([^"']+)["']\s*\)|\brequire\s*\(\s*["']([^"']+)["']\s*\)/g;
  for (const m of code.matchAll(re)) specs.push(m[1] ?? m[2] ?? m[3] ?? m[4]);
  const bad: string[] = [];
  for (const spec of specs) {
    if (!spec.startsWith(".")) {
      bad.push(spec);
      continue;
    }
    const target = path.resolve(path.dirname(file), spec);
    const inRules = target === RULES_DIR || target.startsWith(RULES_DIR + path.sep);
    const isPartsEntry =
      target === PARTS_DIR || target === path.join(PARTS_DIR, "index") || target === path.join(PARTS_DIR, "index.ts");
    if (!inRules && !isPartsEntry) bad.push(spec);
  }
  return bad;
}

// ---------------------------------------------------------------- scan 2

export function scanIdComparisons(source: string, ids: readonly string[]): string[] {
  const code = stripComments(source);
  const found: string[] = [];
  for (const id of ids) {
    const esc = id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const lit = `["'\`]${esc}["'\`]`;
    const re = new RegExp(`(?:[!=]==?\\s*${lit})|(?:${lit}\\s*[!=]==?)|(?:\\bcase\\s+${lit}\\s*:)`);
    if (re.test(code)) found.push(id);
  }
  return found;
}

// ---------------------------------------------------------------- scan 3

export function scanNumericLiterals(source: string): string[] {
  const code = stripStrings(stripComments(source));
  const found: string[] = [];
  const re = /(?<![\w.$])(\d[\d_]*(?:\.\d+)?(?:[eE][+-]?\d+)?|\.\d+)(?![\w.])/g;
  for (const m of code.matchAll(re)) {
    const text = m[1];
    if (ALLOWED_NUMBERS.has(text)) continue;
    const before = code.slice(0, m.index).trimEnd();
    const after = code.slice((m.index ?? 0) + text.length).trimStart();
    // array index: arr[3]
    if (before.endsWith("[") && after.startsWith("]")) continue;
    found.push(text);
  }
  return found;
}

// ---------------------------------------------------------------- data ids

function collectIds(): string[] {
  const ids = new Set<string>();
  for (const sub of ["parts", "recipes", "boards"]) {
    const dir = path.join(DATA_DIR, sub);
    for (const name of readdirSync(dir)) {
      if (!name.endsWith(".json")) continue;
      const doc = JSON.parse(readFileSync(path.join(dir, name), "utf8")) as { id?: unknown };
      if (typeof doc.id === "string") ids.add(doc.id);
      ids.add(name.replace(/\.json$/, ""));
    }
  }
  return [...ids].sort();
}

// ---------------------------------------------------------------- tests

const files = listSourceFiles(RULES_DIR);
const ids = collectIds();

describe("src/rules module boundary", () => {
  it("finds source files and data ids to scan", () => {
    expect(files.length).toBeGreaterThan(0);
    expect(ids).toContain("hc-sr04");
    expect(ids).toContain("esp32-devkit-v1-30pin");
  });

  describe("imports (19.2)", () => {
    it("every import is src/parts/index or inside src/rules", () => {
      const offences = files.flatMap((f) =>
        scanImports(f, readFileSync(f, "utf8")).map((s) => `${path.relative(ROOT, f)}: ${s}`),
      );
      expect(offences).toEqual([]);
    });

    it("accepts allowed imports and rejects others (fixture)", () => {
      const f = path.join(RULES_DIR, "x.ts");
      const good = `import type { IGORPlan } from "../parts";\nimport { a } from "./types";\nexport { b } from "../parts/index";`;
      expect(scanImports(f, good)).toEqual([]);
      const bad =
        `import { x } from "../parts/load/library";\n` +
        `import fs from "node:fs";\n` +
        `import { y } from "../planner";\n` +
        `const z = await import("../ai");`;
      expect(scanImports(f, bad)).toEqual(["../parts/load/library", "node:fs", "../planner", "../ai"]);
    });
  });

  describe("no id comparisons (19.3, 1.4)", () => {
    it("no string-literal comparison with a card, recipe or board id", () => {
      const offences = files.flatMap((f) =>
        scanIdComparisons(readFileSync(f, "utf8"), ids).map((id) => `${path.relative(ROOT, f)}: ${id}`),
      );
      expect(offences).toEqual([]);
    });

    it("detects comparisons and ignores comments (fixture)", () => {
      const bad = `if (card.id === "hc-sr04") {}\nswitch (x) { case "hx711": break; }\nif ("sg90" !== p) {}`;
      expect(scanIdComparisons(bad, ids)).toEqual(["hc-sr04", "hx711", "sg90"]);
      const ok = `// card.id === "hc-sr04"\nconst label = "hc-sr04";`;
      expect(scanIdComparisons(ok, ids)).toEqual([]);
    });
  });

  describe("no electrical numeric literals (19.4, 1.4)", () => {
    it("rule files outside defaults, interval and corners hold only allowed numbers", () => {
      const offences = files
        .filter((f) => !NUMBER_FILES.has(path.basename(f)))
        .flatMap((f) =>
          scanNumericLiterals(readFileSync(f, "utf8")).map((n) => `${path.relative(ROOT, f)}: ${n}`),
        );
      expect(offences).toEqual([]);
    });

    it("detects limits and ignores allowed numbers, indexes, comments and strings (fixture)", () => {
      const bad = `const lim = 3.6;\nif (v > 12) {}\nconst k = 0.1 * x;`;
      expect(scanNumericLiterals(bad)).toEqual(["3.6", "12", "0.1"]);
      const ok = `// 3.3 V\nconst a = arr[3];\nconst s = "5 V";\nconst n = 0 + 1 + 2 + 10 + 100 + 1000;`;
      expect(scanNumericLiterals(ok)).toEqual([]);
    });
  });
});
