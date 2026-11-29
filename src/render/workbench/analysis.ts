/**
 * What the as-built bench does (brief workbench). Pure.
 *
 * Every answer comes from the planner and the lab, applied to the circuit the
 * person has actually built:
 *
 *   - the as-built guide is the planner's guide with each placed part's legs and
 *     each placed wire's ends moved to where they really are, and the place
 *     steps of anything not on the bench left out. The planner's `replayGuide`
 *     turns it into a netlist, so the bench and the planner can never disagree
 *     about what a strip joins;
 *   - an item is right when the full planned build with only that item where it
 *     really is has the planned netlist (any order of placing gives the same
 *     answer, and a hole in the same strip is the same connection);
 *   - a wrong item's reaction names the nets that placement joins and the nets it
 *     cuts apart, and asks the planner's Damaging_Fault test (`damage`) whether it
 *     would harm a part once powered. Nothing here is written for one build.
 */
import type { Hole, IGORBuildGuide } from "../../parts";
import { circuitOf, consequenceOf, harmsOf, netMembers, parseHoleId, replayGuide, stripOfId } from "../../planner";
import type { Build, Harm, MeteredCircuit, PlacedLeg } from "../../planner";
import { Nets } from "../../rules";
import type { Netlist } from "../../rules";
import type { BenchSpec, Item } from "./spec";
import { itemOf } from "./spec";
import type { BenchState, Placed } from "./state";
import { holesOf, isWirePlaced, plannedAll, plannedPlacement } from "./state";

type PlacedMap = Readonly<Record<string, Placed>>;

function hole(id: string): Hole {
  const h = parseHoleId(id);
  if (h === null) throw new Error(`Not a hole: ${id}`);
  return h;
}

/** The planner's guide with the bench's placements in place of the planned ones. */
export function asBuiltGuide(spec: BenchSpec, placed: PlacedMap): IGORBuildGuide {
  const g = spec.guide;
  const placements = g.placements.map((p) => {
    if (p.ref === null) return p;
    const at = placed[`part:${p.ref}`];
    if (at === undefined || isWirePlaced(at)) return p;
    return { ...p, holes: p.holes.map((h, i) => ({ ...h, hole: hole(at.legs[i]?.hole ?? "") })) };
  });
  const wires = g.wires.map((w) => {
    const at = placed[`wire:${w.id}`];
    if (at === undefined || !isWirePlaced(at)) return w;
    return { ...w, from: hole(at.from), to: hole(at.to) };
  });
  const stages = g.stages.map((s) => ({
    ...s,
    steps: s.steps.filter((x) => (x.kind === "place-part" ? placed[`part:${x.ref}`] !== undefined : x.kind === "place-wire" ? placed[`wire:${x.wire_id}`] !== undefined : true)),
  }));
  return { ...g, placements, wires, stages };
}

/** The netlist of what is on the bench, by the planner's replay. */
export function netlistOf(spec: BenchSpec, placed: PlacedMap): Netlist {
  return replayGuide(asBuiltGuide(spec, placed), spec.library);
}

export function netsOf(spec: BenchSpec, placed: PlacedMap): string[] {
  return netMembers(netlistOf(spec, placed));
}

const sameNets = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((x, i) => x === b[i]);

/** Items not on the bench yet (virtual) or not marked done (real), in guide order. */
export function remaining(spec: BenchSpec, state: BenchState): Item[] {
  return spec.items.filter((i) => (state.mode === "real" ? !state.done.includes(i.id) : state.placed[i.id] === undefined));
}

/** Every planned item is on the bench and the as-built netlist is the planned one. */
export function isComplete(spec: BenchSpec, state: Pick<BenchState, "placed">): boolean {
  if (spec.items.some((i) => state.placed[i.id] === undefined)) return false;
  return sameNets(netsOf(spec, state.placed), spec.plannedNets);
}

/** The same items as `placed`, where the plan puts them. */
export function plannedSubset(spec: BenchSpec, placed: PlacedMap): Record<string, Placed> {
  return Object.fromEntries(spec.items.filter((i) => placed[i.id] !== undefined).map((i) => [i.id, plannedPlacement(i)]));
}

/** The full planned build with only `id` where it is on the bench. */
function withOnly(spec: BenchSpec, id: string, at: Placed): Record<string, Placed> {
  return { ...plannedAll(spec), [id]: at };
}

