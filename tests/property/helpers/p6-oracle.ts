/**
 * The independent Property 6 oracle (moved here unchanged from
 * p06-gate-coverage-guide.property.test.ts so the essential-checks properties
 * read guides with the same oracle). Written from the spec, sharing no code
 * with src/planner/faults: from the guide's own placements, wires and steps it
 * rebuilds each stage's build (its own strip keys and union-find), enumerates
 * the single faults of Requirement 10.1 by the planner's documented ids, and
 * classifies each one with the Glossary's Damaging_Fault at the end of the
 * wiring of its stage and of every later stage.
 */
import { expect } from "vitest";
import type { GuideGate, Hole, IGORBoardProfile, Placement, Wire } from "../../../src/parts";
import type { GuideParts } from "../../../src/planner";
import { buildCircuit } from "../../../src/rules";
import type { ResolvedPlan } from "../../../src/rules";

// ---------------------------------------------------------------- independent model

const ROWS = ["a", "b", "c", "d", "e", "f", "g", "h", "i", "j"];
const isRail = (h: Hole): h is Extract<Hole, { rail: string }> => "rail" in h;
const strip = (h: Hole) => (isRail(h) ? `${h.breadboard}/rail/${h.rail}` : `${h.breadboard}/${h.column}/${ROWS.indexOf(h.row) < 5 ? "top" : "bottom"}`);
const hid = (h: Hole) => (isRail(h) ? `${h.breadboard}.${h.rail}${h.index}` : `${h.breadboard}.${h.row}${h.column}`);

class Groups {
  private readonly up = new Map<string, string>();
  find(x: string): string {
    let r = x;
    while (this.up.has(r) && this.up.get(r) !== r) r = this.up.get(r)!;
    // Path compression: the same grouping, found faster next time.
    let n = x;
    while (n !== r) {
      const next = this.up.get(n)!;
      this.up.set(n, r);
      n = next;
    }
    return r;
  }
  join(a: string, b: string) {
    const ra = this.find(a);
    const rb = this.find(b);
    if (ra !== rb) this.up.set(ra, rb);
  }
}

interface Bench {
  parts: Map<string, { pin: string; hole: Hole }[]>;
  wires: Map<string, { from: Hole; to: Hole }>;
}

function railNodeOf(board: IGORBoardProfile, label: string): string {
  const rail = board.power.rails.find((r) => r.pin.toLowerCase() === label.toLowerCase());
  return rail === undefined ? `board:${label}` : `rail:${rail.provides}`;
}

function groupsOf(bench: Bench, board: Placement, profile: IGORBoardProfile): Groups {
  const g = new Groups();
  for (const h of board.holes) g.join(railNodeOf(profile, h.pin_id.slice(h.pin_id.indexOf(".") + 1)), strip(h.hole));
  for (const [ref, legs] of bench.parts) for (const l of legs) g.join(`part:${ref}.${l.pin}`, strip(l.hole));
  for (const w of bench.wires.values()) g.join(strip(w.from), strip(w.to));
  return g;
}

interface OracleFault {
  id: string;
  stage: number;
  apply(b: Bench): Bench;
}

