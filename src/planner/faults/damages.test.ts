/**
 * Harm follows from the circuit, not from the fault's name (review 2026-11-29, B1). The four
 * cases the review checked on Blink + button, and `damages` / `damage` agreeing.
 */
import { describe, expect, it } from "vitest";
import { buildablePlan, examplePlan, realContext } from "../../../tests/property/helpers/example-plans";
import type { MainHole } from "../../parts";
import { checkPlan, resolvePlan } from "../../rules";
import { circuitOf, elementsOf, metered } from "../gates/as-built";
import type { PlacedLeg } from "../gates/as-built";
import { planGuideParts } from "../guide-parts";
import { mainHole } from "../layout/breadboard-model";
import { consequenceOf, damage, damages, harmsOf } from "./coverage";
import { applyFault } from "./enumerate";
import type { FaultChange } from "./enumerate";

const context = realContext();
const plan = buildablePlan(examplePlan("blink-button"), context);
const resolved = resolvePlan(plan, context.library).resolved!;
const r = planGuideParts(resolved, checkPlan(plan, context));
if ("blocker" in r) throw new Error(r.blocker.code);
const v = r.value;
const elements = elementsOf(resolved);
const ctx = { resolved, elements };
const end = v.timeline.end(v.timeline.stages.length - 1);
const asBuilt = v.timeline.at(end);
const bench = (...changes: FaultChange[]) => metered(circuitOf(changes.reduce((b, c) => applyFault(b, c), v.timeline.build(end)), elements));
const legsOf = (ref: string) => v.placements.find((p) => p.ref === ref)!.holes.map((h) => ({ pin: h.pin_id, hole: h.hole }) as PlacedLeg);
/** A part moved `by` columns along its row, as the bench does when a person taps the next hole. */
const shifted = (ref: string, by: number): FaultChange => ({
  type: "rotate",
  ref,
  legs: legsOf(ref).map((l) => {
    const h = l.hole as MainHole;
    return { pin: l.pin, hole: mainHole(h.breadboard, h.column + by, h.row) };
  }),
});
const turned = (ref: string): FaultChange => {
  const legs = legsOf(ref);
  return { type: "rotate", ref, legs: legs.map((l, i) => ({ pin: l.pin, hole: legs[legs.length - 1 - i].hole })) };
};

describe("harm from the circuit (review B1)", () => {
  it("the LED one hole along (anode on the GND strip, cathode alone): an open loop, no harm", () => {
    const f = bench(shifted("LED1", 1));
    expect(damages(asBuilt, f, ctx)).toEqual([]);
    expect(damage(asBuilt, f, ctx)).toBeNull();
    expect(consequenceOf(asBuilt, f, ctx, plan)).toMatch(/LED.*would not light/);
  });

  it("the resistor one hole along (touching neither D26's strip nor the LED's): an open loop, no harm", () => {
    const f = bench(shifted("R1", 1));
    expect(damages(asBuilt, f, ctx)).toEqual([]);
    expect(consequenceOf(asBuilt, f, ctx, plan)).toMatch(/would not light/);
  });

  it("the LED turned round behind its resistor: stays dark, not harm (no card states a reverse limit)", () => {
    const f = bench(turned("LED1"));
    expect(damages(asBuilt, f, ctx)).toEqual([]);
    expect(consequenceOf(asBuilt, f, ctx, plan)).toMatch(/would not light/);
  });

  it("a ground wire moved onto the 3V3 pin's strip stays damaging: a rail short", () => {
    // The button's ground wire runs to the - rail, which the GND feeder joins to the board's GND pin.
    const ground = v.wires.filter((x) => x.net === "GND" && x.connection_index !== null).at(-1)!;
    const pin = v.placements.find((p) => p.ref === null)!.holes.find((h) => h.pin_id.endsWith(".3V3"))!.hole as MainHole;
    const other = pin.half === "t" ? (pin.row === "a" ? "b" : "a") : pin.row === "j" ? "i" : "j";
    const f = bench({ type: "move-end", wire: ground.id, end: "from", to: mainHole(pin.breadboard, pin.column, other) });
    expect(harmsOf(asBuilt, f, ctx).map((h) => h.kind)).toContain("rail-short");
    expect(damage(asBuilt, f, ctx)).toMatch(/joined to .*: a short across the supply/);
  });

  it("the LED's anode put straight on D26 (resistor bypassed): no series limit, damaging", () => {
    const d26 = v.wires.find((x) => x.net === "board:D26")!;
    const ledA = v.placements.find((p) => p.ref === "LED1")!.holes.find((h) => h.pin_id === "A")!.hole as MainHole;
    const f = bench({ type: "move-end", wire: d26.id, end: "to", to: mainHole(ledA.breadboard, ledA.column, "c") });
    expect(harmsOf(asBuilt, f, ctx).map((h) => h.kind)).toContain("no-series-limit");
  });

  it("a harmless bench has no harm and no consequence", () => {
    expect(damages(asBuilt, asBuilt, ctx)).toEqual([]);
    expect(consequenceOf(asBuilt, asBuilt, ctx, plan)).toBeNull();
  });
});
