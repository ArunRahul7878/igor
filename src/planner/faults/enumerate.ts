/**
 * Single faults per stage (spec planner, Requirement 10.1-10.3). Pure.
 *
 * For each Stage or Sub_Stage, on its own wires and parts: each wire left out;
 * each end one column left and one column right (`neighbourColumns`); each end
 * across the centre gap (`acrossGap`); each pair of the stage's wires with one
 * end exchanged; each placed part turned 180 degrees; and in S0 the 3V3 and VIN
 * Feeder_Wires exchanged (that exchange replaces the identical "swapped wires"
 * fault of the same two header ends). A fault that would put a hole off the
 * breadboard is skipped (10.2). Exchanging two ends that sit in one Strip changes
 * nothing and is not listed. Lead terminals (flying leads, off-board parts) are
 * single holes with no fixed shape, so they have no 180-degree turn.
 *
 * A fault is data (`change`); `applyFault` makes a changed copy of a build and
 * never touches the original (10.3). Fault ids are stable text:
 *   missing:W03            wire left out
 *   off:W03.from>A.d17     that end moved to hole A.d17 (one column off)
 *   gap:W03.to>A.f17       that end moved across the gap
 *   swap:W03.from~W05.to   those two ends exchanged
 *   feeder-swap:W01~W02    the 3V3 and VIN feeders exchanged
 *   rotate:LED1            LED1 turned round
 */
import type { Circuit } from "../../rules";
import type { Hole, MainHole, Placement, Suspect, Wire } from "../../parts";
import { compareText } from "../types";
import { acrossGap, holeId, isHoleOf, isRailHole, mainHole, neighbourColumns, stripOf } from "../layout/breadboard-model";
import type { BreadboardGrid } from "../layout/breadboard-model";
import { circuitOf } from "../gates/as-built";
import type { Build, Elements, PlacedLeg } from "../gates/as-built";
import type { StageDraft } from "../stages/steps";

export type FaultKind = "missing-wire" | "one-column-off" | "across-gap" | "swapped-wires" | "wrong-rail" | "rotated-part";

/** Requirement 10.5: missing wire first, then one column off, across the gap, swapped wires, wrong rail, rotated part. */
export const FAULT_RANK: Readonly<Record<FaultKind, number>> = {
  "missing-wire": 0,
  "one-column-off": 1,
  "across-gap": 2,
  "swapped-wires": 3,
  "wrong-rail": 4,
  "rotated-part": 5,
};

export type WireEnd = "from" | "to";

export type FaultChange =
  | { type: "remove-wire"; wire: string }
  | { type: "move-end"; wire: string; end: WireEnd; to: Hole }
  | { type: "swap-ends"; a: { wire: string; end: WireEnd }; b: { wire: string; end: WireEnd } }
  | { type: "rotate"; ref: string; legs: PlacedLeg[] };

export interface Fault {
  id: string;
  klass: FaultKind;
  /** Stage whose wire or part the fault is on. */
  stage: string;
  /** Wires of that stage that must be in for the fault to exist (none for a part, which is in at k = 0). */
  needs: string[];
  change: FaultChange;
  suspect: Suspect;
  /** The correct hole of the moved end, or null. */
  should_be: Hole | null;
  /** Where the faulty end sits, or null. */
  moved_to: Hole | null;
  /** The faulted circuit at the end of the stage's wiring. */
  circuit: Circuit;
}

export interface StageEnd {
  /** The build after the stage's last wire. */
  build: Build;
  elements: Elements;
}

/** A changed copy of the build (10.3). A fault whose wire or part is absent changes nothing. */
export function applyFault(build: Build, change: FaultChange): Build {
  switch (change.type) {
    case "remove-wire": {
      if (!build.wires.has(change.wire)) return build;
      const wires = new Map(build.wires);
      wires.delete(change.wire);
      return { ...build, wires };
    }
    case "move-end": {
      const w = build.wires.get(change.wire);
      if (w === undefined) return build;
      const wires = new Map(build.wires);
      wires.set(change.wire, { ...w, [change.end]: change.to });
      return { ...build, wires };
    }
    case "swap-ends": {
      const a = build.wires.get(change.a.wire);
      const b = build.wires.get(change.b.wire);
      if (a === undefined || b === undefined) return build;
      const wires = new Map(build.wires);
      wires.set(change.a.wire, { ...a, [change.a.end]: b[change.b.end] });
      const b2 = wires.get(change.b.wire) ?? b;
      wires.set(change.b.wire, { ...b2, [change.b.end]: a[change.a.end] });
      return { ...build, wires };
    }
    case "rotate": {
      if (!build.parts.has(change.ref)) return build;
      const parts = new Map(build.parts);
      parts.set(change.ref, change.legs);
      return { ...build, parts };
    }
  }
}

