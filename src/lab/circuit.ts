/**
 * Circuit model of the Virtual Lab (spec 5, virtual-lab, design "Circuit model").
 * Pure: no I/O, no clock, no randomness. Never mutates its inputs.
 *
 * A Circuit is plain data: nodes, elements and the values the cards and the
 * board profile could not supply. Every electrical value comes from a part card,
 * the plan (a resistor's value) or the board profile; a `null` value is kept as
 * `null` and listed in `missing`, never defaulted.
 *
 * Node names:
 *   - `A:20:t`, `B:R-`: breadboard strips (the planner's strip keys);
 *   - `part:R1.1`: a part pin (every leg of that pin, so a probe on a leg follows it);
 *   - `board:left.GND`: a DevKit header pin (`header.label`, unique even for GND).
 *
 * Elements the model does not understand are never guessed: a part card with
 * no lab model, and every pair of header pins the board profile's
 * `power.internal_paths` does not describe, become `unknown-path` elements. The
 * meter reads `unknown` wherever such a path could change a reading.
 *
 * `circuitAt(guide, ...)` (task 3.1) builds on `circuitFromBench`; it needs the
 * Planner's finished `BuildGuide` and lands with the planner's `planBuild`.
 */
import { parseValue } from "../parts";
import type { IGORBoardProfile, IGORPartCard, Library } from "../parts";
import { stripOfHole } from "./breadboard";
import type { Bench, BenchPart } from "./connectivity";
import { heldJoins } from "./connectivity";

export type NodeId = string;

/** The four meter modes, named as the Build_Guide's gate kinds and the cards' meter checks. */
export type MeterMode = "continuity" | "resistance" | "dc-voltage" | "diode";

/** A value with its spread, from a card or the board profile. */
export interface ValueRange {
  readonly min: number;
  readonly typ: number;
  readonly max: number;
}

export type Element =
  /** An ideal conductor: a jumper wire, a leg in its strip, a board-internal same-net join. */
  | { readonly kind: "wire"; readonly id: string; readonly a: NodeId; readonly b: NodeId }
  | {
      readonly kind: "resistor";
      readonly id: string;
      readonly ref: string;
      readonly a: NodeId;
      readonly b: NodeId;
      readonly ohms: number | null;
      readonly tolerance_pct: number | null;
    }
  /** Contacts a card says join while the part is held (a push button). */
  | { readonly kind: "switch"; readonly id: string; readonly ref: string; readonly a: NodeId; readonly b: NodeId; readonly closed: boolean }
  /** Piecewise-linear diode or LED with the card's forward voltage. */
  | {
      readonly kind: "diode";
      readonly id: string;
      readonly ref: string;
      readonly anode: NodeId;
      readonly cathode: NodeId;
      readonly vf_v: ValueRange | null;
      readonly led: boolean;
    }
  /**
   * A capacitor, for DC: an open circuit once charged. A polarised one keeps which end is `plus`, so a
   * reversed one is known (the run reports it as a harm condition; a meter across it climbs to open).
   */
  | { readonly kind: "capacitor"; readonly id: string; readonly ref: string; readonly plus: NodeId; readonly minus: NodeId; readonly polarised: boolean }
  /** Ideal voltage source (a board rail while USB is plugged in). */
  | { readonly kind: "vsource"; readonly id: string; readonly plus: NodeId; readonly minus: NodeId; readonly v: ValueRange | null }
  /**
   * A conductive path nobody has described: open in the listed meter modes,
   * anything from open to a short in the others. The meter brackets it.
   */
  | {
      readonly kind: "unknown-path";
      readonly id: string;
      readonly a: NodeId;
      readonly b: NodeId;
      readonly open_in: readonly MeterMode[];
      readonly why: string;
      /** What is missing, for a screen to put in words: a part (ref, card, pin ids) or the board (id, pin labels). */
      readonly of?: { readonly ref?: string; readonly card?: string; readonly board?: string; readonly pins: readonly [string, string] };
    };

/**
 * A fact the lab took from a card's own stated healthy reading in place of a measured
 * model (the opt-in `assume: "healthy"` basis). It is never written back to the card
 * and never ticks a hand check.
 */
