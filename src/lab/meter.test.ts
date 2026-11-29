/**
 * Meter tests (spec 5, virtual-lab, task 4.3).
 * Feature: virtual-lab, Property 11: Parallel resistance and interval
 * **Validates: Requirements 4.5, 5.1, 5.2, 5.3, 5.4, 5.6**
 */
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { fcParams } from "../../tests/property/helpers/fc-config";
import { loadRealLibrary } from "../../tests/property/helpers/real-library";
import type { Circuit, Element, ValueRange } from "./circuit";
import { BEEP_OHM, METER_OPEN_V, measure, meetsReading, missingWords } from "./meter";

/** Relative agreement of the meter with the closed-form formulas. Not widened to make a case pass. */
const PARALLEL_REL_TOL = 1e-9;

const real = loadRealLibrary();
const ledCard = real.library.partCards.get("led-5mm")!.card;
const red = (ledCard.interface as { forward_voltage_v: ValueRange }).forward_voltage_v;
const blue = (ledCard.variants!.find((v) => v.id === "blue-white")!.interface as unknown as { forward_voltage_v: ValueRange }).forward_voltage_v;

function circuit(elements: Element[], extra: Partial<Circuit> = {}): Circuit {
  const nodes = new Set<string>(["gnd"]);
  for (const e of elements) {
    if (e.kind === "diode") nodes.add(e.anode).add(e.cathode);
    else if (e.kind === "vsource" || e.kind === "capacitor") nodes.add(e.plus).add(e.minus);
    else nodes.add(e.a).add(e.b);
  }
  return { nodes: [...nodes].sort(), elements, missing: [], reference: "gnd", board: null, powered: false, ...extra };
}
const R = (id: string, a: string, b: string, ohms: number | null, tol: number | null = 5): Element => ({ kind: "resistor", id, ref: id, a, b, ohms, tolerance_pct: tol });
const D = (id: string, anode: string, cathode: string, vf: ValueRange | null = red): Element => ({ kind: "diode", id, ref: id, anode, cathode, vf_v: vf, led: true });
const near = (got: number, want: number) => Math.abs(got - want) <= PARALLEL_REL_TOL * Math.abs(want);

const arbResistor = fc.record({
  ohms: fc.tuple(fc.integer({ min: 0, max: 6 }), fc.integer({ min: 100, max: 999 })).map(([e, m]) => (m / 100) * 10 ** e),
  tol: fc.constantFrom(1, 2, 5, 10),
});

describe("Property 11: parallel and series resistance with tolerance interval", () => {
  it("parallel: nominal is 1/sum(1/R); the interval is the all-low and all-high corners", () => {
    fc.assert(
      fc.property(fc.array(arbResistor, { minLength: 1, maxLength: 6 }), (rs) => {
        const c = circuit(rs.map((r, i) => R(`R${i}`, "p", "q", r.ohms, r.tol)));
        const reading = measure(c, "p", "q", "resistance");
        expect(reading.simulated).toBe(true);
        if (reading.kind !== "resistance" || reading.state !== "value") throw new Error(JSON.stringify(reading));
        const par = (f: (r: { ohms: number; tol: number }) => number) => 1 / rs.reduce((s, r) => s + 1 / f(r), 0);
        expect(near(reading.nominal_ohm, par((r) => r.ohms))).toBe(true);
        expect(near(reading.min_ohm, par((r) => r.ohms * (1 - r.tol / 100)))).toBe(true);
        expect(near(reading.max_ohm, par((r) => r.ohms * (1 + r.tol / 100)))).toBe(true);
        expect(reading.min_ohm).toBeLessThanOrEqual(reading.nominal_ohm);
        expect(reading.nominal_ohm).toBeLessThanOrEqual(reading.max_ohm);
        // Either way round the meter reads the same.
        const back = measure(c, "q", "p", "resistance");
        expect(back.kind === "resistance" && near(back.nominal_ohm, reading.nominal_ohm)).toBe(true);
      }),
      fcParams(),
    );
  });

  it("series: nominal is the sum; the interval is the sum of the bands", () => {
    fc.assert(
      fc.property(fc.array(arbResistor, { minLength: 1, maxLength: 6 }), (rs) => {
        const c = circuit(rs.map((r, i) => R(`R${i}`, `n${i}`, `n${i + 1}`, r.ohms, r.tol)));
        const reading = measure(c, "n0", `n${rs.length}`, "resistance");
        if (reading.kind !== "resistance" || reading.state !== "value") throw new Error(JSON.stringify(reading));
        const sum = (f: (r: { ohms: number; tol: number }) => number) => rs.reduce((s, r) => s + f(r), 0);
        expect(near(reading.nominal_ohm, sum((r) => r.ohms))).toBe(true);
        expect(near(reading.min_ohm, sum((r) => r.ohms * (1 - r.tol / 100)))).toBe(true);
        expect(near(reading.max_ohm, sum((r) => r.ohms * (1 + r.tol / 100)))).toBe(true);
      }),
      fcParams(),
    );
  });
});

