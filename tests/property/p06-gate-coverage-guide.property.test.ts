import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { GuideGate, Hole, IGORBoardProfile, Placement, Wire } from "../../src/parts";
import { gridOf, planBuild, planGuideParts } from "../../src/planner";
import type { GuideParts } from "../../src/planner";
import { acceptFixes, buildCircuit, checkPlan, resolvePlan } from "../../src/rules";
import type { ResolvedPlan } from "../../src/rules";
import { arbRulePlan } from "./arbitraries/rule-plan";
import { fcParams } from "./helpers/fc-config";
import { loadRealLibrary } from "./helpers/real-library";

// Feature: planner, Property 6: Every damaging fault is caught before its stage is powered
// **Validates: Requirements 11.2, 11.3, 11.4**
/**
 * Oracle, written from the spec and sharing no code with src/planner/faults:
 * from the guide's own placements, wires and steps it rebuilds each stage's
 * build (its own strip keys and union-find), enumerates the single faults of
 * Requirement 10.1 by the planner's documented ids, and classifies each one
 * with the Glossary's Damaging_Fault at the end of the wiring of its stage and
 * of every later stage. Every damaging fault must appear in the
 * `fault_signature` of a part-alone or unpowered, non-label gate of a stage
 * from the fault's own stage up to that stage, so it is caught before the
 * power-on at which it can do damage. When the planner refuses with
 * GUIDE_COVERAGE_GAP, the problem must name a fault and a stage.
 *
 * Source: the planner pipeline through task group 5 (`planGuideParts`) on
 * rule-checked plans; and (planner-3) the final guide of `planBuild` as a
 * second source on smaller plans, read with the same oracle.
 */

const real = loadRealLibrary();
const context = { library: real.library, validator: real.validator };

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

/** The Glossary's Damaging_Fault, from node keys only. */
function damaging(resolved: ResolvedPlan, keys: string[], a: Groups, f: Groups): boolean {
  const rails = resolved.board.power.rails.map((r) => `rail:${r.provides}`);
  const supplies = resolved.board.power.rails.filter((r) => r.max_v > 0).map((r) => `rail:${r.provides}`);
  for (const x of rails) for (const y of rails) if (x < y && f.find(x) === f.find(y) && a.find(x) !== a.find(y)) return true;
  const roleOf = (k: string) => {
    if (!k.startsWith("part:")) return null;
    const [ref, pin] = k.slice(5).split(".");
    return resolved.parts.find((p) => p.ref === ref)?.pins.find((p) => p.id === pin)?.role ?? null;
  };
  const reach = (g: Groups, k: string, set: string[]) => set.filter((r) => g.find(r) === g.find(k));
  for (const k of keys) {
    if (k.startsWith("rail:")) continue;
    const role = roleOf(k);
    const set = role === "power" || role === "ground" ? rails : supplies;
    if (reach(f, k, set).some((r) => !reach(a, k, set).includes(r))) return true;
  }
  const circuit = buildCircuit(resolved);
  const placed = new Set(keys.filter((k) => k.startsWith("part:")).map((k) => k.slice(5).split(".")[0]));
  const others = (g: Groups, node: string, skip: Set<string>) =>
    keys.filter((k) => k !== node && !(k.startsWith("part:") && skip.has(k.slice(5).split(".")[0])) && g.find(k) === g.find(node)).join("|");
  for (const d of circuit.diodes) {
    if (!placed.has(d.ref)) continue;
    const own = new Set([d.ref]);
    const [aa, ac, fa, fc] = [others(a, d.anode, own), others(a, d.cathode, own), others(f, d.anode, own), others(f, d.cathode, own)];
    if (aa !== ac && (aa + ac).length > 0 && fa === ac && fc === aa) return true;
  }
  const resistors = new Set(circuit.resistors.map((r) => r.ref));
  const within = (x: string, y: string) => x === "" || x.split("|").every((k) => y.split("|").includes(k));
  for (const r of circuit.resistors) {
    if (!placed.has(r.ref)) continue;
    const [ra, rb, fa, fb] = [others(a, r.a, resistors), others(a, r.b, resistors), others(f, r.a, resistors), others(f, r.b, resistors)];
    if (!((within(ra, fa) && within(rb, fb)) || (within(ra, fb) && within(rb, fa)))) return true;
  }
  return false;
}

