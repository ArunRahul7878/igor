/**
 * Coverage of damaging faults (spec planner, Requirement 11). Pure.
 *
 * Damaging_Fault (Glossary), decided from node keys only (11.1): after the
 * fault, two different rails (supply or ground) are joined; a part pin with role
 * `power` or `ground` reaches a rail it does not reach in the As_Built_Circuit; a
 * board GPIO pin or a part signal pin reaches a supply rail it does not reach; a
 * polarised part's two pins sit on each other's nets; or a resistor no longer
 * joins the nets its two legs reach (one leg no longer reaches its net; a resistor
 * turned end for end still joins the same two nets and is not damaging).
 *
 * A fault of stage s exists from the moment it is built, and every later stage's
 * power-on finds it too, so it is classified at the end of the wiring of s and of
 * every later stage t; each time it is damaging there, a part-alone or unpowered
 * gate of a stage from s to t must hold it in its signature (11.2) — that is, it
 * is caught before the first power-on at which it can do damage. Powered,
 * self-test and label-confirm gates never count (11.6).
 *
 * When no gate catches it, IGOR adds one unpowered isolation gate after the last
 * wire of stage t, between a node that reaches a new rail in the faulted circuit
 * and that rail, if the meter tells the two circuits apart (11.3, source
 * `planner-isolation`, 11.5). Otherwise GUIDE_COVERAGE_GAP names the fault and
 * the stage (11.4), and there is no guide.
 */
import type { GuideGate, Hole, Placement } from "../../parts";
import { labelNode } from "../../rules";
import type { ResolvedPlan } from "../../rules";
import { compareText, plannerBlocker } from "../types";
import type { PlannerProblem } from "../types";
import type { Elements, MeteredCircuit } from "../gates/as-built";
import { SOURCE_ISOLATION, holeOfNode, partOfNode } from "../gates/place";
import type { GateRead } from "../gates/place";
import { readAt } from "../gates/reading";
import { faultSentence } from "../words";
import type { FaultWordsContext } from "../words";
import type { Fault } from "./enumerate";
import type { FaultBench } from "./signature";
import { signatureOf } from "./signature";

export const COVERAGE_RULE = "coverage";

export interface CoverageContext {
  resolved: ResolvedPlan;
  placements: readonly Placement[];
  elements: Elements;
  bench: FaultBench;
  words: FaultWordsContext;
}

/** Node keys of a circuit (not strips), sorted. */
function nodeKeys(c: MeteredCircuit): string[] {
  const out = new Set<string>();
  for (const e of c.circuit.edges) for (const n of [e.a, e.b]) if (!n.startsWith("strip:")) out.add(n);
  return [...out].sort(compareText);
}

/** Rail nodes of the board (`rail:<provides>`), sorted. */
function railNodes(resolved: ResolvedPlan): string[] {
  return [...new Set(resolved.board.power.rails.map((r) => `rail:${r.provides}`))].sort(compareText);
}

function railsAt(c: MeteredCircuit, rails: readonly string[], node: string): string[] {
  const root = c.nets.root(node);
  return rails.filter((r) => c.nets.root(r) === root);
}

/** The other node keys on a node's net, without the pins of the parts in `skip`. */
function company(c: MeteredCircuit, keys: readonly string[], node: string, skip: ReadonlySet<string>): string[] {
  const root = c.nets.root(node);
  return keys.filter((k) => {
    const ref = partOfNode(k);
    return k !== node && (ref === null || !skip.has(ref)) && c.nets.root(k) === root;
  });
}

const subset = (a: readonly string[], b: readonly string[]) => a.every((x) => b.includes(x));

/** Why a fault is damaging (11.1), or null when it is not: the first harm `damages` finds. */
export function damage(asBuilt: MeteredCircuit, faulted: MeteredCircuit, ctx: Pick<CoverageContext, "resolved" | "elements">): string | null {
  return harms(asBuilt, faulted, ctx, false)[0] ?? null;
}

