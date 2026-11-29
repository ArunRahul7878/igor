/**
 * The breadboard model (spec planner, Requirement 3.4, 3.5; reconciliation 003c
 * section 2). Pure: no I/O. The one hole, strip and rail model of the app:
 * `src/lab` and `src/render` import it from `src/planner`.
 *
 * Every number comes from the board profile (`physical.breadboard.grid` and
 * `.mount`, both `ai-draft` until measured); `gridOf` refuses when they are
 * missing, and the planner turns that into BOARD_GRID_UNKNOWN. Nothing is assumed.
 *
 * Terms (the design's):
 *   column  the printed number, 1 to `columns`;
 *   row     the printed letter, a to j; half `t` is a to e, half `b` is f to j;
 *   rail    a power rail running the board's length. Each long side has one rail
 *           per entry of `grid.rail_rows`, listed from the terminal field outward.
 *           Side `t` (beside row a) rails are named `L<polarity>`, side `b` (beside
 *           row j) rails `R<polarity>`: `L+`, `L-`, `R+`, `R-` on an 830-point board.
 *   index   for a rail hole, the number of the column it sits beside.
 * Hole ids (one string form for maps and the UI): `A.c20` (breadboard A, row c,
 * column 20, as printed) and `A.L-18` (rail L- beside column 18).
 * Strip keys: `A:20:t`, `A:20:b`, `A:L-` (a rail is one unbroken strip).
 */
import type { Hole, IGORBoardProfile, MainHole, RailHole } from "../../parts";

export type BreadboardId = MainHole["breadboard"];
export type Half = MainHole["half"];
export type RowLetter = MainHole["row"];

/** Row letters of each half, in printed order. These are the schema's enum, not measurements. */
export const ROWS_T: readonly RowLetter[] = ["a", "b", "c", "d", "e"];
export const ROWS_B: readonly RowLetter[] = ["f", "g", "h", "i", "j"];
export const ROWS: readonly RowLetter[] = [...ROWS_T, ...ROWS_B];
/** Breadboard ids in order: the planner names them A and B (Glossary: Breadboard). */
export const BREADBOARD_IDS: readonly BreadboardId[] = ["A", "B"];

export interface RailSpec {
  name: string;
  /** The half the rail runs beside. */
  side: Half;
  polarity: "+" | "-";
  /** 0 for the rail next to the terminal field, 1 for the next one out, and so on. */
  order: number;
}

export interface HeaderMount {
  header: string;
  breadboard: BreadboardId;
  row: RowLetter;
  half: Half;
}

export interface BreadboardGrid {
  /** Board profile id the facts came from. */
  board: string;
  origin: "ai-draft" | "measured";
  breadboards: readonly BreadboardId[];
  columns: number;
  headerFirstColumn: number;
  railRows: readonly ("+" | "-")[];
  rails: readonly RailSpec[];
  railHoleColumns: readonly number[];
  /** Where each header sits (board profile `physical.breadboard.mount`). */
  mount: readonly HeaderMount[];
}

/** Thrown by `gridOf` when the board profile lacks a fact; the planner reports BOARD_GRID_UNKNOWN. */
export class BoardGridUnknownError extends Error {
  constructor(
    readonly board: string,
    readonly missing: string,
  ) {
    super(`Board ${board} has no ${missing}.`);
    this.name = "BoardGridUnknownError";
  }
}

export function halfOf(row: RowLetter): Half {
  return ROWS_T.includes(row) ? "t" : "b";
}

