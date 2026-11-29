/**
 * The Virtual Lab's multimeter (spec 5, virtual-lab, design "Meter").
 * Pure: no clock, no randomness, no network. Every Reading carries `simulated: true`.
 *
 * Modes:
 *   - resistance: board sources removed, diodes off (an ohmmeter's test voltage
 *     stays below a junction's knee), the meter's test current in, V/I out.
 *     Always an interval from corner solves at every resistor's -tol and +tol
 *     (resistance between two nodes is monotone in each resistor).
 *   - continuity: a beep when the whole resistance interval is under BEEP_OHM,
 *     no beep when it is all above or OL; unknown when it straddles.
 *   - diode: the meter drives METER_TEST_CURRENT_MA from red to black with at
 *     most METER_OPEN_V; the reading is the voltage it needs, or OL.
 *   - dc-voltage: V(red) - V(black) from the circuit's own sources, an interval
 *     over every source, resistor and forward-voltage corner. With no source in
 *     reach the meter reads 0 V.
 *
 * Unknown paths (board pin pairs the profile does not describe, parts with no
 * lab model) are bracketed: the reading is taken with every such path in reach
 * open and with every one shorted. If the two agree, any real path in between
 * gives the same reading (a passive network's readings are monotone in each
 * path's conductance) and the reading stands; if they differ it is `unknown`.
 * With the board profile's `internal_paths` null, any probe whose circuit
 * touches a board pin is `unknown` (requirement 3.3).
 */
import { contains, withTolerance } from "../rules";
import type { Circuit, Element, MeterMode, NodeId } from "./circuit";
import { elementEnds } from "./circuit";
import { solveNetwork } from "./solve";
import type { Network } from "./solve";

export type { MeterMode } from "./circuit";

/**
 * The meter's own test current in diode mode and for resistance, in mA. A meter
 * constant, not a card value (requirement 11.4): typical of a hand-held DMM's
 * diode test.
 */
export const METER_TEST_CURRENT_MA = 1;

/**
 * The meter's open-circuit test voltage in diode mode, in volts: the most it
 * applies to push its test current. A meter constant (typical DMMs: about 3 V).
 * A part that needs more reads OL, as the LED card warns for blue and white LEDs.
 */
export const METER_OPEN_V = 3;

/** Continuity beeps below this resistance, in ohms. A meter constant: most hand-held meters beep under about 50 ohm. */
export const BEEP_OHM = 50;

/** Most varying elements (sources, resistors, diodes) a dc-voltage interval is computed over; past it the reading is unknown, never a partial interval. */
export const MAX_CORNER_ELEMENTS = 8;

/** Two bracket solves agree when they differ by no more than this, relative. Numerical, not electrical. */
export const BRACKET_REL_TOL = 1e-9;

export type Reading =
  | {
      readonly kind: "continuity";
      readonly state: "beep" | "no-beep";
      /** Whether the meter beeps. Equal to `state === "beep"`. */
      readonly beep: boolean;
      /** What a common meter shows in continuity mode: the resistance in ohms, or null for OL (no path). A beep or not does not hide it. Absent when an undescribed path could change the number (the beep decision still stands). */
      readonly ohm?: number | null;
      /** The ref of a capacitor across the probes: the display climbs toward OL as it charges. */
      readonly charging?: string;
      readonly simulated: true;
    }
  | {
      readonly kind: "resistance";
      readonly state: "value" | "OL";
      /** Ohms; Infinity for OL. */
      readonly nominal_ohm: number;
      readonly min_ohm: number;
      readonly max_ohm: number;
      /** The ref of a capacitor across the probes: the reading climbs toward OL as it charges. */
      readonly charging?: string;
      readonly simulated: true;
    }
  | { readonly kind: "dc-voltage"; readonly v: number; readonly min_v: number; readonly max_v: number; readonly simulated: true }
  | { readonly kind: "diode"; readonly state: "drop" | "OL"; readonly v: number | null; readonly simulated: true }
  | { readonly kind: "unknown"; readonly reason: string; readonly missing?: MissingFact; readonly simulated: true };

/**
 * The fact that stops a reading being decided, structured so a screen can put it in a few words
 * (`missingWords`). `ref` and `card` name a part, `board` the board profile, `pins` the two pins the missing
 * path or value is between or on.
 */