/**
 * Every harm of a fault (11.1), in a fixed order: two rails joined; a part's power or ground pin,
 * a board GPIO pin or a part signal pin reaching a rail it should not; a polarised part reversed;
 * a resistor no longer reaching its net. `damage` is its first element. Built for a bench with
 * several things wrong at once (the Workbench): a reversed diode is told apart from another part
 * that moved, whose pins are left out of the comparison as a resistor's already are.
 */
export function damages(asBuilt: MeteredCircuit, faulted: MeteredCircuit, ctx: Pick<CoverageContext, "resolved" | "elements">): string[] {
  return harms(asBuilt, faulted, ctx, true);
}

/** Strip each part pin sits on, from a circuit's pin-to-strip edges. */
function pinStrips(c: MeteredCircuit): Map<string, string> {
  const out = new Map<string, string>();
  for (const e of c.circuit.edges) {
    if (e.a.startsWith("part:") && e.b.startsWith("strip:")) out.set(e.a, e.b);
    else if (e.b.startsWith("part:") && e.a.startsWith("strip:")) out.set(e.b, e.a);
  }
  return out;
}

/** Refs of parts with a leg in a different strip in the faulted circuit (a part moved or turned). */
function movedRefs(asBuilt: MeteredCircuit, faulted: MeteredCircuit): Set<string> {
  const before = pinStrips(asBuilt);
  const after = pinStrips(faulted);
  const out = new Set<string>();
  for (const [pin, strip] of before) if (after.get(pin) !== strip) out.add(pin.slice("part:".length, pin.indexOf(".")));
  for (const pin of after.keys()) if (!before.has(pin)) out.add(pin.slice("part:".length, pin.indexOf(".")));
  return out;
}

function harms(asBuilt: MeteredCircuit, faulted: MeteredCircuit, ctx: Pick<CoverageContext, "resolved" | "elements">, all: boolean): string[] {
  const out: string[] = [];
  const found = (why: string): boolean => {
    out.push(why);
    return !all;
  };
  const rails = railNodes(ctx.resolved);
  for (let i = 0; i < rails.length; i++) {
    for (let j = i + 1; j < rails.length; j++) {
      const [a, b] = [rails[i], rails[j]];
      if (faulted.nets.root(a) === faulted.nets.root(b) && asBuilt.nets.root(a) !== asBuilt.nets.root(b)) if (found(`${a} joined to ${b}`)) return out;
    }
  }
  const keys = nodeKeys(asBuilt);
  const roleOf = (node: string): string | null => {
    const ref = partOfNode(node);
    if (ref === null) return null;
    const pin = node.slice(`part:${ref}.`.length);
    return ctx.resolved.parts.find((p) => p.ref === ref)?.pins.find((p) => p.id === pin)?.role ?? null;
  };
  for (const n of keys) {
    if (n.startsWith("rail:")) continue;
    const before = railsAt(asBuilt, rails, n);
    const after = railsAt(faulted, rails, n);
    const role = roleOf(n);
    if (role === "power" || role === "ground") {
      const extra = after.filter((r) => !before.includes(r));
      if (extra.length > 0 && found(`${n} reaches ${extra.join(", ")}`)) return out;
      continue;
    }
    const supplyBefore = asBuilt.nets.supplyRailsAt(n);
    const supplyAfter = faulted.nets.supplyRailsAt(n);
    const extra = supplyAfter.filter((r) => !supplyBefore.includes(r));
    if (extra.length > 0 && found(`${n} reaches ${extra.join(", ")}`)) return out;
  }
  const placed = new Set(keys.map(partOfNode).filter((r): r is string => r !== null));
  // A diode's ends are compared by what else is on their nets, leaving out the pins of any other part
  // that moved (with one planner fault, only the diode itself can have moved, so nothing changes there).
  const moved = movedRefs(asBuilt, faulted);
  for (const d of ctx.elements.diodes) {
    if (!placed.has(d.ref)) continue;
    const skip = new Set([d.ref, ...[...moved].filter((r) => r !== d.ref)]);
    const aA = company(asBuilt, keys, d.anode, skip);
    const aC = company(asBuilt, keys, d.cathode, skip);
    const fA = company(faulted, keys, d.anode, skip);
    const fC = company(faulted, keys, d.cathode, skip);
    const differ = aA.join("|") !== aC.join("|");
    if (differ && aC.length + aA.length > 0 && fA.join("|") === aC.join("|") && fC.join("|") === aA.join("|")) if (found(`${d.ref} reversed`)) return out;
  }
  // Resistor legs are compared by what else is on their nets, resistors aside: a resistor turned
  // end for end, or two resistors of a divider swapping ends, still join the same nets.
  const resistorRefs = new Set(ctx.elements.resistors.map((r) => r.ref));
  for (const r of ctx.elements.resistors) {
    if (!placed.has(r.ref)) continue;
    const a = company(asBuilt, keys, r.a, resistorRefs);
    const b = company(asBuilt, keys, r.b, resistorRefs);
    const fa = company(faulted, keys, r.a, resistorRefs);
    const fb = company(faulted, keys, r.b, resistorRefs);
    const straight = subset(a, fa) && subset(b, fb);
    const turned = subset(a, fb) && subset(b, fa);
    if (!straight && !turned && found(`${r.ref} no longer reaches its net`)) return out;
  }
  return out;
}