/** Reads the grid and mount facts of a board profile. Throws `BoardGridUnknownError` when any is missing. */
export function gridOf(board: IGORBoardProfile): BreadboardGrid {
  const bb = board.physical.breadboard;
  const grid = bb.grid;
  if (grid === null || grid === undefined) throw new BoardGridUnknownError(board.id, "physical.breadboard.grid");
  if (grid.rail_hole_columns === undefined) throw new BoardGridUnknownError(board.id, "physical.breadboard.grid.rail_hole_columns");
  const mount = bb.mount;
  if (mount === null || mount === undefined) throw new BoardGridUnknownError(board.id, "physical.breadboard.mount");
  const count = bb.breadboards_needed;
  if (!Number.isInteger(count) || count < 1 || count > BREADBOARD_IDS.length) {
    throw new BoardGridUnknownError(board.id, `a breadboard model for breadboards_needed ${count}`);
  }
  const breadboards = BREADBOARD_IDS.slice(0, count);
  const rails: RailSpec[] = [];
  for (const side of ["t", "b"] as const) {
    grid.rail_rows.forEach((polarity, order) => {
      rails.push({ name: `${side === "t" ? "L" : "R"}${polarity}`, side, polarity, order });
    });
  }
  const headers: HeaderMount[] = [];
  for (const h of board.headers) {
    const m = mount.headers.find((x) => x.header === h.id);
    if (m === undefined || !breadboards.includes(m.breadboard)) {
      throw new BoardGridUnknownError(board.id, `physical.breadboard.mount entry for header ${h.id}`);
    }
    headers.push({ header: h.id, breadboard: m.breadboard, row: m.row, half: halfOf(m.row) });
  }
  const origin = grid.origin === "measured" && mount.origin === "measured" ? "measured" : "ai-draft";
  return {
    board: board.id,
    origin,
    breadboards,
    columns: grid.columns_per_breadboard,
    headerFirstColumn: grid.header_first_column,
    railRows: [...grid.rail_rows],
    rails,
    railHoleColumns: [...grid.rail_hole_columns].sort((a, b) => a - b),
    mount: headers,
  };
}

export function isRailHole(hole: Hole): hole is RailHole {
  return "rail" in hole;
}

export function mainHole(breadboard: BreadboardId, column: number, row: RowLetter): MainHole {
  return { breadboard, column, half: halfOf(row), row };
}

export function railHole(breadboard: BreadboardId, rail: string, index: number): RailHole {
  return { breadboard, rail, index };
}

/** Stable strip key (design): main `A:20:t`, rail `A:L-`. */
export function stripOf(hole: Hole): string {
  return isRailHole(hole) ? `${hole.breadboard}:${hole.rail}` : `${hole.breadboard}:${hole.column}:${hole.half}`;
}

/** String id of a hole: `A.c20`, `A.L-18`. */
export function holeId(hole: Hole): string {
  return isRailHole(hole) ? `${hole.breadboard}.${hole.rail}${hole.index}` : `${hole.breadboard}.${hole.row}${hole.column}`;
}

const HOLE_ID = /^([AB])\.(?:([a-j])(\d{1,3})|([LR][+-])(\d{1,3}))$/;

/** Parses a hole id by its form only. Use `isHoleOf` to check the hole exists on a grid. */
export function parseHoleId(id: string): Hole | null {
  const m = HOLE_ID.exec(id);
  if (m === null) return null;
  const breadboard = m[1] as BreadboardId;
  if (m[2] !== undefined) return mainHole(breadboard, Number(m[3]), m[2] as RowLetter);
  return railHole(breadboard, m[4], Number(m[5]));
}

/** True when the hole exists on this grid. */
export function isHoleOf(grid: BreadboardGrid, hole: Hole): boolean {
  if (!grid.breadboards.includes(hole.breadboard)) return false;
  if (isRailHole(hole)) {
    return grid.rails.some((r) => r.name === hole.rail) && grid.railHoleColumns.includes(hole.index);
  }
  return Number.isInteger(hole.column) && hole.column >= 1 && hole.column <= grid.columns && ROWS.includes(hole.row) && hole.half === halfOf(hole.row);
}

/** Parses and checks a hole id against the grid; null when it is not a real hole. */
export function holeOf(grid: BreadboardGrid, id: string): Hole | null {
  const h = parseHoleId(id);
  return h !== null && isHoleOf(grid, h) ? h : null;
}

/** Strip key of a hole id; throws when the id is not a hole of the grid. */
export function stripOfId(grid: BreadboardGrid, id: string): string {
  const h = holeOf(grid, id);
  if (h === null) throw new Error(`Not a breadboard hole: ${id}`);
  return stripOf(h);
}

/** Every hole of every breadboard, in a fixed order: terminal columns then rails. */
export function allHoles(grid: BreadboardGrid): Hole[] {
  const out: Hole[] = [];
  for (const bb of grid.breadboards) {
    for (let column = 1; column <= grid.columns; column++) {
      for (const row of ROWS) out.push(mainHole(bb, column, row));
    }
    for (const rail of grid.rails) {
      for (const index of grid.railHoleColumns) out.push(railHole(bb, rail.name, index));
    }
  }
  return out;
}