export interface AssumedFact {
  /** `card-statement` (a card's own stated healthy reading stood in for a model) or `structure` (the build matches the plan and the planner's expected reading was taken). Default `card-statement`. */
  readonly kind?: "card-statement" | "structure";
  /** The ref of the part (or the board id) the assumption stands in for. */
  readonly ref: string;
  /** The two pins whose path was taken from the card. */
  readonly pins: readonly [string, string];
  /** Where the statement is: `card:<id>.checks.meter.<check id>`. */
  readonly source: string;
  /** The assumption in words, for the reader. */
  readonly says: string;
}

export interface MissingValue {
  readonly where: string;
  readonly field: string;
}

export interface CircuitBoard {
  readonly id: string;
  /** Header pins on the bench and their nodes, in header order. */
  readonly pins: readonly { readonly pin: string; readonly node: NodeId }[];
  /** `drafted` when the profile has `power.internal_paths`; `missing` when it is absent or null. */
  readonly internal_paths: "drafted" | "missing";
}

export interface Circuit {
  /** Sorted, deterministic. */
  readonly nodes: readonly NodeId[];
  /** Fixed order: wires, part legs and parts by ref, board pins, board sources, board internal paths. */
  readonly elements: readonly Element[];
  readonly missing: readonly MissingValue[];
  /** The node voltages are measured from (the board's GND), or null when there is no board. */
  readonly reference: NodeId | null;
  readonly board: CircuitBoard | null;
  /** True when USB is plugged in: the board's rails are sources. */
  readonly powered: boolean;
  /** Id of the planner fault injected into this copy (task 5.1), absent on a fault-free circuit. */
  readonly fault?: string | null;
  /** The facts taken from a card's own stated healthy reading (only with `assume: "healthy"`); absent or empty otherwise. */
  readonly assumed?: readonly AssumedFact[];
}

export type CircuitResult = { ok: true; circuit: Circuit } | { ok: false; reasons: string[] };

export interface BenchCircuitOptions {
  /** Refs of parts held down while measuring (a pressed button). */
  readonly held?: ReadonlySet<string>;
  /** USB plugged in. Default false: an unpowered bench, as every unpowered gate is read. */
  readonly powered?: boolean;
  /**
   * Output pins the firmware drives, by printed label (`D26`): each becomes a
   * source from the pin to the board's ground, at the profile's logic levels
   * (`gpio_electrical`). Only while powered. Default none.
   */
  readonly drive?: ReadonlyMap<string, "high" | "low">;
  /**
   * Opt-in. `"healthy"`: where a part has no lab model, a pin pair the card itself gives a
   * healthy reading for (a part-alone `checks.meter` entry for the placed variant) is modelled
   * from that statement, and listed in `Circuit.assumed`. Pairs with no statement stay
   * `unknown-path`. Default: nothing is assumed.
   */
  readonly assume?: "healthy";
}

export function partNode(ref: string, pin: string): NodeId {
  return `part:${ref}.${pin}`;
}

export function boardNode(pin: string): NodeId {
  return `board:${pin}`;
}

function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

export type Interface = Record<string, unknown>;

/** The card's interface with the chosen (or default) variant's override on top. Never mutates the card. */
export function interfaceOf(card: IGORPartCard, variant: string | undefined): Interface {
  const v = card.variants?.find((x) => x.id === variant) ?? card.variants?.find((x) => x.default === true);
  return { ...(card.interface as Interface), ...((v?.interface ?? {}) as Interface) };
}

function rangeOf(x: unknown): ValueRange | null {
  const r = x as { min?: unknown; typ?: unknown; max?: unknown } | null | undefined;
  if (r === null || r === undefined) return null;
  if (typeof r.min !== "number" || typeof r.typ !== "number" || typeof r.max !== "number") return null;
  return { min: r.min, typ: r.typ, max: r.max };
}

type PinList = readonly { readonly id: string; readonly role?: string }[];

/** The pins of the chosen (or default) variant: the variant's own list when it has one, else the card's. */
function pinsOf(card: IGORPartCard, variant: string | undefined): PinList {
  const v = card.variants?.find((x) => x.id === variant) ?? card.variants?.find((x) => x.default === true);
  const own = (v as { pins?: PinList } | undefined)?.pins;
  return own !== undefined && own.length > 0 ? own : card.pins;
}