/** Requirement 10.1-10.3 for one stage. */
export function enumerateFaults(
  stage: StageDraft,
  placements: readonly Placement[],
  wires: readonly Wire[],
  grid: BreadboardGrid,
  end: StageEnd,
): Fault[] {
  const byId = new Map(wires.map((w) => [w.id, w] as const));
  const mine = stage.wires.map((id) => byId.get(id)).filter((w): w is Wire => w !== undefined);
  const out: Omit<Fault, "circuit">[] = [];
  const add = (f: Omit<Fault, "circuit" | "stage">) => out.push({ ...f, stage: stage.id });

  for (const w of mine) {
    add({ id: `missing:${w.id}`, klass: "missing-wire", needs: [w.id], change: { type: "remove-wire", wire: w.id }, suspect: { wire: w.id }, should_be: null, moved_to: null });
    for (const e of ["from", "to"] as const) {
      const at = w[e];
      for (const n of neighbourColumns(at, grid)) {
        add({
          id: `off:${w.id}.${e}>${holeId(n)}`,
          klass: "one-column-off",
          needs: [w.id],
          change: { type: "move-end", wire: w.id, end: e, to: n },
          suspect: { wire: w.id },
          should_be: at,
          moved_to: n,
        });
      }
      const across = acrossGap(at);
      if (across !== null && isHoleOf(grid, across)) {
        add({
          id: `gap:${w.id}.${e}>${holeId(across)}`,
          klass: "across-gap",
          needs: [w.id],
          change: { type: "move-end", wire: w.id, end: e, to: across },
          suspect: { wire: w.id },
          should_be: at,
          moved_to: across,
        });
      }
    }
  }

  // S0: the 3V3 and VIN feeders exchanged at their header ends.
  const headerNode = new Map(end.build.headers.map((h) => [h.strip, h.node] as const));
  const nodeOfEnd = (h: Hole) => headerNode.get(`strip:${stripOf(h)}`) ?? null;
  const feederPairs = new Set<string>();
  if (stage.kind === "power") {
    const supplies = (provides: string) => mine.filter((w) => nodeOfEnd(w.from) === `rail:${provides}` && isRailHole(w.to));
    for (const a of supplies("3V3")) {
      for (const b of supplies("5V")) {
        const [x, y] = [a, b].sort((p, q) => compareText(p.id, q.id));
        feederPairs.add(`${x.id}~${y.id}`);
        add({
          id: `feeder-swap:${x.id}~${y.id}`,
          klass: "wrong-rail",
          needs: [x.id, y.id],
          change: { type: "swap-ends", a: { wire: x.id, end: "from" }, b: { wire: y.id, end: "from" } },
          suspect: { wire: a.id },
          should_be: a.from,
          moved_to: b.from,
        });
      }
    }
  }

  for (let i = 0; i < mine.length; i++) {
    for (let j = i + 1; j < mine.length; j++) {
      const a = mine[i];
      const b = mine[j];
      for (const ea of ["from", "to"] as const) {
        for (const eb of ["from", "to"] as const) {
          if (stripOf(a[ea]) === stripOf(b[eb])) continue;
          if (ea === "from" && eb === "from" && feederPairs.has(`${a.id}~${b.id}`)) continue;
          add({
            id: `swap:${a.id}.${ea}~${b.id}.${eb}`,
            klass: "swapped-wires",
            needs: [a.id, b.id],
            change: { type: "swap-ends", a: { wire: a.id, end: ea }, b: { wire: b.id, end: eb } },
            suspect: { wire: a.id },
            should_be: a[ea],
            moved_to: b[eb],
          });
        }
      }
    }
  }

  for (const ref of stage.refs) {
    const p = placements.find((x) => x.ref === ref);
    if (p === undefined || p.kind !== "footprint") continue;
    const legs = rotated(p);
    if (legs === null) continue;
    add({ id: `rotate:${ref}`, klass: "rotated-part", needs: [], change: { type: "rotate", ref, legs }, suspect: { ref }, should_be: null, moved_to: null });
  }

  return out
    .map((f) => ({ ...f, circuit: circuitOf(applyFault(end.build, f.change), end.elements) }))
    .sort((x, y) => FAULT_RANK[x.klass] - FAULT_RANK[y.klass] || compareText(x.id, y.id));
}

/**
 * A footprint part turned 180 degrees in its own holes: column c goes to
 * (first + last - c), and a part that straddles the gap also changes half. Null
 * when the turn puts every pin back in the strips it was in (nothing changes).
 */
export function rotated(p: Placement): PlacedLeg[] | null {
  const holes = p.holes.map((h) => h.hole).filter((h): h is Hole & { column: number; row: string } => !isRailHole(h));
  if (holes.length !== p.holes.length || new Set(p.holes.map((h) => h.pin_id)).size < 2) return null;
  const columns = holes.map((h) => h.column);
  const first = Math.min(...columns);
  const last = Math.max(...columns);
  const straddles = new Set(holes.map((h) => ("half" in h ? h.half : ""))).size > 1;
  const legs = p.holes.map((h) => {
    const hole = h.hole;
    if (isRailHole(hole)) return { pin: h.pin_id, hole };
    const row = straddles ? ((acrossGap(hole) as MainHole | null)?.row ?? hole.row) : hole.row;
    return { pin: h.pin_id, hole: mainHole(hole.breadboard, first + last - hole.column, row) };
  });
  const strips = (ls: readonly { pin: string; hole: Hole }[]) =>
    ls.map((l) => `${l.pin}@${stripOf(l.hole)}`).sort(compareText).join("|");
  if (strips(legs) === strips(p.holes.map((h) => ({ pin: h.pin_id, hole: h.hole })))) return null;
  return legs;
}
