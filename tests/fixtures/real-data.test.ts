/**
 * Spec parts-and-schemas, task 8.4: real-data regression tests.
 * Reads data/boards, data/parts and data/recipes. Never writes to data/.
 * Requirements: 9.1, 9.2, 10.9.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { validateData } from "../../scripts/validate-data";

const dataDir = resolve(__dirname, "..", "..", "data");
const groups = ["boards", "parts", "recipes"] as const;

interface TrustLike {
  verified?: unknown;
  verified_by?: unknown;
  hand_checks?: { done?: unknown }[];
}

function files(group: string): string[] {
  return readdirSync(join(dataDir, group))
    .filter((n) => n.endsWith(".json"))
    .sort();
}

describe("real data: schema and integrity", () => {
  it("every file loads with zero schema issues and zero integrity issues", () => {
    const lines: string[] = [];
    const result = validateData({ dataDir, log: (l) => lines.push(l) });
    expect({ errors: result.errors, report: lines.filter((l) => l.startsWith("ERROR")) }).toEqual({
      errors: 0,
      report: [],
    });
    expect(result.schemaIssues).toEqual([]);
    expect(result.integrityIssues).toEqual([]);
    expect(result.exitCode).toBe(0);
  });

  it("covers every file in boards, parts and recipes", () => {
    for (const g of groups) expect(files(g).length).toBeGreaterThan(0);
    const lines: string[] = [];
    const result = validateData({ dataDir, log: (l) => lines.push(l) });
    const expected = groups.reduce((n, g) => n + files(g).length, 0);
    // validateData also counts data/plans, so it checks at least these files.
    expect(result.filesChecked).toBeGreaterThanOrEqual(expected);
  });
});

describe("real data: trust", () => {
  for (const g of groups) {
    for (const name of files(g)) {
      it(`${g}/${name} is not verified unless named and every hand check is done`, () => {
        const doc = JSON.parse(readFileSync(join(dataDir, g, name), "utf8")) as {
          trust?: TrustLike;
        };
        const trust = doc.trust;
        expect(trust).toBeDefined();
        if (trust?.verified === true) {
          expect(typeof trust.verified_by).toBe("string");
          expect((trust.verified_by as string).trim().length).toBeGreaterThan(0);
          const checks = trust.hand_checks ?? [];
          expect(checks.every((c) => c.done === true)).toBe(true);
        }
      });
    }
  }
});
