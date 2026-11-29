/**
 * Essential checks (planner addition to Requirement 11, recorded in
 * docs/kiro-log.md, "essential checks"). Pure.
 *
 * Property 6 asks that every damaging fault be caught by an unpowered meter
 * check before the power-on at which it can do damage. The planner derives far
 * more checks than that needs. This picks, over the planner's own fault
 * enumeration and each gate's fault signature, a minimal set of protecting
 * gates that still catches every damaging fault:
 *
 * - The universe is every pair (fault f of stage s, stage t >= s) for which f
 *   is damaging at the end of stage t's wiring (the Damaging_Fault test of
 *   `damage`). A protecting gate of stage g covers the pair when s <= g <= t and
 *   f is in its signature (the same test as `checkGuideCoverage`).
 * - Stage by stage, greedily: the gate that covers the most uncovered pairs of
 *   stage t; ties go to the gate easiest for a person (continuity, then the
 *   no-beep isolation check, then resistance, then diode mode; board pins, holes
 *   and rails before a part's own leg; no button to hold), then to the current
 *   stage, then by id.
 * - Then, hardest gate first, any chosen gate whose pairs are all covered by
 *   the others is dropped, so removing any one remaining gate leaves a damaging
 *   fault uncaught (the set is irreducible, not only small).
 *
 * Chosen gates are `required: true, purpose: "essential"`. Label checks are
 * required (`labels`); a stage's checks with power and self-tests are required
 * (`confirm`: they are how the person knows the stage works) and carry
 * `troubleshoot`: the stage's other meter checks that would explain one of its
 * faults, ranked first by how many still-possible faults (in no essential
 * gate's signature, so not ruled out by a check that passed) each explains,
 * then by how many of the stage's faults, then by effort; `explains` is the
 * second count.
 * Every other gate stays in the guide, `required: false, purpose:
 * "troubleshooting"`.
 */
import type { GuideGate } from "../../parts";
import type { ResolvedPlan } from "../../rules";
import type { Elements } from "../gates/as-built";
import type { GateRead } from "../gates/place";
import { compareText } from "../types";
import { damage, protects } from "./coverage";
import type { Fault } from "./enumerate";
import type { FaultBench } from "./signature";

export interface EssentialContext {
  resolved: ResolvedPlan;
  elements: Elements;
  bench: FaultBench;
}

/** A damaging fault at the end of one stage's wiring. */
export interface DamagePair {
  fault: string;
  /** Stage index of the fault. */
  from: number;
  /** Stage index whose power-on it would damage. */
  at: number;
}

const KIND_COST: Readonly<Record<string, number>> = { continuity: 0, isolation: 1, resistance: 2, diode: 3 };

/** How hard a gate is for a person: lower is easier. */
export function effort(g: GuideGate): number {
  const kind = KIND_COST[g.kind] ?? 4;
  const legs = [g.red_node, g.black_node].filter((n) => n !== null && n.startsWith("part:")).length;
  const hold = g.user_action !== null && /\bhold\b/i.test(g.user_action) ? 1 : 0;
  return kind * 4 + legs + hold * 2;
}

/** Every damaging (fault, stage) pair of the build. */
export function damagePairs(faults: readonly Fault[], ctx: EssentialContext): DamagePair[] {
  const timeline = ctx.bench.timeline;
  const out: DamagePair[] = [];
  for (let t = 0; t < timeline.stages.length; t++) {
    const end = timeline.end(t);
    const asBuilt = timeline.at(end);
    for (const f of faults) {
      const s = timeline.indexOf(f.stage);
      if (s > t) continue;
      if (damage(asBuilt, ctx.bench.faulted(f, end), ctx) !== null) out.push({ fault: f.id, from: s, at: t });
    }
  }
  return out;
}

interface Candidate {
  id: string;
  stage: number;
  effort: number;
  signature: ReadonlySet<string>;
}

const pairKey = (p: DamagePair) => `${p.fault}@${p.at}`;
const covers = (c: Candidate, p: DamagePair) => c.stage >= p.from && c.stage <= p.at && c.signature.has(p.fault);