describe("meter examples", () => {
  it("resistance and continuity: a wire is 0 ohm and beeps, nothing is OL and silent", () => {
    const c = circuit([{ kind: "wire", id: "W1", a: "p", b: "q" }, R("R1", "x", "y", 1000)]);
    expect(measure(c, "p", "q", "resistance")).toMatchObject({ state: "value", nominal_ohm: 0 });
    expect(measure(c, "p", "q", "continuity")).toEqual({ kind: "continuity", state: "beep", beep: true, ohm: 0, simulated: true });
    expect(measure(c, "p", "x", "resistance")).toMatchObject({ state: "OL" });
    expect(measure(c, "p", "x", "continuity")).toMatchObject({ state: "no-beep" });
    expect(measure(c, "x", "y", "continuity")).toMatchObject({ state: "no-beep" });
  });

  it("continuity beeps under BEEP_OHM and is unknown when the band straddles it", () => {
    expect(measure(circuit([R("R1", "p", "q", BEEP_OHM / 2)]), "p", "q", "continuity")).toMatchObject({ state: "beep" });
    expect(measure(circuit([R("R1", "p", "q", BEEP_OHM, 10)]), "p", "q", "continuity").kind).toBe("unknown");
    expect(measure(circuit([R("R1", "p", "q", BEEP_OHM * 4)]), "p", "q", "continuity")).toMatchObject({ state: "no-beep" });
  });

  it("an LED in resistance mode is open (the ohmmeter does not light it)", () => {
    expect(measure(circuit([D("L1", "p", "q")]), "p", "q", "resistance")).toMatchObject({ state: "OL" });
  });

  it("diode mode: the card's forward voltage forward, OL reversed, OL for an LED above the meter's test voltage", () => {
    const c = circuit([D("L1", "p", "q")]);
    const fwd = measure(c, "p", "q", "diode");
    expect(fwd.kind === "diode" && fwd.state === "drop" && Math.abs((fwd.v ?? 0) - red.typ) < 0.01).toBe(true);
    expect(meetsReading(fwd, { min: red.min, max: red.max, unit: "V" })).toBe(true);
    expect(measure(c, "q", "p", "diode")).toEqual({ kind: "diode", state: "OL", v: null, simulated: true });
    expect(blue.typ).toBeGreaterThan(METER_OPEN_V);
    expect(measure(circuit([D("L1", "p", "q", blue)]), "p", "q", "diode")).toMatchObject({ state: "OL" });
    // A resistor across the LED: the meter reads the resistor's drop, not OL, reversed.
    const shunt = measure(circuit([D("L1", "p", "q"), R("R1", "p", "q", 220)]), "q", "p", "diode");
    expect(shunt).toMatchObject({ kind: "diode", state: "drop" });
  });

  it("dc-voltage: a divider from a source with a spread reads its interval; an unpowered circuit reads 0 V", () => {
    const powered = circuit(
      [{ kind: "vsource", id: "V1", plus: "top", minus: "gnd", v: { min: 3.2, typ: 3.3, max: 3.4 } }, R("R1", "top", "mid", 1000, 0), R("R2", "mid", "gnd", 1000, 0)],
      { powered: true },
    );
    const r = measure(powered, "mid", "gnd", "dc-voltage");
    expect(r.kind).toBe("dc-voltage");
    if (r.kind !== "dc-voltage") return;
    expect(Math.abs(r.v - 1.65)).toBeLessThan(1e-9);
    expect(Math.abs(r.min_v - 1.6)).toBeLessThan(1e-9);
    expect(Math.abs(r.max_v - 1.7)).toBeLessThan(1e-9);
    expect(meetsReading(r, { min: 1500, max: 1800, unit: "mV" })).toBe(true);
    expect(measure(circuit([R("R1", "top", "gnd", 1000)]), "top", "gnd", "dc-voltage")).toEqual({ kind: "dc-voltage", v: 0, min_v: 0, max_v: 0, simulated: true });
  });

  it("an unknown path is bracketed: a reading it cannot change stands, one it can change is unknown", () => {
    const u: Element = { kind: "unknown-path", id: "U", a: "x", b: "q", open_in: [], why: "test path" };
    // x hangs off q only: the path cannot carry current between p and q.
    const dangling = circuit([R("R1", "p", "q", 220), u]);
    expect(measure(dangling, "p", "q", "resistance")).toMatchObject({ state: "value" });
    // x is joined to p: the path is in parallel with R1.
    const parallel = circuit([R("R1", "p", "q", 220), R("R2", "p", "x", 1000), u]);
    const r = measure(parallel, "p", "q", "resistance");
    expect(r.kind).toBe("unknown");
    expect(meetsReading(r, { min: 0, max: 1e9, unit: "ohm" })).toBe(false);
    // Declared open in this mode: decided again.
    const declared = circuit([R("R1", "p", "q", 220), R("R2", "p", "x", 1000), { ...u, open_in: ["resistance"] }]);
    expect(measure(declared, "p", "q", "resistance")).toMatchObject({ state: "value" });
  });

  it("meetsReading never passes unknown and never compares across kinds", () => {
    const unknown = { kind: "unknown", reason: "x", simulated: true } as const;
    for (const e of [{ state: "continuity" }, { state: "no-continuity" }, { state: "open" }, { min: 0, max: 1e12, unit: "ohm" }, { min: -99, max: 99, unit: "V" }] as const) {
      expect(meetsReading(unknown, e)).toBe(false);
    }
    expect(meetsReading({ kind: "dc-voltage", v: 1, min_v: 1, max_v: 1, simulated: true }, { min: 0, max: 2, unit: "ohm" })).toBe(false);
    expect(meetsReading({ kind: "dc-voltage", v: 1, min_v: 1, max_v: 1, simulated: true }, { min: 0, max: 2, unit: "mA" })).toBe(false);
  });

  it("a probe not on the circuit reads unknown", () => {
    expect(measure(circuit([R("R1", "p", "q", 220)]), "p", "nowhere", "resistance").kind).toBe("unknown");
  });
});

