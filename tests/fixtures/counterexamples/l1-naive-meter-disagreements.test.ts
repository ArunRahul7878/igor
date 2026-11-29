/**
 * Counterexamples from tests/property/l1-agreement.property.test.ts (spec 5,
 * virtual-lab, Property 4, L1). Found by lab-1 on 2026-11-29.
 *
 * 1. Seeds 4 (path "484:8:8:9:9:9:9:12") and 5 (path "52:6:4:7:3:5:5:5:6:5:7"),
 *    shrunk: a diode from 3V3 to LED1.K reversed between the probes, with a
 *    100 ohm resistor (99 to 101) joining the same two nets. `readProbes` in
 *    diode mode says the probes do not conduct, because it looks only for a
 *    reversed diode and never at resistors. A meter on diode test drives about
 *    1 mA and shows the resistor's drop (0.1 V here); the lab reads that.
 *    A 20 000-run search found the same blind spot with a resistor plus a
 *    forward diode as the other path (about 2.0 V); L1 recognises the class.
 * 2. Not generated (outside L1's resistor range): continuity across a 10 ohm
 *    resistor. `readProbes` says not continuous (different nets); a meter beeps
 *    under its threshold (BEEP_OHM); the lab beeps.
 *
 * 3. Seed -2107359540 (path "177:8:9:3:6:7:8:3:6:8:5:7:7"), shrunk: two 100 ohm
 *    resistors (99 to 101) in parallel through a wire between GND and R1.2,
 *    continuity. Each resistor is above the generator's floor (L1_MIN_OHM), but
 *    together they are 49.5 to 50.5 ohm. `readProbes` says not continuous; the
 *    lab, rightly, says the interval straddles the beep threshold (unknown).
 *    Found by the gate-keeper agent on 2026-11-29. Not a numerical error: the
 *    property's domain was wrong; it now skips this class (`naiveIgnoresLowResistance`).
 *
 * The lab's readings follow the meter. The naive meter is src/rules (Kiro's
 * module) and is not changed here: a rules bugfix spec is the director's call.
 * These tests pin both sides so a fix on either side shows up.
 */
import { describe, expect, it } from "vitest";
import { BEEP_OHM, measure } from "../../../src/lab";
import type { Circuit } from "../../../src/lab";
import { readProbes } from "../../../src/rules";
import type { Circuit as RulesCircuit } from "../../../src/rules";
import { loadRealLibrary } from "../../property/helpers/real-library";

const real = loadRealLibrary();
const vf = (real.library.partCards.get("led-5mm")!.card.interface as { forward_voltage_v: { min: number; typ: number; max: number } }).forward_voltage_v;

describe("L1 counterexample 1: reversed diode with a resistor across it, diode mode", () => {
  const naive: RulesCircuit = {
    edges: [],
    resistors: [{ ref: "R0", a: "rail:3V3", b: "part:LED1.K", min: 99, max: 101 }],
    diodes: [{ ref: "D0", anode: "rail:3V3", cathode: "part:LED1.K" }],
  };
  const lab: Circuit = {
    nodes: ["part:LED1.K", "rail:3V3"],
    elements: [
      { kind: "resistor", id: "R0", ref: "R0", a: "rail:3V3", b: "part:LED1.K", ohms: 100, tolerance_pct: 1 },
      { kind: "diode", id: "D0", ref: "D0", anode: "rail:3V3", cathode: "part:LED1.K", vf_v: vf, led: true },
    ],
    missing: [],
    reference: null,
    board: null,
    powered: false,
  };
  it("the naive meter says it blocks; the lab reads the resistor's drop", () => {
    expect(readProbes("diode", "part:LED1.K", "rail:3V3", naive)).toEqual({ kind: "diode", conducts: false });
    const r = measure(lab, "part:LED1.K", "rail:3V3", "diode");
    expect(r).toMatchObject({ kind: "diode", state: "drop", simulated: true });
    if (r.kind === "diode" && r.v !== null) expect(Math.abs(r.v - 0.1)).toBeLessThan(1e-6);
  });
});

describe("L1 counterexample 2: continuity across a resistor below the beep threshold", () => {
  it("the naive meter says not continuous; the lab beeps", () => {
    const ohms = BEEP_OHM / 5;
    const naive: RulesCircuit = { edges: [], resistors: [{ ref: "R0", a: "p", b: "q", min: ohms * 0.95, max: ohms * 1.05 }], diodes: [] };
    expect(readProbes("continuity", "p", "q", naive)).toEqual({ kind: "continuity", value: false });
    const lab: Circuit = {
      nodes: ["p", "q"],
      elements: [{ kind: "resistor", id: "R0", ref: "R0", a: "p", b: "q", ohms, tolerance_pct: 5 }],
      missing: [],
      reference: null,
      board: null,
      powered: false,
    };
    expect(measure(lab, "p", "q", "continuity")).toMatchObject({ kind: "continuity", state: "beep", beep: true, ohm: 10 });
  });
});

describe("L1 counterexample 3: two resistors in parallel straddling the beep threshold", () => {
  it("the naive meter says not continuous; the lab says the reading straddles the threshold", () => {
    const naive: RulesCircuit = {
      edges: [{ a: "part:R1.2", b: "board:D26", index: 0 }],
      resistors: [
        { ref: "R0", a: "part:R1.2", b: "rail:GND", min: 99, max: 101 },
        { ref: "R1", a: "rail:GND", b: "board:D26", min: 99, max: 101 },
      ],
      diodes: [],
    };
    expect(readProbes("continuity", "rail:GND", "part:R1.2", naive)).toEqual({ kind: "continuity", value: false });
    const lab: Circuit = {
      nodes: ["board:D26", "part:R1.2", "rail:GND"],
      elements: [
        { kind: "wire", id: "E0", a: "part:R1.2", b: "board:D26" },
        { kind: "resistor", id: "R0", ref: "R0", a: "part:R1.2", b: "rail:GND", ohms: 100, tolerance_pct: 1 },
        { kind: "resistor", id: "R1", ref: "R1", a: "rail:GND", b: "board:D26", ohms: 100, tolerance_pct: 1 },
      ],
      missing: [],
      reference: null,
      board: null,
      powered: false,
    };
    const r = measure(lab, "rail:GND", "part:R1.2", "continuity");
    expect(r.kind).toBe("unknown");
    if (r.kind === "unknown") expect(r.reason).toMatch(/straddles the beep threshold/);
    const ohm = measure(lab, "rail:GND", "part:R1.2", "resistance");
    expect(ohm).toMatchObject({ kind: "resistance", state: "value" });
    if (ohm.kind === "resistance" && ohm.state === "value") {
      expect(ohm.min_ohm).toBeCloseTo(49.5, 9);
      expect(ohm.max_ohm).toBeCloseTo(50.5, 9);
    }
  });
});
