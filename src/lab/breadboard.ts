/**
 * Breadboard topology for the Virtual Lab. Pure: no React, no DOM, no I/O.
 *
 * The one source of truth for which holes exist and which holes one metal clip
 * joins (a "strip"). `src/render/breadboard/geometry.ts` re-uses these for the
 * drawing, so the drawing and the virtual meter can never disagree.
 *
 * Model: a standard 830-point solderless breadboard, rows 1 to 63, columns a-e
 * and f-j either side of the centre channel, and four rails (`L-`, `L+`, `R+`,
 * `R-`) with holes in ten groups of five rows. Two boards, `A` (left) and `B`
 * (right). A rail is assumed unbroken end to end (some boards split it; the
 * ground-rail gate has a fault signature for that).
 *
 * Hole ids: `A.c20` (board A, column c, row 20) and `B.R-18` (board B,
 * right-hand minus rail, beside row 18).
 * Strip ids: `A.20a-e`, `A.20f-j`, `B.R-`.
 *
 * There is no breadboard card in `data/` yet; the hole counts below are the
 * standard 830-point layout and carry no electrical value.
 */

export const ROWS = 63;
export const LEFT_COLUMNS = ["a", "b", "c", "d", "e"] as const;
export const RIGHT_COLUMNS = ["f", "g", "h", "i", "j"] as const;
export const COLUMNS = [...LEFT_COLUMNS, ...RIGHT_COLUMNS] as const;
export type Column = (typeof COLUMNS)[number];

export type BoardId = "A" | "B";
export const BOARDS: readonly BoardId[] = ["A", "B"];
export type RailId = "L-" | "L+" | "R+" | "R-";
export const RAILS: readonly RailId[] = ["L-", "L+", "R+", "R-"];

/** Rows that carry a rail hole: ten groups of five, rows 3-7, 9-13, ..., 57-61. */
export const RAIL_ROWS: readonly number[] = (() => {
  const rows: number[] = [];
  for (let g = 0; g < 10; g++) for (let i = 0; i < 5; i++) rows.push(3 + g * 6 + i);
  return rows;
})();
const RAIL_ROW_SET = new Set(RAIL_ROWS);

export type Hole =
  | { id: string; board: BoardId; kind: "terminal"; row: number; column: Column }
  | { id: string; board: BoardId; kind: "rail"; row: number; rail: RailId };

export function terminalId(board: BoardId, column: Column, row: number): string {
  return `${board}.${column}${row}`;
}

export function railId(board: BoardId, rail: RailId, row: number): string {
  return `${board}.${rail}${row}`;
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

/** Id of the strip (set of holes joined by one metal clip) a hole belongs to. */
export function stripOf(id: string): string {
  const h = parseHole(id);
  if (h === null) throw new Error(`Not a breadboard hole: ${id}`);
  if (h.kind === "rail") return `${h.board}.${h.rail}`;
  const half = (LEFT_COLUMNS as readonly string[]).includes(h.column) ? "a-e" : "f-j";
  return `${h.board}.${h.row}${half}`;
}

/**
 * Hole positions across one board, left to right, as a person counts "one
 * column over": the left rails, a to j (e and f are neighbours across the
 * channel), the right rails.
 */
const ACROSS: readonly (Column | RailId)[] = ["L-", "L+", ...COLUMNS, "R+", "R-"];

function holeAt(board: BoardId, across: Column | RailId, row: number): string | null {
  const id = (RAILS as readonly string[]).includes(across)
    ? railId(board, across as RailId, row)
    : terminalId(board, across as Column, row);
  return isHole(id) ? id : null;
}

/**
 * The real holes one row or one column away from `id` on the same board, in a
 * fixed order: row above, row below, column left, column right.
 */
export function neighbourHoles(id: string): { direction: "up" | "down" | "left" | "right"; hole: string }[] {
  const h = parseHole(id);
  if (h === null) return [];
  const across = h.kind === "terminal" ? h.column : h.rail;
  const i = ACROSS.indexOf(across);
  const out: { direction: "up" | "down" | "left" | "right"; hole: string }[] = [];
  const push = (direction: "up" | "down" | "left" | "right", hole: string | null) => {
    if (hole !== null) out.push({ direction, hole });
  };
  push("up", holeAt(h.board, across, h.row - 1));
  push("down", holeAt(h.board, across, h.row + 1));
  push("left", i > 0 ? holeAt(h.board, ACROSS[i - 1], h.row) : null);
  push("right", i < ACROSS.length - 1 ? holeAt(h.board, ACROSS[i + 1], h.row) : null);
  return out;
}