/** True when the fault changes which node keys are joined (it can matter before power). */
export function changesNets(asBuilt: MeteredCircuit, faulted: MeteredCircuit): boolean {
  const keys = nodeKeys(asBuilt);
  const groups = (c: MeteredCircuit) => {
    const by = new Map<string, string[]>();
    for (const k of keys) {
      const r = c.nets.root(k);
      by.set(r, [...(by.get(r) ?? []), k]);
    }
    return [...by.values()].map((g) => g.join("=")).sort(compareText).join("|");
  };
  return groups(asBuilt) !== groups(faulted);
}

/** A read counts as protection (11.2, 11.6). */
export function protects(read: GateRead): boolean {
  return (read.gate.phase === "part-alone" || read.gate.phase === "unpowered") && read.gate.kind !== "label-confirm";
}

/**
 * Requirement 11.2-11.6. Returns every read (with any added isolation gates and
 * their signatures) or the coverage blocker.
 */
export function checkGuideCoverage(
  reads: readonly GateRead[],
  faultsByStage: ReadonlyMap<string, readonly Fault[]>,
  ctx: CoverageContext,
): { reads: GateRead[]; added: GateRead[] } | { blocker: PlannerProblem } {
  const timeline = ctx.bench.timeline;
  const all = [...faultsByStage.values()].flat();
  const out = [...reads];
  const added: GateRead[] = [];
  const caughtBy = new Map<string, number[]>(); // fault id -> stage indexes of protecting gates holding it
  const note = (r: GateRead) => {
    if (!protects(r)) return;
    const s = timeline.indexOf(r.stageId);
    for (const e of r.gate.fault_signature) caughtBy.set(e.id, [...(caughtBy.get(e.id) ?? []), s]);
  };
  out.forEach(note);

  for (let t = 0; t < timeline.stages.length; t++) {
    const end = timeline.end(t);
    const asBuilt = timeline.at(end);
    for (const f of all) {
      const s = timeline.indexOf(f.stage);
      if (s > t) continue;
      // Caught already: no need to classify it.
      if ((caughtBy.get(f.id) ?? []).some((g) => g >= s && g <= t)) continue;
      const faulted = ctx.bench.faulted(f, end);
      const why = damage(asBuilt, faulted, ctx);
      if (why === null) continue;
      const gate = isolationGate(f, t, asBuilt, faulted, ctx, new Set(out.map((r) => r.gate.id)));
      if (gate === null) {
        const { sentence } = faultSentence(f, ctx.words);
        return {
          blocker: plannerBlocker("GUIDE_COVERAGE_GAP", COVERAGE_RULE, {
            refs: "ref" in f.suspect ? [f.suspect.ref] : [],
            message: `No meter check before power-on in stage ${timeline.stages[t].id} would catch this mistake: ${sentence} IGOR will not write a guide with that gap.`,
            reason: `Damaging fault ${f.id} (${why}) of stage ${f.stage} is in no part-alone or unpowered gate's signature up to stage ${timeline.stages[t].id}, and no isolation gate tells it apart.`,
          }),
        };
      }
      const signed = { ...gate, gate: { ...gate.gate, fault_signature: signatureOf(gate, all, ctx.bench, ctx.words) } };
      if (!signed.gate.fault_signature.some((e) => e.id === f.id)) throw new Error(`isolation gate ${gate.gate.id} does not catch ${f.id}`);
      out.push(signed);
      added.push(signed);
      note(signed);
    }
  }
  return { reads: out, added };
}

