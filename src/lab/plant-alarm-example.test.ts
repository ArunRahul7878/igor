import { describe, expect, it } from "vitest";
import { rigNamed } from "../../tests/helpers/lab-rig";
import { withTolerance } from "../rules";
import { circuitAt, measure, meetsReading, partAloneCircuit, readGate, stepOfGate } from "./index";

// Spec virtual-lab task 4.3, example tests on the plant-alarm build: the LED resistor
// reads inside the band the resistor card's tolerance gives around 220 ohm (never a typed band),
// and the LED in diode mode shows the card's forward drop.

describe("plant-alarm: meter examples (task 4.3)", () => {
  const { ctx } = rigNamed("plant-alarm");
  const gate = (id: string) => ctx.guide.gates.find((g) => g.id === id)!;

  it("LED resistor R1 reads inside the band derived from the resistor card's tolerance, Simulated", () => {
    const step = stepOfGate(ctx.guide, "resistor:R1");
    const built = circuitAt(ctx.guide, ctx.plan, ctx.library, ctx.profile, step, null);
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    const card = ctx.library.partCards.get("resistor")!.card;
    const tol = (card.interface as { tolerance_pct: number }).tolerance_pct;
    const band = withTolerance(220, tol);
    const r = measure(built.circuit, "part:R1.1", "part:R1.2", "resistance");
    expect(r.simulated).toBe(true);
    expect(r.kind).toBe("resistance");
    if (r.kind !== "resistance") return;
    expect(r.nominal_ohm).toBeCloseTo(220, 9);
    expect(r.min_ohm).toBeCloseTo(band.min, 6);
    expect(r.max_ohm).toBeCloseTo(band.max, 6);
    const g = gate("resistor:R1");
    expect(g.expect).toMatchObject({ min: band.min, max: band.max });
    expect(meetsReading(r, g.expect!)).toBe(true);
    expect(readGate(ctx, g, null).pass).toBe(true);
  });

  it("the LED alone in diode mode shows the card's forward voltage, Simulated", () => {
    const entry = ctx.plan.parts.find((p) => p.ref === "LED1")!;
    const alone = partAloneCircuit({ ref: "LED1", part: entry.part, variant: entry.variant, legs: [] }, ctx.library);
    expect(alone.ok).toBe(true);
    if (!alone.ok) return;
    const card = ctx.library.partCards.get("led-5mm")!.card;
    const vf = (card.variants?.find((v) => v.id === entry.variant)?.interface as { forward_voltage_v?: { min: number; max: number; typ: number } } | undefined)?.forward_voltage_v ?? (card.interface as { forward_voltage_v: { min: number; max: number; typ: number } }).forward_voltage_v;
    const forward = measure(alone.circuit, "part:LED1.A", "part:LED1.K", "diode");
    expect(forward.simulated).toBe(true);
    expect(forward.kind).toBe("diode");
    if (forward.kind === "diode") {
      expect(forward.state).toBe("drop");
      expect(forward.v).toBeGreaterThanOrEqual(vf.min);
      expect(forward.v).toBeLessThanOrEqual(vf.max);
    }
    const reverse = measure(alone.circuit, "part:LED1.K", "part:LED1.A", "diode");
    expect(reverse).toMatchObject({ kind: "diode", state: "OL", simulated: true });
    expect(readGate(ctx, gate("card:LED1:polarity"), null).pass).toBe(true);
  });
});
