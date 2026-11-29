/**
 * Breadboard geometry. Pure: no React, no DOM, no I/O.
 *
 * Model of a standard 830-point solderless breadboard, drawn upright (row 1 at
 * the top, rows running down the screen). Two boards sit side by side, touching:
 * board `A` on the left, board `B` on the right.
 *
 * Coordinates are in drawing units. One hole pitch (2.54 mm) is `PITCH` units.
 *
 * Board cross-section, left to right, in pitches from the board's left edge:
 *
 *   edge 0 | L- 2  L+ 3 | 4 row numbers | a 5 b 6 c 7 d 8 e 9 | channel | f 12 g 13 h 14 i 15 j 16 |
 *   17 row numbers | R+ 18  R- 19 | edge 21
 *
 * So column j of board A and column a of board B are exactly 10 pitches (25.4 mm)
 * apart when the boards touch, which is the DevKit's header spacing.
 *
 * Hole ids:
 *   terminal  `A.c20`  board A, column c, row 20
 *   rail      `B.R-18` board B, right-hand minus rail, the hole level with row 18
 *             (`L+`, `L-`, `R+`, `R-`)
 * Strip ids (holes joined by one metal clip):
 *   `A.20a-e`, `A.20f-j`, `B.R-` (a whole rail, assumed unbroken end to end).
 */

import {
  BOARDS,
  COLUMNS,
  LEFT_COLUMNS,
  RAIL_ROWS,
  RAILS,
  RIGHT_COLUMNS,
  ROWS,
  allHoles,
  isHole,
  parseHole,
  railId,
  stripOf,
  terminalId,
} from "../../lab/breadboard";
import type { BoardId, Column, Hole, RailId } from "../../lab/breadboard";

// Topology (holes, strips) lives in src/lab/breadboard.ts so the virtual meter
// and the drawing share one model. Re-exported here for the drawing code.
export { BOARDS, COLUMNS, LEFT_COLUMNS, RAIL_ROWS, RAILS, RIGHT_COLUMNS, ROWS, allHoles, isHole, parseHole, railId, stripOf, terminalId };
export type { BoardId, Column, Hole, RailId };

export const PITCH = 10;

/** Board width in pitches. Two touching boards: B starts 21 pitches right of A. */
export const BOARD_WIDTH_PITCHES = 21;
/** Space above row 1 and below row 63, in pitches (column letters and rail marks live here). */
export const BOARD_END_PITCHES = 2.5;

const COLUMN_X: Record<Column, number> = {
  a: 5, b: 6, c: 7, d: 8, e: 9,
  f: 12, g: 13, h: 14, i: 15, j: 16,
};
const RAIL_X: Record<RailId, number> = { "L-": 2, "L+": 3, "R+": 18, "R-": 19 };
/** Where the row numbers are printed, in pitches from the board edge. */
export const ROW_NUMBER_X = [4, 17] as const;
/** Centre of the channel between e and f, in pitches from the board edge. */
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

export function boardOriginX(board: BoardId): number {
  return (board === "A" ? 0 : BOARD_WIDTH_PITCHES) * PITCH;
}

export function rowY(row: number): number {
  return (BOARD_END_PITCHES + row - 1) * PITCH;
}

export function columnX(board: BoardId, column: Column): number {
  return boardOriginX(board) + COLUMN_X[column] * PITCH;
}

export function railX(board: BoardId, rail: RailId): number {
  return boardOriginX(board) + RAIL_X[rail] * PITCH;
}

export function boardBox(board: BoardId): Box {
  return {
    x: boardOriginX(board),
    y: 0,
    w: BOARD_WIDTH_PITCHES * PITCH,
    h: (ROWS - 1 + 2 * BOARD_END_PITCHES) * PITCH,
  };
}

/** The whole drawing: both boards. */
export function sceneBox(): Box {
  const a = boardBox("A");
  return { x: 0, y: 0, w: 2 * a.w, h: a.h };
}

function mustParse(id: string): Hole {
  const h = parseHole(id);
  if (h === null) throw new Error(`Not a breadboard hole: ${id}`);
  return h;
}

export function holeXY(id: string): Point {
  const h = mustParse(id);
  const x = h.kind === "terminal" ? columnX(h.board, h.column) : railX(h.board, h.rail);
  return { x, y: rowY(h.row) };
}

const BOARD_WORD: Record<BoardId, string> = { A: "left breadboard", B: "right breadboard" };
const RAIL_WORD: Record<RailId, string> = {
  "L-": "left − rail (blue line)",
  "L+": "left + rail (red line)",
  "R+": "right + rail (red line)",
  "R-": "right − rail (blue line)",
};

/** Short label printed on the drawing, for example `c20` or `−18`. */
export function holeShortLabel(id: string): string {
  const h = mustParse(id);
  if (h.kind === "terminal") return `${h.column}${h.row}`;
  return `${h.rail.endsWith("+") ? "+" : "−"} rail`;
}

/** Plain words for a hole, for example `right breadboard, row 20, column c`. */
export function holeWords(id: string): string {
  const h = mustParse(id);
  if (h.kind === "terminal") return `${BOARD_WORD[h.board]}, row ${h.row}, column ${h.column}`;
  return `${BOARD_WORD[h.board]}, ${RAIL_WORD[h.rail]}, beside row ${h.row}`;
}

/** Smallest box holding all points, grown by `pad` on every side. */
export function boundsOf(points: readonly Point[], pad: number): Box {
  if (points.length === 0) return sceneBox();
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
export function cameraFrame(focus: Box, aspect: number, minW: number, minH: number): Box {
  let w = Math.max(focus.w, minW);
  let h = Math.max(focus.h, minH);
  if (w / h > aspect) h = w / aspect;
  else w = h * aspect;
  const cx = focus.x + focus.w / 2;
  const cy = focus.y + focus.h / 2;
  const scene = sceneBox();
  let x = cx - w / 2;
  let y = cy - h / 2;
  if (w <= scene.w) x = Math.min(Math.max(x, scene.x), scene.x + scene.w - w);
  else x = scene.x + (scene.w - w) / 2;
  if (h <= scene.h) y = Math.min(Math.max(y, scene.y), scene.y + scene.h - h);
  else y = scene.y + (scene.h - h) / 2;
  return { x, y, w, h };
}

/** The hole nearest a drawing point, or null when none is within `reach` units. */
export function nearestHole(p: Point, reach = 0.6 * PITCH): string | null {
  let best: string | null = null;
  let bestD = reach;
  for (const h of allHoles()) {
    const q = holeXY(h.id);
    const d = Math.hypot(q.x - p.x, q.y - p.y);
    if (d <= bestD) {
      best = h.id;
      bestD = d;
    }
  }
  return best;
}