function faultsOf(v: GuideParts, profile: IGORBoardProfile): OracleFault[] {
  const out: OracleFault[] = [];
  const grid = v.grid;
  const exists = (h: Hole) =>
    isRail(h) ? grid.railHoleColumns.includes(h.index) : h.column >= 1 && h.column <= grid.columns;
  const board = v.placements.find((p) => p.ref === null)!;
  const headerAt = new Map(board.holes.map((h) => [strip(h.hole), railNodeOf(profile, h.pin_id.slice(h.pin_id.indexOf(".") + 1))]));
  const moveEnd = (id: string, end: "from" | "to", to: Hole) => (b: Bench): Bench => {
    const w = b.wires.get(id);
    if (w === undefined) return b;
    const wires = new Map(b.wires);
    wires.set(id, { ...w, [end]: to });
    return { ...b, wires };
  };
  v.stages.forEach((s, si) => {
    const ids = s.steps.flatMap((x) => (x.kind === "place-wire" ? [x.wire_id] : []));
    const mine = ids.map((id) => v.wires.find((w) => w.id === id)!) as Wire[];
    for (const w of mine) {
      out.push({ id: `missing:${w.id}`, stage: si, apply: (b) => ({ ...b, wires: new Map([...b.wires].filter(([k]) => k !== w.id)) }) });
      for (const end of ["from", "to"] as const) {
        const at = w[end];
        const side = isRail(at)
          ? [{ ...at, index: at.index - 1 }, { ...at, index: at.index + 1 }]
          : [{ ...at, column: at.column - 1 }, { ...at, column: at.column + 1 }];
        for (const n of side.filter(exists)) out.push({ id: `off:${w.id}.${end}>${hid(n)}`, stage: si, apply: moveEnd(w.id, end, n) });
        if (!isRail(at)) {
          const row = ROWS[ROWS.length - 1 - ROWS.indexOf(at.row)] as typeof at.row;
          const across: Hole = { breadboard: at.breadboard, column: at.column, half: ROWS.indexOf(row) < 5 ? "t" : "b", row };
          out.push({ id: `gap:${w.id}.${end}>${hid(across)}`, stage: si, apply: moveEnd(w.id, end, across) });
        }
      }
    }
    const swapPairs = new Set<string>();
    if (s.kind === "power") {
      const supply = (p: string) => mine.filter((w) => headerAt.get(strip(w.from)) === `rail:${p}` && isRail(w.to));
      for (const a of supply("3V3"))
        for (const b of supply("5V")) {
          const [x, y] = [a, b].sort((p, q) => (p.id < q.id ? -1 : 1));
          swapPairs.add(`${x.id}~${y.id}`);
          out.push({ id: `feeder-swap:${x.id}~${y.id}`, stage: si, apply: swapEnds(x.id, "from", y.id, "from") });
        }
    }
    for (let i = 0; i < mine.length; i++)
      for (let j = i + 1; j < mine.length; j++)
        for (const ea of ["from", "to"] as const)
          for (const eb of ["from", "to"] as const) {
            const [a, b] = [mine[i], mine[j]];
            if (strip(a[ea]) === strip(b[eb])) continue;
            if (ea === "from" && eb === "from" && swapPairs.has(`${a.id}~${b.id}`)) continue;
            out.push({ id: `swap:${a.id}.${ea}~${b.id}.${eb}`, stage: si, apply: swapEnds(a.id, ea, b.id, eb) });
          }
    for (const ref of s.steps.flatMap((x) => (x.kind === "place-part" ? [x.ref] : []))) {
      const p = v.placements.find((x) => x.ref === ref)!;
      if (p.kind !== "footprint" || new Set(p.holes.map((h) => h.pin_id)).size < 2) continue;
      const cols = p.holes.map((h) => (isRail(h.hole) ? 0 : h.hole.column));
      const [lo, hi] = [Math.min(...cols), Math.max(...cols)];
      const halves = new Set(p.holes.map((h) => (isRail(h.hole) ? "" : ROWS.indexOf(h.hole.row) < 5 ? "t" : "b")));
      const legs = p.holes.map((h) => {
        const hole = h.hole as Extract<Hole, { column: number }>;
        const row = halves.size > 1 ? (ROWS[ROWS.length - 1 - ROWS.indexOf(hole.row)] as typeof hole.row) : hole.row;
        return { pin: h.pin_id, hole: { breadboard: hole.breadboard, column: lo + hi - hole.column, half: ROWS.indexOf(row) < 5 ? "t" : "b", row } as Hole };
      });
      const key = (ls: { pin: string; hole: Hole }[]) => ls.map((l) => `${l.pin}@${strip(l.hole)}`).sort().join("|");
      if (key(legs) === key(p.holes.map((h) => ({ pin: h.pin_id, hole: h.hole })))) continue;
      out.push({ id: `rotate:${ref}`, stage: si, apply: (b) => (b.parts.has(ref) ? { ...b, parts: new Map(b.parts).set(ref, legs) } : b) });
    }
  });
  return out;
}

function swapEnds(a: string, ea: "from" | "to", b: string, eb: "from" | "to") {
  return (bench: Bench): Bench => {
    const wa = bench.wires.get(a);
    const wb = bench.wires.get(b);
    if (wa === undefined || wb === undefined) return bench;
    const wires = new Map(bench.wires);
    wires.set(a, { ...wa, [ea]: wb[eb] });
    wires.set(b, { ...wb, [eb]: wa[ea] });
    return { ...bench, wires };
  };
}

const ROLES = new WeakMap<ResolvedPlan, Map<string, string>>();
function rolesOnce(resolved: ResolvedPlan): Map<string, string> {
  const known = ROLES.get(resolved);
  if (known !== undefined) return known;
  const m = new Map<string, string>();
  for (const p of resolved.parts) for (const pin of p.pins) if (pin.role != null) m.set(`part:${p.ref}.${pin.id}`, pin.role);
  ROLES.set(resolved, m);
  return m;
}

const CIRCUITS = new WeakMap<ResolvedPlan, ReturnType<typeof buildCircuit>>();
function circuitOnce(resolved: ResolvedPlan): ReturnType<typeof buildCircuit> {
  const known = CIRCUITS.get(resolved);
  if (known !== undefined) return known;
  const c = buildCircuit(resolved);
  CIRCUITS.set(resolved, c);
  return c;
}

