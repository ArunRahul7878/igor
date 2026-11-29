/**
 * Spec planner task 5.5 (fault enumeration). Validates: Requirements 10.1-10.3.
 */
import { describe, expect, it } from "vitest";
import { loadRealLibrary } from "../../../tests/property/helpers/real-library";
import type { Placement, Wire } from "../../parts";
import type { Build } from "../gates/as-built";
import { gridOf, holeId, parseHoleId } from "../layout/breadboard-model";
import type { StageDraft } from "../stages/steps";
import { applyFault, enumerateFaults } from "./enumerate";

const real = loadRealLibrary();
const grid = gridOf(real.boards[0]);
const h = (id: string) => {
  const hole = parseHoleId(id);
  if (hole === null) throw new Error(id);
  return hole;
};
const wire = (id: string, from: string, to: string): Wire => ({
  id,
  from: h(from),
  to: h(to),
  colour: "green",
  length_class: "short",
  connection_index: null,
  stage_id: "S1",
  net: "n",
});
const part = (ref: string, legs: [string, string][]): Placement => ({
  ref,
  kind: "footprint",
  breadboard: "A",
  rotation: 0,
  holes: legs.map(([pin_id, hole]) => ({ pin_id, hole: h(hole), net: null })),
});
function buildOf(placements: Placement[], wires: Wire[], headers: Build["headers"] = []): Build {
  return {
    headers,
    parts: new Map(placements.map((p) => [p.ref ?? "", p.holes.map((x) => ({ pin: x.pin_id, hole: x.hole }))])),
    wires: new Map(wires.map((w) => [w.id, { from: w.from, to: w.to }])),
  };
}
const NONE = { resistors: [], diodes: [] };

describe("enumerateFaults", () => {
  it("lists the six kinds on a two-wire stage, ranked then by id (10.1, 10.5)", () => {
    const wires = [wire("W01", "A.a20", "A.a25"), wire("W02", "A.c40", "A.L-41")];
    const placements = [
      part("R9", [["1", "A.e30"], ["2", "A.e34"]]),
      part("SW9", [["A", "A.e50"], ["A", "A.f50"], ["B", "A.e52"], ["B", "A.f52"]]),
    ];
    const stage: StageDraft = { id: "S1", kind: "module", parent: null, leadRef: "R9", refs: ["R9", "SW9"], wires: ["W01", "W02"] };
    const faults = enumerateFaults(stage, placements, wires, grid, { build: buildOf(placements, wires), elements: NONE });
    expect(faults.map((f) => f.id)).toEqual([
      "missing:W01",
      "missing:W02",
      "off:W01.from>A.a19",
      "off:W01.from>A.a21",
      "off:W01.to>A.a24",
      "off:W01.to>A.a26",
      "off:W02.from>A.c39",
      "off:W02.from>A.c41",
      "off:W02.to>A.L-40",
      "off:W02.to>A.L-42",
      "gap:W01.from>A.j20",
      "gap:W01.to>A.j25",
      "gap:W02.from>A.h40",
      "swap:W01.from~W02.from",
      "swap:W01.from~W02.to",
      "swap:W01.to~W02.from",
      "swap:W01.to~W02.to",
      "rotate:R9",
      "rotate:SW9",
    ]);
    const rotSw = faults.find((f) => f.id === "rotate:SW9")!;
    expect(rotSw.change.type === "rotate" && rotSw.change.legs.map((l) => `${l.pin}@${holeId(l.hole)}`)).toEqual(["A@A.f52", "A@A.e52", "B@A.f50", "B@A.e50"]);
    const off = faults.find((f) => f.id === "off:W01.to>A.a26")!;
    expect(off).toMatchObject({ klass: "one-column-off", suspect: { wire: "W01" }, should_be: h("A.a25"), moved_to: h("A.a26"), needs: ["W01"] });
  });

  it("skips a move that would leave the breadboard (10.2)", () => {
    const wires = [wire("W01", "A.b1", "A.b63")];
    const stage: StageDraft = { id: "S1", kind: "module", parent: null, leadRef: null, refs: [], wires: ["W01"] };
    const ids = enumerateFaults(stage, [], wires, grid, { build: buildOf([], wires), elements: NONE }).map((f) => f.id);
    expect(ids).toEqual(["missing:W01", "off:W01.from>A.b2", "off:W01.to>A.b62", "gap:W01.from>A.i1", "gap:W01.to>A.i63"]);
  });

  it("exchanges the 3V3 and VIN feeders in S0 as a wrong-rail fault, in place of the same swapped-wires fault", () => {
    const wires = [wire("W01", "B.b15", "B.R+20"), wire("W02", "A.i15", "A.L+20")];
    const headers = [
      { node: "rail:3V3", strip: "strip:B:15:t" },
      { node: "rail:5V", strip: "strip:A:15:b" },
    ];
    const stage: StageDraft = { id: "S0", kind: "power", parent: null, leadRef: null, refs: [], wires: ["W01", "W02"] };
    const faults = enumerateFaults(stage, [], wires, grid, { build: buildOf([], wires, headers), elements: NONE });
    const swap = faults.find((f) => f.id === "feeder-swap:W01~W02");
    expect(swap).toMatchObject({ klass: "wrong-rail", should_be: h("B.b15"), moved_to: h("A.i15") });
    expect(faults.some((f) => f.id === "swap:W01.from~W02.from")).toBe(false);
    expect(faults.some((f) => f.id === "swap:W01.to~W02.to")).toBe(true);
  });

  it("changes a copy of the build, never the build (10.3)", () => {
    const wires = [wire("W01", "A.a20", "A.a25"), wire("W02", "A.c40", "A.L-41")];
    const placements = [part("R9", [["1", "A.e30"], ["2", "A.e34"]])];
    const build = buildOf(placements, wires);
    const before = JSON.stringify({ p: [...build.parts], w: [...build.wires] });
    const stage: StageDraft = { id: "S1", kind: "module", parent: null, leadRef: "R9", refs: ["R9"], wires: ["W01", "W02"] };
    for (const f of enumerateFaults(stage, placements, wires, grid, { build, elements: NONE })) {
      const changed = applyFault(build, f.change);
      expect(changed).not.toBe(build);
    }
    expect(JSON.stringify({ p: [...build.parts], w: [...build.wires] })).toBe(before);
  });
});