/** The essential gate ids: a minimal, irreducible set of protecting gates covering every pair. */
export function chooseEssential(reads: readonly GateRead[], pairs: readonly DamagePair[]): Set<string> {
  const candidates: Candidate[] = reads
    .filter((r) => protects(r) && r.gate.fault_signature.length > 0)
    .map((r) => ({ id: r.gate.id, stage: r.moment.stage, effort: effort(r.gate), signature: new Set(r.gate.fault_signature.map((e) => e.id)) }));
  const chosen = new Map<string, Candidate>();
  const covered = new Set<string>();
  const stages = [...new Set(pairs.map((p) => p.at))].sort((a, b) => a - b);
  for (const t of stages) {
    const open = pairs.filter((p) => p.at === t && !covered.has(pairKey(p)));
    let left = open;
    while (left.length > 0) {
      let best: { c: Candidate; n: number } | null = null;
      for (const c of candidates) {
        if (c.stage > t || chosen.has(c.id)) continue;
        const n = left.filter((p) => covers(c, p)).length;
        if (n === 0) continue;
        if (best === null || better(c, n, best.c, best.n, t)) best = { c, n };
      }
      if (best === null) throw new Error(`no protecting gate catches damaging fault ${left[0].fault} before stage ${t} is powered`);
      chosen.set(best.c.id, best.c);
      for (const p of pairs) if (covers(best.c, p)) covered.add(pairKey(p));
      left = left.filter((p) => !covers(best.c, p));
    }
  }
  // Drop any chosen gate the others make redundant, hardest first.
  const order = [...chosen.values()].sort((a, b) => b.effort - a.effort || b.stage - a.stage || compareText(b.id, a.id));
  for (const c of order) {
    const rest = [...chosen.values()].filter((x) => x.id !== c.id);
    if (pairs.every((p) => !covers(c, p) || rest.some((x) => covers(x, p)))) chosen.delete(c.id);
  }
  return new Set(chosen.keys());
}

function better(c: Candidate, n: number, b: Candidate, bn: number, t: number): boolean {
  if (n !== bn) return n > bn;
  if (c.effort !== b.effort) return c.effort < b.effort;
  const here = (x: Candidate) => (x.stage === t ? 0 : 1);
  if (here(c) !== here(b)) return here(c) < here(b);
  return compareText(c.id, b.id) < 0;
}

/** Root stage id of a stage (a Sub_Stage's parent). */
function familyOf(stage: { id: string; parent: string | null }): string {
  return stage.parent ?? stage.id;
}

/**
 * Every read with `required`, `purpose` and (on confirm gates) `troubleshoot`
 * filled in, by the rule at the top of this file.
 */
export function markEssential(reads: readonly GateRead[], faults: readonly Fault[], ctx: EssentialContext): GateRead[] {
  const pairs = damagePairs(faults, ctx);
  const essential = chooseEssential(reads, pairs);
  const stages = ctx.bench.timeline.stages;
  const ruledOut = new Set(reads.filter((r) => essential.has(r.gate.id)).flatMap((r) => r.gate.fault_signature.map((e) => e.id)));
  const stageOfFault = new Map(faults.map((f) => [f.id, ctx.bench.timeline.indexOf(f.stage)] as const));

  return reads.map((r) => {
    const g = r.gate;
    if (essential.has(g.id)) return { ...r, gate: { ...g, required: true, purpose: "essential" as const } };
    if (g.kind === "label-confirm") return { ...r, gate: { ...g, required: true, purpose: "labels" as const } };
    if (g.phase === "powered" || g.phase === "self-test") {
      const t = r.moment.stage;
      const family = familyOf(stages[t]);
      const inFamily = (i: number) => i <= t && familyOf(stages[i]) === family;
      const ranked = reads
        .filter((x) => x.gate.id !== g.id && !essential.has(x.gate.id) && x.gate.fault_signature.length > 0 && inFamily(x.moment.stage))
        .map((x) => {
          const mine = x.gate.fault_signature.filter((e) => inFamily(stageOfFault.get(e.id) ?? -1));
          return { gate: x.gate.id, effort: effort(x.gate), open: mine.filter((e) => !ruledOut.has(e.id)).length, explains: mine.length };
        })
        .filter((x) => x.explains > 0)
        .sort((a, b) => b.open - a.open || b.explains - a.explains || a.effort - b.effort || compareText(a.gate, b.gate))
        .map(({ gate, explains }) => ({ gate, explains }));
      return { ...r, gate: { ...g, required: true, purpose: "confirm" as const, troubleshoot: ranked } };
    }
    return { ...r, gate: { ...g, required: false, purpose: "troubleshooting" as const } };
  });
}
