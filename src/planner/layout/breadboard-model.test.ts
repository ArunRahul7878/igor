/**
 * Spec planner task 3.1. Validates: Requirements 3.4, 3.5 (and reconciliation 003c, section 2).
 */
import { describe, expect, it } from "vitest";
import { loadRealLibrary } from "../../../tests/property/helpers/real-library";
import type { IGORBoardProfile } from "../../parts";
import {
  BoardGridUnknownError,
  acrossGap,
  adjacentHoles,
  allHoles,
  coveredRails,
  gridOf,
  holeId,
  holeOf,
  holesOfStrip,
  isHoleOf,
  mainHole,
  neighbourColumns,
  parseHoleId,
  railHole,
  stripOf,
  usableRails,
} from "./breadboard-model";

const board = [...loadRealLibrary().library.boardProfiles.values()][0].board;
const grid = gridOf(board);

function withBreadboard(patch: Partial<IGORBoardProfile["physical"]["breadboard"]>): IGORBoardProfile {
  return { ...board, physical: { ...board.physical, breadboard: { ...board.physical.breadboard, ...patch } } };
}

describe("gridOf", () => {
  it("reads every fact from the board profile", () => {
    expect(grid.breadboards).toEqual(["A", "B"]);
    expect(grid.columns).toBe(board.physical.breadboard.grid?.columns_per_breadboard);
    expect(grid.headerFirstColumn).toBe(board.physical.breadboard.grid?.header_first_column);
    expect(grid.rails.map((r) => r.name)).toEqual(["L+", "L-", "R+", "R-"]);
    expect(grid.railHoleColumns).toHaveLength(50);
    expect(grid.mount).toEqual([
      { header: "left", breadboard: "A", row: "j", half: "b" },
      { header: "right", breadboard: "B", row: "a", half: "t" },
    ]);
    expect(grid.origin).toBe("ai-draft");
  });

  it("refuses to assume a grid or a mount (BOARD_GRID_UNKNOWN upstream)", () => {
    expect(() => gridOf(withBreadboard({ grid: null }))).toThrow(BoardGridUnknownError);
    expect(() => gridOf(withBreadboard({ grid: undefined }))).toThrow(/physical\.breadboard\.grid/);
    expect(() => gridOf(withBreadboard({ mount: null }))).toThrow(/physical\.breadboard\.mount/);
    expect(() => gridOf(withBreadboard({ breadboards_needed: 3 }))).toThrow(BoardGridUnknownError);
  });
});

describe("holes and strips", () => {
  it("names holes as printed and strips as the design says", () => {
    const h = mainHole("A", 20, "c");
    expect(h).toEqual({ breadboard: "A", column: 20, half: "t", row: "c" });
    expect(holeId(h)).toBe("A.c20");
    expect(stripOf(h)).toBe("A:20:t");
    expect(stripOf(mainHole("B", 7, "g"))).toBe("B:7:b");
    expect(holeId(railHole("B", "R-", 18))).toBe("B.R-18");
    expect(stripOf(railHole("B", "R-", 18))).toBe("B:R-");
  });

  it("round-trips every hole id and gives 630 terminal and 200 rail holes per breadboard", () => {
    const holes = allHoles(grid);
    expect(holes).toHaveLength(2 * (63 * 10 + 4 * 50));
    for (const h of holes) expect(holeOf(grid, holeId(h))).toEqual(h);
    const sizes = new Map<string, number>();
    for (const h of holes) sizes.set(stripOf(h), (sizes.get(stripOf(h)) ?? 0) + 1);
    expect(sizes.get("A:1:t")).toBe(5);
    expect(sizes.get("A:L-")).toBe(50);
    expect(holesOfStrip(grid, "A:20:b").map(holeId)).toEqual(["A.f20", "A.g20", "A.h20", "A.i20", "A.j20"]);
  });

  it("rejects holes that do not exist", () => {
    for (const bad of ["A.k1", "A.a0", "A.a64", "C.a1", "A.L-2", "A.L-8", "A.X+3", "A.a", ""]) {
      expect(holeOf(grid, bad), bad).toBeNull();
    }
    expect(parseHoleId("A.a64")).not.toBeNull();
    expect(isHoleOf(grid, { breadboard: "A", column: 3, half: "b", row: "a" })).toBe(false);
  });
});

describe("neighbours", () => {
  it("moves one column left and right, dropping holes off the board", () => {
    expect(neighbourColumns(mainHole("A", 20, "c"), grid).map(holeId)).toEqual(["A.c19", "A.c21"]);
    expect(neighbourColumns(mainHole("A", 1, "c"), grid).map(holeId)).toEqual(["A.c2"]);
    expect(neighbourColumns(railHole("A", "L-", 7), grid).map(holeId)).toEqual(["A.L-6"]);
  });

  it("mirrors a hole across the centre gap", () => {
    expect(holeId(acrossGap(mainHole("A", 13, "e")) ?? railHole("A", "x", 0))).toBe("A.f13");
    expect(holeId(acrossGap(mainHole("A", 13, "a")) ?? railHole("A", "x", 0))).toBe("A.j13");
    expect(acrossGap(railHole("A", "L-", 13))).toBeNull();
  });

  it("finds the holes one column or one row position away (the lab's fault model)", () => {
    const ids = (id: string) => adjacentHoles(holeOf(grid, id) ?? railHole("A", "x", 0), grid).map((n) => holeId(n.hole));
    expect(ids("A.e13")).toEqual(["A.e12", "A.e14", "A.d13", "A.f13"]);
    expect(ids("A.a15")).toEqual(["A.a14", "A.a16", "A.L+15", "A.b15"]);
    expect(ids("A.L-15")).toEqual(["A.L-16", "A.L+15"]);
  });

  it("leaves the rails under the board unused: A's side-b rails, B's side-t rails", () => {
    expect(coveredRails(grid, "A")).toEqual(["R+", "R-"]);
    expect(coveredRails(grid, "B")).toEqual(["L+", "L-"]);
    expect(usableRails(grid, "A").map((r) => r.name)).toEqual(["L+", "L-"]);
    expect(usableRails(grid, "B").map((r) => r.name)).toEqual(["R+", "R-"]);
  });
});
