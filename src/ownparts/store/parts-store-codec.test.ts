import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { createSchemaValidator } from "../../parts";
import type { IGORPartCard, SchemaSources } from "../../parts";
import type { PartSketch } from "../index";
import { mapSketchToCard } from "../sketch/card-mapper";
import { decodeMyParts, encodeMyParts } from "./parts-store-codec";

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

const fc51Sketch = JSON.parse(readFileSync(FC51_PATH, "utf8")) as PartSketch;
const fc51Card = mapSketchToCard({ sketch: fc51Sketch, draftedOn: "2026-11-30" });

describe("Parts_Store_Codec", () => {
  const validator = loadValidator();

  it("encodes and decodes valid imported cards preserving exact order", () => {
    const secondCard = mapSketchToCard({
      sketch: { ...fc51Sketch, name: "Second IR sensor" },
      draftedOn: "2026-11-30",
    });
    const encoded = encodeMyParts([fc51Card, secondCard]);
    const decoded = decodeMyParts(encoded, validator);
    expect(decoded).toEqual({
      cards: [fc51Card, secondCard],
      skipped: 0,
      note: null,
    });
  });

  it("skips a schema-invalid entry and reports singular count", () => {
    const raw = JSON.stringify([fc51Card, { broken: true }]);
    const decoded = decodeMyParts(raw, validator);
    expect(decoded).toEqual({
      cards: [fc51Card],
      skipped: 1,
      note: "IGOR could not read 1 saved part.",
    });
  });

  it("skips multiple bad or verified entries and reports plural count", () => {
    const verifiedCard: IGORPartCard = {
      ...fc51Card,
      id: "forged-verified",
      trust: {
        ...fc51Card.trust,
        level: "verified",
        verified: true,
        verified_by: "Forger",
        verified_on: "2026-11-30",
        hand_checks: fc51Card.trust.hand_checks.map((h) => ({
          ...h,
          done: true,
          result: "ok",
        })),
      },
    };
    const raw = JSON.stringify([fc51Card, verifiedCard, { bad: 1 }]);
    const decoded = decodeMyParts(raw, validator);
    expect(decoded).toEqual({
      cards: [fc51Card],
      skipped: 2,
      note: "IGOR could not read 2 saved parts.",
    });
  });

  it("returns empty list and plain note on invalid JSON", () => {
    const decoded = decodeMyParts("{not valid json", validator);
    expect(decoded).toEqual({
      cards: [],
      skipped: 0,
      note: "IGOR could not read your saved parts.",
    });
  });

  it("skips non-array JSON without throwing", () => {
    const decoded = decodeMyParts('{"not":"an array"}', validator);
    expect(decoded).toEqual({
      cards: [],
      skipped: 1,
      note: "IGOR could not read 1 saved part.",
    });
  });

  it("migrates legacy saved Own_Cards (driver: none) on load so single-signal sensors gain runtime behaviour", () => {
    const waterCard = mapSketchToCard({
      sketch: {
        igor_part: "1.0",
        name: "Water sensor",
        printed: ["+ - S"],
        body_colour: "#9b2c2c",
        size_mm: null,
        pins: [
          { label: "+", role: "power" },
          { label: "-", role: "ground" },
          { label: "S", role: "analog_out" },
        ],
        supply: { min_v: 3.3, max_v: 5 },
        output_level: "follows_supply",
        current_ma: 20,
        i2c_address: null,
        notes: ["Analog water sensor."],
      },
      draftedOn: "2026-11-30",
    });
    const legacyWater: IGORPartCard = {
      ...waterCard,
      runtime: { driver: "none", readings: [], actions: [] },
    };
    delete (legacyWater as { code?: unknown }).code;

    const decoded = decodeMyParts(JSON.stringify([legacyWater]), validator);
    expect(decoded.skipped).toBe(0);
    expect(decoded.note).toBeNull();
    expect(decoded.cards).toHaveLength(1);
    expect(decoded.cards[0].runtime).toEqual({
      driver: "adc",
      readings: [
        {
          id: "level_mv",
          unit: "mV",
          description: "Voltage on S, in millivolts.",
          calibration: "none",
        },
      ],
      actions: [],
    });
  });
});
