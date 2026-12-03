/** Linked_Card (Claude agent, 4 December 2026, outside any Kiro spec): a carried card becomes an own part only through the sketch path. */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { createSchemaValidator } from "../../parts";
import commonSchema from "../../../data/schemas/common.schema.json";
import partCardSchema from "../../../data/schemas/part-card.schema.json";
import boardProfileSchema from "../../../data/schemas/board-profile.schema.json";
import recipeSchema from "../../../data/schemas/recipe.schema.json";
import igorPlanSchema from "../../../data/schemas/igor-plan.schema.json";
import partSketchSchema from "../../../data/schemas/part-sketch.schema.json";
import { ownCardFromLinkedCard, sketchFromCard } from "./card-to-sketch";

const ROOT = resolve(__dirname, "..", "..", "..");
const read = (p: string) => JSON.parse(readFileSync(resolve(ROOT, p), "utf8")) as Record<string, unknown>;
const validator = createSchemaValidator({
  common: commonSchema, partCard: partCardSchema, boardProfile: boardProfileSchema, recipe: recipeSchema, igorPlan: igorPlanSchema, partSketch: partSketchSchema,
});
const opts = { validator, draftedOn: "2026-12-04", takenIds: new Set<string>() };

describe("ownCardFromLinkedCard", () => {
  it("turns a sketch-shaped card into an own part and keeps none of its claims", () => {
    const card = read("tests/fixtures/link-parts/zz-scratch-knock-sensor.json");
    const r = ownCardFromLinkedCard(card, opts);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.card.trust).toMatchObject({ level: "imported", verified: false, origin: "user-import" });
    expect(r.card.pins.map((p) => p.id)).toEqual(["VCC", "GND", "DO"]);
    expect(r.card.electrical.supply?.abs_max_v).toBeCloseTo(5.3);
    expect(r.draftedBy).toBe((card.trust as { drafted_by: string }).drafted_by);
  });

  it("refuses a card with a pin kind own parts cannot have (the TCRT5000's unused AO pin)", () => {
    expect(ownCardFromLinkedCard(read("data/parts/tcrt5000-line-sensor.json"), opts)).toEqual({
      ok: false,
      reason: 'Its pin "AO" is a kind of pin your own parts cannot have.',
    });
  });

  it("refuses hazard words anywhere outside trust, and junk, without throwing", () => {
    const card = read("tests/fixtures/link-parts/zz-scratch-knock-sensor.json");
    const hidden = { ...card, physical: { ...(card.physical as object), note: "Charging circuit for a LiPo cell inside." } };
    expect(ownCardFromLinkedCard(hidden, opts)).toMatchObject({ ok: false });
    for (const junk of [null, 1, "x", [], {}, { identity: {} }, { identity: { name: "x" }, pins: "no" }]) {
      expect(() => ownCardFromLinkedCard(junk, opts)).not.toThrow();
      expect(ownCardFromLinkedCard(junk, opts).ok).toBe(false);
      expect(sketchFromCard(junk).ok === false || Array.isArray((sketchFromCard(junk) as { sketch?: { pins: unknown } }).sketch?.pins)).toBe(true);
    }
  });
});