export interface MissingFact {
  readonly code:
    | "no-part-model"
    | "no-board-path"
    | "no-board-internals"
    | "no-value"
    | "no-tolerance"
    | "no-forward-voltage"
    | "no-source-voltage"
    | "straddles-beep"
    | "probe-off-circuit"
    | "no-ground-path"
    | "too-many-spreads"
    | "cannot-solve";
  readonly ref?: string;
  readonly card?: string;
  readonly board?: string;
  readonly pins?: readonly [string, string];
  /** For `straddles-beep`: the resistance the probes could read, in ohms. */
  readonly ohm?: readonly [number, number];
}

/** A few words for a missing fact, for a person (no node ids): "the BZ1 buzzer module: what is inside between VCC and IO". */
export function missingWords(f: MissingFact): string {
  const between = f.pins === undefined ? "" : ` between ${f.pins[0]} and ${f.pins[1]}`;
  switch (f.code) {
    case "no-part-model":
      return `what is inside ${f.ref ?? "a part"}${between} (no electrical model of it)`;
    case "no-board-path":
      return `what is inside the board${between}`;
    case "no-board-internals":
      return "what is inside the board (its profile has no internal paths yet)";
    case "no-value":
      return `the value of ${f.ref ?? "a part"}`;
    case "no-tolerance":
      return `the tolerance of ${f.ref ?? "a part"}`;
    case "no-forward-voltage":
      return `the forward voltage of ${f.ref ?? "a part"}`;
    case "no-source-voltage":
      return `the voltage of ${f.ref ?? "a supply"} in the board profile`;
    case "straddles-beep":
      return f.ohm === undefined ? "a resistance that could be either side of the beep point" : `a resistance between ${Math.round(f.ohm[0])} and ${Math.round(f.ohm[1])} ohm, either side of the beep point`;
    case "probe-off-circuit":
      return "a probe that is not on anything yet";
    case "no-ground-path":
      return "a path from the probes to the board's GND";
    case "too-many-spreads":
      return "too many parts with a spread of values to bound the reading";
    case "cannot-solve":
      return "a steady state the lab can solve";
  }
}

/** A gate's `expect` (common.schema.json `expectation`): an interval with a unit, or a state. */
export type GateExpect =
  | { readonly min: number; readonly max: number; readonly unit: "ohm" | "V" | "mV" | "mA" }
  | { readonly state: "open" | "continuity" | "no-continuity" };

function unknown(reason: string, missing?: MissingFact): Reading {
  return missing === undefined ? { kind: "unknown", reason, simulated: true } : { kind: "unknown", reason, missing, simulated: true };
}

function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Nodes joined to `starts` through any element that could conduct (open switches excluded). */
function componentOf(elements: readonly Element[], starts: readonly NodeId[]): Set<NodeId> {
  const adj = new Map<NodeId, NodeId[]>();
  for (const e of elements) {
    if ((e.kind === "switch" && !e.closed) || e.kind === "capacitor") continue;
    const [a, b] = elementEnds(e);
    (adj.get(a) ?? adj.set(a, []).get(a)!).push(b);
    (adj.get(b) ?? adj.set(b, []).get(b)!).push(a);
  }
  const seen = new Set<NodeId>(starts);
  const stack = [...starts];
  while (stack.length > 0) {
    for (const n of adj.get(stack.pop() as NodeId) ?? []) {
      if (!seen.has(n)) {
        seen.add(n);
        stack.push(n);
      }
    }
  }
  return seen;
}

/** A resolved element set: unknown paths either dropped (open) or turned into wires (short). */
interface Parts {
  wires: { id: string; a: NodeId; b: NodeId }[];
  resistors: { id: string; a: NodeId; b: NodeId; ohms: number; tol: number }[];
  diodes: { id: string; anode: NodeId; cathode: NodeId; vf: { min: number; typ: number; max: number } }[];
  vsources: { id: string; plus: NodeId; minus: NodeId; v: { min: number; typ: number; max: number } }[];
}

type Corner = "typ" | "low" | "high";

function network(p: Parts, corners: ReadonlyMap<string, Corner>, withDiodes: boolean, withSources: boolean): Network {
  const pick = (id: string, r: { min: number; typ: number; max: number }) => {
    const c = corners.get(id) ?? "typ";
    return c === "low" ? r.min : c === "high" ? r.max : r.typ;
  };
  return {
    wires: p.wires,
    resistors: p.resistors.map((r) => {
      const band = withTolerance(r.ohms, r.tol);
      return { id: r.id, a: r.a, b: r.b, ohms: pick(r.id, { min: band.min, typ: r.ohms, max: band.max }) };
    }),
    diodes: withDiodes ? p.diodes.map((d) => ({ id: d.id, anode: d.anode, cathode: d.cathode, vf: pick(d.id, d.vf) })) : [],
    vsources: withSources ? p.vsources.map((s) => ({ id: s.id, plus: s.plus, minus: s.minus, v: pick(s.id, s.v) })) : [],
    isources: [],
  };
}

