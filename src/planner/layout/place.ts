/**
 * Breadboard layout (spec planner, Requirement 3.3, 4.1-4.4). Pure.
 *
 * The board's headers go where the board profile's mount says (reconciliation
 * 003c, defect 1), one pin to a column from `header_first_column`, in reading
 * order. Every other part goes, in Module order, at the lowest free column
 * outside the header block on the breadboard holding most of the header pins it
 * connects to (A on a tie), by translating its footprint from the anchor hole.
 *
 * A placement collides when a pin lands outside the breadboard or in a Strip
 * that already holds another pin (stricter than "the same Hole", defect 3: two
 * parts never share a Strip, so no Strip can hold two nets). A part that needs a
 * supply rail its breadboard cannot carry (each usable rail carries one net)
 * also collides. On a collision: the next column, then the other breadboard,
 * then LAYOUT_DOES_NOT_FIT.
 *
 * Bodies (guide-quality work): a footprint's optional `covers` boxes name the
 * holes the part's body sits over. No pin goes in a covered hole, no body covers
 * a pin or another body, and the covered holes are recorded on the placement so
 * no wire end lands there either. Every part keeps a clear column between its
 * columns (pins and body) and the next part's; a module (card kind `module`) keeps
 * two. A flying-lead part's leads go in consecutive columns of one half, like a
 * header, so the lead reads as one plug.
 */
import type { Hole, MainHole, Placement } from "../../parts";
import { buildNetlist, labelNode, netOf } from "../../rules";
import type { Net, ResolvedPart, ResolvedPlan } from "../../rules";
import { headerPinsOfNode } from "../pins/assign";
import { compareText, plannerBlocker } from "../types";
import type { Footprint, Module, PlannerProblem } from "../types";
import { ROWS_B, ROWS_T, holeId, mainHole, stripOf, usableRails } from "./breadboard-model";
import type { BreadboardGrid, BreadboardId, Half, RowLetter } from "./breadboard-model";

export const LAYOUT_RULE = "layout";

/** One rail of one breadboard and the net it carries. */
export interface RailUse {
  breadboard: BreadboardId;
  rail: string;
  net: string;
}

export interface Layout {
  placements: Placement[];
  rails: RailUse[];
}

/** The row a pin takes in its half: the row next to the centre gap (rows of one strip are all joined). */
function rowNearGap(half: Half): RowLetter {
  return half === "t" ? ROWS_T[ROWS_T.length - 1] : ROWS_B[0];
}

function otherHalf(half: Half): Half {
  return half === "t" ? "b" : "t";
}

/** Header block: the columns the headers occupy, on breadboards that hold a header. */
function headerBlock(resolved: ResolvedPlan, grid: BreadboardGrid): { first: number; last: number } {
  const longest = Math.max(0, ...resolved.board.headers.map((h) => h.pins.length));
  return { first: grid.headerFirstColumn, last: grid.headerFirstColumn + longest - 1 };
}

function netName(lookup: ReadonlyMap<string, Net>, node: string): string | null {
  return lookup.get(node)?.name ?? null;
}

/** The connections that touch a part: other end node per part pin. */
function partLinks(resolved: ResolvedPlan, ref: string): { pinId: string; other: { kind: string; key: string } }[] {
  const out: { pinId: string; other: { kind: string; key: string } }[] = [];
  for (const c of resolved.connections) {
    if (c.from === null || c.to === null) continue;
    for (const [mine, other] of [[c.from, c.to], [c.to, c.from]] as const) {
      if (mine.kind === "part" && mine.ref === ref && mine.pinId !== undefined) out.push({ pinId: mine.pinId, other });
    }
  }
  return out;
}

/** Requirement 4.2: the breadboard holding most of the header pins the part connects to; the first on a tie. */
function preferredBreadboard(resolved: ResolvedPlan, grid: BreadboardGrid, ref: string): BreadboardId {
  const count = new Map<BreadboardId, number>();
  for (const { other } of partLinks(resolved, ref)) {
    if (other.kind === "part") continue;
    const candidates = headerPinsOfNode(resolved.board, other.key);
    // A rail printed on both headers (GND) favours neither breadboard.
    const boards = new Set(candidates.map((c) => grid.mount.find((m) => m.header === c.header)?.breadboard));
    if (boards.size !== 1) continue;
    const bb = [...boards][0];
    if (bb !== undefined) count.set(bb, (count.get(bb) ?? 0) + 1);
  }
  let best = grid.breadboards[0];
  for (const bb of grid.breadboards) if ((count.get(bb) ?? 0) > (count.get(best) ?? 0)) best = bb;
  return best;
}

