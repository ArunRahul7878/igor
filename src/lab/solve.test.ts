/**
 * Solver examples and Property 10 (spec 5, virtual-lab, task 3.5).
 * Feature: virtual-lab, Property 10: Solver failures are values
 * **Validates: Requirements 2.7, 4.2, 4.3, 4.4, 4.6**
 */
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { arbSingularNetwork } from "../../tests/property/arbitraries/arb-resistor-network";
import { fcParams } from "../../tests/property/helpers/fc-config";
import { loadRealLibrary } from "../../tests/property/helpers/real-library";
import type { Circuit, Element, ValueRange } from "./circuit";
import { MAX_ITERATIONS, R_ON, solveDC, solveNetwork } from "./solve";

/** Agreement of two floats in these examples, relative. Never ===. */
const REL = 1e-9;
const near = (got: number | undefined, want: number, abs = 1e-12) => {
  expect(got).toBeDefined();
  expect(Math.abs((got as number) - want)).toBeLessThanOrEqual(REL * Math.abs(want) + abs);
};

const real = loadRealLibrary();
const led = real.library.partCards.get("led-5mm")!.card;
const ledVf = (led.interface as { forward_voltage_v: ValueRange }).forward_voltage_v;
const ledMaxMa = (led.interface as { current_ma: number }).current_ma;
const rail = real.boards[0].power.rails.find((r) => r.provides === "3V3")!;
const v3 = { min: rail.min_v, typ: rail.typ_v, max: rail.max_v };

function circuit(elements: Element[], reference: string | null = "gnd"): Circuit {
  const nodes = new Set<string>();
  for (const e of elements) {
    if (e.kind === "diode") nodes.add(e.anode).add(e.cathode);
    else if (e.kind === "vsource" || e.kind === "capacitor") nodes.add(e.plus).add(e.minus);
    else nodes.add(e.a).add(e.b);
  }
  return { nodes: [...nodes].sort(), elements, missing: [], reference, board: null, powered: true };
}
const R = (id: string, a: string, b: string, ohms: number | null): Element => ({ kind: "resistor", id, ref: id, a, b, ohms, tolerance_pct: 5 });
const V = (id: string, plus: string, v: number): Element => ({ kind: "vsource", id, plus, minus: "gnd", v: { min: v, typ: v, max: v } });
const D = (id: string, anode: string, cathode: string, vf: ValueRange | null = ledVf): Element => ({ kind: "diode", id, ref: id, anode, cathode, vf_v: vf, led: true });

function solved(c: Circuit) {
  const r = solveDC(c);
  if (!r.ok) throw new Error(`${r.reason}: ${r.detail}`);
  return r.solution;
}

