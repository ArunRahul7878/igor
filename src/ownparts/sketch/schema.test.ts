import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { createSchemaValidator, validateDocument } from "../../parts";
import type { SchemaSources } from "../../parts";

const ROOT = resolve(__dirname, "..", "..", "..");
const SCHEMA_DIR = join(ROOT, "data", "schemas");
const FC51_PATH = join(ROOT, "tests", "fixtures", "own-parts", "fc-51.sketch.json");

function loadValidator() {
  const get = (name: string): object =>
    JSON.parse(readFileSync(join(SCHEMA_DIR, `${name}.schema.json`), "utf8")) as object;
  const schemas: SchemaSources = {
    common: get("common"),
    partCard: get("part-card"),
    boardProfile: get("board-profile"),
    recipe: get("recipe"),
    igorPlan: get("igor-plan"),
    buildGuide: get("build-guide"),
    partSketch: get("part-sketch"),
  };
  return createSchemaValidator(schemas);
}

function loadFc51(): Record<string, unknown> {
  return JSON.parse(readFileSync(FC51_PATH, "utf8")) as Record<string, unknown>;
}

describe("part-sketch.schema.json", () => {
  const validator = loadValidator();

  it("compiles with the 2020-12 Ajv build", () => {
    expect(validator.validators.has("part-sketch")).toBe(true);
  });

  it("validates the FC-51 fixture with no issues", () => {
    const result = validateDocument(validator, "part-sketch", "fc-51.sketch.json", loadFc51());
    expect(result.issues).toEqual([]);
  });

  it("fails with an Ajv path when the supply key is missing", () => {
    const sketch = loadFc51();
    delete sketch.supply;
    const result = validateDocument(validator, "part-sketch", "missing-supply.json", sketch);
    expect(result.issues.length).toBeGreaterThan(0);
    expect(result.issues.some((i) => i.path === "/" && i.keyword === "required" && i.message.includes("supply"))).toBe(
      true,
    );
  });

  it("fails with an Ajv path on a 1-pin sketch", () => {
    const sketch = { ...loadFc51(), pins: [{ label: "VCC", role: "power" }] };
    const result = validateDocument(validator, "part-sketch", "one-pin.json", sketch);
    expect(result.issues.length).toBeGreaterThan(0);
    expect(result.issues.some((i) => i.path === "/pins" && i.keyword === "minItems")).toBe(true);
  });

  it("fails with an Ajv path on a 13-pin sketch", () => {
    const pins = Array.from({ length: 13 }, (_, idx) => ({
      label: `P${idx + 1}`,
      role: idx === 0 ? "power" : idx === 1 ? "ground" : "digital_out",
    }));
    const sketch = { ...loadFc51(), pins };
    const result = validateDocument(validator, "part-sketch", "thirteen-pins.json", sketch);
    expect(result.issues.length).toBeGreaterThan(0);
    expect(result.issues.some((i) => i.path === "/pins" && i.keyword === "maxItems")).toBe(true);
  });

  it("fails with an Ajv path on an unknown pin role", () => {
    const sketch = {
      ...loadFc51(),
      pins: [
        { label: "VCC", role: "power" },
        { label: "GND", role: "ground" },
        { label: "OUT", role: "mystery_bus" },
      ],
    };
    const result = validateDocument(validator, "part-sketch", "bad-role.json", sketch);
    expect(result.issues.length).toBeGreaterThan(0);
    expect(result.issues.some((i) => i.path === "/pins/2/role" && i.keyword === "enum")).toBe(true);
  });
});
