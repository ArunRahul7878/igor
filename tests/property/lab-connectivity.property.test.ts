import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { allHoleIds, gridOf, joined, measureBench as measure, stripOfHole } from "../../src/lab";
import type { Bench } from "../../src/lab";
import { fcParams } from "./helpers/fc-config";
import { loadRealLibrary } from "./helpers/real-library";

// Virtual Bench connectivity (stand-in for the spec 5 solver): the joins form
// an equivalence relation, strips always join, untouched strips never do.

const real = loadRealLibrary();
const ctx = { library: real.library };
const grid = gridOf(real.boards[0]);
const HOLES = allHoleIds(grid);
const stripOf = (id: string): string => stripOfHole(grid, id);
const arbHole = fc.constantFrom(...HOLES);

const arbBench: fc.Arbitrary<Bench> = fc.record({
  wires: fc.array(fc.tuple(arbHole, arbHole), { maxLength: 10 }),
  resistors: fc.array(fc.tuple(arbHole, arbHole), { maxLength: 3 }),
  buttons: fc.array(fc.tuple(arbHole, arbHole, arbHole, arbHole), { maxLength: 2 }),
}).map(({ wires, resistors, buttons }) => ({
  grid,
  pins: [],
  wires: wires.map(([from, to], i) => ({ id: `W${i + 1}`, from, to })),
  parts: [
    ...resistors.map(([a, b], i) => ({ ref: `R${i + 1}`, part: "resistor", value: "1k", legs: [{ pin: "1", hole: a }, { pin: "2", hole: b }] })),
    ...buttons.map(([a1, a2, b1, b2], i) => ({
      ref: `SW${i + 1}`,
      part: "push-button",
      legs: [{ pin: "A", hole: a1 }, { pin: "A", hole: a2 }, { pin: "B", hole: b1 }, { pin: "B", hole: b2 }],
    })),
  ],
}));

/** Naive oracle: strips joined by wires and same-pin legs, by repeated merging. */
function oracleJoined(bench: Bench, a: string, b: string): boolean {
  const edges: [string, string][] = [
    ...bench.wires.map((w): [string, string] => [stripOf(w.from), stripOf(w.to)]),
    ...bench.parts.flatMap((p) =>
      p.legs.flatMap((l, i) => p.legs.slice(i + 1).filter((m) => m.pin === l.pin).map((m): [string, string] => [stripOf(l.hole), stripOf(m.hole)])),
    ),
  ];
  const reach = new Set([stripOf(a)]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const [x, y] of edges) {
      if (reach.has(x) && !reach.has(y)) { reach.add(y); grew = true; }
      if (reach.has(y) && !reach.has(x)) { reach.add(x); grew = true; }
    }
  }
  return reach.has(stripOf(b));
}

describe("virtual meter connectivity", () => {
  it("is symmetric, and the meter reads the same kind both ways", () => {
    fc.assert(
      fc.property(arbBench, arbHole, arbHole, (bench, a, b) => {
        expect(joined(bench, a, b, ctx)).toBe(joined(bench, b, a, ctx));
        expect(measure(bench, a, b, ctx).kind).toBe(measure(bench, b, a, ctx).kind);
      }),
      fcParams(),
    );
  });

  it("is transitive", () => {
    fc.assert(
      fc.property(arbBench, arbHole, arbHole, arbHole, (bench, a, b, c) => {
        if (joined(bench, a, b, ctx) && joined(bench, b, c, ctx)) expect(joined(bench, a, c, ctx)).toBe(true);
      }),
      fcParams(),
    );
  });

  it("agrees with a naive reachability oracle (resistors and released buttons do not join)", () => {
    fc.assert(
      fc.property(arbBench, arbHole, arbHole, (bench, a, b) => {
        expect(joined(bench, a, b, ctx)).toBe(oracleJoined(bench, a, b));
      }),
      fcParams(),
    );
  });

  it("always joins two holes of one strip", () => {
    fc.assert(
      fc.property(arbBench, arbHole, (bench, a) => {
        const same = HOLES.filter((h) => stripOf(h) === stripOf(a));
        for (const b of same) expect(joined(bench, a, b, ctx)).toBe(true);
      }),
      fcParams(),
    );
  });

  it("never joins holes of two different strips that nothing touches", () => {
    fc.assert(
      fc.property(arbBench, arbHole, arbHole, (bench, a, b) => {
        const touched = new Set([
          ...bench.wires.flatMap((w) => [stripOf(w.from), stripOf(w.to)]),
          ...bench.parts.flatMap((p) => p.legs.map((l) => stripOf(l.hole))),
        ]);
        fc.pre(stripOf(a) !== stripOf(b) && !touched.has(stripOf(a)) && !touched.has(stripOf(b)));
        expect(joined(bench, a, b, ctx)).toBe(false);
        expect(measure(bench, a, b, ctx).kind).toBe("open");
      }),
      fcParams(),
    );
  });
});
