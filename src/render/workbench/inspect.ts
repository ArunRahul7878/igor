/**
 * "Tap anything" (brief workbench). Pure.
 *
 * What the inspector says about a part, a wire, a board pin or an empty hole,
 * from the part cards, the board profile, the plan and the planner's netlist and
 * words. Works in any state: placed or not, right or wrong.
 */
import { replayGuide, stripOfId } from "../../planner";
import type { Netlist } from "../../rules";
import { holeWords } from "../breadboard/geometry";
import { holeNames } from "./words";
import { deRef } from "../planner-guide";
import { nodeName, reactionOf } from "./analysis";
import type { Reaction } from "./analysis";
import type { BenchSpec } from "./spec";
import { itemOf } from "./spec";
import type { Placed } from "./state";
import { isWirePlaced, stripHoles } from "./state";

type PlacedMap = Readonly<Record<string, Placed>>;

export type Inspection =
  | {
      readonly kind: "part";
      readonly id: string;
      readonly title: string;
      readonly summary: string;
      readonly pins: readonly { readonly label: string; readonly hole: string | null; readonly goesTo: string }[];
      readonly placed: boolean;
      readonly reaction: Reaction | null;
    }
  | {
      readonly kind: "wire";
      readonly id: string;
      readonly title: string;
      readonly from: string;
      readonly to: string;
      readonly why: string;
      readonly fix: string | null;
      readonly placed: boolean;
      readonly reaction: Reaction | null;
    }
  | { readonly kind: "pin"; readonly label: string; readonly hole: string; readonly title: string; readonly use: string; readonly klass: string }
  | { readonly kind: "hole"; readonly hole: string; readonly title: string; readonly strip: readonly string[]; readonly holds: string };

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

let netCache: { spec: BenchSpec; net: Netlist } | null = null;
function planned(spec: BenchSpec): Netlist {
  if (netCache?.spec !== spec) netCache = { spec, net: replayGuide(spec.guide, spec.library) };
  return netCache.net;
}

/** The other node keys on a node's planned net, in words. */
function goesTo(spec: BenchSpec, key: string, skipRef: string | null): string {
  const net = planned(spec).nets.find((n) => n.members.includes(key));
  const others = (net?.members ?? []).filter((k) => k !== key && (skipRef === null || !k.startsWith(`part:${skipRef}.`)));
  if (others.length === 0) return "not connected in this build";
  return others.map((k) => nodeName(spec, k)).join(", ");
}

/**
 * What connects to what for one item, in the plan's words and with no hole names ("Place" card when "Show me where"
 * is off): a part gives one line per pin, a wire gives the join the plan wants it to make.
 */
export function connectionLines(spec: BenchSpec, id: string): string[] {
  const boardSay = (t: string) => t.replace(/\bpin ([A-Z]+\d+)\b/g, "the board's $1 pin");
  return rawConnectionLines(spec, id).map(boardSay);
}

function rawConnectionLines(spec: BenchSpec, id: string): string[] {
  const item = itemOf(spec, id);
  if (item === undefined) return [];
  if (item.kind === "part") {
    const resolved = spec.resolved.parts.find((p) => p.ref === item.ref);
    return (resolved?.pins ?? []).map((p) => `${cap(spec.words.pinWhat(item.ref, p.id))} → ${goesTo(spec, `part:${item.ref}.${p.id}`, item.ref)}`);
  }
  const conn = item.connectionIndex === null ? undefined : spec.plan.connections[item.connectionIndex];
  if (conn === undefined) return [`Carries ${railWords(item.net, spec)} along the rail.`];
  const say = (ep: string) => {
    const w = endpointWords(spec, ep);
    return w.startsWith("pin ") ? `the board's ${w.slice(4)} pin` : w;
  };
  return [`${cap(say(conn.from))} → ${say(conn.to)}`];
}