describe("solveDC examples", () => {
  it("voltage divider", () => {
    const s = solved(circuit([V("V1", "top", 10), R("R1", "top", "mid", 1000), R("R2", "mid", "gnd", 3000)]));
    near(s.voltages.get("mid"), 7.5);
    near(s.branchCurrentsMa.get("V1"), 2.5);
  });

  it("parallel resistors share the current", () => {
    const s = solved(circuit([V("V1", "top", 1), R("R1", "top", "gnd", 1000), R("R2", "top", "gnd", 1000)]));
    near(s.branchCurrentsMa.get("V1"), 2);
    near(s.branchCurrentsMa.get("R1"), 1);
  });

  it("LED and 220 ohm from the 3V3 rail: forward current inside the card's limit", () => {
    const s = solved(circuit([{ kind: "vsource", id: "3V3", plus: "rail", minus: "gnd", v: v3 }, R("R1", "rail", "a", 220), D("LED1", "a", "gnd")]));
    const want = ((v3.typ - ledVf.typ) / (220 + R_ON)) * 1000;
    near(s.branchCurrentsMa.get("LED1"), want, 1e-9);
    expect(s.diodeState.get("LED1")).toBe("on");
    expect(s.branchCurrentsMa.get("LED1")!).toBeGreaterThan(0);
    expect(s.branchCurrentsMa.get("LED1")!).toBeLessThan(ledMaxMa);
  });

  it("two LEDs in series do not light from 3V3 when their forward voltages add up to more", () => {
    expect(2 * ledVf.typ).toBeGreaterThan(v3.typ);
    const s = solved(circuit([{ kind: "vsource", id: "3V3", plus: "rail", minus: "gnd", v: v3 }, R("R1", "rail", "a", 220), D("L1", "a", "m"), D("L2", "m", "gnd")]));
    expect(s.diodeState.get("L1")).toBe("off");
    expect(s.diodeState.get("L2")).toBe("off");
  });

  it("a reversed diode is off, and an open switch carries nothing", () => {
    const s = solved(
      circuit([
        V("V1", "top", 3.3),
        R("R1", "top", "a", 220),
        D("D1", "gnd", "a"),
        { kind: "switch", id: "SW1", ref: "SW1", a: "top", b: "x", closed: false },
        R("R2", "x", "gnd", 100),
      ]),
    );
    expect(s.diodeState.get("D1")).toBe("off");
    near(s.voltages.get("a"), 3.3);
    near(s.branchCurrentsMa.get("R2"), 0);
    near(s.voltages.get("x"), 0);
  });

  it("a node with no path to ground is floating and gets no voltage", () => {
    const s = solved(circuit([V("V1", "top", 2), R("R1", "top", "gnd", 100), R("R2", "x", "y", 100)]));
    expect(s.floating).toEqual(["x", "y"]);
    expect(s.voltages.has("x")).toBe(false);
  });

  it("a closed switch is a wire", () => {
    const s = solved(circuit([V("V1", "top", 2), { kind: "switch", id: "SW1", ref: "SW1", a: "top", b: "x", closed: true }, R("R2", "x", "gnd", 100)]));
    near(s.branchCurrentsMa.get("R2"), 20);
  });

  it("a null forward voltage or resistance is a missing value, not a default", () => {
    const a = solveDC(circuit([V("V1", "top", 3.3), R("R1", "top", "a", 220), D("LED1", "a", "gnd", null)]));
    expect(a).toMatchObject({ ok: false, reason: "MISSING_VALUE" });
    const b = solveDC(circuit([V("V1", "top", 3.3), R("R1", "top", "gnd", null)]));
    expect(b).toMatchObject({ ok: false, reason: "MISSING_VALUE" });
  });

  it("no ground node is NO_REFERENCE", () => {
    expect(solveDC(circuit([V("V1", "top", 1)], null))).toMatchObject({ ok: false, reason: "NO_REFERENCE" });
  });

  it("the iteration limit is a reason, never a throw", () => {
    expect(MAX_ITERATIONS).toBeGreaterThan(1);
    const net = {
      wires: [],
      resistors: [{ id: "R1", a: "top", b: "a", ohms: 220 }],
      diodes: [{ id: "D1", anode: "gnd", cathode: "a", vf: ledVf.typ }],
      vsources: [{ id: "V1", plus: "top", minus: "gnd", v: 3.3 }],
      isources: [],
    };
    // Needs two passes (on, then off): with a limit of one pass it does not settle.
    expect(solveNetwork(net, "gnd", [], 1)).toMatchObject({ ok: false, reason: "NO_CONVERGENCE" });
    expect(solveNetwork(net, "gnd").ok).toBe(true);
  });

  it("is deterministic: equal circuits give deep-equal results", () => {
    const c = circuit([V("V1", "top", 10), R("R1", "top", "mid", 1000), R("R2", "mid", "gnd", 3000), D("D1", "mid", "gnd")]);
    expect(solveDC(structuredClone(c))).toEqual(solveDC(c));
  });
});

describe("Property 10: solver failures are values", () => {
  it("singular networks give a reason, no solution and no throw", () => {
    fc.assert(
      fc.property(arbSingularNetwork(), (net) => {
        const elements: Element[] = [
          ...net.wires.map((w, i) => ({ kind: "wire" as const, id: `W${i}`, a: w.a, b: w.b })),
          ...net.resistors.map((r, i) => R(`R${i}`, r.a, r.b, r.ohms)),
          ...net.sources.map((s, i) => ({ kind: "vsource" as const, id: `V${i}`, plus: s.plus, minus: s.minus, v: { min: s.v, typ: s.v, max: s.v } })),
        ];
        const c: Circuit = { nodes: [...net.nodes].sort(), elements, missing: [], reference: "n0", board: null, powered: true };
        const r = solveDC(c);
        expect(r.ok).toBe(false);
        expect("solution" in r).toBe(false);
        if (!r.ok) expect(r.reason).toBe("SINGULAR");
      }),
      fcParams(),
    );
  });
});