const METER_SOURCE = "meter";

/**
 * Ohms between red and black with diodes off and sources removed; Infinity for no path.
 *
 * Star-mesh elimination of the resistor network: wires merge nodes, then every node
 * except the probes is removed, each removal adding g_i*g_j/G between its neighbours
 * (G the sum of its conductances). Only sums and products of positive numbers occur, so
 * the answer keeps full relative precision however far apart the values are. A general
 * linear solve of the same network loses about 1e-9 once one chain holds 1 ohm and 3 Mohm
 * together, because the elimination subtracts nearly equal conductances.
 */
function ohmsBetween(p: Parts, corners: ReadonlyMap<string, Corner>, red: NodeId, black: NodeId): number {
  const net = network(p, corners, false, false);
  const parent = new Map<NodeId, NodeId>();
  const find = (n: NodeId): NodeId => {
    let r = n;
    while (parent.has(r) && parent.get(r) !== r) r = parent.get(r) as NodeId;
    parent.set(n, r);
    return r;
  };
  const union = (a: NodeId, b: NodeId) => {
    const ra = find(a);
    const rb = find(b);
    if (ra === rb) return;
    if (compareText(ra, rb) < 0) parent.set(rb, ra);
    else parent.set(ra, rb);
  };
  for (const w of net.wires) union(w.a, w.b);
  const rs = net.resistors.filter((r) => r.ohms === 0);
  for (const r of rs) union(r.a, r.b);
  const from = find(red);
  const to = find(black);
  if (from === to) return 0;
  // Conductance matrix as nested maps, sorted node order so the result never depends on input order.
  const g = new Map<NodeId, Map<NodeId, number>>();
  const add = (a: NodeId, b: NodeId, v: number) => {
    const row = g.get(a) ?? g.set(a, new Map()).get(a)!;
    row.set(b, (row.get(b) ?? 0) + v);
  };
  for (const r of net.resistors) {
    if (r.ohms === 0) continue;
    const a = find(r.a);
    const b = find(r.b);
    if (a === b) continue;
    const c = 1 / r.ohms;
    add(a, b, c);
    add(b, a, c);
  }
  for (const k of [...g.keys()].sort(compareText)) {
    if (k === from || k === to) continue;
    const row = g.get(k) as Map<NodeId, number>;
    let total = 0;
    for (const v of row.values()) total += v;
    const nbrs = [...row.entries()].sort((x, y) => compareText(x[0], y[0]));
    for (const [i] of nbrs) g.get(i)?.delete(k);
    for (const [i, gi] of nbrs) {
      for (const [j, gj] of nbrs) if (i !== j) add(i, j, (gi * gj) / total);
    }
    g.delete(k);
  }
  const direct = g.get(from)?.get(to) ?? 0;
  return direct > 0 ? 1 / direct : Infinity;
}

function resistanceReading(p: Parts, red: NodeId, black: NodeId): Reading {
  const all = (c: Corner) => new Map(p.resistors.map((r) => [r.id, c] as const));
  const nominal = ohmsBetween(p, new Map(), red, black);
  if (nominal === Infinity) return { kind: "resistance", state: "OL", nominal_ohm: Infinity, min_ohm: Infinity, max_ohm: Infinity, simulated: true };
  const low = ohmsBetween(p, all("low"), red, black);
  const high = ohmsBetween(p, all("high"), red, black);
  return { kind: "resistance", state: "value", nominal_ohm: nominal, min_ohm: Math.min(low, nominal), max_ohm: Math.max(high, nominal), simulated: true };
}

function continuityReading(p: Parts, red: NodeId, black: NodeId): Reading {
  const r = resistanceReading(p, red, black);
  if (r.kind !== "resistance") return r;
  const charging = r.charging === undefined ? {} : { charging: r.charging };
  if (r.state === "OL") return { kind: "continuity", state: "no-beep", beep: false, ohm: null, ...charging, simulated: true };
  if (r.min_ohm >= BEEP_OHM) return { kind: "continuity", state: "no-beep", beep: false, ohm: r.nominal_ohm, simulated: true };
  if (r.max_ohm < BEEP_OHM) return { kind: "continuity", state: "beep", beep: true, ohm: r.nominal_ohm, simulated: true };
  return unknown(`The resistance between the probes (${r.min_ohm} to ${r.max_ohm} ohm) straddles the beep threshold.`, { code: "straddles-beep", ohm: [r.min_ohm, r.max_ohm] });
}

