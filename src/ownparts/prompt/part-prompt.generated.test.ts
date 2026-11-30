/**
 * Generated doc sync test for `docs/part-prompt.md` (spec own-parts, Task 10.1,
 * Requirement 2.10).
 */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { buildPartPrompt } from "./part-prompt";

const DOC = path.resolve(__dirname, "../../../docs/part-prompt.md");

describe("docs/part-prompt.md", () => {
  it("exists and equals buildPartPrompt() byte for byte", () => {
    expect(existsSync(DOC)).toBe(true);
    const actualBytes = readFileSync(DOC);
    const expectedText = buildPartPrompt();
    const expectedBytes = Buffer.from(expectedText, "utf8");
    expect(actualBytes.toString("utf8")).toBe(expectedText);
    expect(actualBytes.equals(expectedBytes)).toBe(true);
  });

  it("contains no plan text and no Own_Card id", () => {
    const text = readFileSync(DOC, "utf8");
    expect(text).not.toContain("## Context from the plan");
    expect(text).not.toContain("Pin labels mentioned:");
    expect(text).not.toContain("ir-obstacle-sensor");
    expect(text).not.toContain("(your own part)");
  });
});
