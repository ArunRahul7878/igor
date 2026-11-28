/**
 * Spec parts-and-schemas, task 8.5: structural and export tests for src/parts.
 * The test reads source files; src/parts itself does not.
 * Requirements: 1.9, 1.10, 1.12, 1.13, 1.14, 10.8, 11.11, 13.1.
 */
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { describe, expect, it } from "vitest";
import * as parts from "../../src/parts";
import type { IGORPartCard } from "../../src/parts";

const PARTS_DIR = resolve(__dirname, "../../src/parts");

function listSources(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === "generated") continue;
      out.push(...listSources(full));
    } else if (entry.name.endsWith(".ts") && !entry.name.endsWith(".test.ts")) {
      out.push(full);
    }
  }
  return out.sort();
}

/** Removes block and line comments so prose about forbidden things is not flagged. */
function stripComments(text: string): string {
  return text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`])\/\/.*$/gm, "$1");
}

const SOURCES = listSources(PARTS_DIR).map((file) => ({
  file,
  name: relative(PARTS_DIR, file).split(sep).join("/"),
  code: stripComments(readFileSync(file, "utf8")),
}));

function specifiers(code: string): string[] {
  const found: string[] = [];
  const re = /(?:\bfrom\s*|\bimport\s*\(\s*|\brequire\s*\(\s*|^\s*import\s+)["']([^"']+)["']/gm;
  for (const m of code.matchAll(re)) found.push(m[1]);
  return found;
}

describe("src/parts structure", () => {
  it("finds source files to scan", () => {
    expect(SOURCES.length).toBeGreaterThan(10);
    expect(SOURCES.some((s) => s.name.startsWith("generated/"))).toBe(false);
  });

  it("imports no react, no node built-ins and nothing outside src/parts", () => {
    const bad: string[] = [];
    for (const { file, name, code } of SOURCES) {
      for (const spec of specifiers(code)) {
        if (spec === "react" || spec.startsWith("react/") || spec.startsWith("react-dom")) {
          bad.push(`${name}: ${spec}`);
        } else if (spec.startsWith("node:") || ["fs", "path", "os", "crypto", "child_process"].includes(spec)) {
          bad.push(`${name}: ${spec}`);
        } else if (spec.startsWith("@/") || spec.startsWith("src/")) {
          bad.push(`${name}: ${spec}`);
        } else if (spec.startsWith(".")) {
          const target = resolve(dirname(file), spec);
          if (target !== PARTS_DIR && !target.startsWith(PARTS_DIR + sep)) {
            bad.push(`${name}: ${spec}`);
          }
        }
      }
    }
    expect(bad).toEqual([]);
  });

  it("uses no network, clock or randomness", () => {
    const patterns: [string, RegExp][] = [
      ["fetch", /\bfetch\s*\(/],
      ["Date.now", /\bDate\.now\b/],
      ["new Date", /\bnew Date\b/],
      ["Math.random", /\bMath\.random\b/],
      ["process.", /\bprocess\./],
    ];
    const bad: string[] = [];
    for (const { name, code } of SOURCES) {
      for (const [label, re] of patterns) if (re.test(code)) bad.push(`${name}: ${label}`);
    }
    expect(bad).toEqual([]);
  });

  it("never sets verified true, writes verified_by, or ticks a hand check", () => {
    const patterns: [string, RegExp][] = [
      ["verified = true", /\bverified\s*=\s*true\b/],
      ["verified: true", /\bverified\s*:\s*true\b/],
      ["verified_by =", /\bverified_by\s*=(?!=)/],
      ["done = true", /\bdone\s*=\s*true\b/],
      ["done: true", /\bdone\s*:\s*true\b/],
    ];
    const bad: string[] = [];
    for (const { name, code } of SOURCES) {
      for (const [label, re] of patterns) if (re.test(code)) bad.push(`${name}: ${label}`);
    }
    expect(bad).toEqual([]);
  });

  it("only the reset function changes trust, and only towards unverified", () => {
    const writers = SOURCES.filter(({ code }) => /\bverified_by\s*:|\bverified\s*:\s*false|\bdone\s*:\s*false/.test(code)).map(
      (s) => s.name,
    );
    expect(writers).toEqual(["trust/reset.ts"]);
  });
});

describe("src/parts public exports", () => {
  it("exports exactly the documented runtime names", () => {
    expect(Object.keys(parts).sort()).toEqual(
      [
        "FIRMWARE_COMMANDS",
        "INTEGRITY_CHECKS",
        "INTEGRITY_CHECK_NAMES",
        "createSchemaValidator",
        "findById",
        "findByText",
        "formatValue",
        "loadLibrary",
        "parseValue",
        "resetToUnverified",
        "resolvePin",
        "runIntegrityChecks",
        "serializeDocument",
        "sortIntegrityIssues",
        "sortSchemaIssues",
        "validateDocument",
      ].sort(),
    );
  });

  it("exports functions and the firmware command list with the right shapes", () => {
    for (const name of [
      "loadLibrary", "validateDocument", "createSchemaValidator", "runIntegrityChecks",
      "findById", "findByText", "resolvePin", "parseValue", "formatValue",
      "serializeDocument", "resetToUnverified", "sortIntegrityIssues", "sortSchemaIssues",
    ] as const) {
      expect(typeof parts[name]).toBe("function");
    }
    expect(Array.isArray(parts.INTEGRITY_CHECKS)).toBe(true);
    expect(parts.FIRMWARE_COMMANDS.length).toBeGreaterThan(0);
  });
});

describe("generated PartCard type", () => {
  it("accepts hazard and off_at_power_up", () => {
    // Compile-time check (npm run typecheck) plus a runtime sanity check.
    const extra: Pick<IGORPartCard, "hazard" | "off_at_power_up"> = {
      hazard: "mains",
      off_at_power_up: true,
    };
    const others: IGORPartCard["hazard"][] = ["lithium-cell", "charger", undefined];
    expect(extra.hazard).toBe("mains");
    expect(extra.off_at_power_up).toBe(true);
    expect(others).toHaveLength(3);
    const generated = readFileSync(join(PARTS_DIR, "generated/part-card.ts"), "utf8");
    expect(generated).toMatch(/hazard\?:/);
    expect(generated).toMatch(/off_at_power_up\?:/);
  });
});
