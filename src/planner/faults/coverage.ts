/**
 * Coverage of damaging faults (spec planner, Requirement 11). Pure.
 *
 * Damaging_Fault (Glossary, corrected after the 2026-11-29 review, B1): decided
 * from the circuit, not from the fault's name. See `harmsOf`: a rail short, a
 * supply above a part's card limit, a part powered backwards, a pin tied straight
 * to a supply, an LED with no resistor in its loop, a polarised capacitor
 * reversed across a supply, a 5 V level on a 3.3 V pin. A part left in an open
 * loop, or a reversed LED (no card states a reverse limit), "will not work"; it
 * is not harm.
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
import type { GuideGate, Hole, IGORPlan, Placement } from "../../parts";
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


/** Why a fault is damaging (11.1), or null when it is not: the first harm `damages` finds. */
export function damage(asBuilt: MeteredCircuit, faulted: MeteredCircuit, ctx: Pick<CoverageContext, "resolved" | "elements">): string | null {
  return harmsOf(asBuilt, faulted, ctx, false)[0]?.text ?? null;
}

/**
 * Every harm of a fault, in a fixed order (see `harmsOf`); `damage` is its first element.
 * Each string states the mechanism, naming nodes by key.
 */
export function damages(asBuilt: MeteredCircuit, faulted: MeteredCircuit, ctx: Pick<CoverageContext, "resolved" | "elements">): string[] {
  return harmsOf(asBuilt, faulted, ctx, true).map((h) => h.text);
}

/** One harm: the part it would harm (null for the board or a rail), and the mechanism in words. */
export interface Harm {
  kind: "rail-short" | "over-voltage" | "reverse-supply" | "pin-short" | "no-series-limit" | "capacitor-reversed" | "level";
  ref: string | null;
  text: string;
}

const ROLES = new WeakMap<ResolvedPlan, Map<string, string>>();
/** Role of every part pin node (`part:R1.1` -> `terminal`), built once per plan. */
function rolesOf(resolved: ResolvedPlan): Map<string, string> {
  const known = ROLES.get(resolved);
  if (known !== undefined) return known;
  const out = new Map<string, string>();
  for (const p of resolved.parts) for (const pin of p.pins) if (pin.role !== undefined && pin.role !== null) out.set(`part:${p.ref}.${pin.id}`, pin.role);
  ROLES.set(resolved, out);
  return out;
}

/**
 * Damaging_Fault, from the circuit, not from the fault's name (review 2026-11-29, B1). A fault is
 * damaging only when, after it, something would see a current, voltage or polarity beyond what its
 * card or the board profile allows, along a path the as-built circuit does not have:
 *
 * 1. rail-short: two different rails joined.
 * 2. over-voltage: a part's power pin on a supply rail whose maximum exceeds the card's supply maximum.
 * 3. reverse-supply: a part's ground pin on a supply rail while a power pin of it is on a lower one (or GND).
 * 4. pin-short: a board pin, or a part's output pin, tied straight to a supply rail (a short through the
 *    pin's driver when it drives low), or a board pin to a supply above what the pin takes.
 * 5. no-series-limit: an LED straight between a source (a supply rail or a board pin) and a sink (GND
 *    or a board pin), with no resistor in the loop.
 * 6. capacitor-reversed: a polarised capacitor with its + on GND (or the lower rail) and its - on a supply.
 * 7. level: a part's output, powered from a supply above what a board pin takes, tied straight to that pin.
 *
 * A part with a connected pin left alone on its net is in an open loop: it carries no current, so
 * no harm is put on it (2, 3, 4 for its pins, 5, 6, 7). A reversed LED or diode is not harm: no card
 * states a reverse-voltage limit, and IGOR does not invent one. "Will not work" is not harm.
 */