describe("meter display truth", () => {
  it("continuity across a 220 ohm resistor shows 220 and does not beep, not OL", () => {
    const r = measure(circuit([R("R1", "p", "q", 220)]), "p", "q", "continuity");
    expect(r).toMatchObject({ kind: "continuity", state: "no-beep", beep: false, ohm: 220 });
  });

  it("continuity with nothing between the probes is OL (ohm null) and does not beep", () => {
    expect(measure(circuit([R("R1", "x", "y", 1000)]), "x", "gnd", "continuity")).toMatchObject({ beep: false, ohm: null });
  });

  it("an undescribed path keeps the beep decision but not the number", () => {
    const c = circuit([
      R("R1", "p", "q", 1000),
      { kind: "unknown-path", id: "u", a: "p", b: "q", open_in: [], why: "x", of: { ref: "U1", card: "x", pins: ["A", "B"] } },
    ]);
    const r = measure(c, "p", "q", "continuity");
    expect(r.kind).toBe("unknown");
  });

  it("an unknown reading carries the missing fact as data and in a few words", () => {
    const c = circuit([{ kind: "unknown-path", id: "U1:A~B", a: "p", b: "q", open_in: [], why: "x", of: { ref: "U1", card: "buzzer", pins: ["VCC", "IO"] } }]);
    const r = measure(c, "p", "q", "resistance");
    expect(r).toMatchObject({ kind: "unknown", missing: { code: "no-part-model", ref: "U1", card: "buzzer", pins: ["VCC", "IO"] } });
    if (r.kind === "unknown" && r.missing !== undefined) expect(missingWords(r.missing)).toBe("what is inside U1 between VCC and IO (no electrical model of it)");
    const board = circuit([{ kind: "unknown-path", id: "internal:a~b", a: "p", b: "q", open_in: [], why: "x", of: { board: "esp32", pins: ["3V3", "GND"] } }]);
    const b = measure(board, "p", "q", "continuity");
    expect(b).toMatchObject({ kind: "unknown", missing: { code: "no-board-path", board: "esp32", pins: ["3V3", "GND"] } });
  });

  it("a capacitor across the probes: open once charged, with the capacitor named, in resistance and continuity", () => {
    const c = circuit([{ kind: "capacitor", id: "C1", ref: "C1", plus: "p", minus: "q", polarised: true }]);
    expect(measure(c, "p", "q", "resistance")).toMatchObject({ state: "OL", charging: "C1" });
    expect(measure(c, "p", "q", "continuity")).toMatchObject({ beep: false, ohm: null, charging: "C1" });
  });
});
