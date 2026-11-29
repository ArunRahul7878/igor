/**
 * Circuit model tests (spec 5, virtual-lab, task 3.5).
 * Feature: virtual-lab, Property 8: Determinism and no mutation of circuit and solver
 * **Validates: Requirements 2.1, 2.3, 2.5, 2.7, 2.8, 2.9, 3.3, 4.6**
 */
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { fcParams } from "../../tests/property/helpers/fc-config";
import { loadRealLibrary } from "../../tests/property/helpers/real-library";
import type { IGORBoardProfile } from "../parts";
import { allHoleIds, gridOf } from "./breadboard";
import { boardNode, circuitFromBench, partNode } from "./circuit";
import type { Bench } from "./connectivity";
import { solveDC } from "./solve";

const real = loadRealLibrary();
const profile = real.boards.find((b) => b.id === "esp32-devkit-v1-30pin") as IGORBoardProfile;
const grid = gridOf(profile);
const holes = allHoleIds(grid);
const headerPins = profile.headers.flatMap((h) => h.pins.map((label) => ({ id: `${h.id}.${label}`, label })));

function deepFreeze<T>(x: T): T {
  if (x !== null && typeof x === "object" && !Object.isFrozen(x)) {
    Object.freeze(x);
    for (const v of Object.values(x as object)) deepFreeze(v);
  }
  return x;
}

const PART_KINDS = [
  { part: "resistor", pins: ["1", "2"], value: "220R" },
  { part: "resistor", pins: ["1", "2"], value: "10k" },
  { part: "led-5mm", pins: ["A", "K"] },
  { part: "push-button", pins: ["A", "A", "B", "B"] },
  { part: "bme280", pins: null },
] as const;

/** Random benches: board pins in random holes, a few parts and wires. Holes may repeat (a shared strip). */
const arbBench: fc.Arbitrary<Bench> = fc
  .record({
    board: fc.boolean(),
    pinHoles: fc.array(fc.constantFrom(...holes), { minLength: headerPins.length, maxLength: headerPins.length }),
    parts: fc.array(fc.tuple(fc.constantFrom(...PART_KINDS), fc.array(fc.constantFrom(...holes), { minLength: 8, maxLength: 8 })), { maxLength: 5 }),
    wires: fc.array(fc.tuple(fc.constantFrom(...holes), fc.constantFrom(...holes)), { maxLength: 6 }),
  })
  .map(({ board, pinHoles, parts, wires }) => ({
    grid,
    pins: board ? headerPins.map((p, i) => ({ id: p.id, label: p.label, hole: pinHoles[i] })) : [],
    parts: parts.map(([k, legHoles], i) => {
      const card = real.library.partCards.get(k.part)!.card;
      const pins = k.pins ?? card.pins.map((p) => p.id);
      return {
        ref: `P${i}`,
        part: k.part,
        ...("value" in k ? { value: k.value } : {}),
        legs: pins.map((pin, j) => ({ pin, hole: legHoles[j % legHoles.length] })),
      };
    }),
    wires: wires.map(([from, to], i) => ({ id: `W${String(i).padStart(2, "0")}`, from, to })),
  }));

describe("Property 8: circuitFromBench and solveDC are deterministic and never mutate their inputs", () => {
  it("equal inputs give deep-equal circuits and solutions; frozen inputs stay equal to a clone", { timeout: 60000 }, () => {
    const frozenProfile = deepFreeze(structuredClone(profile));
    for (const { card } of real.library.partCards.values()) deepFreeze(card);
    fc.assert(
      fc.property(arbBench, fc.boolean(), fc.boolean(), (bench, held, powered) => {
        const before = structuredClone(bench);
        deepFreeze(bench);
        const opts = { held: new Set(held ? bench.parts.map((p) => p.ref) : []), powered };
        const a = circuitFromBench(bench, real.library, frozenProfile, opts);
        const b = circuitFromBench(structuredClone(before), real.library, frozenProfile, opts);
        expect(a).toEqual(b);
        expect(bench).toEqual(before);
        if (a.ok) {
          expect(solveDC(a.circuit)).toEqual(b.ok ? solveDC(b.circuit) : null);
          // Nodes are sorted and unique.
          expect([...a.circuit.nodes].sort()).toEqual(a.circuit.nodes);
          expect(new Set(a.circuit.nodes).size).toBe(a.circuit.nodes.length);
        }
      }),
      fcParams(),
    );
  });
});

