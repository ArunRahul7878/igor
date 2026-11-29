/**
 * Wire list (spec planner, Requirement 4.5-4.7, 5.1-5.5). Pure.
 *
 * One wire per plan connection, from a free hole in the Strip of one endpoint to
 * a free hole in the Strip of the other. A rail endpoint lands in the rail Strip
 * of the breadboard that holds the part, and each rail in use gets one
 * Feeder_Wire from its header pin's Strip. Holes are picked deterministically:
 * terminal holes by ascending row letter, rail holes nearest the other end's
 * column (lower column on a tie).
 *
 * Wire ids: feeders first (stage S0), then by the Module of the later-placed
 * part, then by the connection's endpoint text (never its array position,
 * Requirement 14.3). Task group 4 orders steps; if it changes this order it
 * renumbers so that ids follow step order (Requirement 5.1).
 */
import type { Hole, Placement, Wire } from "../../parts";
import { buildNetlist, netOf } from "../../rules";
import type { Net, ResolvedEndpoint, ResolvedPlan } from "../../rules";
import { headerPinsOfNode } from "../pins/assign";
import { compareText, plannerBlocker } from "../types";
import type { Module, PlannerProblem } from "../types";
import { holeId, holesOfStrip, isRailHole, railHole, stripOf } from "./breadboard-model";
import type { BreadboardGrid, BreadboardId } from "./breadboard-model";
import { LAYOUT_RULE } from "./place";
import type { Layout } from "./place";

/** Fixed colours by net role (Requirement 5.2). Colour names, not electrical values. */
const FIXED_COLOUR = {
  "supply-5v": "red",
  "supply-3v3": "orange",
  ground: "black",
  "i2c-sda": "blue",
  "i2c-scl": "yellow",
} as const;
/** Colours for other signal nets, in order of first use. */
export const SIGNAL_PALETTE = ["green", "white", "purple", "grey", "brown", "pink"] as const;

/**
 * Length classes by column distance (design, "Wire colours and length classes"):
 * structural hole-count buckets, not electrical limits. A wire between two
 * breadboards is always long.
 */
const SHORT_MAX_COLUMNS = 4;
const MEDIUM_MAX_COLUMNS = 12;

type Draft = {
  connectionIndex: number | null;
  stageIndex: number;
  sortKey: string;
  net: Net;
  /** Strip candidates for each end, in preference order (a pin with several legs has several strips). */
  from: string[];
  to: string[];
};

function columnOf(hole: Hole): number {
  return isRailHole(hole) ? hole.index : hole.column;
}

export function lengthClass(from: Hole, to: Hole): Wire["length_class"] {
  if (from.breadboard !== to.breadboard) return "long";
  const d = Math.abs(columnOf(from) - columnOf(to));
  if (d <= SHORT_MAX_COLUMNS) return "short";
  if (d <= MEDIUM_MAX_COLUMNS) return "medium";
  return "long";
}

/**
 * Requirement 4.5-4.7, 5.1-5.5. `moduleOrder` gives each Module's stage (S1, S2, ...
 * in order); feeders are in S0.
 */
