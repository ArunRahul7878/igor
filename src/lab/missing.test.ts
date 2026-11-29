/**
 * Feature: virtual-lab, Property 9: Missing values never pass
 * **Validates: Requirements 2.7, 3.3, 11.6**
 *
 * Oracle: the set of null fields the generator injected, and a plain
 * reachability check written here, apart from the meter.
 */
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { fcParams } from "../../tests/property/helpers/fc-config";
import type { Circuit, Element, MeterMode } from "./circuit";
import { measure, meetsReading } from "./meter";
import type { GateExpect } from "./meter";

const NODES = ["n0", "n1", "n2", "n3", "n4", "n5", "b0"];
const VF = { min: 1.6, typ: 1.9, max: 2.3 };

interface Gen {
  kind: "resistor" | "diode";
  a: number;
  b: number;
  ohms: number | null;
  tol: number | null;
  vf: typeof VF | null;
}

const arbElement: fc.Arbitrary<Gen> = fc.record({
  kind: fc.constantFrom("resistor" as const, "diode" as const),
  a: fc.integer({ min: 0, max: NODES.length - 1 }),
  b: fc.integer({ min: 0, max: NODES.length - 1 }),
  ohms: fc.option(fc.constantFrom(100, 220, 1000, 10000), { nil: null, freq: 4 }),
  tol: fc.option(fc.constantFrom(1, 5), { nil: null, freq: 4 }),
  vf: fc.option(fc.constant(VF), { nil: null, freq: 4 }),
});

function build(gens: Gen[], boardMissing: boolean): Circuit {
  const elements: Element[] = gens.map((g, i) =>
    g.kind === "resistor"
      ? { kind: "resistor", id: `R${i}`, ref: `R${i}`, a: NODES[g.a], b: NODES[g.b], ohms: g.ohms, tolerance_pct: g.tol }
      : { kind: "diode", id: `D${i}`, ref: `D${i}`, anode: NODES[g.a], cathode: NODES[g.b], vf_v: g.vf, led: true },
  );
  return {
    nodes: [...NODES].sort(),
    elements,
    missing: [],
    reference: "n0",
    board: { id: "test-board", pins: [{ pin: "left.X", node: "b0" }], internal_paths: boardMissing ? "missing" : "drafted" },
    powered: false,
  };
}

/** Nodes reachable from the probes over every element (test-local BFS). */
function reach(gens: Gen[], from: string[]): Set<string> {
  const seen = new Set(from);
  let grew = true;
  while (grew) {
    grew = false;
    for (const g of gens) {
      const a = NODES[g.a];
      const b = NODES[g.b];
      if (seen.has(a) !== seen.has(b)) {
        seen.add(a);
        seen.add(b);
        grew = true;
      }
    }
  }
  return seen;
}

function needsMissing(g: Gen, mode: MeterMode): boolean {
  if (g.kind === "resistor") return g.ohms === null || (mode !== "diode" && g.tol === null);
  return mode === "diode" && g.vf === null;
}

const EXPECTS: GateExpect[] = [{ state: "continuity" }, { state: "no-continuity" }, { state: "open" }, { min: 0, max: 1e12, unit: "ohm" }, { min: -10, max: 10, unit: "V" }];

describe("Property 9: missing values never pass", () => {
  it("a probe that reaches a null value, or a board pin with no internal paths, reads unknown and passes nothing", () => {
    fc.assert(
      fc.property(
        fc.array(arbElement, { maxLength: 8 }),
        fc.boolean(),
        fc.constantFrom(...NODES),
        fc.constantFrom(...NODES),
        fc.constantFrom<MeterMode>("continuity", "resistance", "diode"),
        (gens, boardMissing, red, black, mode) => {
          const reading = measure(build(gens, boardMissing), red, black, mode);
          expect(reading.simulated).toBe(true);
          const reached = reach(gens, [red, black]);
          const live = gens.filter((g) => reached.has(NODES[g.a]));
          const blocked = live.some((g) => needsMissing(g, mode)) || (boardMissing && reached.has("b0"));
          if (blocked) {
            expect(reading.kind).toBe("unknown");
            for (const e of EXPECTS) expect(meetsReading(reading, e)).toBe(false);
          } else {
            // Out-of-reach nulls change nothing: the reading equals the one with those elements deleted.
            const kept = gens.filter((g) => reached.has(NODES[g.a]));
            expect(measure(build(kept, boardMissing), red, black, mode)).toEqual(reading);
          }
        },
      ),
      fcParams(),
    );
  });
});