function isResistorCard(card: IGORPartCard, pins: PinList): boolean {
  return (card.interface as Interface).passive_kind === "resistor" && pins.length === 2;
}

function diodePins(pins: PinList): { anode: string; cathode: string } | null {
  if (pins.length !== 2) return null;
  const anode = pins.find((p) => p.role === "anode");
  const cathode = pins.find((p) => p.role === "cathode");
  return anode !== undefined && cathode !== undefined ? { anode: anode.id, cathode: cathode.id } : null;
}

/** The card's own part-alone statement of a healthy reading between two pins of the placed variant, as an element, or null. */
function statedPath(part: BenchPart, card: IGORPartCard, a: string, b: string, assumed: AssumedFact[]): Element[] | null | "none" {
  const variant = part.variant ?? card.variants?.find((v) => v.default === true)?.id;
  for (const m of card.checks.meter) {
    const vs = (m as { variants?: readonly string[] }).variants;
    if (vs !== undefined && (variant === undefined || !vs.includes(variant))) continue;
    if (m.phase !== "part-alone" || !m.red.startsWith("pin:") || !m.black.startsWith("pin:")) continue;
    const r = m.red.slice(4);
    const k = m.black.slice(4);
    if (!((r === a && k === b) || (r === b && k === a))) continue;
    const e = (m.expect ?? {}) as { state?: string; min?: number; max?: number; unit?: string };
    const source = `card:${card.id}.checks.meter.${m.id}`;
    const id = `${part.ref}:${a}~${b}`;
    const n = (x: string) => partNode(part.ref, x);
    if (e.state === "open" || e.state === "no-continuity") {
      assumed.push({ ref: part.ref, pins: [a, b], source, says: `${part.ref} is open between ${a} and ${b}, as the card's check ${m.id} expects.` });
      return "none";
    }
    if (e.state === "continuity") {
      assumed.push({ ref: part.ref, pins: [a, b], source, says: `${part.ref} joins ${a} and ${b}, as the card's check ${m.id} expects.` });
      return [{ kind: "wire", id, a: n(a), b: n(b) }];
    }
    if (e.unit === "ohm" && typeof e.min === "number" && typeof e.max === "number" && m.mode === "resistance") {
      const mid = (e.min + e.max) / 2;
      assumed.push({ ref: part.ref, pins: [a, b], source, says: `${part.ref} reads between ${e.min} and ${e.max} ohm from ${a} to ${b}, as the card's check ${m.id} expects.` });
      return [{ kind: "resistor", id, ref: part.ref, a: n(a), b: n(b), ohms: mid, tolerance_pct: mid === 0 ? 0 : ((e.max - e.min) / (e.max + e.min)) * 100 }];
    }
  }
  return null;
}