/**
 * The Glossary's Damaging_Fault as corrected after the 2026-11-29 review (B1), written again here
 * from the spec text, sharing no code with src/planner/faults: harm only along a path the as-built
 * circuit lacks: two rails joined; a part's power pin on a supply above its card's limit; a part
 * powered backwards; a board pin or a part output tied straight to a supply; an LED straight between
 * a source (supply rail or board pin) and a sink (GND or board pin); a polarised capacitor reversed
 * across a supply; a part output above the board pin limit tied straight to a board pin. A part with
 * a pin alone on its net (an open loop) is harmed by nothing. A reversed LED is not harm.
 */
function damaging(resolved: ResolvedPlan, keys: string[], a: Groups, f: Groups): boolean {
  const railList = resolved.board.power.rails;
  const rails = railList.map((r) => `rail:${r.provides}`);
  const vmax = (rail: string) => railList.find((r) => `rail:${r.provides}` === rail)?.max_v ?? 0;
  const isSupply = (rail: string) => vmax(rail) > 0;
  const pinLimit = resolved.board.gpio_electrical?.abs_max_v ?? null;
  const same = (g: Groups, x: string, y: string) => g.find(x) === g.find(y);
  for (const x of rails) for (const y of rails) if (x < y && same(f, x, y) && !same(a, x, y)) return true;
  const partRef = (k: string) => (k.startsWith("part:") ? k.slice(5).split(".")[0] : null);
  const roleOf = (k: string) => rolesOnce(resolved).get(k) ?? null;
  const railsAt = (g: Groups, k: string) => rails.filter((r) => same(g, r, k));
  const sizes = new Map<string, number>();
  for (const k of keys) sizes.set(f.find(k), (sizes.get(f.find(k)) ?? 0) + 1);
  const alone = (k: string) => sizes.get(f.find(k)) === 1;
  const openPart = (ref: string) => (pinsByRef.get(ref) ?? []).some(alone);
  const pinsByRef = new Map<string, string[]>();
  for (const k of keys) {
    const ref = partRef(k);
    if (ref !== null) pinsByRef.set(ref, [...(pinsByRef.get(ref) ?? []), k]);
  }
  const refs = [...pinsByRef.keys()];
  const output = (k: string) => ["digital-out", "pulse-out", "analog-out"].includes(roleOf(k) ?? "");
  for (const ref of refs) {
    if (openPart(ref)) continue;
    const card = resolved.parts.find((p) => p.ref === ref)?.card ?? null;
    const limit = card?.electrical.supply?.abs_max_v ?? card?.electrical.supply?.max_v ?? null;
    const pins = pinsByRef.get(ref) ?? [];
    const power = pins.filter((k) => roleOf(k) === "power");
    const ground = pins.filter((k) => roleOf(k) === "ground");
    for (const k of power) for (const r of railsAt(f, k)) if (isSupply(r) && !railsAt(a, k).includes(r) && limit !== null && vmax(r) > limit) return true;
    const top = Math.max(0, ...power.flatMap((k) => railsAt(f, k).map(vmax)));
    for (const g of ground) {
      const up = railsAt(f, g).filter((r) => isSupply(r) && !railsAt(a, g).includes(r));
      if (up.length > 0 && power.length > 0 && (power.some((k) => railsAt(f, k).some((r) => !isSupply(r))) || top < Math.max(...up.map(vmax)))) return true;
    }
  }
  for (const k of keys) {
    if (k.startsWith("rail:")) continue;
    const board = k.startsWith("board:");
    if (!board && !output(k)) continue;
    if (!board && openPart(partRef(k) as string)) continue;
    if (railsAt(f, k).some((r) => isSupply(r) && !railsAt(a, k).includes(r))) return true;
  }
  const circuit = circuitOnce(resolved);
  const boardPins = keys.filter((k) => k.startsWith("board:"));
  for (const d of circuit.diodes) {
    if (!refs.includes(d.ref) || openPart(d.ref)) continue;
    const iface = resolved.parts.find((p) => p.ref === d.ref)?.card?.interface as { load_kind?: string; passive_kind?: string } | undefined;
    if (iface?.load_kind === "led") {
      const src = (g: Groups) => [...railsAt(g, d.anode).filter(isSupply), ...boardPins.filter((b) => same(g, b, d.anode))];
      const snk = (g: Groups) => [...railsAt(g, d.cathode).filter((r) => !isSupply(r)), ...boardPins.filter((b) => same(g, b, d.cathode))];
      const [s1, k1] = [src(f), snk(f)];
      const before = src(a).length > 0 && snk(a).length > 0;
      if (s1.length > 0 && k1.length > 0 && !before && !(s1.length === 1 && k1.length === 1 && s1[0] === k1[0])) return true;
    } else if (iface?.passive_kind === "capacitor") {
      const plus = railsAt(f, d.anode);
      const minus = railsAt(f, d.cathode);
      const wasReversed = railsAt(a, d.anode).length > 0 && Math.max(0, ...railsAt(a, d.cathode).map(vmax)) > Math.max(0, ...railsAt(a, d.anode).map(vmax));
      if (plus.length > 0 && minus.length > 0 && Math.max(0, ...minus.map(vmax)) > Math.max(0, ...plus.map(vmax)) && !wasReversed) return true;
    }
  }
  if (pinLimit !== null) {
    for (const k of keys) {
      if (!output(k)) continue;
      const ref = partRef(k) as string;
      if (openPart(ref)) continue;
      const level = Math.max(0, ...(pinsByRef.get(ref) ?? []).filter((p) => roleOf(p) === "power").flatMap((p) => railsAt(f, p).map(vmax)));
      if (level > pinLimit && boardPins.some((b) => same(f, b, k) && !same(a, b, k))) return true;
    }
  }
  return false;
}

