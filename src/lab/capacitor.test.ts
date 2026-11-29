import { describe, expect, it } from "vitest";
import { measure, solveDC } from "./index";
import type { Circuit, Element } from "./index";

const C = (plus: string, minus: string, polarised = true): Element => ({ kind: "capacitor", id: "C1", ref: "C1", plus, minus, polarised });
const W = (id: string, a: string, b: string): Element => ({ kind: "wire", id, a, b });
function circuit(elements: Element[], extra: Partial<Circuit> = {}): Circuit {
  const nodes = new Set<string>(["gnd"]);
  for (const e of elements) {
    if (e.kind === "capacitor" || e.kind === "vsource") nodes.add(e.kind === "vsource" ? e.plus : e.plus).add(e.minus);
    else if (e.kind === "diode") nodes.add(e.anode).add(e.cathode);
    else if (e.kind === "wire" || e.kind === "resistor" || e.kind === "switch" || e.kind === "unknown-path") nodes.add(e.a).add(e.b);
  }
  return { nodes: [...nodes].sort(), elements, missing: [], reference: "gnd", board: null, powered: true, ...extra };
}

describe("a capacitor in DC", () => {
  it("is open: the solver finds no branch through it and does not ask for a forward voltage", () => {
    const c = circuit([{ kind: "vsource", id: "v", plus: "p", minus: "gnd", v: { min: 5, typ: 5, max: 5 } }, C("p", "gnd")]);
    const r = solveDC(c);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.solution.voltages.get("p")).toBeCloseTo(5, 9);
  });

  it("a meter across it reads open in resistance, no beep in continuity and OL in diode mode", () => {
    const c = circuit([C("a", "b"), W("w1", "b", "gnd")]);
    expect(measure(c, "a", "b", "resistance")).toMatchObject({ kind: "resistance", state: "OL" });
    expect(measure(c, "a", "b", "continuity")).toMatchObject({ kind: "continuity", state: "no-beep" });
    expect(measure(c, "a", "b", "diode")).toMatchObject({ kind: "diode", state: "OL" });
  });

  it("does not carry an unknown path's reach across: a path on its far side cannot change a reading", () => {
    const c = circuit([C("a", "b"), { kind: "unknown-path", id: "u", a: "b", b: "z", open_in: [], why: "x" }]);
    expect(measure(c, "a", "gnd", "resistance")).toMatchObject({ kind: "resistance", state: "OL" });
  });
});