function partElements(
  part: BenchPart,
  card: IGORPartCard,
  held: ReadonlySet<string>,
  missing: MissingValue[],
  assume: "healthy" | undefined = undefined,
  assumed: AssumedFact[] = [],
): Element[] {
  const where = `part:${part.ref}`;
  const pins = pinsOf(card, part.variant);
  if (isResistorCard(card, pins)) {
    const [a, b] = pins.map((p) => p.id);
    let ohms: number | null = null;
    if (part.value !== undefined) {
      const parsed = parseValue(part.value);
      if (parsed.ok && parsed.value.unit === "ohm") ohms = parsed.value.value;
    }
    const tol = interfaceOf(card, part.variant).tolerance_pct;
    const tolerance_pct = typeof tol === "number" ? tol : null;
    if (ohms === null) missing.push({ where, field: "value" });
    if (tolerance_pct === null) missing.push({ where, field: "interface.tolerance_pct" });
    return [{ kind: "resistor", id: part.ref, ref: part.ref, a: partNode(part.ref, a), b: partNode(part.ref, b), ohms, tolerance_pct }];
  }
  const iface0 = interfaceOf(card, part.variant);
  if (iface0.passive_kind === "capacitor" && pins.length === 2) {
    const d = diodePins(pins);
    const [a, b] = pins.map((p) => p.id);
    return [
      d !== null
        ? { kind: "capacitor", id: part.ref, ref: part.ref, plus: partNode(part.ref, d.anode), minus: partNode(part.ref, d.cathode), polarised: true }
        : { kind: "capacitor", id: part.ref, ref: part.ref, plus: partNode(part.ref, a), minus: partNode(part.ref, b), polarised: false },
    ];
  }
  // Only an LED or a diode card is a diode. A bare buzzer coil also has an anode and a cathode but no forward voltage.
  const d = iface0.load_kind === "led" || iface0.passive_kind === "diode" ? diodePins(pins) : null;
  if (d !== null) {
    const iface = interfaceOf(card, part.variant);
    const vf_v = rangeOf(iface.forward_voltage_v);
    if (vf_v === null) missing.push({ where, field: "interface.forward_voltage_v" });
    return [
      {
        kind: "diode",
        id: part.ref,
        ref: part.ref,
        anode: partNode(part.ref, d.anode),
        cathode: partNode(part.ref, d.cathode),
        vf_v,
        led: iface.load_kind === "led",
      },
    ];
  }
  const joins = heldJoins(card);
  if (joins.length > 0 && pins.length === 2) {
    return joins.map(([a, b]) => ({
      kind: "switch" as const,
      id: `${part.ref}:${a}-${b}`,
      ref: part.ref,
      a: partNode(part.ref, a),
      b: partNode(part.ref, b),
      closed: held.has(part.ref),
    }));
  }
  // No lab model for this card: every pair of its pins is an undescribed path.
  const ids = pins.map((p) => p.id);
  const out: Element[] = [];
  for (let i = 0; i < ids.length; i++) {
    for (let j = i + 1; j < ids.length; j++) {
      if (assume === "healthy") {
        const stated = statedPath(part, card, ids[i], ids[j], assumed);
        if (stated === "none") continue;
        if (stated !== null) {
          out.push(...stated);
          continue;
        }
      }
      out.push({
        kind: "unknown-path",
        id: `${part.ref}:${ids[i]}~${ids[j]}`,
        a: partNode(part.ref, ids[i]),
        b: partNode(part.ref, ids[j]),
        open_in: [],
        of: { ref: part.ref, card: card.id, pins: [ids[i], ids[j]] },
        why: `The lab has no electrical model of ${part.ref} (${card.id}).`,
      });
    }
  }
  return out;
}

type InternalPaths = NonNullable<IGORBoardProfile["power"]["internal_paths"]>;

const boardElementsMemo = new WeakMap<object, Map<string, readonly Element[]>>();

/**
 * Board-internal elements: same-net joins as wires, every other pin pair an unknown path. The elements are
 * plain read-only data that depend only on the pin list, the profile's paths and the board id, so one list is
 * shared by every circuit of the same board (a guide asks for it once per gate).
 */
function boardInternalElements(pins: readonly string[], paths: InternalPaths, boardId: string): readonly Element[] {
  const byPins = boardElementsMemo.get(paths) ?? boardElementsMemo.set(paths, new Map()).get(paths)!;
  const key = `${boardId}|${pins.join(",")}`;
  const hit = byPins.get(key);
  if (hit !== undefined) return hit;
  const built = buildBoardInternalElements(pins, paths, boardId);
  byPins.set(key, built);
  return built;
}

