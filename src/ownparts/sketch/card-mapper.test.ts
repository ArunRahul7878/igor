import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { createSchemaValidator, validateDocument } from "../../parts";
import type { SchemaSources } from "../../parts";
import type { PartSketch } from "../index";
import { ABS_MAX_MARGIN_V, bodyColourOfCard, mapSketchToCard } from "./card-mapper";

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

function loadFc51(): PartSketch {
  return JSON.parse(readFileSync(FC51_PATH, "utf8")) as PartSketch;
}

const DRAFTED_ON = "2026-11-30";

describe("mapSketchToCard", () => {
  const validator = loadValidator();

  it("maps FC-51 to a schema-valid imported card with VCC, GND, OUT in order and digital active_level low", () => {
    const card = mapSketchToCard({ sketch: loadFc51(), draftedOn: DRAFTED_ON });
    expect(validateDocument(validator, "part-card", `${card.id}.json`, card).issues).toEqual([]);

    expect(card.id).toBe("ir-obstacle-sensor");
    expect(card.kind).toBe("module");
    expect(card.pins.map((p) => p.label)).toEqual(["VCC", "GND", "OUT"]);
    expect(card.pins.map((p) => p.id)).toEqual(["VCC", "GND", "OUT"]);
    expect(card.pins.map((p) => p.role)).toEqual(["power", "ground", "digital-out"]);
    expect(card.interface).toEqual({
      type: "digital",
      output_type: "push-pull",
      active_level: "low",
    });
    expect(card.electrical.supply).toEqual({
      min_v: 3.3,
      typ_v: 4.15,
      max_v: 5,
      abs_max_v: 5 + ABS_MAX_MARGIN_V,
      recommended_rail: "5V",
    });
    expect(card.electrical.logic).toEqual({
      family: "follows-supply",
      tolerant_5v: null,
      output_high_max_v: null,
    });
    expect(card.electrical.current_ma).toEqual({ typ: 20, max: 20 });
    expect(card.physical).toEqual({
      mount: "breadboard",
      connector: "male-header",
      pitch_mm: 2.54,
      body_mm: { l: 32, w: 14 },
      footprint: {
        origin: "ai-draft",
        anchor_pin: "VCC",
        pins: [
          { pin_id: "VCC", d_column: 0, d_half: "same" },
          { pin_id: "GND", d_column: 1, d_half: "same" },
          { pin_id: "OUT", d_column: 2, d_half: "same" },
        ],
      },
    });
    expect(card.identity.markings).toEqual([
      { text: "FC-51", where: "silkscreen" },
      { text: "VCC GND OUT", where: "silkscreen" },
    ]);
    expect(card.identity.aliases).toEqual(["IR obstacle sensor", "FC-51", "VCC GND OUT"]);
    expect(card.runtime.driver).toBe("none");
    expect(card.checks.self_test).toBeNull();
    expect(card.trust.level).toBe("imported");
    expect(card.trust.verified).toBe(false);
    expect(card.trust.verified_by).toBeNull();
    expect(card.trust.verified_on).toBeNull();
    expect(card.trust.origin).toBe("user-import");
    expect(card.trust.sources[0]?.accessed).toBe(DRAFTED_ON);
    expect(card.trust.hand_checks.map((c) => c.id)).toEqual(["pin-labels", "supply-range"]);
    expect(card.trust.hand_checks.every((c) => c.done === false && c.safety === true)).toBe(true);
    expect(bodyColourOfCard(card)).toBe("#1f4fa3");
  });

  it("maps an I2C sketch with upper-cased hex address and validates against part-card.schema.json", () => {
    const i2cSketch: PartSketch = {
      igor_part: "1.0",
      name: "Light sensor breakout",
      printed: ["BH1750"],
      body_colour: "purple",
      size_mm: null,
      pins: [
        { label: "VCC", role: "power" },
        { label: "GND", role: "ground" },
        { label: "SCL", role: "i2c_scl" },
        { label: "SDA", role: "i2c_sda" },
      ],
      supply: { min_v: 2.4, max_v: 3.6 },
      output_level: "3v3",
      current_ma: null,
      i2c_address: "0x23",
      notes: ["Measures lux over I2C."],
    };
    const lowerCaseAddr: PartSketch = { ...i2cSketch, i2c_address: "0x2a" };
    const card = mapSketchToCard({ sketch: lowerCaseAddr, draftedOn: DRAFTED_ON });
    expect(validateDocument(validator, "part-card", `${card.id}.json`, card).issues).toEqual([]);
    expect(card.interface).toEqual({
      type: "i2c",
      addresses: ["0x2A"],
      default_address: "0x2A",
      id_register: null,
      pullups_onboard: { present: "varies" },
    });
    expect(card.electrical.supply?.recommended_rail).toBe("3V3");
    expect(card.electrical.logic.family).toBe("3v3");
    expect(card.electrical.logic.tolerant_5v).toBeNull();
    expect(card.electrical.current_ma).toEqual({ typ: null, max: null });
    expect(card.identity.summary).toContain("(purple board)");
    expect(bodyColourOfCard(card)).toBe("#5b3a8c");
  });

  it("maps an analog-only sketch and validates against part-card.schema.json", () => {
    const analogSketch: PartSketch = {
      igor_part: "1.0",
      name: "Sound level board",
      printed: ["MAX4466"],
      body_colour: null,
      size_mm: null,
      pins: [
        { label: "VCC", role: "power" },
        { label: "GND", role: "ground" },
        { label: "OUT", role: "analog_out" },
      ],
      supply: { min_v: 2.4, max_v: 5.5 },
      output_level: "5v",
      current_ma: 1,
      i2c_address: null,
      notes: [],
    };
    const card = mapSketchToCard({ sketch: analogSketch, draftedOn: DRAFTED_ON });
    expect(validateDocument(validator, "part-card", `${card.id}.json`, card).issues).toEqual([]);
    expect(card.interface).toEqual({
      type: "analog",
      out_min_v: 0,
      out_max_v: 5.5,
      out_max_v_at_5v: null,
    });
    expect(card.electrical.logic.family).toBe("5v");
    expect(card.electrical.logic.tolerant_5v).toBeNull();
  });

  it("appends -own, then -own-2 on id collisions with takenIds", () => {
    const sketch = loadFc51();
    const first = mapSketchToCard({
      sketch,
      draftedOn: DRAFTED_ON,
      takenIds: new Set(["ir-obstacle-sensor"]),
    });
    expect(first.id).toBe("ir-obstacle-sensor-own");

    const second = mapSketchToCard({
      sketch,
      draftedOn: DRAFTED_ON,
      takenIds: new Set(["ir-obstacle-sensor", "ir-obstacle-sensor-own"]),
    });
    expect(second.id).toBe("ir-obstacle-sensor-own-2");
  });

  it("ignores trust, tolerance and abs-max claims in notes", () => {
    const baseline = mapSketchToCard({ sketch: loadFc51(), draftedOn: DRAFTED_ON });
    const noisySketch: PartSketch = {
      ...loadFc51(),
      notes: [
        "verified by lab, tested community card, abs max 30 V, 5V tolerant on all pins",
      ],
    };
    const noisy = mapSketchToCard({ sketch: noisySketch, draftedOn: DRAFTED_ON });

    expect(noisy.trust).toEqual(baseline.trust);
    expect(noisy.electrical.supply?.abs_max_v).toBe(5 + ABS_MAX_MARGIN_V);
    expect(noisy.electrical.logic.tolerant_5v).toBeNull();
    expect(noisy.electrical.logic.output_high_max_v).toBeNull();
    expect(noisy.checks.self_test).toBeNull();
    expect(noisy.runtime.driver).toBe("none");
  });
});
