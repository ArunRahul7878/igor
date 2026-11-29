import { describe, expect, it } from "vitest";
import { rigNamed } from "../../tests/helpers/lab-rig";
import { circuitAt, flatSteps, plannerFaults, runOf, simulateRun, simulateSelfTest } from "./index";

// Spec virtual-lab task 5.3 (devices half).

describe("simulated devices (task 5.2, 5.3)", () => {
  const blink = rigNamed("blink-button").ctx;
  const plant = rigNamed("plant-alarm").ctx;
  const end = (ctx: typeof blink) => flatSteps(ctx.guide).length - 1;
  const full = (ctx: typeof blink, fault = null as Parameters<typeof circuitAt>[5]) => {
    const r = circuitAt(ctx.guide, ctx.plan, ctx.library, ctx.profile, end(ctx), fault, { powered: true });
    if (!r.ok) throw new Error(r.reasons.join(" "));
    return r.circuit;
  };

  it("an LED is lit only while current flows: dark released, lit while the button is held (a press re-solves)", () => {
    const off = runOf(blink, new Set(), null);
    const on = runOf(blink, new Set(["SW1"]), null);
    expect(off.solved && on.solved).toBe(true);
    expect(off.leds.get("LED1")?.lit).toBe(false);
    expect(on.leds.get("LED1")?.lit).toBe(true);
    expect(on.leds.get("LED1")!.current_ma).toBeGreaterThan(1);
    expect(on.simulated).toBe(true);
  });

  it("the plant alarm's active-low buzzer sounds when its trigger is LOW and is silent when HIGH", () => {
    const low = runOf(plant, new Set(), null, undefined, new Map([["D25", "low" as const]]));
    const high = runOf(plant, new Set(), null, undefined, new Map([["D25", "high" as const]]));
    expect(low.buzzers.get("BZ1")?.sounding).toBe(true);
    expect(high.buzzers.get("BZ1")?.sounding).toBe(false);
  });

  it("the soil sensor's output is the middle of its card's range", () => {
    const soil = runOf(plant, new Set(), null).soil.get("U1");
    const card = plant.library.partCards.get("soil-moisture-capacitive")!.card.interface as { out_min_v: number; out_max_v: number };
    expect(soil?.aout_v).toBeCloseTo((card.out_min_v + card.out_max_v) / 2, 12);
  });

  it("a self-test passes with a value inside the card's pass bounds on the correct circuit", () => {
    const soil = simulateSelfTest(plant, "U1", full(plant));
    expect(soil.ok).toBe(true);
    if (soil.ok === true) {
      const pass = plant.library.partCards.get("soil-moisture-capacitive")!.card.checks.self_test!.pass as { air_mv_min: number; air_mv_max: number };
      expect(soil.value.air_mv).toBeGreaterThanOrEqual(pass.air_mv_min);
      expect(soil.value.air_mv).toBeLessThanOrEqual(pass.air_mv_max);
      expect(soil.simulated).toBe(true);
    }
    const led = simulateSelfTest(blink, "LED1", full(blink));
    expect(led).toMatchObject({ ok: true, value: { user_confirms: true }, simulated: true });
  });

  it("a part turned round fails its self-test with the card's if_fail", () => {
    const rotate = plannerFaults(blink.guide, blink.plan, blink.library)!.find((f) => f.id === "rotate:LED1")!;
    const t = simulateSelfTest(blink, "LED1", full(blink, rotate));
    expect(t.ok).toBe(false);
    if (t.ok === false) expect(blink.library.partCards.get("led-5mm")!.card.checks.self_test!.if_fail.map((x) => x.reading)).toContain(t.if_fail.reading);
  });

  it("a card without a self-test gives unknown, never a pass", () => {
    const r = simulateSelfTest(blink, "R1", full(blink));
    expect(r.ok).toBe("unknown");
    expect(r.simulated).toBe(true);
  });

  it("alive is derived: false on a faulted build, and every value says simulated", () => {
    const missing = plannerFaults(blink.guide, blink.plan, blink.library)!.find((f) => f.id === "missing:W03")!;
    const run = simulateRun(blink, new Set(["SW1"]), missing);
    expect(run.alive).toBe(false);
    expect(run.simulated).toBe(true);
    expect(run.leds.get("LED1")?.lit).toBe(false);
  });
});
