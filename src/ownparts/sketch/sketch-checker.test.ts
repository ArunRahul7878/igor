import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { createSchemaValidator } from "../../parts";
import type { SchemaSources } from "../../parts";
import type { PartSketch } from "../index";
import { checkSketch, HAZARD_PATTERNS } from "./sketch-checker";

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

describe("checkSketch", () => {
  const validator = loadValidator();

  it("exports HAZARD_PATTERNS covering the electrical-safety refusal categories", () => {
    expect(HAZARD_PATTERNS.maxSafeVoltageV).toBe(12);
    expect(HAZARD_PATTERNS.highCurrentMotorMa).toBe(1000);
    expect(HAZARD_PATTERNS.mains.test("230V mains")).toBe(true);
    expect(HAZARD_PATTERNS.lithiumCell.test("bare Li-ion cell")).toBe(true);
    expect(HAZARD_PATTERNS.charger.test("USB battery charger")).toBe(true);
    expect(HAZARD_PATTERNS.motor.test("DC motor driver")).toBe(true);
  });

  it("passes the FC-51 fixture with no notes", () => {
    const res = checkSketch(loadFc51(), validator);
    expect(res).toEqual({ ok: true, sketch: loadFc51(), notes: [] });
  });

  it("refuses duplicate labels after trimming and folding case (OWN_PART_DUPLICATE_LABEL)", () => {
    const sketch = {
      ...loadFc51(),
      pins: [
        { label: "VCC", role: "power" },
        { label: "GND", role: "ground" },
        { label: " vcc ", role: "digital_out" },
      ],
    };
    const res = checkSketch(sketch, validator);
    expect(res.ok).toBe(false);
    if (!res.ok && "issues" in res) {
      expect(res.issues[0]?.code).toBe("OWN_PART_DUPLICATE_LABEL");
      expect(res.issues[0]?.message).toMatch(/vcc/i);
    } else {
      throw new Error("expected issues");
    }
  });

  it("refuses empty or whitespace-only pin labels naming the pin position (OWN_PART_EMPTY_LABEL)", () => {
    const sketch = {
      ...loadFc51(),
      pins: [
        { label: "VCC", role: "power" },
        { label: "   ", role: "ground" },
        { label: "OUT", role: "digital_out" },
      ],
    };
    const res = checkSketch(sketch, validator);
    expect(res.ok).toBe(false);
    if (!res.ok && "issues" in res) {
      expect(res.issues[0]?.code).toBe("OWN_PART_EMPTY_LABEL");
      expect(res.issues[0]?.message).toMatch(/Pin 2/i);
    } else {
      throw new Error("expected issues");
    }
  });

  it("refuses fewer than 2 or more than 12 pins (OWN_PART_PIN_COUNT)", () => {
    const onePin = { ...loadFc51(), pins: [{ label: "VCC", role: "power" }] };
    const r1 = checkSketch(onePin, validator);
    expect(r1.ok).toBe(false);
    if (!r1.ok && "issues" in r1) {
      expect(r1.issues.some((i) => i.code === "OWN_PART_PIN_COUNT")).toBe(true);
      expect(r1.issues[0]?.message).toMatch(/2 and 12/);
    } else {
      throw new Error("expected issues");
    }

    const thirteenPins = {
      ...loadFc51(),
      pins: Array.from({ length: 13 }, (_, idx) => ({
        label: `P${idx + 1}`,
        role: idx === 0 ? "power" : idx === 1 ? "ground" : "digital_out",
      })),
    };
    const r13 = checkSketch(thirteenPins, validator);
    expect(r13.ok).toBe(false);
    if (!r13.ok && "issues" in r13) {
      expect(r13.issues.some((i) => i.code === "OWN_PART_PIN_COUNT")).toBe(true);
    } else {
      throw new Error("expected issues");
    }
  });

  it("refuses sketches missing a power or ground pin (OWN_PART_NO_POWER_PINS)", () => {
    const noGround = {
      ...loadFc51(),
      pins: [
        { label: "VCC", role: "power" },
        { label: "OUT", role: "digital_out" },
      ],
    };
    const res = checkSketch(noGround, validator);
    expect(res.ok).toBe(false);
    if (!res.ok && "issues" in res) {
      expect(res.issues[0]?.code).toBe("OWN_PART_NO_POWER_PINS");
      expect(res.issues[0]?.message).toMatch(/power pin.*ground pin/i);
    } else {
      throw new Error("expected issues");
    }
  });

  it("refuses distinct labels that collapse to the same pin id (OWN_PART_PIN_ID_CLASH)", () => {
    const clash = {
      ...loadFc51(),
      pins: [
        { label: "VCC", role: "power" },
        { label: "GND", role: "ground" },
        { label: "IN 1", role: "digital_in" },
        { label: "IN/1", role: "digital_out" },
      ],
    };
    const res = checkSketch(clash, validator);
    expect(res.ok).toBe(false);
    if (!res.ok && "issues" in res) {
      expect(res.issues[0]?.code).toBe("OWN_PART_PIN_ID_CLASH");
      expect(res.issues[0]?.message).toMatch(/IN_1/);
    } else {
      throw new Error("expected issues");
    }
  });

  it("refuses an unknown role naming the pin and the role (OWN_PART_ROLE_UNKNOWN)", () => {
    const badRole = {
      ...loadFc51(),
      pins: [
        { label: "VCC", role: "power" },
        { label: "GND", role: "ground" },
        { label: "TX", role: "uart_tx" },
      ],
    };
    const res = checkSketch(badRole, validator);
    expect(res.ok).toBe(false);
    if (!res.ok && "issues" in res) {
      expect(res.issues[0]?.code).toBe("OWN_PART_ROLE_UNKNOWN");
      expect(res.issues[0]?.message).toMatch(/TX/);
      expect(res.issues[0]?.message).toMatch(/uart_tx/);
    } else {
      throw new Error("expected issues");
    }
  });

  it("refuses I2C pins without an I2C address (OWN_PART_I2C_NO_ADDRESS)", () => {
    const noAddr = {
      ...loadFc51(),
      pins: [
        { label: "VCC", role: "power" },
        { label: "GND", role: "ground" },
        { label: "SDA", role: "i2c_sda" },
        { label: "SCL", role: "i2c_scl" },
      ],
      i2c_address: null,
    };
    const res = checkSketch(noAddr, validator);
    expect(res.ok).toBe(false);
    if (!res.ok && "issues" in res) {
      expect(res.issues[0]?.code).toBe("OWN_PART_I2C_NO_ADDRESS");
      expect(res.issues[0]?.message).toMatch(/I2C address/i);
    } else {
      throw new Error("expected issues");
    }
  });

  it("refuses missing or null supply range (OWN_PART_SUPPLY_RANGE_MISSING)", () => {
    const missingKey = { ...loadFc51() } as Record<string, unknown>;
    delete missingKey.supply;
    const rMissing = checkSketch(missingKey, validator);
    expect(rMissing.ok).toBe(false);
    if (!rMissing.ok && "issues" in rMissing) {
      expect(rMissing.issues[0]?.code).toBe("OWN_PART_SUPPLY_RANGE_MISSING");
      expect(rMissing.issues[0]?.message).toMatch(/voltage/i);
      expect(rMissing.issues[0]?.message).toMatch(/datasheet/i);
    } else {
      throw new Error("expected issues");
    }

    const nullSupply = { ...loadFc51(), supply: null };
    const rNull = checkSketch(nullSupply, validator);
    expect(rNull.ok).toBe(false);
    if (!rNull.ok && "issues" in rNull) {
      expect(rNull.issues[0]?.code).toBe("OWN_PART_SUPPLY_RANGE_MISSING");
    } else {
      throw new Error("expected issues");
    }
  });

  it("refuses an invalid supply range naming both numbers (OWN_PART_SUPPLY_RANGE_INVALID)", () => {
    const reversed = { ...loadFc51(), supply: { min_v: 5, max_v: 3.3 } };
    const res = checkSketch(reversed, validator);
    expect(res.ok).toBe(false);
    if (!res.ok && "issues" in res) {
      expect(res.issues[0]?.code).toBe("OWN_PART_SUPPLY_RANGE_INVALID");
      expect(res.issues[0]?.message).toContain("5");
      expect(res.issues[0]?.message).toContain("3.3");
      expect(res.issues[0]?.message).toMatch(/above zero.*below its highest/i);
    } else {
      throw new Error("expected issues");
    }
  });

  it("returns a Refusal with no workaround when supply.max_v is above 12 V", () => {
    const over12 = { ...loadFc51(), supply: { min_v: 5, max_v: 24 } };
    const res = checkSketch(over12, validator);
    expect(res).toEqual({
      ok: false,
      refused: true,
      headline: "IGOR does not handle anything above 12 V DC.",
    });
    if (!res.ok && "refused" in res) {
      expect(res.headline).not.toMatch(/instead|try|workaround|lower/i);
    }
  });

  it.each([
    ["mains in notes", { notes: ["Switches 230 V mains loads."] }, /mains/i],
    ["lithium cell in name", { name: "Bare lithium cell monitor" }, /lithium/i],
    ["li-ion cell in printed", { printed: ["LI-ION CELL 3.7V"] }, /lithium/i],
    ["lipo cell in notes", { notes: ["Attach directly to a LiPo cell."] }, /lithium/i],
    ["charger in name", { name: "TP4056 battery charger" }, /charg/i],
    ["charging in notes", { notes: ["Used for charging packs."] }, /charg/i],
    ["high-current motor", { name: "DC motor board", current_ma: 1500 }, /motor.*1 A/i],
  ])("refuses hazard: %s", (_label, patch, pattern) => {
    const res = checkSketch({ ...loadFc51(), ...patch }, validator);
    expect(res.ok).toBe(false);
    if (!res.ok && "refused" in res) {
      expect(res.refused).toBe(true);
      expect(res.headline).toMatch(pattern);
    } else {
      throw new Error("expected refusal");
    }
  });

  it("does not refuse a bare motor word without high current or a low-current motor", () => {
    const bareMotor = checkSketch({ ...loadFc51(), name: "Small vibration motor", current_ma: null }, validator);
    expect(bareMotor.ok).toBe(true);

    const lowCurrentMotor = checkSketch({ ...loadFc51(), name: "Mini motor module", current_ma: 250 }, validator);
    expect(lowCurrentMotor.ok).toBe(true);
  });

  it("returns a non-blocking note when body_colour is not a 6-digit hex colour", () => {
    const res = checkSketch({ ...loadFc51(), body_colour: "blue" }, validator);
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.notes.length).toBe(1);
      expect(res.notes[0]).toMatch(/default colour/i);
    }
  });

  it("never throws on non-object or malformed inputs and stays deterministic", () => {
    for (const bad of [null, undefined, 42, "text", [], { igor_part: "1.0" }]) {
      const a = checkSketch(bad, validator);
      const b = checkSketch(bad, validator);
      expect(a.ok).toBe(false);
      expect(a).toEqual(b);
    }
  });
});
