/**
 * Spec parts-and-schemas, task 4.1: schema validator examples.
 * The schemas are imported as JSON modules here and passed in; src/parts reads no files.
 * Requirements: 1.2, 1.3, 1.4, 1.14, 1.15.
 */
import { describe, expect, it } from "vitest";
import common from "../../../data/schemas/common.schema.json";
import partCard from "../../../data/schemas/part-card.schema.json";
import boardProfile from "../../../data/schemas/board-profile.schema.json";
import recipe from "../../../data/schemas/recipe.schema.json";
import igorPlan from "../../../data/schemas/igor-plan.schema.json";
import ledCard from "../../../data/parts/led-5mm.json";
import { sortSchemaIssues } from "./issues";
import { createSchemaValidator, validateDocument } from "./validator";

const validator = createSchemaValidator({
  common,
  partCard,
  boardProfile,
  recipe,
  igorPlan,
});

describe("validateDocument", () => {
  it("reports no issue for a valid part card", () => {
    expect(validateDocument(validator, "part-card", "led-5mm.json", ledCard).issues).toEqual([]);
  });

  it("reports file, JSON Pointer path and keyword for a bad enum value", () => {
    const bad = { ...ledCard, hazard: "bogus" };
    const { issues } = validateDocument(validator, "part-card", "led-5mm.json", bad);
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatchObject({ file: "led-5mm.json", path: "/hazard", keyword: "enum" });
  });

  it("reports every failure, not just the first", () => {
    const bad = { ...ledCard, hazard: "bogus", off_at_power_up: "yes" };
    const paths = validateDocument(validator, "part-card", "x.json", bad).issues.map((i) => i.path);
    expect(paths).toEqual(["/hazard", "/off_at_power_up"]);
  });

  it("uses '/' for root-level failures", () => {
    const { issues } = validateDocument(validator, "part-card", "x.json", 42);
    expect(issues.length).toBeGreaterThan(0);
    expect(issues[0].path).toBe("/");
  });
});

describe("sortSchemaIssues", () => {
  it("sorts by file, path, keyword without mutating the input", () => {
    const mk = (file: string, path: string, keyword: string) => ({ file, path, keyword, message: "" });
    const input = [mk("b", "/a", "type"), mk("a", "/z", "enum"), mk("a", "/z", "const"), mk("a", "/b", "type")];
    const out = sortSchemaIssues(input);
    expect(out.map((i) => `${i.file}${i.path}:${i.keyword}`)).toEqual([
      "a/b:type",
      "a/z:const",
      "a/z:enum",
      "b/a:type",
    ]);
    expect(input[0].file).toBe("b");
  });
});
