/**
 * Breadboard topology for the Virtual Lab. Pure: no React, no DOM, no I/O.
 *
 * The model itself (holes, strips, rails, the grid read from the board profile)
 * lives in `src/planner` (reconciliation 003c, section 2): the planner, the lab
 * and the drawing share one model and can never disagree. This file re-exports
 * it and adds the string-id helpers the lab works with.
 *
 * Terms are the design's: `column` is the printed number, `row` the printed
 * letter (a to j). Hole ids: `A.c20` (breadboard A, row c, column 20) and
 * `B.R-18` (rail R- beside column 18). Strip keys: `A:20:t`, `A:20:b`, `B:R-`.
 */
import { adjacentHoles, allHoles, holeId, holeOf, stripOfId } from "../planner";
import type { BreadboardGrid } from "../planner";

export {
  BREADBOARD_IDS,
  ROWS,
  ROWS_B,
  ROWS_T,
  acrossPositions,
  gridOf,
  holeId,
  holeOf,
  isHoleOf,
  isRailHole,
  mainHole,
  parseHoleId,
  railHole,
  stripOf,
  stripOfId,
} from "../planner";
export type { BreadboardGrid, BreadboardId, Half, Hole, RailSpec, RowLetter } from "../planner";

/** True when `id` is a hole of the grid. */
export function isHoleId(grid: BreadboardGrid, id: string): boolean {
  return holeOf(grid, id) !== null;
}

/** Every hole id of every breadboard, in the model's fixed order. */
export function allHoleIds(grid: BreadboardGrid): string[] {
  return allHoles(grid).map(holeId);
}

/** Strip key of a hole id (throws when the id is not a hole of the grid). */
export function stripOfHole(grid: BreadboardGrid, id: string): string {
  return stripOfId(grid, id);
}

/** Drawing words for the four directions, as the bench shows them (columns run down the screen). */
export type Direction = "up" | "down" | "left" | "right";
const DIRECTION = { "prev-column": "up", "next-column": "down", "prev-row": "left", "next-row": "right" } as const;

/**
 * The real holes one column or one row position away from `id`, in a fixed
 * order: previous column (up), next column (down), previous row position (left),
 * next row position (right). Empty when `id` is not a hole.
 */
export function neighbourHoles(grid: BreadboardGrid, id: string): { direction: Direction; hole: string }[] {
  const h = holeOf(grid, id);
  if (h === null) return [];
  return adjacentHoles(h, grid).map((n) => ({ direction: DIRECTION[n.direction], hole: holeId(n.hole) }));
}
