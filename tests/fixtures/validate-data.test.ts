/**
 * validate:data fixture tests. Each fixture set lives under
 * tests/fixtures/validate-data and is never copied into data/. The verified-shaped
 * fixture is allowed only here.
 *
 * Requirements: 13.2, 13.3, 13.4
 */
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { validateData } from "../../scripts/validate-data";

const root = resolve(__dirname);
const schemaDir = resolve(root, "..", "..", "data", "schemas");

function run(set: string) {
  const lines: string[] = [];
  const result = validateData({
    dataDir: join(root, "validate-data", set),
    schemaDir,
    baseDir: join(root, "validate-data", set),
    log: (l) => lines.push(l),
  });
  return { result, output: lines.join("\n") };
}

describe("validate:data fixtures", () => {
  it("exits 0 for the valid set", () => {
    const { result, output } = run("valid");
    expect(output).not.toContain("ERROR");
    expect(result.exitCode).toBe(0);
    expect(result.filesChecked).toBe(2);
  });

  it("fails for a probe point naming no pin, with file, path and check name", () => {
    const { result, output } = run("probe-pin-missing");
    expect(result.exitCode).not.toBe(0);
    expect(output).toMatch(
      /ERROR parts\/push-button\.json \/checks\/meter\/0\/red \[probe-point-pins-exist\]/,
    );
  });

  it("fails for two default variants, with file, path and check name", () => {
    const { result, output } = run("two-default-variants");
    expect(result.exitCode).not.toBe(0);
    expect(output).toMatch(
      /ERROR parts\/push-button\.json \/variants \[single-default-variant\]/,
    );
  });

  it("fails for a recipe naming a pin the card does not have, with the recipe name", () => {
    const { result, output } = run("broken-recipe");
    expect(result.exitCode).not.toBe(0);
    expect(result.recipeIssues.length).toBeGreaterThan(0);
    expect(output).toMatch(/ERROR recipe buzzer-module-low-trigger .*\[recipe-reference\]/);
  });

  it("fails for verified true without verified_by, with file, path and check name", () => {
    const { result, output } = run("verified-without-name");
    expect(result.exitCode).not.toBe(0);
    expect(output).toMatch(/ERROR parts\/push-button\.json \/trust\/verified_by \[schema:\w+\]/);
  });
});