/** Rail nets the part's pins connect to directly (they need a rail strip on its breadboard). */
function railNeeds(resolved: ResolvedPlan, lookup: ReadonlyMap<string, Net>, ref: string): Net[] {
  const out = new Map<string, Net>();
  for (const { other } of partLinks(resolved, ref)) {
    if (other.kind !== "rail") continue;
    const net = lookup.get(other.key);
    if (net !== undefined) out.set(net.name, net);
  }
  return [...out.values()].sort((a, b) => compareText(a.name, b.name));
}

class Board {
  /** Strip key -> owner (`<ref>.<pin>` or `board.<header>.<label>`). */
  readonly strips = new Map<string, string>();
  /** Rail name (per breadboard) -> net. */
  readonly rails = new Map<string, string>();
  /** Holes a placed part's pin sits in, and holes under a placed part's body (hole ids). */
  readonly pinHoles = new Set<string>();
  readonly covered = new Set<string>();
  /** Column band (pins and body) of every placed part, with the clear columns it keeps. */
  readonly bands: { min: number; max: number; clear: number }[] = [];
}

/** Clear columns a part keeps beside it: two for a module, one for anything else. */
function clearanceOf(part: ResolvedPart): number {
  return part.card?.kind === "module" ? 2 : 1;
}

/** Rows of one half counted from the centre gap (e first on half t, f first on half b). */
function rowsFromGap(half: Half): readonly RowLetter[] {
  return half === "t" ? [...ROWS_T].reverse() : ROWS_B;
}

/** Holes under the body of a footprint placed at `column` with its anchor on `anchorHalf`. */
export function coveredHoles(footprint: Footprint, bb: BreadboardId, column: number, anchorHalf: Half, columns: number): MainHole[] {
  const out = new Map<string, MainHole>();
  for (const box of footprint.covers ?? []) {
    for (let c = column + box.d_column_min; c <= column + box.d_column_max; c++) {
      if (c < 1 || c > columns) continue;
      for (const [half, depth] of [[anchorHalf, box.rows_same], [otherHalf(anchorHalf), box.rows_other]] as const) {
        for (const row of rowsFromGap(half).slice(0, depth)) {
          const h = mainHole(bb, c, row);
          out.set(holeId(h), h);
        }
      }
    }
  }
  return [...out.values()].sort((a, b) => a.column - b.column || compareText(a.row, b.row));
}

class LayoutState {
  readonly boards = new Map<BreadboardId, Board>();
  constructor(readonly grid: BreadboardGrid) {
    for (const bb of grid.breadboards) this.boards.set(bb, new Board());
  }
  board(bb: BreadboardId): Board {
    const b = this.boards.get(bb);
    if (b === undefined) throw new Error(`no breadboard ${bb}`);
    return b;
  }
  /** Rails for the nets, or null when this breadboard cannot carry all of them. */
  railsFor(bb: BreadboardId, nets: readonly Net[]): Map<string, string> | null {
    const board = this.board(bb);
    const chosen = new Map<string, string>(); // net -> rail
    const taken = new Set(board.rails.keys());
    for (const net of nets) {
      const existing = [...board.rails.entries()].find(([, n]) => n === net.name);
      if (existing !== undefined) {
        chosen.set(net.name, existing[0]);
        continue;
      }
      const polarity = net.klass === "ground" ? "-" : "+";
      const free = usableRails(this.grid, bb)
        .filter((r) => r.polarity === polarity && !taken.has(r.name))
        .sort((x, y) => x.order - y.order || compareText(x.name, y.name))[0];
      if (free === undefined) return null;
      taken.add(free.name);
      chosen.set(net.name, free.name);
    }
    return chosen;
  }
}

/**
 * Requirement 3.3, 4.1-4.4. `footprints` maps each part ref to its footprint, or
 * to null for a flying-lead or off-board part (one lead terminal per lead).
 * Parts are placed in `moduleOrder`; parts in no module follow in ref order.
 */
