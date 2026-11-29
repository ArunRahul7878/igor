import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ALL_PROBLEM_CODES } from "../rules/problems";
import { PROBLEM_TEXT, problemText } from "./problem-text";

const recipeDir = join(__dirname, "..", "..", "data", "recipes");
const recipeCodes = [
  ...new Set(
    readdirSync(recipeDir)
      .filter((f) => f.endsWith(".json"))
      .flatMap((f) => [...readFileSync(join(recipeDir, f), "utf8").matchAll(/"code":\s*"([A-Z0-9_]+)"/g)].map((m) => m[1])),
  ),
];

describe("problem text", () => {
  it("has an entry for every code the rule engine lists", () => {
    const missing = ALL_PROBLEM_CODES.filter((c) => problemText(c) === null);
    expect(missing).toEqual([]);
  });

  it("has an entry for every code raised by a shipped recipe", () => {
    expect(recipeCodes.length).toBeGreaterThan(0);
    expect(recipeCodes.filter((c) => problemText(c) === null)).toEqual([]);
  });

  it("has no entry for a code that does not exist", () => {
    const known = new Set<string>([...ALL_PROBLEM_CODES, ...recipeCodes]);
    expect(Object.keys(PROBLEM_TEXT).filter((c) => !known.has(c))).toEqual([]);
  });

  it("gives every entry a short title and one sentence", () => {
    for (const [code, text] of Object.entries(PROBLEM_TEXT)) {
      expect(text.title.length, code).toBeGreaterThan(3);
      expect(text.title.length, code).toBeLessThanOrEqual(70);
      expect(text.why.length, code).toBeGreaterThan(10);
      expect(text.why.trim().endsWith("."), code).toBe(true);
    }
  });

  it("keeps numbers out of the table: values come from the check result", () => {
    for (const [code, text] of Object.entries(PROBLEM_TEXT)) {
      // "1 %" in MARGIN_TIGHT is advice about resistor grade, "3.3 V" names a rail.
      const stripped = `${text.title} ${text.why}`.replace(/1 % resistors|3\.3 V|5 V|ten readings/g, "");
      expect(stripped, code).not.toMatch(/(^|\s)\d/);
    }
  });

  it("MARGIN_TIGHT says it works on paper with little margin and that 1 % resistors help", () => {
    const text = problemText("MARGIN_TIGHT");
    expect(text?.title).toMatch(/on paper/i);
    expect(text?.title).toMatch(/margin/i);
    expect(text?.why).toMatch(/1 % resistors/);
  });
});
