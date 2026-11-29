import { describe, expect, it } from "vitest";
import { loadRealLibrary } from "../../tests/property/helpers/real-library";
import { gridOf, neighbourHoles } from "./breadboard";
import type { Bench } from "./connectivity";
import { applyFault, enumerateFaults, faultMatters } from "./faults";

const real = loadRealLibrary();
const grid = gridOf(real.boards[0]);
const bench: Bench = { grid,
  pins: [{ id: "left.D26", label: "D26", hole: "A.j13" }, { id: "left.GND", label: "GND", hole: "A.j18" }],
  wires: [{ id: "W1", from: "A.a15", to: "A.L-15" }, { id: "W2", from: "A.f18", to: "A.L-18" }],
  parts: [
    { ref: "R1", part: "resistor", value: "220R", legs: [{ pin: "1", hole: "A.f13" }, { pin: "2", hole: "A.e13" }] },
    { ref: "LED1", part: "led-5mm", legs: [{ pin: "A", hole: "A.c13" }, { pin: "K", hole: "A.c15" }] },
  ],
};

describe("single-fault model", () => {
  it("finds column and row neighbours, e and f across the channel, rails beside row a", () => {
    expect(neighbourHoles(grid, "A.e13").map((n) => n.hole)).toEqual(["A.e12", "A.e14", "A.d13", "A.f13"]);
    expect(neighbourHoles(grid, "A.a15").map((n) => n.hole)).toEqual(["A.a14", "A.a16", "A.L+15", "A.b15"]);
    expect(neighbourHoles(grid, "A.L-14")).toEqual([]);
  });

  it("reverses only polarised parts, never moves into an occupied hole, never mutates", () => {
    const before = JSON.stringify(bench);
    const faults = enumerateFaults(bench, real.library);
    expect(faults.filter((f) => f.kind === "part-reversed").map((f) => (f.kind === "part-reversed" ? f.ref : ""))).toEqual(["LED1"]);
    const used = new Set(["A.j13", "A.j18", "A.f18", "A.L-18", "A.a15", "A.L-15", "A.f13", "A.e13", "A.c13", "A.c15"]);
    for (const f of faults) {
      if (f.kind === "wire-end-moved" || f.kind === "leg-moved") expect(used.has(f.to), f.id).toBe(false);
      applyFault(bench, f);
    }
    expect(JSON.stringify(bench)).toBe(before);
  });

  it("calls a move along the same strip harmless and a move to another strip harmful", () => {
    const faults = enumerateFaults(bench, real.library);
    const along = faults.find((f) => f.id === "wire:W1:from:A.b15")!;
    const off = faults.find((f) => f.id === "wire:W1:from:A.a16")!;
    expect(faultMatters(bench, along, real.library)).toBe(false);
    expect(faultMatters(bench, off, real.library)).toBe(true);
    expect(faultMatters(bench, faults.find((f) => f.id === "part:LED1:reversed")!, real.library)).toBe(true);
  });
});