export type Verdict = "exact" | "same-strip" | "equivalent" | "wrong";

function strips(spec: BenchSpec, holes: readonly string[]): string[] {
  return holes.map((h) => stripOfId(spec.grid, h));
}

/** How a placement of an item compares with the plan, from the netlist (order of placing never matters). */
export function verdictOf(spec: BenchSpec, id: string, at: Placed): Verdict {
  const item = itemOf(spec, id);
  if (item === undefined) return "wrong";
  const plan = plannedPlacement(item);
  const ph = holesOf(plan);
  const ah = holesOf(at);
  const rev = isWirePlaced(at) ? [ah[1], ah[0]] : ah;
  if (ph.every((h, i) => h === ah[i]) || ph.every((h, i) => h === rev[i])) return "exact";
  if (!sameNets(netsOf(spec, withOnly(spec, id, at)), spec.plannedNets)) return "wrong";
  const ps = strips(spec, ph);
  const as = strips(spec, ah);
  const rs = isWirePlaced(at) ? [as[1], as[0]] : as;
  return ps.every((s, i) => s === as[i]) || ps.every((s, i) => s === rs[i]) ? "same-strip" : "equivalent";
}

// ---------------------------------------------------------------------------
// The planner's Damaging_Fault test on a bench
// ---------------------------------------------------------------------------

function buildOf(spec: BenchSpec, placed: PlacedMap): Build {
  const parts = new Map<string, PlacedLeg[]>();
  const wires = new Map<string, { from: Hole; to: Hole }>();
  for (const item of spec.items) {
    const at = placed[item.id];
    if (at === undefined) continue;
    if (item.kind === "part" && !isWirePlaced(at)) parts.set(item.ref, at.legs.map((l) => ({ pin: l.pin, hole: hole(l.hole) })));
    if (item.kind === "wire" && isWirePlaced(at)) wires.set(item.wire, { from: hole(at.from), to: hole(at.to) });
  }
  return { headers: spec.headers, parts, wires };
}

export function meteredOf(spec: BenchSpec, placed: PlacedMap): MeteredCircuit {
  const circuit = circuitOf(buildOf(spec, placed), spec.elements);
  return { circuit, nets: new Nets(circuit) };
}

/**
 * The first harm `actual` would put on a part once powered compared with the plan for the same items (the
 * planner's `harmsOf`), or null. `planned` defaults to the same items at their planned holes.
 */
export function damageOf(spec: BenchSpec, actual: PlacedMap, planned?: PlacedMap): Harm | null {
  const reference = planned ?? Object.fromEntries(Object.keys(actual).flatMap((id) => {
    const item = itemOf(spec, id);
    return item === undefined ? [] : [[id, plannedPlacement(item)] as const];
  }));
  return harmsOf(meteredOf(spec, reference), meteredOf(spec, actual), { resolved: spec.resolved, elements: spec.elements }, false)[0] ?? null;
}

/**
 * What a part put in backwards does, by the planner's classification: "harm" when `harmsOf` finds a harm for it
 * reversed (a polarised capacitor across a supply), else "will-not-work" (an LED or diode reversed is not harm).
 */
export function reversedOutcome(spec: BenchSpec, ref: string): "harm" | "will-not-work" {
  const item = spec.items.find((i) => i.kind === "part" && i.ref === ref);
  const planned = plannedAll(spec);
  const at = item === undefined ? undefined : planned[item.id];
  if (item === undefined || at === undefined || isWirePlaced(at) || at.legs.length < 2) return "will-not-work";
  const holes = at.legs.map((l) => l.hole);
  const turned = { ...at, legs: at.legs.map((l, i) => ({ ...l, hole: holes[(i + 1) % holes.length] })) };
  const harm = harmsOf(meteredOf(spec, planned), meteredOf(spec, { ...planned, [item.id]: turned }), { resolved: spec.resolved, elements: spec.elements }, false);
  return harm.some((h) => h.ref === ref || h.ref === null) ? "harm" : "will-not-work";
}