function buildBoardInternalElements(pins: readonly string[], paths: InternalPaths, boardId: string): Element[] {
  const present = new Set(pins);
  // Same-net groups (only pins on the bench); each group has a representative, its first pin in header order.
  const rep = new Map<string, string>(pins.map((p) => [p, p]));
  const out: Element[] = [];
  for (const group of paths.same_net) {
    const here = pins.filter((p) => group.includes(p));
    for (let i = 1; i < here.length; i++) {
      out.push({ kind: "wire", id: `internal:same-net:${here[0]}=${here[i]}`, a: boardNode(here[0]), b: boardNode(here[i]) });
      rep.set(here[i], rep.get(here[0]) as string);
    }
  }
  const reps = pins.filter((p) => rep.get(p) === p);
  const groupOf = (p: string): string[] => pins.filter((q) => rep.get(q) === rep.get(p));
  const isolated = (paths.isolated ?? []).filter((e) => [...e.a, ...e.b].some((p) => present.has(p)));
  for (let i = 0; i < reps.length; i++) {
    for (let j = i + 1; j < reps.length; j++) {
      const gi = groupOf(reps[i]);
      const gj = groupOf(reps[j]);
      const modes = new Set<MeterMode>();
      for (const e of isolated) {
        // The fact is end-to-end for every pin of a same-net group: all members must be covered.
        const covers = (x: string[], y: string[]) => x.every((p) => e.a.includes(p)) && y.every((q) => e.b.includes(q));
        if (covers(gi, gj) || covers(gj, gi)) for (const m of e.modes) modes.add(m);
      }
      out.push({
        kind: "unknown-path",
        id: `internal:${reps[i]}~${reps[j]}`,
        a: boardNode(reps[i]),
        b: boardNode(reps[j]),
        open_in: (["continuity", "resistance", "diode"] as const).filter((m) => modes.has(m)),
        of: { board: boardId, pins: [reps[i].slice(reps[i].indexOf(".") + 1), reps[j].slice(reps[j].indexOf(".") + 1)] },
        why: `The board profile ${boardId} does not say what a meter reads between ${reps[i]} and ${reps[j]}.`,
      });
    }
  }
  return out;
}

/**
 * The circuit as built on a bench (what sits in which hole), unpowered unless
 * `powered`. Returns reasons, never throws, for a hole that is not on the grid
 * or a part whose card is not in the library.
 */
export function circuitFromBench(bench: Bench, library: Library, profile: IGORBoardProfile, options: BenchCircuitOptions = {}): CircuitResult {
  const held = options.held ?? new Set<string>();
  const powered = options.powered === true;
  const reasons: string[] = [];
  const strip = (hole: string, what: string): NodeId | null => {
    try {
      return stripOfHole(bench.grid, hole);
    } catch {
      reasons.push(`${what} is in ${hole}, which is not a hole of the breadboards.`);
      return null;
    }
  };
  const missing: MissingValue[] = [];
  const elements: Element[] = [];
  const assumed: AssumedFact[] = [];

  for (const w of [...bench.wires].sort((x, y) => compareText(x.id, y.id))) {
    const a = strip(w.from, `Wire ${w.id}`);
    const b = strip(w.to, `Wire ${w.id}`);
    if (a !== null && b !== null) elements.push({ kind: "wire", id: w.id, a, b });
  }

  for (const part of [...bench.parts].sort((x, y) => compareText(x.ref, y.ref))) {
    const card = library.partCards.get(part.part)?.card;
    if (card === undefined) {
      reasons.push(`${part.ref} uses card ${part.part}, which is not in the library.`);
      continue;
    }
    part.legs.forEach((leg, i) => {
      const s = strip(leg.hole, `${part.ref} leg ${leg.pin}`);
      if (s !== null) elements.push({ kind: "wire", id: `leg:${part.ref}.${leg.pin}#${i}`, a: partNode(part.ref, leg.pin), b: s });
    });
    elements.push(...partElements(part, card, held, missing, options.assume, assumed));
  }

  let board: CircuitBoard | null = null;
  let reference: NodeId | null = null;
  if (bench.pins.length > 0) {
    const pins: { pin: string; node: NodeId }[] = [];
    for (const p of bench.pins) {
      const s = strip(p.hole, `Board pin ${p.id}`);
      if (s === null) continue;
      elements.push({ kind: "wire", id: `pin:${p.id}`, a: boardNode(p.id), b: s });
      pins.push({ pin: p.id, node: boardNode(p.id) });
    }
    const gndRail = profile.power.rails.find((r) => r.provides === "GND");
    const gnd = gndRail === undefined ? undefined : bench.pins.find((p) => p.label === gndRail.pin);
    if (gnd === undefined) missing.push({ where: `board:${profile.id}`, field: "power.rails[GND]" });
    else reference = boardNode(gnd.id);

    if (powered && reference !== null) {
      for (const rail of profile.power.rails) {
        if (rail.provides === "GND") continue;
        const pin = bench.pins.find((p) => p.label === rail.pin);
        if (pin === undefined) continue;
        elements.push({
          kind: "vsource",
          id: `rail:${rail.pin}`,
          plus: boardNode(pin.id),
          minus: reference,
          v: { min: rail.min_v, typ: rail.typ_v, max: rail.max_v },
        });
      }
    }

    if (powered && reference !== null) {
      const g = profile.gpio_electrical;
      for (const [label, level] of [...(options.drive ?? new Map<string, "high" | "low">())].sort((x, y) => compareText(x[0], y[0]))) {
        const pin = bench.pins.find((p) => p.label === label);
        if (pin === undefined) continue;
        elements.push({
          kind: "vsource",
          id: `drive:${label}`,
          plus: boardNode(pin.id),
          minus: reference,
          v: level === "high" ? { min: g.voh_min_v, typ: g.vdd_v, max: g.vdd_v } : { min: 0, typ: 0, max: g.vol_max_v },
        });
      }
    }

    const paths = profile.power.internal_paths;
    if (paths === null || paths === undefined) {
      missing.push({ where: `board:${profile.id}`, field: "power.internal_paths" });
    } else {
      elements.push(...boardInternalElements(pins.map((p) => p.pin), paths, profile.id));
    }
    board = { id: profile.id, pins, internal_paths: paths === null || paths === undefined ? "missing" : "drafted" };
  }

  if (reasons.length > 0) return { ok: false, reasons };
  return {
    ok: true,
    circuit: { nodes: nodesOf(elements), elements, missing, reference, board, powered, ...(assumed.length > 0 ? { assumed } : {}) },
  };
}