function checkCovered(v: GuideParts, resolved: ResolvedPlan, label: string): number {
  const board = v.placements.find((p) => p.ref === null)!;
  const faults = faultsOf(v, resolved.board);
  const protecting = (g: GuideGate) => (g.phase === "part-alone" || g.phase === "unpowered") && g.kind !== "label-confirm";
  const stageOfGate = new Map<string, number>();
  v.stages.forEach((s, i) => s.steps.forEach((x) => x.kind === "gate" && stageOfGate.set(x.gate_id, i)));
  const catchers = new Map<string, number[]>();
  for (const g of v.gates) {
    if (!protecting(g)) continue;
    for (const e of g.fault_signature) catchers.set(e.id, [...(catchers.get(e.id) ?? []), stageOfGate.get(g.id)!]);
  }
  let damagingCount = 0;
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
      if (!damaging(resolved, keys, asBuilt, faulted)) continue;
      damagingCount++;
      const by = catchers.get(f.id) ?? [];
      expect(by.some((g) => g >= f.stage && g <= t), `${label}: damaging fault ${f.id} (stage ${v.stages[f.stage].id}) is not caught by stage ${s.id}`).toBe(true);
    }
  });
  return damagingCount;
}

describe("planner P6: every damaging fault is caught before power", () => {
  it("holds for every guide the planner writes; a refusal names the fault and the stage", () => {
    let guides = 0;
    let damagingSeen = 0;
    fc.assert(
      fc.property(arbRulePlan(real.library), (generated) => {
        let plan = generated;
        let check = checkPlan(plan, context);
        if (!check.buildable) {
          const accepted = acceptFixes(plan, context);
          if (!accepted.result.buildable) return;
          plan = accepted.plan;
          check = accepted.result;
        }
        const resolved = resolvePlan(plan, real.library).resolved;
        if (resolved === null) return;
        const r = planGuideParts(resolved, check);
        if ("blocker" in r) {
          if (r.blocker.code === "GUIDE_COVERAGE_GAP") expect(r.blocker.reason).toMatch(/^Damaging fault \S+ \(.+\) of stage S\d+\w* /);
          return;
        }
        guides++;
        damagingSeen += checkCovered(r.value, resolved, plan.title);
      }),
      fcParams(),
    );
    expect(guides).toBeGreaterThan(0);
    expect(damagingSeen).toBeGreaterThan(0);
  }, 60000);

  it("holds for the final guide of planBuild (second source, smaller plans)", () => {
    let guides = 0;
    fc.assert(
      fc.property(arbRulePlan(real.library, 2), (generated) => {
        let plan = generated;
        let check = checkPlan(plan, context);
        if (!check.buildable) {
          const accepted = acceptFixes(plan, context);
          if (!accepted.result.buildable) return;
          plan = accepted.plan;
          check = accepted.result;
        }
        const resolved = resolvePlan(plan, real.library).resolved;
        if (resolved === null) return;
        const r = planBuild(plan, context);
        if (!r.ok) return;
        // The oracle reads the grid, stages, gates, placements and wires: all from the guide and the board.
        const g = r.guide;
        const v = { grid: gridOf(resolved.board), stages: g.stages, gates: g.gates, placements: g.placements, wires: g.wires } as unknown as GuideParts;
        guides++;
        checkCovered(v, resolved, `${plan.title} (planBuild)`);
      }),
      fcParams(),
    );
    expect(guides).toBeGreaterThan(0);
  }, 60000);
});
