/**
 * Spec planner task 2.4. Validates: Requirements 3.1, 3.2, 3.6, 3.7.
 */
import { describe, expect, it } from "vitest";
import { loadRealLibrary } from "../../../tests/property/helpers/real-library";
import type { IGORPartCard } from "../../parts";
import type { ResolvedPart } from "../../rules";
import { collectBoardFacts, collectUnverifiedFacts, footprintOf, mergeFacts, requireFootprint } from "./read";

const real = loadRealLibrary();
function card(id: string): IGORPartCard {
  const c = real.library.partCards.get(id)?.card;
  if (c === undefined) throw new Error(`no card ${id}`);
  return c;
}
function part(cardId: string, variantId: string | null, override?: IGORPartCard): ResolvedPart {
  const c = override ?? card(cardId);
  const v = (c.variants ?? []).find((x) => x.id === variantId);
  return { ref: "X1", entry: { ref: "X1", part: c.id }, card: c, variantId, pins: v?.pins ?? c.pins };
}

describe("footprintOf / requireFootprint", () => {
  it("reads the card footprint for the default variant and the variant's own otherwise", () => {
    const oled = card("ssd1306-oled-i2c");
    expect(footprintOf(oled, null)?.pins.map((p) => p.pin_id)).toEqual(["GND", "VCC", "SCL", "SDA"]);
    expect(footprintOf(oled, "gnd-vcc-scl-sda")?.pins.map((p) => p.pin_id)).toEqual(["GND", "VCC", "SCL", "SDA"]);
    expect(footprintOf(oled, "vcc-gnd-scl-sda")?.pins.map((p) => p.pin_id)).toEqual(["VCC", "GND", "SCL", "SDA"]);
  });

  it("never applies the default footprint to another variant (two-leg button)", () => {
    expect(footprintOf(card("push-button"), "two-leg")).toBeNull();
    const r = requireFootprint(part("push-button", "two-leg"));
    expect("blocker" in r && r.blocker.code).toBe("FOOTPRINT_UNKNOWN");
  });

  it("gives FOOTPRINT_UNKNOWN for a breadboard part with footprint null", () => {
    const pot = card("potentiometer-10k");
    expect(pot.physical.mount).toBe("breadboard");
    const r = requireFootprint(part("potentiometer-10k", null));
    expect("blocker" in r).toBe(true);
    if (!("blocker" in r)) return;
    expect(r.blocker).toMatchObject({ code: "FOOTPRINT_UNKNOWN", severity: "blocker", refs: ["X1"], rule: "planner:footprint" });
    const nulled: IGORPartCard = { ...card("led-5mm"), physical: { ...card("led-5mm").physical, footprint: null } };
    const r2 = requireFootprint(part("led-5mm", null, nulled));
    expect("blocker" in r2 && r2.blocker.code).toBe("FOOTPRINT_UNKNOWN");
  });

  it("gives FOOTPRINT_UNKNOWN when the footprint misses a pin", () => {
    const led = card("led-5mm");
    const fp = led.physical.footprint;
    if (fp === null || fp === undefined) throw new Error("led has no footprint");
    const broken: IGORPartCard = { ...led, physical: { ...led.physical, footprint: { ...fp, pins: fp.pins.slice(0, 1) } } };
    const r = requireFootprint(part("led-5mm", null, broken));
    expect("blocker" in r && r.blocker.reason).toMatch(/pin K has no hole/);
  });

  it("does not require a footprint for flying-lead or off-board parts", () => {
    expect(requireFootprint(part("soil-moisture-capacitive", null))).toEqual({ footprint: null });
    expect(requireFootprint(part("sg90", null))).toEqual({ footprint: null });
    expect(requireFootprint(part("load-cell-4wire", null))).toEqual({ footprint: null });
  });
});

describe("unverified facts", () => {
  it("collects the card id and open footprint hand checks of an ai-draft footprint", () => {
    const led = card("led-5mm");
    expect(collectUnverifiedFacts(led, null, footprintOf(led, null))).toEqual([{ source_id: "led-5mm", hand_check_ids: ["footprint-holes"] }]);
    expect(collectUnverifiedFacts(led, "green", footprintOf(led, "green"))).toEqual([{ source_id: "led-5mm", hand_check_ids: ["footprint-holes"] }]);
    expect(collectUnverifiedFacts(led, null, null)).toEqual([]);
  });

  it("collects the board's grid and mount hand checks", () => {
    const board = [...real.library.boardProfiles.values()][0].board;
    expect(collectBoardFacts(board)).toEqual([{ source_id: board.id, hand_check_ids: ["breadboard-grid", "breadboard-mount"] }]);
  });

  it("never changes trust: the card is the same object, deep-equal, afterwards (3.7)", () => {
    const led = card("led-5mm");
    const before = JSON.stringify(led.trust);
    collectUnverifiedFacts(led, null, footprintOf(led, null));
    expect(JSON.stringify(led.trust)).toBe(before);
    expect(led.trust.verified).toBe(false);
  });

  it("merges facts per source id", () => {
    expect(
      mergeFacts([
        [{ source_id: "b", hand_check_ids: ["y"] }],
        [{ source_id: "a", hand_check_ids: ["x"] }, { source_id: "b", hand_check_ids: ["x", "y"] }],
      ]),
    ).toEqual([
      { source_id: "a", hand_check_ids: ["x"] },
      { source_id: "b", hand_check_ids: ["x", "y"] },
    ]);
  });
});