export function harmsOf(asBuilt: MeteredCircuit, faulted: MeteredCircuit, ctx: Pick<CoverageContext, "resolved" | "elements">, all = true): Harm[] {
  const out: Harm[] = [];
  const found = (h: Harm): boolean => {
    out.push(h);
    return !all;
  };
  const resolved = ctx.resolved;
  const rails = railNodes(resolved);
  const railMax = (rail: string): number => resolved.board.power.rails.find((r) => `rail:${r.provides}` === rail)?.max_v ?? 0;
  const supply = (rail: string) => railMax(rail) > 0;
  const pinMax = resolved.board.gpio_electrical?.abs_max_v ?? null;
  const joinedNew = (a: string, b: string) => faulted.nets.root(a) === faulted.nets.root(b) && asBuilt.nets.root(a) !== asBuilt.nets.root(b);
  const railsOn = (c: MeteredCircuit, node: string) => rails.filter((r) => c.nets.root(r) === c.nets.root(node));

  // 1. Two rails joined.
  for (let i = 0; i < rails.length; i++) {
    for (let j = i + 1; j < rails.length; j++) {
      if (joinedNew(rails[i], rails[j]) && found({ kind: "rail-short", ref: null, text: `${rails[i]} joined to ${rails[j]}: a short across the supply` })) return out;
    }
  }

  const keys = nodeKeys(faulted);
  const asBuiltKeys = new Set(nodeKeys(asBuilt));
  const partOf = (ref: string) => resolved.parts.find((p) => p.ref === ref);
  const roles = rolesOf(resolved);
  const roleOf = (node: string): string | null => roles.get(node) ?? null;
  const byRef = new Map<string, string[]>();
  for (const k of keys) {
    const ref = partOfNode(k);
    if (ref !== null) byRef.set(ref, [...(byRef.get(ref) ?? []), k]);
  }
  const pinsOf = (ref: string) => byRef.get(ref) ?? [];
  const netSize = new Map<string, number>();
  for (const k of keys) {
    const root = faulted.nets.root(k);
    netSize.set(root, (netSize.get(root) ?? 0) + 1);
  }
  /** A part in an open loop: one of its pins is alone on its net (nothing else there). */
  const open = (ref: string) => pinsOf(ref).some((k) => netSize.get(faulted.nets.root(k)) === 1);
  const isBoardPin = (k: string) => k.startsWith("board:");
  const refs = [...byRef.keys()].sort(compareText);

  // 2 and 3: supply limits and polarity of each part that is not in an open loop.
  for (const ref of refs) {
    if (open(ref)) continue;
    const card = partOf(ref)?.card ?? null;
    const max = card?.electrical.supply?.abs_max_v ?? card?.electrical.supply?.max_v ?? null;
    const pins = pinsOf(ref);
    const power = pins.filter((k) => roleOf(k) === "power");
    const ground = pins.filter((k) => roleOf(k) === "ground");
    for (const k of power) {
      for (const r of railsOn(faulted, k)) {
        if (!supply(r) || railsOn(asBuilt, k).includes(r) || max === null || railMax(r) <= max) continue;
        if (found({ kind: "over-voltage", ref, text: `${k} gets ${r} (up to ${railMax(r)} V) where ${ref}'s card allows ${max} V` })) return out;
      }
    }
    const highest = (ks: string[]) => Math.max(0, ...ks.flatMap((k) => railsOn(faulted, k).map(railMax)));
    for (const g of ground) {
      const on = railsOn(faulted, g).filter((r) => supply(r) && !railsOn(asBuilt, g).includes(r));
      if (on.length === 0) continue;
      const powerOnGround = power.some((k) => railsOn(faulted, k).some((r) => !supply(r)));
      if ((powerOnGround || highest(power) < Math.max(...on.map(railMax))) && power.length > 0) {
        if (found({ kind: "reverse-supply", ref, text: `${g} on ${on.join(", ")} with ${ref}'s power pin lower: ${ref} powered backwards` })) return out;
      }
    }
  }

  // 4. A board pin, or a part's output pin, tied straight to a supply rail.
  for (const k of keys) {
    if (k.startsWith("rail:")) continue;
    const role = roleOf(k);
    const board = isBoardPin(k);
    const output = role === "digital-out" || role === "pulse-out" || role === "analog-out";
    if (!board && !output) continue;
    if (!board && open(partOfNode(k) as string)) continue;
    for (const r of railsOn(faulted, k)) {
      if (!supply(r) || railsOn(asBuilt, k).includes(r)) continue;
      const over = board && pinMax !== null && railMax(r) > pinMax;
      const text = over
        ? `${k} tied straight to ${r} (up to ${railMax(r)} V) where the pin takes at most ${pinMax} V`
        : `${k} tied straight to ${r}: a short through the pin's driver whenever it drives low`;
      if (found({ kind: "pin-short", ref: board ? null : partOfNode(k), text })) return out;
    }
  }

  // 5, 6: LEDs with no series limit, polarised capacitors reversed across a supply.
  const sourceOn = (c: MeteredCircuit, node: string) => [...railsOn(c, node).filter(supply), ...keys.filter((k) => isBoardPin(k) && c.nets.root(k) === c.nets.root(node))];
  const sinkOn = (c: MeteredCircuit, node: string) => [...railsOn(c, node).filter((r) => !supply(r)), ...keys.filter((k) => isBoardPin(k) && c.nets.root(k) === c.nets.root(node))];
  for (const d of ctx.elements.diodes) {
    if (!refs.includes(d.ref) || open(d.ref)) continue;
    const card = partOf(d.ref)?.card ?? null;
    const iface = card?.interface as { load_kind?: string; passive_kind?: string } | undefined;
    if (iface?.load_kind === "led") {
      const src = sourceOn(faulted, d.anode);
      const snk = sinkOn(faulted, d.cathode);
      const before = sourceOn(asBuilt, d.anode).length > 0 && sinkOn(asBuilt, d.cathode).length > 0;
      if (src.length > 0 && snk.length > 0 && !before && !(src.length === 1 && snk.length === 1 && src[0] === snk[0])) {
        if (found({ kind: "no-series-limit", ref: d.ref, text: `${d.ref} straight between ${src[0]} and ${snk[0]} with no resistor in the loop` })) return out;
      }
      continue;
    }
    if (iface?.passive_kind === "capacitor") {
      const plus = railsOn(faulted, d.anode);
      const minus = railsOn(faulted, d.cathode);
      const hi = Math.max(0, ...minus.map(railMax));
      const lo = Math.max(0, ...plus.map(railMax));
      const wasReversed = railsOn(asBuilt, d.anode).length > 0 && Math.max(0, ...railsOn(asBuilt, d.cathode).map(railMax)) > Math.max(0, ...railsOn(asBuilt, d.anode).map(railMax));
      if (plus.length > 0 && minus.length > 0 && hi > lo && !wasReversed) {
        if (found({ kind: "capacitor-reversed", ref: d.ref, text: `${d.ref} reversed across ${minus[0]}: a polarised capacitor reversed can heat, vent or burst` })) return out;
      }
    }
  }

  // 7. A part's output, powered above what a board pin takes, tied straight to that pin.
  if (pinMax !== null) {
    for (const k of keys) {
      const role = roleOf(k);
      if (role !== "digital-out" && role !== "pulse-out" && role !== "analog-out") continue;
      const ref = partOfNode(k) as string;
      if (open(ref)) continue;
      const level = Math.max(0, ...pinsOf(ref).filter((p) => roleOf(p) === "power").flatMap((p) => railsOn(faulted, p).map(railMax)));
      if (level <= pinMax) continue;
      for (const b of keys.filter(isBoardPin)) {
        if (!joinedNew(k, b) || !asBuiltKeys.has(b)) continue;
        if (found({ kind: "level", ref: null, text: `${b} tied straight to ${k}, whose high level is up to ${level} V, where the pin takes at most ${pinMax} V` })) return out;
      }
    }
  }
  return out;
}