/** True when wires alone join a and b (the probes touch one piece of metal). */
function joinedByWires(p: Parts, a: NodeId, b: NodeId): boolean {
  const seen = new Set([a]);
  let grew = true;
  while (grew && !seen.has(b)) {
    grew = false;
    for (const w of p.wires) {
      if (seen.has(w.a) !== seen.has(w.b)) {
        seen.add(w.a);
        seen.add(w.b);
        grew = true;
      }
    }
  }
  return seen.has(b);
}

function diodeReading(p: Parts, red: NodeId, black: NodeId): Reading {
  if (joinedByWires(p, red, black)) return { kind: "diode", state: "drop", v: 0, simulated: true };
  const net: Network = {
    ...network(p, new Map(), true, false),
    meter: { id: METER_SOURCE, plus: red, minus: black, ma: METER_TEST_CURRENT_MA, maxV: METER_OPEN_V },
  };
  const r = solveNetwork(net, black, [red]);
  if (!r.ok) return unknown(r.detail, { code: "cannot-solve" });
  if (r.solution.meterLimited) return { kind: "diode", state: "OL", v: null, simulated: true };
  const v = r.solution.voltages.get(red);
  if (v === undefined) return unknown("The meter's red probe has no voltage.", { code: "cannot-solve" });
  return { kind: "diode", state: "drop", v, simulated: true };
}

function voltageReading(p: Parts, circuit: Circuit, comp: ReadonlySet<NodeId>, red: NodeId, black: NodeId): Reading {
  if (p.vsources.length === 0) return { kind: "dc-voltage", v: 0, min_v: 0, max_v: 0, simulated: true };
  const reference = circuit.reference !== null && comp.has(circuit.reference) ? circuit.reference : null;
  if (reference === null) return unknown("The probes reach a source but not the circuit's ground.", { code: "no-ground-path" });
  const varying = [
    ...p.vsources.filter((s) => s.v.min < s.v.max).map((s) => s.id),
    ...p.resistors.filter((r) => r.tol > 0).map((r) => r.id),
    ...p.diodes.filter((d) => d.vf.min < d.vf.max).map((d) => d.id),
  ].sort(compareText);
  if (varying.length > MAX_CORNER_ELEMENTS) {
    return unknown(`The reading depends on ${varying.length} values with a spread; the lab computes intervals over at most ${MAX_CORNER_ELEMENTS}.`, { code: "too-many-spreads" });
  }
  const read = (corners: ReadonlyMap<string, Corner>): number | string => {
    const r = solveNetwork(network(p, corners, true, true), reference, [red, black]);
    if (!r.ok) return r.detail;
    const vr = r.solution.voltages.get(red);
    const vb = r.solution.voltages.get(black);
    if (vr === undefined || vb === undefined) return "A probe is on a node with no path to ground.";
    return vr - vb;
  };
  const nominal = read(new Map());
  if (typeof nominal === "string") return unknown(nominal, { code: "cannot-solve" });
  let min = nominal;
  let max = nominal;
  for (let mask = 0; mask < 2 ** varying.length; mask++) {
    const corners = new Map<string, Corner>(varying.map((id, i) => [id, (mask >> i) & 1 ? "high" : "low"]));
    const v = read(corners);
    if (typeof v === "string") return unknown(v, { code: "cannot-solve" });
    min = Math.min(min, v);
    max = Math.max(max, v);
  }
  return { kind: "dc-voltage", v: nominal, min_v: min, max_v: max, simulated: true };
}

function readWith(mode: MeterMode, p: Parts, circuit: Circuit, comp: ReadonlySet<NodeId>, red: NodeId, black: NodeId): Reading {
  switch (mode) {
    case "resistance":
      return resistanceReading(p, red, black);
    case "continuity":
      return continuityReading(p, red, black);
    case "diode":
      return diodeReading(p, red, black);
    case "dc-voltage":
      return voltageReading(p, circuit, comp, red, black);
  }
}

const near = (a: number, b: number) => a === b || Math.abs(a - b) <= BRACKET_REL_TOL * Math.max(Math.abs(a), Math.abs(b));

