import { describe, expect, it } from "vitest";
import type { IGORPartCard } from "../parts";
import { loadRealLibrary } from "../../tests/property/helpers/real-library";
import { cardView } from "./conservative";

// Requirements 7.5, 7.6, 15.2, 15.8, 18.1.
const RAIL_5V = { min_v: 4.3, max_v: 5.25 };
const RAIL_3V3 = { min_v: 3.2, max_v: 3.4 };

/** An in-memory copy of a real card with the given trust level and logic claims. Never touches data/. */
function variantOf(
  level: "verified" | "community-tested" | "imported",
  logic: Partial<IGORPartCard["electrical"]["logic"]>,
): IGORPartCard {
  const base = loadRealLibrary().library.partCards.get("hc-sr04")?.card;
  if (base === undefined) throw new Error("hc-sr04 card missing");
  const card = structuredClone(base);
  card.trust.level = level;
  Object.assign(card.electrical.logic, logic);
  return card;
}

describe("cardView: imported cards", () => {
  it("ignores a low output_high_max_v claim and uses the supplying rail range", () => {
    const view = cardView(variantOf("imported", { family: "3v3", output_high_max_v: 3.3, tolerant_5v: true }));
    expect(view.imported).toBe(true);
    expect(view.outputHighMaxV(RAIL_5V)).toEqual({ min: 4.3, max: 5.25 });
  });

  it("never treats inputs as 5 V tolerant, even when the claim says true", () => {
    expect(cardView(variantOf("imported", { tolerant_5v: true })).tolerant5v()).toBe(false);
  });

  it("asks for label confirmation and reports no assumed fields", () => {
    const view = cardView(variantOf("imported", { output_high_max_v: null, tolerant_5v: null }));
    expect(view.needsLabelConfirmation).toBe(true);
    expect(view.assumedFields()).toEqual([]);
  });

  it("returns null for a card with no logic outputs", () => {
    expect(cardView(variantOf("imported", { family: "none" })).outputHighMaxV(RAIL_5V)).toBeNull();
  });
});

describe("cardView: verified and community-tested cards", () => {
  it("uses a claimed output_high_max_v for a fixed-family output", () => {
    const view = cardView(variantOf("verified", { family: "3v3", output_high_max_v: 3.3 }));
    expect(view.outputHighMaxV(RAIL_5V)).toEqual({ min: 3.3, max: 3.3 });
  });

  it("never lowers a follows-supply output below the rail maximum", () => {
    const view = cardView(variantOf("verified", { family: "follows-supply", output_high_max_v: 3.3 }));
    expect(view.outputHighMaxV(RAIL_5V)?.max).toBe(5.25);
  });

  it("uses the rail maximum when output_high_max_v is null, and reports it as assumed", () => {
    const view = cardView(variantOf("verified", { family: "5v", output_high_max_v: null }));
    expect(view.outputHighMaxV(RAIL_3V3)).toEqual({ min: 3.2, max: 3.4 });
    expect(view.assumedFields()).toContain("electrical.logic.output_high_max_v");
  });

  it("treats null tolerant_5v as not tolerant and reports it as assumed", () => {
    const view = cardView(variantOf("verified", { tolerant_5v: null }));
    expect(view.tolerant5v()).toBe(false);
    expect(view.assumedFields()).toContain("electrical.logic.tolerant_5v");
  });

  it("honours tolerant_5v true", () => {
    expect(cardView(variantOf("verified", { tolerant_5v: true })).tolerant5v()).toBe(true);
  });

  it("community-tested needs label confirmation but keeps its claims; verified does not need it", () => {
    const tested = cardView(variantOf("community-tested", { tolerant_5v: true }));
    expect(tested.imported).toBe(false);
    expect(tested.needsLabelConfirmation).toBe(true);
    expect(tested.tolerant5v()).toBe(true);
    expect(cardView(variantOf("verified", {})).needsLabelConfirmation).toBe(false);
  });

  it("does not change the card's trust", () => {
    const card = variantOf("imported", {});
    const before = JSON.stringify(card.trust);
    cardView(card).outputHighMaxV(RAIL_5V);
    expect(JSON.stringify(card.trust)).toBe(before);
  });
});
