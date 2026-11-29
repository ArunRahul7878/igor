/**
 * Breadboard geometry: where each hole is drawn. Pure: no React, no DOM, no I/O.
 *
 * The topology (which holes exist, which holes one strip joins, the rails) is
 * the planner's breadboard model (`src/planner`, read from the board profile by
 * `gridOf`); this file only places it on the drawing. Terms are the design's:
 * `column` is the printed number, `row` the printed letter.
 *
 * Drawn upright: column 1 at the top, columns running down the screen. Two
 * breadboards sit side by side, touching: `A` on the left, `B` on the right.
 * Coordinates are in drawing units. One hole pitch (2.54 mm) is `PITCH` units.
 *
 * Cross-section of one breadboard, left to right, in pitches from its left edge:
 *
 *   edge 0 | L- 2  L+ 3 | 4 column numbers | a 5 b 6 c 7 d 8 e 9 | gap | f 12 g 13 h 14 i 15 j 16 |
 *   17 column numbers | R+ 18  R- 19 | edge 21
 *
 * The rails beside row a (side t) are drawn left of the terminal field, those
 * beside row j (side b) right of it, each in the order the grid lists them from
 * the terminal field outward (`acrossPositions`); `drawingMatchesGrid` checks a
 * grid against this drawing.
 *
 * Hole ids: `A.c20` (breadboard A, row c, column 20), `B.R-18` (rail R- beside
 * column 18). Strip keys: `A:20:t`, `A:20:b`, `B:R-`.
 */

import {
  BREADBOARD_IDS,
  ROWS,
  acrossPositions,
  allHoles,
  holeId,
  holeOf,
  isRailHole,
  parseHoleId,
  stripOfId,
} from "../../planner";
import type { BreadboardGrid, BreadboardId, Hole, RowLetter } from "../../planner";

export { BREADBOARD_IDS, ROWS, holeOf, stripOfId };
export type { BreadboardGrid, BreadboardId, Hole, RowLetter };

export const PITCH = 10;

/** Breadboard width in pitches. Two touching breadboards: B starts 21 pitches right of A. */
export const BOARD_WIDTH_PITCHES = 21;
/** Space above column 1 and below the last column, in pitches (row letters and rail marks live here). */
export const BOARD_END_PITCHES = 2.5;

/** Drawing positions across a breadboard, in pitches from its left edge, left to right. */
const ACROSS_X: readonly number[] = [2, 3, 5, 6, 7, 8, 9, 12, 13, 14, 15, 16, 18, 19];
/** The order of positions the drawing above was made for: outer side-t rail ... a..j ... outer side-b rail. */
const DRAWN_ACROSS: readonly string[] = ["L-", "L+", ...ROWS, "R+", "R-"];
/** Where the column numbers are printed, in pitches from the board edge. */
export const COLUMN_NUMBER_X = [4, 17] as const;
/** Centre of the gap between rows e and f, in pitches from the board edge. */
export const CHANNEL_X = 10.5;

export interface Point {
  x: number;
  y: number;
}

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * True when the drawing's rail order is the grid's: the drawing puts each side's
 * rails in the order `acrossPositions(grid)` gives. A board profile whose rails
 * run in another order cannot be drawn by this file until it is extended.
 */
export function drawingMatchesGrid(grid: BreadboardGrid): boolean {
  const across = acrossPositions(grid);
  return across.length === DRAWN_ACROSS.length && across.every((p, i) => p === DRAWN_ACROSS[i]);
}

export function boardOriginX(breadboard: BreadboardId): number {
  return BREADBOARD_IDS.indexOf(breadboard) * BOARD_WIDTH_PITCHES * PITCH;
}

/** Drawing y of a column (columns run down the screen). */
export function columnY(column: number): number {
  return (BOARD_END_PITCHES + column - 1) * PITCH;
}

function acrossX(breadboard: BreadboardId, position: string): number {
  const i = DRAWN_ACROSS.indexOf(position);
  if (i < 0) throw new Error(`The drawing has no position ${position}`);
  return boardOriginX(breadboard) + ACROSS_X[i] * PITCH;
}

/** Drawing x of a row letter. */
export function rowX(breadboard: BreadboardId, row: RowLetter): number {
  return acrossX(breadboard, row);
}

/** Drawing x of a rail. */
export function railX(breadboard: BreadboardId, rail: string): number {
  return acrossX(breadboard, rail);
}

