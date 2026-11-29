/**
 * The solver-backed meter on the Blink + button fixture (spec 5, virtual-lab, task 4.3).
 * The preview still reads gates with the connectivity stand-in; these tests read
 * the same drawn circuit with `circuitFromBench` + `measure` instead.
 * **Validates: Requirements 3.3, 5.1, 5.2, 5.3, 5.4, 5.6, 9.10 (blink-button form)**
 */
import { describe, expect, it } from "vitest";
import { loadRealLibrary } from "../../tests/property/helpers/real-library";
import { boardNode, circuitFromBench, measure, measureBench, meetsReading, partNode, stripOfHole } from "../lab";
import type { Bench, Circuit } from "../lab";
import { withTolerance } from "../rules";
import { checkPlan } from "../rules";
import { BLINK_BUTTON_GUIDE as guide } from "./fixtures/blink-button-guide";
import { benchFromScene, guideScreens } from "./virtual-bench";

const real = loadRealLibrary();
const profile = real.library.boardProfiles.get(guide.plan.board)!.board;
const ctx = { guide, profile, library: real.library, ruleGates: checkPlan(guide.plan, { library: real.library, validator: real.validator }).gates };
const { screens, scenes } = guideScreens(guide);
const benchAt = (id: string): Bench => benchFromScene(scenes[screens.findIndex((s) => s.item.id === id)], ctx);
const fullBench = benchFromScene(scenes[screens.findIndex((s) => s.item.id === "plug-usb") - 1], ctx);

function circuitOf(bench: Bench): Circuit {
  const r = circuitFromBench(bench, real.library, profile);
  if (!r.ok) throw new Error(r.reasons.join(" "));
  return r.circuit;
}

const resistorTol = (real.library.partCards.get("resistor")!.card.interface as { tolerance_pct: number }).tolerance_pct;
const ledVf = (real.library.partCards.get("led-5mm")!.card.interface as { forward_voltage_v: { min: number; typ: number; max: number } }).forward_voltage_v;
/** Float agreement in these examples, relative. */
const REL = 1e-9;

describe("solver meter on the Blink + button fixture (USB unplugged)", () => {
  const full = circuitOf(fullBench);

  it("reads the LED resistor inside the resistor card's tolerance band around 220 ohm", () => {
    const band = withTolerance(220, resistorTol);
    const r = measure(full, boardNode("left.D26"), partNode("LED1", "A"), "resistance");
    expect(r.simulated).toBe(true);
    expect(r).toMatchObject({ kind: "resistance", state: "value" });
    if (r.kind !== "resistance") return;
    expect(Math.abs(r.nominal_ohm - 220)).toBeLessThanOrEqual(REL * 220);
    expect(Math.abs(r.min_ohm - band.min)).toBeLessThanOrEqual(REL * 220);
    expect(Math.abs(r.max_ohm - band.max)).toBeLessThanOrEqual(REL * 220);
    expect(meetsReading(r, { ...band, unit: "ohm" })).toBe(true);
    // A 2.2 kilohm mix-up would not pass the same band.
    expect(meetsReading({ ...r, nominal_ohm: 2200 }, { ...band, unit: "ohm" })).toBe(false);
  });

  it("reads the ground rail as continuous to the board's GND pin, and through the other GND pin too", () => {
    const rail = stripOfHole(fullBench.grid, "A.L-61");
    for (const gnd of ["left.GND", "right.GND"]) {
      const r = measure(full, boardNode(gnd), rail, "continuity");
      expect(r, gnd).toMatchObject({ kind: "continuity", state: "beep", beep: true });
    }
  });

  it("reads the button open when released and closed when held, D27 to GND", () => {
    const released = measure(full, boardNode("left.D27"), boardNode("left.GND"), "continuity");
    expect(released).toMatchObject({ kind: "continuity", state: "no-beep", beep: false });
    const heldCircuit = circuitFromBench(fullBench, real.library, profile, { held: new Set(["SW1"]) });
    if (!heldCircuit.ok) throw new Error("no circuit");
    expect(measure(heldCircuit.circuit, boardNode("left.D27"), boardNode("left.GND"), "continuity")).toMatchObject({ state: "beep" });
  });

  it("reads the LED in diode mode at its card forward voltage, and OL reversed, while its short leg is not yet grounded", () => {
    const c = circuitOf(benchAt("led1"));
    const fwd = measure(c, partNode("LED1", "A"), partNode("LED1", "K"), "diode");
    expect(fwd).toMatchObject({ kind: "diode", state: "drop", simulated: true });
    if (fwd.kind !== "diode" || fwd.v === null) return;
    expect(fwd.v).toBeGreaterThanOrEqual(ledVf.min);
    expect(fwd.v).toBeLessThanOrEqual(ledVf.max);
    expect(Math.abs(fwd.v - ledVf.typ)).toBeLessThan(0.01);
    expect(measure(c, partNode("LED1", "K"), partNode("LED1", "A"), "diode")).toEqual({ kind: "diode", state: "OL", v: null, simulated: true });
  });

  it("does not claim a diode reading across the LED once both legs reach the board: the protection-diode path is not in the profile", () => {
    for (const [red, black] of [
      [partNode("LED1", "A"), partNode("LED1", "K")],
      [partNode("LED1", "K"), partNode("LED1", "A")],
    ]) {
      const r = measure(full, red, black, "diode");
      expect(r.kind, `${red} -> ${black}`).toBe("unknown");
      expect(meetsReading(r, { state: "continuity" })).toBe(false);
      expect(meetsReading(r, { state: "no-continuity" })).toBe(false);
    }
  });

  it("reads two resistors in parallel, where the connectivity stand-in said unknown", () => {
    const parallel: Bench = {
      ...fullBench,
      parts: [...fullBench.parts, { ref: "R2", part: "resistor", value: "220R", legs: [{ pin: "1", hole: "A.g13" }, { pin: "2", hole: "A.d13" }] }],
    };
    expect(measureBench(parallel, "A.f13", "A.e13", { library: real.library }).kind).toBe("unknown");
    const r = measure(circuitOf(parallel), boardNode("left.D26"), partNode("LED1", "A"), "resistance");
    expect(r).toMatchObject({ kind: "resistance", state: "value" });
    if (r.kind !== "resistance") return;
    const band = withTolerance(110, resistorTol);
    expect(Math.abs(r.nominal_ohm - 110)).toBeLessThanOrEqual(REL * 110);
    expect(Math.abs(r.min_ohm - band.min)).toBeLessThanOrEqual(REL * 110);
    expect(Math.abs(r.max_ohm - band.max)).toBeLessThanOrEqual(REL * 110);
  });

  it("reads unknown on every board pin when the profile has no internal paths", () => {
    const noPaths = structuredClone(profile);
    noPaths.power.internal_paths = null;
    const r = circuitFromBench(fullBench, real.library, noPaths);
    if (!r.ok) throw new Error("no circuit");
    const reading = measure(r.circuit, boardNode("left.D26"), partNode("LED1", "A"), "resistance");
    expect(reading.kind).toBe("unknown");
    expect(meetsReading(reading, { ...withTolerance(220, resistorTol), unit: "ohm" })).toBe(false);
  });
});