/** The reading if the open and shorted brackets agree, else null. */
function agree(a: Reading, b: Reading): Reading | null {
  if (a.kind === "unknown") return null;
  if (b.kind === "unknown") return null;
  if (a.kind === "continuity" && b.kind === "continuity") {
    if (a.state !== b.state) return null;
    if (a.ohm !== undefined && b.ohm !== undefined && (a.ohm === b.ohm || (a.ohm !== null && b.ohm !== null && near(a.ohm, b.ohm)))) return a;
    return { kind: "continuity", state: a.state, beep: a.beep, ...(a.charging !== undefined ? { charging: a.charging } : {}), simulated: true };
  }
  if (a.kind === "diode" && b.kind === "diode") {
    if (a.state !== b.state) return null;
    return a.v === null || b.v === null || near(a.v, b.v) ? a : null;
  }
  if (a.kind === "resistance" && b.kind === "resistance") {
    if (a.state !== b.state) return null;
    if (a.state === "OL") return a;
    if (!near(a.nominal_ohm, b.nominal_ohm)) return null;
    return { ...a, min_ohm: Math.min(a.min_ohm, b.min_ohm), max_ohm: Math.max(a.max_ohm, b.max_ohm) };
  }
  if (a.kind === "dc-voltage" && b.kind === "dc-voltage") {
    if (!near(a.v, b.v)) return null;
    return { ...a, min_v: Math.min(a.min_v, b.min_v), max_v: Math.max(a.max_v, b.max_v) };
  }
  return null;
}

/**
 * What a meter shows with the red probe on `red` and the black on `black` (node
 * ids of the circuit). Never throws; anything the lab cannot justify is
 * `unknown` with a reason, and `unknown` never passes a gate.
 */
export function measure(circuit: Circuit, red: NodeId, black: NodeId, mode: MeterMode): Reading {
  const known = new Set(circuit.nodes);
  if (!known.has(red) || !known.has(black)) return unknown("A probe is not on anything in this circuit.", { code: "probe-off-circuit" });
  const comp = componentOf(circuit.elements, [red, black]);
  if (circuit.board !== null && circuit.board.internal_paths === "missing" && circuit.board.pins.some((p) => comp.has(p.node))) {
    return unknown(`The probes reach a pin of ${circuit.board.id}, whose internal paths (power.internal_paths) are not in its board profile.`, { code: "no-board-internals", board: circuit.board.id });
  }
  const inReach = circuit.elements.filter((e) => comp.has(elementEnds(e)[0]));

  // Values the mode needs, only for elements in reach of the probes.
  const p: Parts = { wires: [], resistors: [], diodes: [], vsources: [] };
  const paths: { id: string; a: NodeId; b: NodeId; why: string; of?: Extract<Element, { kind: "unknown-path" }>["of"] }[] = [];
  for (const e of inReach) {
    switch (e.kind) {
      case "wire":
        p.wires.push(e);
        break;
      case "switch":
        if (e.closed) p.wires.push(e);
        break;
      case "resistor":
        if (e.ohms === null || !(e.ohms > 0)) return unknown(`${e.ref} has no value to read.`, { code: "no-value", ref: e.ref });
        // Diode mode reads one value at the nominal resistance; every other mode needs the tolerance.
        if (e.tolerance_pct === null && mode !== "diode") return unknown(`${e.ref} has no tolerance on its card.`, { code: "no-tolerance", ref: e.ref });
        p.resistors.push({ id: e.id, a: e.a, b: e.b, ohms: e.ohms, tol: e.tolerance_pct ?? 0 });
        break;
      case "diode":
        if (mode === "diode" || mode === "dc-voltage") {
          if (e.vf_v === null) return unknown(`${e.ref} has no forward voltage on its card.`, { code: "no-forward-voltage", ref: e.ref });
          p.diodes.push({ id: e.id, anode: e.anode, cathode: e.cathode, vf: e.vf_v });
        }
        break;
      case "vsource":
        if (mode === "dc-voltage") {
          if (e.v === null) return unknown(`${e.id} has no voltage in the board profile.`, { code: "no-source-voltage", ref: e.id });
          p.vsources.push({ id: e.id, plus: e.plus, minus: e.minus, v: e.v });
        }
        break;
      case "unknown-path":
        if (mode !== "dc-voltage" && e.open_in.includes(mode)) break;
        paths.push(e);
        break;
      case "capacitor":
        // Charged: open to DC. A meter on it sees the charge current die away, then OL.
        break;
    }
  }
  if (mode === "dc-voltage" && paths.length > 0) {
    // A path between two nodes that sources already hold cannot change any voltage.
    const held = sourceHeld(p, circuit.reference);
    for (let i = paths.length - 1; i >= 0; i--) if (held(paths[i].a) && held(paths[i].b)) paths.splice(i, 1);
  }

  const capacitor = chargingAcross(circuit, red, black);
  const open = withCharging(readWith(mode, p, circuit, comp, red, black), capacitor);
  if (paths.length === 0) return open;
  const shorted = readWith(mode, { ...p, wires: [...p.wires, ...paths] }, circuit, comp, red, black);
  const both = agree(open, shorted);
  if (both !== null) return both;
  if (open.kind === "unknown") return open;
  const of = paths[0].of;
  const fact: MissingFact =
    of === undefined
      ? { code: "cannot-solve" }
      : of.board !== undefined
        ? { code: "no-board-path", board: of.board, pins: of.pins }
        : { code: "no-part-model", ...(of.ref !== undefined ? { ref: of.ref } : {}), ...(of.card !== undefined ? { card: of.card } : {}), pins: of.pins };
  return unknown(`The reading depends on a path the lab has no data for. ${paths[0].why}`, fact);
}