/** A planner harm in plain words ("it shorts the 3V3 supply straight to GND"), from its structured kind and the nodes in its text. */
export function damageWords(spec: BenchSpec, harm: Harm): string {
  if (harm.kind === "rail-short") {
    const m = /^(rail:[^\s:]+) joined to (rail:[^\s:]+)/.exec(harm.text);
    if (m !== null) return `it shorts ${railName(spec, m[1])} straight to ${railName(spec, m[2])}`;
  }
  const refs = new Set(spec.plan.parts.map((p) => p.ref));
  const said = harm.text
    .replace(/\b(?:part:[A-Za-z0-9_]+\.[A-Za-z0-9_]+|board:[A-Za-z0-9_]+|rail:[A-Za-z0-9_.]+)/g, (k) => railName(spec, k))
    .replace(/\b([A-Z]+\d+)(?:'s)?\b/g, (m, r: string) => (refs.has(r) ? (m.endsWith("'s") ? `${spec.words.part(r)}'s` : spec.words.part(r)) : m));
  // Each kind's text reads as a clause after "Once powered, ".
  switch (harm.kind) {
    case "pin-short":
    case "level": return said.replace(" tied straight", " is tied straight");
    case "no-series-limit": return said.replace(" straight between", " would sit straight between");
    case "capacitor-reversed": return said.replace(" reversed across", " is reversed across");
    default: return said;
  }
}

function railName(spec: BenchSpec, key: string): string {
  if (!key.startsWith("rail:")) return nodeName(spec, key);
  const provides = key.slice(5);
  return provides === "GND" ? "GND" : `the ${provides} supply`;
}

/** A netlist node key in words ("pin D26", "the LED's long leg (+)", "the 3V3 supply"). */
export function nodeName(spec: BenchSpec, key: string): string {
  if (key.startsWith("board:")) return `pin ${key.slice(6)}`;
  if (key.startsWith("rail:")) return key.slice(5) === "GND" ? "GND" : `the ${key.slice(5)} supply`;
  return spec.words.node(key);
}

// ---------------------------------------------------------------------------
// Reactions
// ---------------------------------------------------------------------------

export interface Reaction {
  readonly id: string;
  readonly verdict: Verdict;
  /** `ok`: right or the same connection. `harmless`: wrong but safe to power. `damaging`: the planner says it would harm a part. */
  readonly tone: "ok" | "harmless" | "damaging";
  /** One short sentence. */
  readonly sentence: string;
  /** What it means once powered, or null when right. */
  readonly consequence: string | null;
  /** Node keys of the groups this placement joins that the plan keeps apart. */
  readonly joined: readonly (readonly string[])[];
  /** Planned holes of the ends or legs that are not where they should be. */
  readonly fixHoles: readonly string[];
  /** The planner's reason, when damaging. */
  readonly damage: string | null;
}

/** Group of each node key in a netlist. */
function groupOf(n: Netlist): Map<string, number> {
  const m = new Map<string, number>();
  n.nets.forEach((net, i) => {
    for (const k of net.members) m.set(k, i);
  });
  return m;
}

/** Sets of planned groups (as key lists) that one actual net merges, and planned groups an actual build splits. */
export function netDiff(planned: Netlist, actual: Netlist): { joined: string[][][]; split: string[][][] } {
  const pg = groupOf(planned);
  const ag = groupOf(actual);
  const partition = (members: readonly string[], by: Map<string, number>): string[][] => {
    const parts = new Map<number, string[]>();
    let lone = -1;
    for (const k of members) {
      const g = by.get(k) ?? lone--;
      parts.set(g, [...(parts.get(g) ?? []), k]);
    }
    return [...parts.values()];
  };
  const joined = actual.nets.map((n) => partition(n.members, pg)).filter((p) => p.length > 1);
  const split = planned.nets.map((n) => partition(n.members, ag)).filter((p) => p.length > 1);
  return { joined, split };
}

const RANK = (k: string) => (k.startsWith("rail:") ? 0 : k.startsWith("board:") ? 1 : 2);

/** The best name for a group of node keys: a supply, then a board pin, then a part pin of `prefer`, then any part pin. */
export function groupName(spec: BenchSpec, keys: readonly string[], prefer: string | null = null): string {
  const sorted = [...keys].sort((a, b) => {
    const pa = prefer !== null && a.startsWith(`part:${prefer}.`) ? 1.5 : RANK(a);
    const pb = prefer !== null && b.startsWith(`part:${prefer}.`) ? 1.5 : RANK(b);
    return pa - pb || (a < b ? -1 : a > b ? 1 : 0);
  });
  return nodeName(spec, sorted[0]);
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** Planned holes of the ends or legs whose strip is not the planned strip (a wire may be either way round). */
function wrongEnds(spec: BenchSpec, item: Item, at: Placed): string[] {
  const ph = holesOf(plannedPlacement(item));
  const ah = holesOf(at);
  const ps = strips(spec, ph);
  const as = strips(spec, ah);
  const off = (a: readonly string[]) => ph.filter((_, i) => ps[i] !== a[i]);
  const straight = off(as);
  if (!isWirePlaced(at)) return straight;
  const turned = off([as[1], as[0]]);
  return turned.length < straight.length ? turned : straight;
}

/** What placing `id` at `at` does, in one sentence, judged on the full planned build (so the answer never depends on order). */
export function reactionOf(spec: BenchSpec, id: string, at: Placed): Reaction {
  const item = itemOf(spec, id);
  const verdict = verdictOf(spec, id, at);
  const base = { id, verdict, joined: [] as string[][], fixHoles: [] as string[], damage: null };
  if (item === undefined) return { ...base, tone: "harmless", sentence: "That is not part of this build.", consequence: null };
  if (verdict === "exact") return { ...base, tone: "ok", sentence: "Right where it goes.", consequence: null };
  if (verdict === "same-strip") return { ...base, tone: "ok", sentence: "Same strip, same connection. Fine.", consequence: null };
  if (verdict === "equivalent") return { ...base, tone: "ok", sentence: "Different strip, same connection. Fine.", consequence: null };

  const ctx = withOnly(spec, id, at);
  const plannedNet = netlistOf(spec, plannedAll(spec));
  const actualNet = netlistOf(spec, ctx);
  const { joined, split } = netDiff(plannedNet, actualNet);
  const prefer = item.kind === "part" ? item.ref : null;
  let sentence: string;
  if (joined.length > 0) {
    const g = joined[0];
    const names = g.map((keys) => groupName(spec, keys, prefer));
    const touched = new Set(g.flat());
    const lost = split.find((parts) => parts.some((p) => p.some((k) => touched.has(k))));
    const instead = lost?.find((p) => !p.some((k) => touched.has(k)));
    const ownFirst = prefer === null ? names : [...names].sort((a, b) => Number(!a.includes(spec.words.part(prefer).slice(4))) - Number(!b.includes(spec.words.part(prefer).slice(4))));
    const rest = ` instead of ${instead === undefined ? "" : groupName(spec, instead, prefer)}`;
    sentence =
      item.kind === "part"
        ? `This puts ${ownFirst[0]} on ${ownFirst.slice(1).join(" and ")}${instead !== undefined ? rest : ""}.`
        : `This joins ${names[0]} to ${names.slice(1).join(" and ")}${instead !== undefined ? rest : ""}.`;
  } else if (split.length > 0) {
    const parts = split[0];
    sentence = `This leaves ${groupName(spec, parts[0], prefer)} cut off from ${groupName(spec, parts[1], prefer)}.`;
  } else sentence = "This changes what the circuit joins.";
  const asBuilt = meteredOf(spec, plannedAll(spec));
  const faulted = meteredOf(spec, ctx);
  const dctx = { resolved: spec.resolved, elements: spec.elements };
  const harm = harmsOf(asBuilt, faulted, dctx, false)[0] ?? null;
  const why = harm === null ? null : damageWords(spec, harm);
  const outcome = harm === null ? consequenceOf(asBuilt, faulted, dctx, spec.plan) : null;
  const consequence =
    why !== null ? `Once powered, ${why}. Move it before power.` : `Harmless. ${outcome ?? "The build would not work like this."}`;
  return {
    ...base,
    tone: why !== null ? "damaging" : "harmless",
    sentence: cap(sentence),
    consequence,
    joined: joined.flat(),
    fixHoles: wrongEnds(spec, item, at),
    damage: why,
  };
}

/**
 * Reactions of every placed item that is not where the plan puts it, in guide order. None
 * when the bench as built has the planned netlist: a whole build laid out in other holes is
 * still the planned circuit.
 */
export function wrongItems(spec: BenchSpec, state: Pick<BenchState, "placed">): Reaction[] {
  if (sameNets(netsOf(spec, state.placed), netsOf(spec, plannedSubset(spec, state.placed)))) return [];
  return spec.items.flatMap((i) => {
    const at = state.placed[i.id];
    if (at === undefined) return [];
    const r = reactionOf(spec, i.id, at);
    return r.tone === "ok" ? [] : [r];
  });
}