describe("circuitFromBench", () => {
  const bench: Bench = {
    grid,
    pins: [
      { id: "left.D26", label: "D26", hole: "A.j9" },
      { id: "left.GND", label: "GND", hole: "A.j14" },
      { id: "right.GND", label: "GND", hole: "B.a14" },
    ],
    parts: [
      { ref: "R1", part: "resistor", value: "220R", legs: [{ pin: "1", hole: "A.f9" }, { pin: "2", hole: "A.f20" }] },
      { ref: "LED1", part: "led-5mm", variant: "red", legs: [{ pin: "A", hole: "A.g20" }, { pin: "K", hole: "A.g21" }] },
    ],
    wires: [{ id: "W01", from: "A.h21", to: "A.h14" }],
  };

  it("takes the resistor value from the plan, its tolerance and the LED's forward voltage from the cards", () => {
    const r = circuitFromBench(bench, real.library, profile);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const res = r.circuit.elements.find((e) => e.kind === "resistor");
    const tol = (real.library.partCards.get("resistor")!.card.interface as { tolerance_pct: number }).tolerance_pct;
    expect(res).toMatchObject({ ref: "R1", ohms: 220, tolerance_pct: tol, a: partNode("R1", "1"), b: partNode("R1", "2") });
    const vf = (real.library.partCards.get("led-5mm")!.card.interface as { forward_voltage_v: unknown }).forward_voltage_v;
    expect(r.circuit.elements.find((e) => e.kind === "diode")).toMatchObject({ ref: "LED1", vf_v: vf, led: true });
    expect(r.circuit.reference).toBe(boardNode("left.GND"));
    expect(r.circuit.board).toMatchObject({ internal_paths: "drafted" });
    // The two GND pins are one net by the profile's draft; nothing else is joined inside the board.
    expect(r.circuit.elements.filter((e) => e.kind === "wire" && e.id.startsWith("internal:"))).toHaveLength(1);
    expect(r.circuit.missing).toEqual([]);
    // Unpowered: no sources.
    expect(r.circuit.elements.some((e) => e.kind === "vsource")).toBe(false);
  });

  it("with USB plugged in, the rails are sources with the profile's values", () => {
    const withRail: Bench = { ...bench, pins: [...bench.pins, { id: "right.3V3", label: "3V3", hole: "B.a15" }] };
    const r = circuitFromBench(withRail, real.library, profile, { powered: true });
    if (!r.ok) throw new Error(r.reasons.join(" "));
    const rail = profile.power.rails.find((x) => x.pin === "3V3")!;
    expect(r.circuit.elements.find((e) => e.kind === "vsource")).toMatchObject({
      plus: boardNode("right.3V3"),
      minus: boardNode("left.GND"),
      v: { min: rail.min_v, typ: rail.typ_v, max: rail.max_v },
    });
  });

  it("reports a null internal_paths and a resistor with no value as missing, never defaulted", () => {
    const noPaths = structuredClone(profile);
    noPaths.power.internal_paths = null;
    const r = circuitFromBench({ ...bench, parts: [{ ...bench.parts[0], value: undefined }, bench.parts[1]] }, real.library, noPaths);
    if (!r.ok) throw new Error(r.reasons.join(" "));
    expect(r.circuit.missing).toEqual([
      { where: "part:R1", field: "value" },
      { where: `board:${profile.id}`, field: "power.internal_paths" },
    ]);
    expect(r.circuit.board?.internal_paths).toBe("missing");
    expect(r.circuit.elements.find((e) => e.kind === "resistor")).toMatchObject({ ohms: null });
  });

  it("returns reasons, never throws, for a hole off the grid or an unknown card", () => {
    const bad = circuitFromBench({ ...bench, wires: [{ id: "W01", from: "A.z99", to: "A.h14" }] }, real.library, profile);
    expect(bad.ok).toBe(false);
    const unknown = circuitFromBench({ ...bench, parts: [{ ref: "X1", part: "no-such-card", legs: [] }] }, real.library, profile);
    expect(unknown).toMatchObject({ ok: false });
  });

  it("a part with no lab model becomes unknown paths between its pins", () => {
    const r = circuitFromBench({ ...bench, parts: [{ ref: "U1", part: "bme280", legs: [] }] }, real.library, profile);
    if (!r.ok) throw new Error(r.reasons.join(" "));
    const card = real.library.partCards.get("bme280")!.card;
    const n = card.pins.length;
    expect(r.circuit.elements.filter((e) => e.kind === "unknown-path" && e.id.startsWith("U1:"))).toHaveLength((n * (n - 1)) / 2);
  });
});