export function boardBox(grid: BreadboardGrid, breadboard: BreadboardId): Box {
  return {
    x: boardOriginX(breadboard),
    y: 0,
    w: BOARD_WIDTH_PITCHES * PITCH,
    h: (grid.columns - 1 + 2 * BOARD_END_PITCHES) * PITCH,
  };
}

/** The whole drawing: every breadboard. */
export function sceneBox(grid: BreadboardGrid): Box {
  const a = boardBox(grid, grid.breadboards[0]);
  return { x: 0, y: 0, w: grid.breadboards.length * a.w, h: a.h };
}

function mustParse(id: string): Hole {
  const h = parseHoleId(id);
  if (h === null) throw new Error(`Not a breadboard hole: ${id}`);
  return h;
}

/** Drawing position of a hole id (by its form; use `holeOf` to check it exists on a grid). */
export function holeXY(id: string): Point {
  const h = mustParse(id);
  const x = isRailHole(h) ? railX(h.breadboard, h.rail) : rowX(h.breadboard, h.row);
  return { x, y: columnY(isRailHole(h) ? h.index : h.column) };
}

const BOARD_WORD: Record<BreadboardId, string> = { A: "left breadboard", B: "right breadboard" };
const POLARITY_WORD: Record<string, string> = { "+": "+ rail (red line)", "-": "− rail (blue line)" };

/** Short label printed on the drawing, for example `c20` or `− rail`. */
export function holeShortLabel(id: string): string {
  const h = mustParse(id);
  if (!isRailHole(h)) return `${h.row}${h.column}`;
  return `${h.rail.endsWith("+") ? "+" : "−"} rail`;
}

/**
 * Plain words for a hole, for example `right breadboard, row 20, column c`.
 * The on-screen words still use the preview's older terms (row = number,
 * column = letter) so the live page does not change; planner-3 switches them
 * to the design's terms when the planner's words replace the fixture's.
 */
export function holeWords(id: string): string {
  const h = mustParse(id);
  if (!isRailHole(h)) return `${BOARD_WORD[h.breadboard]}, row ${h.column}, column ${h.row}`;
  const side = h.rail.startsWith("L") ? "left" : "right";
  return `${BOARD_WORD[h.breadboard]}, ${side} ${POLARITY_WORD[h.rail.slice(1)] ?? h.rail}, beside row ${h.index}`;
}

/** Smallest box holding all points, grown by `pad` on every side; `whenEmpty` when there are none. */
export function boundsOf(points: readonly Point[], pad: number, whenEmpty: Box): Box {
  if (points.length === 0) return whenEmpty;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of points) {
    x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y);
    x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y);
  }
  return { x: x0 - pad, y: y0 - pad, w: x1 - x0 + 2 * pad, h: y1 - y0 + 2 * pad };
}

/**
 * Camera frame: `focus` grown to at least `minW` x `minH`, reshaped to `aspect`
 * (width / height), and kept inside the scene where it fits.
 */
export function cameraFrame(grid: BreadboardGrid, focus: Box, aspect: number, minW: number, minH: number): Box {
  let w = Math.max(focus.w, minW);
  let h = Math.max(focus.h, minH);
  if (w / h > aspect) h = w / aspect;
  else w = h * aspect;
  const cx = focus.x + focus.w / 2;
  const cy = focus.y + focus.h / 2;
  const scene = sceneBox(grid);
  let x = cx - w / 2;
  let y = cy - h / 2;
  if (w <= scene.w) x = Math.min(Math.max(x, scene.x), scene.x + scene.w - w);
  else x = scene.x + (scene.w - w) / 2;
  if (h <= scene.h) y = Math.min(Math.max(y, scene.y), scene.y + scene.h - h);
  else y = scene.y + (scene.h - h) / 2;
  return { x, y, w, h };
}

/** The hole nearest a drawing point, or null when none is within `reach` units. */
export function nearestHole(grid: BreadboardGrid, p: Point, reach = 0.6 * PITCH): string | null {
  let best: string | null = null;
  let bestD = reach;
  for (const hole of allHoles(grid)) {
    const id = holeId(hole);
    const q = holeXY(id);
    const d = Math.hypot(q.x - p.x, q.y - p.y);
    if (d <= bestD) {
      best = id;
      bestD = d;
    }
  }
  return best;
}
