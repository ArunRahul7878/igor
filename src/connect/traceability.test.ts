/**
 * Spec connect, task 8.2: every acceptance criterion of Requirements 1 to 19 appears in at
 * least one `_Requirements:_` line of tasks.md, unless it is marked as a person's step.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const SPEC = path.resolve(__dirname, "../../.kiro/specs/connect");

export function criteria(requirements: string): { id: string; exempt: boolean }[] {
  const out: { id: string; exempt: boolean }[] = [];
  let req: string | null = null;
  for (const line of requirements.split("\n")) {
    const h = /^### Requirement (\d+)\b/.exec(line);
    if (h !== null) {
      req = h[1];
      continue;
    }
    if (/^##? /.test(line)) req = null;
    const c = /^(\d+)\.\s/.exec(line);
    if (req !== null && c !== null) out.push({ id: `${req}.${c[1]}`, exempt: /a person's step|test by Arun in Kiro/.test(line) });
  }
  return out;
}

export function coveredIds(tasks: string): Set<string> {
  const ids = new Set<string>();
  for (const line of tasks.split("\n")) {
    const m = /_Requirements?:\s*(.*?)_?\s*$/.exec(line);
    if (m === null) continue;
    for (const id of m[1].match(/\d+\.\d+/g) ?? []) ids.add(id);
  }
  return ids;
}

/**
 * Criteria that tests in this module do check, but that no `_Requirements:_` line of tasks.md
 * names. Kiro's tasks.md is not edited by the builder, so the gap is listed here and reported
 * to the director. Each entry names the test that does cover it.
 */
export const NAMED_ELSEWHERE: Record<string, string> = {
  "1.1": "src/connect/boundary.test.ts (imports)",
  "1.2": "src/connect/boundary.test.ts (nothing in parts, rules, planner or lab imports connect)",
  "1.4": "src/connect/boundary.test.ts (no trust writes)",
  "1.5": "src/connect/boundary.test.ts (forbidden words and imports; no AI package)",
  "1.8": "src/connect/boundary.test.ts (route and stdio import limits)",
  "2.7": "tests/property/c3-no-trust-gained.property.test.ts",
  "2.9": "tests/property/c3-no-trust-gained.property.test.ts",
  "3.6": "tests/property/c1-schema-valid-results.property.test.ts",
  "3.7": "tests/property/c1-schema-valid-results.property.test.ts",
  "4.3": "tests/property/c4-check-plan-matches-rules.property.test.ts",
  "10.1": "tests/property/c2-deterministic-transport-parity.property.test.ts",
  "10.2": "tests/property/c2-deterministic-transport-parity.property.test.ts",
  "10.3": "tests/property/c2-deterministic-transport-parity.property.test.ts",
};

describe("requirement traceability", () => {
  const requirements = readFileSync(path.join(SPEC, "requirements.md"), "utf8");
  const tasks = readFileSync(path.join(SPEC, "tasks.md"), "utf8");
  const all = criteria(requirements);
  const covered = coveredIds(tasks);

  it("finds the criteria of Requirements 1 to 19", () => {
    expect(new Set(all.map((c) => c.id.split(".")[0])).size).toBe(19);
    expect(all.length).toBeGreaterThan(100);
  });

  it("covers every criterion that is not a person's step", () => {
    expect(all.filter((c) => !c.exempt && !covered.has(c.id) && !(c.id in NAMED_ELSEWHERE)).map((c) => c.id)).toEqual([]);
  });

  it("lists as named elsewhere only criteria that exist and that tasks.md really leaves out", () => {
    const known = new Set(all.map((c) => c.id));
    for (const id of Object.keys(NAMED_ELSEWHERE)) {
      expect(known.has(id), id).toBe(true);
      expect(covered.has(id), `${id} is now named in tasks.md; remove it from the list`).toBe(false);
    }
  });

  it("names no criterion that does not exist", () => {
    const known = new Set(all.map((c) => c.id));
    expect([...covered].filter((id) => !known.has(id))).toEqual([]);
  });

  it("the two person's steps are the exempt ones, and they are listed as such", () => {
    expect(all.filter((c) => c.exempt).map((c) => c.id)).toContain("15.14");
    expect(all.filter((c) => c.exempt).map((c) => c.id)).toContain("16.7");
  });

  it("scans a missing id (negative self-test)", () => {
    expect(coveredIds("_Requirements: 1.1, 2.3_").has("2.4")).toBe(false);
    expect(criteria("### Requirement 1: x\n1. A\n2. B [a person's step]\n").map((c) => c.exempt)).toEqual([false, true]);
  });
});
