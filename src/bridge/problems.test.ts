import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { BRIDGE_PROBLEM_CODES } from "./problems";

describe("bridge problem codes", () => {
  it("are unique UPPER_SNAKE", () => {
    expect(new Set(BRIDGE_PROBLEM_CODES).size).toBe(BRIDGE_PROBLEM_CODES.length);
    for (const c of BRIDGE_PROBLEM_CODES) expect(c).toMatch(/^[A-Z][A-Z0-9_]*$/);
  });
  it("do not reuse a code of src/rules", () => {
    const rules = readFileSync(resolve(__dirname, "../rules/problems.ts"), "utf8");
    for (const c of BRIDGE_PROBLEM_CODES) expect(rules.includes(`"${c}"`)).toBe(false);
  });
});