export function buildWires(
  resolved: ResolvedPlan,
  layout: Layout,
  grid: BreadboardGrid,
  moduleOrder: readonly Module[],
): { wires: Wire[] } | { blocker: PlannerProblem } {
  const lookup = netOf(buildNetlist(resolved));
  const occupied = new Set<string>();
  const holeOfPin = new Map<string, Hole[]>();
  const boardOfRef = new Map<string, BreadboardId>();
  for (const p of layout.placements) {
    for (const h of p.holes) {
      occupied.add(holeId(h.hole));
      const key = p.ref === null ? `board.${h.pin_id}` : `${p.ref}.${h.pin_id}`;
      holeOfPin.set(key, [...(holeOfPin.get(key) ?? []), h.hole]);
    }
    if (p.ref !== null) boardOfRef.set(p.ref, p.breadboard);
  }

  const stageOfRef = new Map<string, number>();
  moduleOrder.forEach((m, i) => m.refs.forEach((r) => stageOfRef.set(r, i + 1)));
  const extra = resolved.parts.map((p) => p.ref).filter((r) => !stageOfRef.has(r)).sort(compareText);
  extra.forEach((r, i) => stageOfRef.set(r, moduleOrder.length + i + 1));

  const headerHole = (header: string, label: string): Hole | undefined => holeOfPin.get(`board.${header}.${label}`)?.[0];
  const headerOn = (bb: BreadboardId | null, node: string): Hole | undefined => {
    const candidates = headerPinsOfNode(resolved.board, node);
    const mounted = candidates.find((c) => grid.mount.find((m) => m.header === c.header)?.breadboard === bb);
    const chosen = mounted ?? candidates[0];
    return chosen === undefined ? undefined : headerHole(chosen.header, chosen.label);
  };
  const railStrip = (bb: BreadboardId, net: string): string | null => {
    const use = layout.rails.find((r) => r.breadboard === bb && r.net === net);
    return use === undefined ? null : stripOf(railHole(bb, use.rail, 1));
  };

  const drafts: Draft[] = [];
  // Feeder wires (Requirement 4.6, 6.1): header pin strip -> rail strip, per breadboard and rail.
  for (const use of layout.rails) {
    const net = [...lookup.values()].find((n) => n.name === use.net);
    const node = net?.members.find((m) => m.startsWith("rail:"));
    const header = node === undefined ? undefined : headerOn(use.breadboard, node);
    if (net === undefined || header === undefined) throw new Error(`rail ${use.rail} on ${use.breadboard} has no header pin for ${use.net}`);
    drafts.push({
      connectionIndex: null,
      stageIndex: 0,
      sortKey: `${use.breadboard}:${use.rail}`,
      net,
      from: [stripOf(header)],
      to: [stripOf(railHole(use.breadboard, use.rail, 1))],
    });
  }

  for (const c of resolved.connections) {
    if (c.from === null || c.to === null) continue;
    const net = lookup.get(c.from.key);
    if (net === undefined) throw new Error(`connection ${c.index} is on no net`);
    const endStrips = (mine: ResolvedEndpoint, other: ResolvedEndpoint): string[] => {
      if (mine.kind === "part") {
        return (holeOfPin.get(`${mine.ref ?? ""}.${mine.pinId ?? ""}`) ?? []).map(stripOf);
      }
      const otherBoard = other.kind === "part" && other.ref !== undefined ? (boardOfRef.get(other.ref) ?? null) : null;
      if (mine.kind === "rail" && otherBoard !== null) {
        const strip = railStrip(otherBoard, net.name);
        if (strip === null) throw new Error(`no ${net.name} rail on breadboard ${otherBoard}`);
        return [strip];
      }
      const h = headerOn(otherBoard, mine.key);
      return h === undefined ? [] : [stripOf(h)];
    };
    const refs = [c.from, c.to].filter((e) => e.kind === "part").map((e) => e.ref ?? "");
    const stageIndex = Math.max(0, ...refs.map((r) => stageOfRef.get(r) ?? 0));
    const texts = [c.from.text, c.to.text].sort(compareText);
    drafts.push({
      connectionIndex: c.index,
      stageIndex,
      sortKey: `${texts[0]}\u0000${texts[1]}`,
      net,
      from: endStrips(c.from, c.to),
      to: endStrips(c.to, c.from),
    });
  }

  drafts.sort((a, b) => a.stageIndex - b.stageIndex || compareText(a.sortKey, b.sortKey));

  const firstFree = (strips: readonly string[], nearColumn: number | null): Hole | null => {
    for (const strip of strips) {
      const holes = holesOfStrip(grid, strip).filter((h) => !occupied.has(holeId(h)));
      if (holes.length === 0) continue;
      if (nearColumn !== null && isRailHole(holes[0])) {
        holes.sort((x, y) => Math.abs(columnOf(x) - nearColumn) - Math.abs(columnOf(y) - nearColumn) || columnOf(x) - columnOf(y));
      }
      return holes[0];
    }
    return null;
  };
  const noFree = (strips: readonly string[]): { blocker: PlannerProblem } => ({
    blocker: plannerBlocker("LAYOUT_NO_FREE_HOLE", LAYOUT_RULE, {
      message: `There is no free hole left in strip ${strips.join(" or ")} for another wire.`,
      reason: `Every hole of strip ${strips.join(", ")} already holds a pin or a wire end.`,
    }),
  });

  const colourOf = colourTable(resolved, drafts.map((d) => d.net));
  const isRailStrip = (strip: string) => strip.split(":").length === 2;
  const wires: Wire[] = [];
  for (const [i, d] of drafts.entries()) {
    // The terminal end is picked first, so the rail end can sit beside it.
    const railFirst = d.from.length > 0 && d.from.every(isRailStrip);
    const first = railFirst ? d.to : d.from;
    const second = railFirst ? d.from : d.to;
    const a = firstFree(first, null);
    if (a === null) return noFree(first);
    occupied.add(holeId(a));
    const b = firstFree(second, columnOf(a));
    if (b === null) return noFree(second);
    occupied.add(holeId(b));
    const [from, to] = railFirst ? [b, a] : [a, b];
    wires.push({
      id: `W${String(i + 1).padStart(2, "0")}`,
      from,
      to,
      colour: colourOf(d.net.name),
      length_class: lengthClass(from, to),
      connection_index: d.connectionIndex,
      stage_id: `S${d.stageIndex}`,
      net: d.net.name,
    });
  }
  return { wires };
}

/** Requirement 5.2: fixed colours by net role, other signals from the palette in order of first use. */
function colourTable(resolved: ResolvedPlan, netsInWireOrder: readonly Net[]): (net: string) => string {
  const roleOf = (net: Net): keyof typeof FIXED_COLOUR | null => {
    if (net.klass !== "signal") return net.klass;
    for (const m of net.members) {
      if (!m.startsWith("part:")) continue;
      const [ref, pinId] = m.slice("part:".length).split(".");
      const role = resolved.parts.find((p) => p.ref === ref)?.pins.find((p) => p.id === pinId)?.role;
      if (role === "i2c-sda" || role === "i2c-scl") return role;
    }
    return null;
  };
  const table = new Map<string, string>();
  let next = 0;
  for (const net of netsInWireOrder) {
    if (table.has(net.name)) continue;
    const role = roleOf(net);
    if (role !== null) table.set(net.name, FIXED_COLOUR[role]);
    else table.set(net.name, SIGNAL_PALETTE[next++ % SIGNAL_PALETTE.length]);
  }
  return (net) => table.get(net) ?? SIGNAL_PALETTE[0];
}

/** Wire ends as hole ids, for messages and tests. */
export function wireEnds(w: Wire): [string, string] {
  return [holeId(w.from), holeId(w.to)];
}

/** Placements by ref, for callers that look a part up. */
export function placementOf(placements: readonly Placement[], ref: string | null): Placement | undefined {
  return placements.find((p) => p.ref === ref);
}