/** An endpoint of a plan connection (`board.D26`, `R1.1`) in words. */
function endpointWords(spec: BenchSpec, ep: string): string {
  const dot = ep.indexOf(".");
  const ref = ep.slice(0, dot);
  const pin = ep.slice(dot + 1);
  if (ref === "board") return spec.profile.power.rails.some((r) => r.pin === pin && r.provides === "GND") ? "GND" : `pin ${pin}`;
  return spec.words.pinWhat(ref, pin);
}

/** What else sits in the strip of `hole` on the bench, in words (not `skip`). */
export function stripContents(spec: BenchSpec, placed: PlacedMap, hole: string, skip: string | null = null): string[] {
  const strip = stripOfId(spec.grid, hole);
  const same = (h: string) => stripOfId(spec.grid, h) === strip;
  const out: string[] = [];
  for (const p of spec.boardPins) if (same(p.hole)) out.push(`the board's ${p.label} pin`);
  for (const item of spec.items) {
    if (item.id === skip) continue;
    const at = placed[item.id];
    if (at === undefined) continue;
    if (item.kind === "part" && !isWirePlaced(at)) {
      for (const l of at.legs) if (same(l.hole)) out.push(spec.words.pinWhat(item.ref, l.pin));
    } else if (isWirePlaced(at) && (same(at.from) || same(at.to))) out.push(`the ${item.kind === "wire" ? item.colour : ""} wire`);
  }
  return [...new Set(out)];
}

function endWords(spec: BenchSpec, placed: PlacedMap, hole: string, skip: string): string {
  const holds = stripContents(spec, placed, hole, skip);
  const where = holeNames(holeWords(hole));
  return holds.length === 0 ? `${where} (nothing else in that strip yet)` : `${where}, beside ${holds.join(", ")}`;
}

function railWords(net: string, spec: BenchSpec): string {
  if (net.includes(":")) return nodeName(spec, net);
  return net === "GND" ? "GND" : `the ${net} supply`;
}

export function inspectItem(spec: BenchSpec, placed: PlacedMap, id: string): Inspection | null {
  const item = itemOf(spec, id);
  if (item === undefined) return null;
  const at = placed[id];
  const reaction = at === undefined ? null : reactionOf(spec, id, at);
  if (item.kind === "part") {
    const entry = spec.plan.parts.find((p) => p.ref === item.ref);
    const card = entry === undefined ? undefined : spec.library.partCards.get(entry.part)?.card;
    const resolved = spec.resolved.parts.find((p) => p.ref === item.ref);
    const legs = at !== undefined && !isWirePlaced(at) ? at.legs : null;
    const pins = (resolved?.pins ?? []).map((p) => ({
      label: p.label,
      hole: legs?.find((l) => l.pin === p.id)?.hole ?? null,
      goesTo: goesTo(spec, `part:${item.ref}.${p.id}`, item.ref),
    }));
    return {
      kind: "part",
      id,
      title: cap(spec.words.part(item.ref).replace(/^the /, "")) + (entry?.value !== undefined ? ` (${entry.value})` : ""),
      summary: card?.identity.summary ?? card?.identity.name ?? "",
      pins,
      placed: at !== undefined,
      reaction,
    };
  }
  const refs = spec.plan.parts.map((p) => p.ref);
  let why: string;
  let fix: string | null = null;
  const conn = item.connectionIndex === null ? undefined : spec.plan.connections[item.connectionIndex];
  if (conn !== undefined) {
    why = `The plan joins ${endpointWords(spec, conn.from)} to ${endpointWords(spec, conn.to)}; this wire makes that join.`;
    const ends = [conn.from, conn.to].map((e) => e.slice(0, e.indexOf(".")));
    const change = (spec.plan.revision?.changes ?? []).find((c) => ends.some((r) => r !== "board" && changedRefs(spec, c).includes(r)));
    if (change !== undefined) fix = `Part of IGOR's fix: ${deRef(change, refs, spec.words)}`;
  } else {
    why = `IGOR added it to carry ${railWords(item.net, spec)} along the rail, so the parts can reach it.`;
  }
  const ends = at !== undefined && isWirePlaced(at) ? at : { from: item.from, to: item.to };
  return {
    kind: "wire",
    id,
    title: `${cap(item.colour)} wire`,
    from: endWords(spec, at === undefined ? { ...placed, [id]: ends } : placed, ends.from, id),
    to: endWords(spec, at === undefined ? { ...placed, [id]: ends } : placed, ends.to, id),
    why,
    fix,
    placed: at !== undefined,
    reaction,
  };
}