export function placeAll(
  resolved: ResolvedPlan,
  grid: BreadboardGrid,
  footprints: ReadonlyMap<string, Footprint | null>,
  moduleOrder: readonly Module[],
): Layout | { blocker: PlannerProblem } {
  const lookup = netOf(buildNetlist(resolved));
  const state = new LayoutState(grid);
  const placements: Placement[] = [];

  // 4.1: the board's headers.
  const boardHoles: Placement["holes"] = [];
  for (const header of resolved.board.headers) {
    const mount = grid.mount.find((m) => m.header === header.id);
    if (mount === undefined) throw new Error(`no mount for header ${header.id}`);
    header.pins.forEach((label, i) => {
      const hole = mainHole(mount.breadboard, grid.headerFirstColumn + i, mount.row);
      if (hole.column > grid.columns) throw new Error(`header ${header.id} runs past column ${grid.columns}`);
      const pinId = `${header.id}.${label}`;
      state.board(mount.breadboard).strips.set(stripOf(hole), `board.${pinId}`);
      state.board(mount.breadboard).pinHoles.add(holeId(hole));
      boardHoles.push({ pin_id: pinId, hole, net: netName(lookup, labelNode(label, resolved.board)) });
    });
  }
  placements.push({ ref: null, kind: "board", breadboard: grid.mount[0].breadboard, rotation: 0, holes: boardHoles });

  const block = headerBlock(resolved, grid);
  const order: string[] = [];
  for (const m of moduleOrder) for (const ref of m.refs) if (!order.includes(ref)) order.push(ref);
  for (const p of [...resolved.parts].sort((a, b) => compareText(a.ref, b.ref))) if (!order.includes(p.ref)) order.push(p.ref);

  for (const ref of order) {
    const part = resolved.parts.find((p) => p.ref === ref);
    if (part === undefined) continue;
    if (!footprints.has(ref)) throw new Error(`placeAll was given no footprint entry for ${ref}`);
    const footprint = footprints.get(ref) ?? null;
    const placed = placePart(resolved, state, lookup, part, footprint, block);
    if (placed === null) {
      return {
        blocker: plannerBlocker("LAYOUT_DOES_NOT_FIT", LAYOUT_RULE, {
          refs: [ref],
          message: `${ref} does not fit on the breadboards: no free columns are left where its pins and supply rails can go.`,
          reason: `No column of breadboard ${grid.breadboards.join(" or ")} outside the header block (columns ${block.first}-${block.last}) has free strips for every pin of ${ref} and a usable rail for each supply it needs.`,
        }),
      };
    }
    placements.push(placed);
  }

  const rails: RailUse[] = [];
  for (const bb of grid.breadboards) {
    for (const [rail, net] of state.board(bb).rails) rails.push({ breadboard: bb, rail, net });
  }
  rails.sort((a, b) => compareText(a.breadboard, b.breadboard) || compareText(a.rail, b.rail));
  return { placements, rails };
}

/** Candidate legs of a part at an anchor: footprint translation, or one lead terminal per lead. */
function legsAt(
  part: ResolvedPart,
  footprint: Footprint | null,
  bb: BreadboardId,
  column: number,
  anchorHalf: Half,
): { pinId: string; hole: MainHole }[] {
  if (footprint === null) return [];
  return footprint.pins.map((p) => {
    const half: Half = p.d_half === "same" ? anchorHalf : anchorHalf === "t" ? p.d_half : otherHalf(p.d_half);
    const hole = mainHole(bb, column + p.d_column, rowNearGap(half));
    return { pinId: p.pin_id, hole };
  });
}

