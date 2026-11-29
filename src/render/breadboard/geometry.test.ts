import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { fcParams } from "../../../tests/property/helpers/fc-config";
import { loadRealLibrary } from "../../../tests/property/helpers/real-library";
import { allHoles, gridOf, holeId } from "../../planner";
import {
  cameraFrame,
  drawingMatchesGrid,
  holeOf,
  holeXY,
  PITCH,
  rowX,
  sceneBox,
  stripOfId,
} from "./geometry";
import { resistorBands } from "./resistor-bands";

describe("breadboard geometry", () => {
  const grid = gridOf(loadRealLibrary().boards[0]);
  const holes = allHoles(grid).map((h) => ({ id: holeId(h), hole: h }));

  it("has 830 holes per board", () => {
    expect(holes.length).toBe(830 * grid.breadboards.length);
    expect(grid.railHoleColumns.length).toBe(50);
  });

  it("draws the grid's rails in the order the board profile gives them", () => {
    expect(drawingMatchesGrid(grid)).toBe(true);
    expect(drawingMatchesGrid({ ...grid, rails: grid.rails.map((r) => ({ ...r, order: 1 - r.order })) })).toBe(false);
  });

  it("gives every hole a unique id that parses back to itself", () => {
    const ids = holes.map((h) => h.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const h of holes) expect(holeOf(grid, h.id)).toEqual(h.hole);
  });

  it("puts every hole in exactly one strip, with the standard strip sizes", () => {
    const sizes = new Map<string, number>();
    for (const h of holes) sizes.set(stripOfId(grid, h.id), (sizes.get(stripOfId(grid, h.id)) ?? 0) + 1);
    // 63 columns x 2 halves x 2 boards terminal strips of 5, 4 rails x 2 boards of 50.
    expect([...sizes.values()].filter((n) => n === 5).length).toBe(63 * 2 * 2);
    expect([...sizes.values()].filter((n) => n === 50).length).toBe(4 * 2);
    expect(sizes.size).toBe(63 * 2 * 2 + 8);
  });

  it("gives every hole a distinct position", () => {
    const keys = holes.map((h) => {
      const p = holeXY(h.id);
      return `${p.x},${p.y}`;
    });
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("spaces row j of the left board and row a of the right board one DevKit header apart (10 pitches)", () => {
    expect(rowX("B", "a") - rowX("A", "j")).toBe(10 * PITCH);
  });

  it("rejects ids that are not holes", () => {
    for (const bad of ["A.k5", "A.a0", "A.a64", "C.a5", "A.R-8", "A.R-2", "B.Q+5", "B.e", ""]) {
      expect(holeOf(grid, bad)).toBeNull();
    }
  });

  it("keeps the camera frame at the asked aspect and around the focus", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 400 }),
        fc.integer({ min: 0, max: 640 }),
        fc.integer({ min: 1, max: 200 }),
        fc.integer({ min: 1, max: 300 }),
        (x, y, w, h) => {
          const f = cameraFrame(grid, { x, y, w, h }, 0.8, 100, 120);
          expect(f.w / f.h).toBeCloseTo(0.8, 6);
          expect(f.w).toBeGreaterThanOrEqual(Math.min(w, sceneBox(grid).w) - 1e-6);
        },
      ),
      fcParams(),
    );
  });
});

describe("resistor bands", () => {
  it("reads 220 ohm 5 % as red red brown gold", () => {
    expect(resistorBands(220, 5)).toEqual(["red", "red", "brown", "gold"]);
  });
  it("reads 10k 5 % as brown black orange gold and 4.7 ohm as yellow violet gold gold", () => {
    expect(resistorBands(10000, 5)).toEqual(["brown", "black", "orange", "gold"]);
    expect(resistorBands(4.7, 5)).toEqual(["yellow", "violet", "gold", "gold"]);
  });
  it("uses five bands for 1 % parts", () => {
    expect(resistorBands(220, 1)).toEqual(["red", "red", "black", "black", "brown"]);
  });
  it("refuses values the bands cannot hold", () => {
    expect(resistorBands(0, 5)).toBeNull();
    expect(resistorBands(2215, 5)).toBeNull();
    expect(resistorBands(220, 3)).toBeNull();
  });
});