/** Every node the elements touch, sorted. */
export function nodesOf(elements: readonly Element[]): NodeId[] {
  const nodes = new Set<NodeId>();
  for (const e of elements) {
    const [a, b] = elementEnds(e);
    nodes.add(a);
    nodes.add(b);
  }
  return [...nodes].sort(compareText);
}

/**
 * A part on its own with only the card's own stated healthy reading between pins `a` and `b`
 * (a card statement is end-to-end between its two pins: it already includes every path through
 * a third pin). Null when the card states nothing for that pair. Used by the opt-in
 * assumed-healthy basis for a part-alone gate.
 */
export function statedPairCircuit(part: BenchPart, library: Library, a: string, b: string): CircuitResult | null {
  const card = library.partCards.get(part.part)?.card;
  if (card === undefined) return null;
  const assumed: AssumedFact[] = [];
  const stated = statedPath(part, card, a, b, assumed);
  if (stated === null) return null;
  const elements = stated === "none" ? [] : stated;
  const nodes = [partNode(part.ref, a), partNode(part.ref, b)].sort(compareText);
  return { ok: true, circuit: { nodes, elements, missing: [], reference: null, board: null, powered: false, assumed } };
}

/**
 * A part on its own, nothing wired (a part-alone gate): its own elements, every
 * pin a node of its own, no board and no breadboard. Reasons when the card is
 * not in the library.
 */
export function partAloneCircuit(part: BenchPart, library: Library, assume?: "healthy"): CircuitResult {
  const card = library.partCards.get(part.part)?.card;
  if (card === undefined) return { ok: false, reasons: [`${part.ref} uses card ${part.part}, which is not in the library.`] };
  const missing: MissingValue[] = [];
  const assumed: AssumedFact[] = [];
  const elements = partElements(part, card, new Set<string>(), missing, assume, assumed);
  // An assumed open path leaves a pin with no element; it is still a node of its own.
  const nodes = [...new Set([...nodesOf(elements), ...(assumed.length > 0 ? pinsOf(card, part.variant).map((p) => partNode(part.ref, p.id)) : [])])].sort(compareText);
  return { ok: true, circuit: { nodes, elements, missing, reference: null, board: null, powered: false, ...(assumed.length > 0 ? { assumed } : {}) } };
}

/** The two nodes an element joins, as [a, b] (anode first for a diode, plus first for a source). */
export function elementEnds(e: Element): [NodeId, NodeId] {
  if (e.kind === "diode") return [e.anode, e.cathode];
  if (e.kind === "vsource" || e.kind === "capacitor") return [e.plus, e.minus];
  return [e.a, e.b];
}
