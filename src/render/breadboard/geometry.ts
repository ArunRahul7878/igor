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

export const PITCH = 10;
export const ROWS = 63;
export const LEFT_COLUMNS = ["a", "b", "c", "d", "e"] as const;
export const RIGHT_COLUMNS = ["f", "g", "h", "i", "j"] as const;
export const COLUMNS = [...LEFT_COLUMNS, ...RIGHT_COLUMNS] as const;
export type Column = (typeof COLUMNS)[number];

export type BoardId = "A" | "B";
export const BOARDS: readonly BoardId[] = ["A", "B"];
export type RailId = "L-" | "L+" | "R+" | "R-";
export const RAILS: readonly RailId[] = ["L-", "L+", "R+", "R-"];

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

export type Hole =
  | { id: string; board: BoardId; kind: "terminal"; row: number; column: Column }
  | { id: string; board: BoardId; kind: "rail"; row: number; rail: RailId };

/** Rows that carry a rail hole: ten groups of five, rows 3-7, 9-13, ..., 57-61. */
export const RAIL_ROWS: readonly number[] = (() => {
  const rows: number[] = [];
  for (let g = 0; g < 10; g++) for (let i = 0; i < 5; i++) rows.push(3 + g * 6 + i);
  return rows;
})();
const RAIL_ROW_SET = new Set(RAIL_ROWS);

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

export function terminalId(board: BoardId, column: Column, row: number): string {
  return `${board}.${column}${row}`;
}

export function railId(board: BoardId, rail: RailId, row: number): string {
  return `${board}.${rail}${row}`;
}

/** Every hole of both boards, in a fixed order. */
export function allHoles(): Hole[] {
  const holes: Hole[] = [];
  for (const board of BOARDS) {
    for (let row = 1; row <= ROWS; row++) {
      for (const column of COLUMNS) {
        holes.push({ id: terminalId(board, column, row), board, kind: "terminal", row, column });
      }
    }
    for (const rail of RAILS) {
      for (const row of RAIL_ROWS) {
        holes.push({ id: railId(board, rail, row), board, kind: "rail", row, rail });
      }
    }
  }
  return holes;
}

const HOLE_RE = /^([AB])\.(?:([a-j])(\d{1,2})|([LR][+-])(\d{1,2}))$/;

/** Parse a hole id. Returns null when the id is not a real hole. */
export function parseHole(id: string): Hole | null {
  const m = HOLE_RE.exec(id);
  if (m === null) return null;
  const board = m[1] as BoardId;
  if (m[2] !== undefined) {
    const row = Number(m[3]);
    if (row < 1 || row > ROWS) return null;
    return { id, board, kind: "terminal", row, column: m[2] as Column };
  }
  const row = Number(m[5]);
  if (!RAIL_ROW_SET.has(row)) return null;
  return { id, board, kind: "rail", row, rail: m[4] as RailId };
}

export function isHole(id: string): boolean {
  return parseHole(id) !== null;
}

function mustParse(id: string): Hole {
  const h = parseHole(id);
  if (h === null) throw new Error(`Not a breadboard hole: ${id}`);
  return h;
}

/** Id of the strip (set of electrically joined holes) a hole belongs to. */
export function stripOf(id: string): string {
  const h = mustParse(id);
  if (h.kind === "rail") return `${h.board}.${h.rail}`;
  const half = (LEFT_COLUMNS as readonly string[]).includes(h.column) ? "a-e" : "f-j";
  return `${h.board}.${h.row}${half}`;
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