/**
 * The parts a revision change is about: the parts whose plan value it names ("Add a 220R
 * resistor ..." is about the 220R part), else the refs it names.
 */
function changedRefs(spec: BenchSpec, change: string): string[] {
  const named = (t: string) => new RegExp(`(^|[^A-Za-z0-9])${t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}([^A-Za-z0-9]|$)`).test(change);
  const byValue = spec.plan.parts.filter((p) => p.value !== undefined && named(p.value)).map((p) => p.ref);
  return byValue.length > 0 ? byValue : spec.plan.parts.filter((p) => named(p.ref)).map((p) => p.ref);
}

/** A board pin in plain words: its class from the board profile and what it does in this build. */
export function inspectPin(spec: BenchSpec, pinId: string): Inspection | null {
  const bp = spec.boardPins.find((p) => p.id === pinId);
  if (bp === undefined) return null;
  const pin = spec.profile.pins.find((p) => p.label === bp.label);
  const rail = spec.profile.power.rails.find((r) => r.pin === bp.label);
  const key = rail !== undefined ? `rail:${rail.provides}` : `board:${bp.label}`;
  const p = pin as unknown as {
    class?: string;
    kind?: string;
    notes?: string | null;
    reserved_for?: string | null;
    input_only?: boolean;
    strapping?: { effect?: string } | null;
  } | undefined;
  let klass: string;
  if (p?.class === "never") klass = `IGOR never uses this pin. ${p.reserved_for ?? p.notes ?? ""}`.trim();
  else if (p?.strapping != null) klass = `A boot pin: ${p.strapping.effect ?? "its level at reset changes how the chip starts."}`;
  else if (rail !== undefined) klass = rail.provides === "GND" ? "Ground: the 0 V side of every circuit." : `A power pin: it gives ${rail.provides}.${p?.notes ? ` ${p.notes}` : ""}`;
  else if (p?.input_only === true) klass = `Input only. ${p.notes ?? ""}`.trim();
  else if (p?.class === "caution") klass = `Usable with care. ${p.notes ?? ""}`.trim();
  else if (p?.class === "avoid") klass = `IGOR avoids this pin. ${p.notes ?? ""}`.trim();
  else klass = `A general-purpose pin.${p?.notes ? ` ${p.notes}` : ""}`;
  const to = goesTo(spec, key, null);
  const unused = to === "not connected in this build";
  const keptFree = unused && (p?.class === "never" || p?.class === "avoid" || p?.strapping != null);
  const use = unused ? (keptFree ? "Not used in this build: IGOR kept it free." : "Not used in this build.") : `In this build it goes to ${to}.`;
  return { kind: "pin", label: bp.label, hole: bp.hole, title: `Pin ${bp.label}`, use, klass };
}

/** An empty hole: the strip it belongs to (the holes joined inside the breadboard) and what is in it. */
export function inspectHole(spec: BenchSpec, placed: PlacedMap, hole: string): Inspection {
  const strip = stripHoles(spec, hole);
  const holds = stripContents(spec, placed, hole);
  const isRail = /[LR][+-]\d+$/.test(hole);
  const title = isRail ? cap(holeNames(holeWords(hole)).replace(/, at column \d+$/, "")) : cap(holeNames(holeWords(hole)));
  const joined = isRail ? "Every hole along this rail is joined inside the breadboard." : `These ${strip.length} holes are joined inside the breadboard.`;
  return { kind: "hole", hole, title, strip, holds: holds.length === 0 ? `${joined} Nothing is in this strip yet.` : `${joined} In it: ${holds.join(", ")}.` };
}