function placePart(
  resolved: ResolvedPlan,
  state: LayoutState,
  lookup: ReadonlyMap<string, Net>,
  part: ResolvedPart,
  footprint: Footprint | null,
  block: { first: number; last: number },
): Placement | null {
  const grid = state.grid;
  const preferred = preferredBreadboard(resolved, grid, part.ref);
  const boards = [preferred, ...grid.breadboards.filter((b) => b !== preferred)];
  const needs = railNeeds(resolved, lookup, part.ref);
  const pinNet = (pinId: string): string | null => netName(lookup, `part:${part.ref}.${pinId}`);

  const clear = clearanceOf(part);
  for (const bb of boards) {
    const rails = state.railsFor(bb, needs);
    if (rails === null) continue;
    const board = state.board(bb);
    const outside = (c: number) => c < block.first || c > block.last;
    const free = (hole: Hole & { column: number }) =>
      hole.column >= 1 &&
      hole.column <= grid.columns &&
      outside(hole.column) &&
      !board.strips.has(stripOf(hole)) &&
      !board.covered.has(holeId(hole));
    /** Pins and body clear of every placed part's band, and the body over no pin or body. */
    const fits = (legs: readonly { hole: MainHole }[], covers: readonly MainHole[]): boolean => {
      const cols = [...legs.map((l) => l.hole.column), ...covers.map((h) => h.column)];
      const min = Math.min(...cols);
      const max = Math.max(...cols);
      if (board.bands.some((b) => min <= b.max + Math.max(b.clear, clear) && max >= b.min - Math.max(b.clear, clear))) return false;
      return covers.every((h) => outside(h.column) && !board.pinHoles.has(holeId(h)) && !board.covered.has(holeId(h)));
    };

    let legs: { pinId: string; hole: MainHole }[] | null = null;
    let covers: MainHole[] = [];
    if (footprint === null) {
      legs = leadTerminals(part, bb, grid.columns, halfOrder(grid, bb), free, (ls) => fits(ls, []));
    } else {
      const singleHalf = footprint.pins.every((p) => p.d_half === "same");
      const halves: Half[] = singleHalf ? halfOrder(grid, bb) : ["t"];
      outer: for (let column = 1; column <= grid.columns; column++) {
        for (const half of halves) {
          const candidate = legsAt(part, footprint, bb, column, half);
          if (!candidate.every((l) => free(l.hole))) continue;
          const own = new Set(candidate.map((l) => holeId(l.hole)));
          const body = coveredHoles(footprint, bb, column, half, grid.columns).filter((h) => !own.has(holeId(h)));
          if (!fits(candidate, body)) continue;
          legs = candidate;
          covers = body;
          break outer;
        }
      }
    }
    if (legs === null) continue;

    for (const l of legs) {
      board.strips.set(stripOf(l.hole), `${part.ref}.${l.pinId}`);
      board.pinHoles.add(holeId(l.hole));
    }
    for (const h of covers) board.covered.add(holeId(h));
    const cols = [...legs.map((l) => l.hole.column), ...covers.map((h) => h.column)];
    board.bands.push({ min: Math.min(...cols), max: Math.max(...cols), clear });
    for (const [net, rail] of rails) board.rails.set(rail, net);
    return {
      ref: part.ref,
      kind: footprint === null ? "lead-terminal" : "footprint",
      breadboard: bb,
      rotation: 0,
      holes: legs.map((l) => ({ pin_id: l.pinId, hole: l.hole, net: pinNet(l.pinId) })),
      ...(covers.length > 0 ? { covers } : {}),
    };
  }
  return null;
}

/**
 * The half beside the breadboard's usable rails first, so rail wires stay short:
 * half t on a breadboard whose usable rails run beside row a, half b otherwise.
 */
function halfOrder(grid: BreadboardGrid, bb: BreadboardId): Half[] {
  const sides = new Set(usableRails(grid, bb).map((r) => r.side));
  return sides.has("t") || !sides.has("b") ? ["t", "b"] : ["b", "t"];
}

/**
 * Requirement 3.3: one hole in a free column strip per lead, in pin order, lowest
 * column first; the leads take consecutive columns of one half, as the plug at
 * the end of the lead holds them.
 */
function leadTerminals(
  part: ResolvedPart,
  bb: BreadboardId,
  columns: number,
  halves: readonly Half[],
  free: (hole: MainHole) => boolean,
  fits: (legs: readonly { hole: MainHole }[]) => boolean,
): { pinId: string; hole: MainHole }[] | null {
  for (let column = 1; column + part.pins.length - 1 <= columns; column++) {
    for (const half of halves) {
      const legs = part.pins.map((pin, i) => ({ pinId: pin.id, hole: mainHole(bb, column + i, rowNearGap(half)) }));
      if (legs.every((l) => free(l.hole)) && fits(legs)) return legs;
    }
  }
  return null;
}
