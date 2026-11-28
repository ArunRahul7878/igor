/**
 * Spec parts-and-schemas, task 6.2: pin resolver examples.
 * Requirements: 6.1 to 6.11.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { IGORPartCard, Pin } from "../generated/part-card";
import { resolvePin } from "./pin-resolver";

function load(name: string): IGORPartCard {
  const file = join(process.cwd(), "data", "parts", `${name}.json`);
  return JSON.parse(readFileSync(file, "utf8")) as IGORPartCard;
}

function pin(id: string, label: string, labelVariants?: string[]): Pin {
  return {
    id,
    label,
    label_variants: labelVariants,
    role: "terminal",
    direction: "bidir",
  } as Pin;
}

function synthetic(pins: Pin[], variants?: IGORPartCard["variants"]): IGORPartCard {
  return { pins, variants } as unknown as IGORPartCard;
}

describe("resolvePin on real cards", () => {
  const oled = load("ssd1306-oled-i2c");
  const bme = load("bme280");

  it("matches by id ignoring case and whitespace", () => {
    expect(resolvePin(oled, null, "  vcc ")).toEqual({ kind: "found", pinId: "VCC" });
  });

  it("matches by label_variants", () => {
    expect(resolvePin(oled, null, "sck")).toEqual({ kind: "found", pinId: "SCL" });
  });

  it("uses the variant's own pins when present, not the card's", () => {
    const variant = bme.variants?.find((v) => v.pins);
    expect(variant).toBeDefined();
    // In the variant "VIN" is the label of VCC.
    expect(resolvePin(bme, variant!.id, "vin")).toEqual({ kind: "found", pinId: "VCC" });
  });

  it("returns not-found with the valid pin ids", () => {
    const r = resolvePin(oled, null, "nope");
    expect(r.kind).toBe("not-found");
    if (r.kind === "not-found") expect(r.validPinIds).toContain("SDA");
  });

  it("returns unknown-variant with the real variant ids", () => {
    const r = resolvePin(oled, "missing", "VCC");
    expect(r).toEqual({
      kind: "unknown-variant",
      validVariantIds: (oled.variants ?? []).map((v) => v.id),
    });
  });
});

describe("resolvePin preference and ambiguity", () => {
  it("prefers id over label over label_variants", () => {
    const card = synthetic([pin("A", "X"), pin("B", "A"), pin("C", "Z", ["a"])]);
    expect(resolvePin(card, null, "a")).toEqual({ kind: "found", pinId: "A" });
  });

  it("reports ambiguity at the same level without choosing", () => {
    const card = synthetic([pin("A", "X", ["s"]), pin("B", "Y", ["S"])]);
    expect(resolvePin(card, null, "s")).toEqual({ kind: "ambiguous", pinIds: ["A", "B"] });
  });

  it("treats null variant as the default variant", () => {
    const card = synthetic([pin("A", "A"), pin("B", "B")], [
      { id: "v1", name: "v1", how_to_tell: "", pins: [pin("Q", "Q"), pin("R", "R")] },
      { id: "v2", name: "v2", how_to_tell: "", default: true, pins: [pin("S", "S"), pin("T", "T")] },
    ]);
    expect(resolvePin(card, null, "s")).toEqual({ kind: "found", pinId: "S" });
    expect(resolvePin(card, "v1", "q")).toEqual({ kind: "found", pinId: "Q" });
  });
});