/** A damaging fault (by the oracle's own enumeration) at the end of stage `at`'s wiring. */
export interface OraclePair {
  fault: string;
  from: number;
  at: number;
}

/** Every damaging (fault, stage) pair of a guide, by the oracle. */
export function oraclePairs(v: GuideParts, resolved: ResolvedPlan): OraclePair[] {
  const board = v.placements.find((p) => p.ref === null)!;
  const faults = faultsOf(v, resolved.board);
  const out: OraclePair[] = [];
  const bench: Bench = { parts: new Map(), wires: new Map() };
  v.stages.forEach((s, t) => {
    for (const x of s.steps) {
      if (x.kind === "place-part") bench.parts.set(x.ref, v.placements.find((p) => p.ref === x.ref)!.holes.map((h) => ({ pin: h.pin_id, hole: h.hole })));
      if (x.kind === "place-wire") {
        const w = v.wires.find((y) => y.id === x.wire_id)!;
        bench.wires.set(w.id, { from: w.from, to: w.to });
      }
    }
    const asBuilt = groupsOf(bench, board, resolved.board);
    const keys = [
      ...new Set([
        ...board.holes.map((h) => railNodeOf(resolved.board, h.pin_id.slice(h.pin_id.indexOf(".") + 1))),
        ...[...bench.parts].flatMap(([ref, legs]) => legs.map((l) => `part:${ref}.${l.pin}`)),
      ]),
    ].sort();
    for (const f of faults) {
      if (f.stage > t) continue;
      const faulted = groupsOf(f.apply(bench), board, resolved.board);
      if (damaging(resolved, keys, asBuilt, faulted)) out.push({ fault: f.id, from: f.stage, at: t });
    }
  });
  return out;
}

/** A gate that counts as protection: part-alone or unpowered, not a label check. */
export const protecting = (g: GuideGate) => (g.phase === "part-alone" || g.phase === "unpowered") && g.kind !== "label-confirm";

/** The pairs no protecting gate among `gates` catches in time (a gate of a stage from the fault's stage to the damaged one). */
export function uncaught(v: Pick<GuideParts, "stages">, pairs: readonly OraclePair[], gates: readonly GuideGate[]): OraclePair[] {
  const stageOfGate = new Map<string, number>();
  v.stages.forEach((s, i) => s.steps.forEach((x) => x.kind === "gate" && stageOfGate.set(x.gate_id, i)));
  const catchers = new Map<string, number[]>();
  for (const g of gates) {
    if (!protecting(g)) continue;
    for (const e of g.fault_signature) catchers.set(e.id, [...(catchers.get(e.id) ?? []), stageOfGate.get(g.id)!]);
  }
  return pairs.filter((p) => !(catchers.get(p.fault) ?? []).some((g) => g >= p.from && g <= p.at));
}

/** Property 6 over `gates` (all the guide's gates by default); returns the number of damaging pairs seen. */
export function checkCovered(v: GuideParts, resolved: ResolvedPlan, label: string, gates: readonly GuideGate[] = v.gates): number {
  const pairs = oraclePairs(v, resolved);
  const missed = uncaught(v, pairs, gates);
  expect(
    missed.map((p) => `${label}: damaging fault ${p.fault} (stage ${v.stages[p.from].id}) is not caught by stage ${v.stages[p.at].id}`),
  ).toEqual([]);
  return pairs.length;
}