/**
 * For a wrong placement that harms nothing: a short, truthful consequence for the bench. Derived
 * from the plan's run rules: a part a rule drives ("then" target) is an output ("the LED would not
 * light", "the buzzer would not sound"), a part a rule reads ("when" reading) an input ("the button
 * would do nothing", "the soil sensor would not be read"). Otherwise "the build would not work".
 * Null when the wrong placement joins exactly the pins the plan joins (nothing changes) or harms a part.
 */
export function consequenceOf(
  asBuilt: MeteredCircuit,
  faulted: MeteredCircuit,
  ctx: Pick<CoverageContext, "resolved" | "elements">,
  plan: Pick<IGORPlan, "behavior">,
): string | null {
  if (!changesNets(asBuilt, faulted)) return null;
  if (harmsOf(asBuilt, faulted, ctx, false).length > 0) return null;
  // Parts with a pin whose company (the other node keys on its net) changed.
  const keys = nodeKeys(asBuilt);
  const company = (c: MeteredCircuit, k: string) => keys.filter((o) => o !== k && c.nets.root(o) === c.nets.root(k)).join("|");
  const touched = new Set(keys.filter((k) => k.startsWith("part:") && company(asBuilt, k) !== company(faulted, k)).map((k) => partOfNode(k) as string));
  // A resistor in series passes its change on to what it feeds: the part on its other leg.
  for (const r of ctx.elements.resistors) {
    if (!touched.has(r.ref)) continue;
    for (const leg of [r.a, r.b]) for (const k of keys) if (k.startsWith("part:") && asBuilt.nets.root(k) === asBuilt.nets.root(leg)) touched.add(partOfNode(k) as string);
  }
  const rules = (plan.behavior as { rules?: { when?: { reading?: string }; then?: { target?: string }[]; otherwise?: { target?: string }[] }[] } | undefined)?.rules ?? [];
  const outputs = new Set(rules.flatMap((r) => [...(r.then ?? []), ...(r.otherwise ?? [])].map((t) => t.target ?? "")));
  const inputs = new Set(rules.map((r) => (r.when?.reading ?? "").split(".")[0]));
  const nameOf = (ref: string) => {
    const card = ctx.resolved.parts.find((p) => p.ref === ref)?.card ?? null;
    const n = card?.identity.short_name ?? card?.identity.name.split(/,| \(/)[0] ?? ref;
    return /^[A-Z0-9]{2,}/.test(n) ? n : n.charAt(0).toLowerCase() + n.slice(1);
  };
  const ordered = [...touched].sort(compareText);
  for (const ref of ordered) {
    if (!outputs.has(ref)) continue;
    const kind = (ctx.resolved.parts.find((p) => p.ref === ref)?.card?.interface as { load_kind?: string } | undefined)?.load_kind;
    if (kind === "led") return `The ${nameOf(ref)} would not light.`;
    if (kind === "buzzer") return `The ${nameOf(ref)} would not sound.`;
    return `The ${nameOf(ref)} would not respond.`;
  }
  for (const ref of ordered) {
    if (!inputs.has(ref)) continue;
    const button = /button|switch/i.test(nameOf(ref));
    return button ? `The ${nameOf(ref)} would do nothing.` : `The ${nameOf(ref)} would not be read.`;
  }
  return "The build would not work.";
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