/** The holes of one strip, in order (rows a to e or f to j; rail holes by column). */
export function holesOfStrip(grid: BreadboardGrid, strip: string): Hole[] {
  const parts = strip.split(":");
  const bb = parts[0] as BreadboardId;
  if (parts.length === 2) return grid.railHoleColumns.map((i) => railHole(bb, parts[1], i));
  const column = Number(parts[1]);
  return (parts[2] === "t" ? ROWS_T : ROWS_B).map((row) => mainHole(bb, column, row));
}

/**
 * One column left and right of a hole, same breadboard and row (for a rail hole,
 * the rail holes beside the neighbouring columns). With a grid, holes that do
 * not exist are left out (Requirement 10.2: such a fault is skipped).
 */
export function neighbourColumns(hole: Hole, grid?: BreadboardGrid): Hole[] {
  const out: Hole[] = isRailHole(hole)
    ? [railHole(hole.breadboard, hole.rail, hole.index - 1), railHole(hole.breadboard, hole.rail, hole.index + 1)]
    : [mainHole(hole.breadboard, hole.column - 1, hole.row), mainHole(hole.breadboard, hole.column + 1, hole.row)];
  return grid === undefined ? out.filter((h) => (isRailHole(h) ? h.index >= 1 : h.column >= 1)) : out.filter((h) => isHoleOf(grid, h));
}

/** The same column, mirrored across the centre gap (a↔j, b↔i, c↔h, d↔g, e↔f); null for a rail hole. */
export function acrossGap(hole: Hole): Hole | null {
  if (isRailHole(hole)) return null;
  const mirrored = ROWS[ROWS.length - 1 - ROWS.indexOf(hole.row)];
  return mainHole(hole.breadboard, hole.column, mirrored);
}

/** Positions across one breadboard, left to right in the drawing: outer side-t rail ... a..j ... outer side-b rail. */
export function acrossPositions(grid: BreadboardGrid): string[] {
  const t = grid.rails.filter((r) => r.side === "t").sort((x, y) => y.order - x.order).map((r) => r.name);
  const b = grid.rails.filter((r) => r.side === "b").sort((x, y) => x.order - y.order).map((r) => r.name);
  return [...t, ...ROWS, ...b];
}

export type Adjacency = "prev-column" | "next-column" | "prev-row" | "next-row";

/**
 * The real holes one column or one row away, in a fixed order: previous column,
 * next column, previous row position, next row position. Across a breadboard the
 * row positions run outer rail, inner rail, a to j, inner rail, outer rail, so a
 * rail hole's row neighbour is the terminal hole beside it, and e and f are
 * neighbours across the gap.
 */
export function adjacentHoles(hole: Hole, grid: BreadboardGrid): { direction: Adjacency; hole: Hole }[] {
  const across = acrossPositions(grid);
  const pos = isRailHole(hole) ? hole.rail : hole.row;
  const column = isRailHole(hole) ? hole.index : hole.column;
  const at = (p: string, c: number): Hole =>
    (ROWS as readonly string[]).includes(p) ? mainHole(hole.breadboard, c, p as RowLetter) : railHole(hole.breadboard, p, c);
  const i = across.indexOf(pos);
  const out: { direction: Adjacency; hole: Hole }[] = [];
  const push = (direction: Adjacency, h: Hole | null) => {
    if (h !== null && isHoleOf(grid, h)) out.push({ direction, hole: h });
  };
  push("prev-column", at(pos, column - 1));
  push("next-column", at(pos, column + 1));
  push("prev-row", i > 0 ? at(across[i - 1], column) : null);
  push("next-row", i >= 0 && i < across.length - 1 ? at(across[i + 1], column) : null);
  return out;
}

/** Whether two holes are the same socket. */
export function sameHole(a: Hole, b: Hole): boolean {
  return holeId(a) === holeId(b);
}

/**
 * Rails that lie between the two headers, under the board's body (reconciliation
 * 003c, defect 2): on a breadboard holding a header in half `h`, the rails on side
 * `h`. The planner does not use them.
 */
export function coveredRails(grid: BreadboardGrid, breadboard: BreadboardId): string[] {
  const sides = new Set(grid.mount.filter((m) => m.breadboard === breadboard).map((m) => m.half));
  return grid.rails.filter((r) => sides.has(r.side)).map((r) => r.name);
}

/** Rails the planner may use on a breadboard: every rail not covered by the board. */
export function usableRails(grid: BreadboardGrid, breadboard: BreadboardId): RailSpec[] {
  const covered = new Set(coveredRails(grid, breadboard));
  return grid.rails.filter((r) => !covered.has(r.name));
}