/** 11.3: an isolation gate between a node that reaches a new rail and that rail, read after stage t's last wire. */
function isolationGate(
  f: Fault,
  t: number,
  asBuilt: MeteredCircuit,
  faulted: MeteredCircuit,
  ctx: CoverageContext,
  taken: ReadonlySet<string>,
): GateRead | null {
  const timeline = ctx.bench.timeline;
  const board = ctx.resolved.board;
  const rails = railNodes(ctx.resolved);
  const headerHoles = new Map<string, { header: string; label: string; hole: Hole }[]>();
  for (const h of ctx.placements.find((p) => p.ref === null)?.holes ?? []) {
    const dot = h.pin_id.indexOf(".");
    const label = h.pin_id.slice(dot + 1);
    const node = labelNode(label, board);
    headerHoles.set(node, [...(headerHoles.get(node) ?? []), { header: h.pin_id.slice(0, dot), label, hole: h.hole }]);
  }
  const stageId = timeline.stages[t].id;
  for (const n of nodeKeys(asBuilt)) {
    if (n.startsWith("rail:")) continue;
    const extra = railsAt(faulted, rails, n).filter((r) => !railsAt(asBuilt, rails, n).includes(r));
    for (const rail of extra) {
      const ref = partOfNode(n);
      const near = ref === null ? null : (ctx.placements.find((p) => p.ref === ref)?.breadboard ?? null);
      const red = holeOfNode(n, ctx.placements, { holes: headerHoles }, near);
      const black = holeOfNode(rail, ctx.placements, { holes: headerHoles }, near);
      if (red === null || black === null) continue;
      const points = { red: n, black: rail };
      const normal = readAt("continuity", points, asBuilt);
      const bad = readAt("continuity", points, faulted);
      if (normal.kind !== "continuity" || bad.kind !== "continuity" || normal.value || !bad.value) continue;
      const id = `${SOURCE_ISOLATION}:${stageId}:${n}:${rail}`;
      if (taken.has(id)) continue;
      const railPin = board.power.rails.find((r) => `rail:${r.provides}` === rail)?.pin ?? rail.slice("rail:".length);
      const redText = ref === null ? `board:${n.slice("board:".length)}` : `ref:${n.slice("part:".length)}`;
      const what = ref === null ? `the board's ${n.slice("board:".length)} pin` : ctx.words.pinWhat(ref, n.slice(`part:${ref}.`.length));
      const { sentence, fix } = faultSentence(f, ctx.words);
      const gate: GuideGate = {
        id,
        ref,
        phase: "unpowered",
        kind: "isolation",
        source: SOURCE_ISOLATION,
        title: `${what} is not on ${railPin}`,
        red,
        black,
        red_probe: redText,
        black_probe: `board:${railPin}`,
        red_node: n,
        black_node: rail,
        expect: { state: "no-continuity" },
        user_action: "USB unplugged.",
        why: `Added by IGOR from the layout: shows ${what} is not joined to ${railPin}. One wrong hole here would put ${railPin} where it can do damage.`,
        requires_reading: true,
        protects_against: ["wrong-row", "wrong-rail"],
        if_fail: [{ reading: "Beep", likely: sentence, fix }],
        fault_signature: [],
        self_test: null,
      };
      return { gate, stageId, moment: timeline.end(t), mode: "continuity", points, held: [], alone: null };
    }
  }
  return null;
}