/** The ref of a capacitor with one end on the red probe's metal and the other on the black probe's, or undefined. */
function chargingAcross(circuit: Circuit, red: NodeId, black: NodeId): string | undefined {
  const caps = circuit.elements.filter((e): e is Extract<Element, { kind: "capacitor" }> => e.kind === "capacitor");
  if (caps.length === 0) return undefined;
  const solid = circuit.elements.filter((e) => e.kind === "wire" || (e.kind === "switch" && e.closed));
  const r = componentOf(solid, [red]);
  const b = componentOf(solid, [black]);
  return caps.find((c) => (r.has(c.plus) && b.has(c.minus)) || (r.has(c.minus) && b.has(c.plus)))?.ref;
}

/** A capacitor across the probes: the reading is open once charged, and the display climbs toward it. */
function withCharging(r: Reading, ref: string | undefined): Reading {
  if (ref === undefined) return r;
  if ((r.kind === "resistance" && r.state === "OL") || (r.kind === "continuity" && r.ohm === null)) return { ...r, charging: ref };
  return r;
}

/** Nodes fixed relative to the reference by wires and ideal sources alone. */
function sourceHeld(p: Parts, reference: NodeId | null): (n: NodeId) => boolean {
  if (reference === null) return () => false;
  const adj = new Map<NodeId, NodeId[]>();
  const link = (a: NodeId, b: NodeId) => {
    (adj.get(a) ?? adj.set(a, []).get(a)!).push(b);
    (adj.get(b) ?? adj.set(b, []).get(b)!).push(a);
  };
  for (const w of p.wires) link(w.a, w.b);
  for (const s of p.vsources) link(s.plus, s.minus);
  const seen = new Set<NodeId>([reference]);
  const stack = [reference];
  while (stack.length > 0) {
    for (const n of adj.get(stack.pop() as NodeId) ?? []) {
      if (!seen.has(n)) {
        seen.add(n);
        stack.push(n);
      }
    }
  }
  return (n) => seen.has(n);
}

/**
 * Whether a decided reading meets a gate's expectation. `unknown` never passes.
 * A resistance or voltage reading passes when the value the meter would show
 * (the nominal) lies inside the expected interval, compared through
 * `src/rules/interval.ts`, never with `===`.
 */
export function meetsReading(reading: Reading, expect: GateExpect): boolean {
  if (reading.kind === "unknown") return false;
  if ("state" in expect) {
    const wantJoined = expect.state === "continuity";
    switch (reading.kind) {
      case "continuity":
        return (reading.state === "beep") === wantJoined;
      case "diode":
        return (reading.state === "drop") === wantJoined;
      case "resistance":
        return wantJoined ? reading.state === "value" && reading.max_ohm < BEEP_OHM : reading.state === "OL";
      default:
        return false;
    }
  }
  const band = { min: expect.min, max: expect.max };
  if (expect.unit === "ohm") return reading.kind === "resistance" && reading.state === "value" && contains(band, reading.nominal_ohm);
  if (expect.unit === "V" || expect.unit === "mV") {
    const scale = expect.unit === "mV" ? 1000 : 1;
    if (reading.kind === "dc-voltage") return contains(band, reading.v * scale);
    if (reading.kind === "diode") return reading.state === "drop" && reading.v !== null && contains(band, reading.v * scale);
    return false;
  }
  return false;
}
