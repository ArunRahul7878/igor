/**
 * Connectivity and the unpowered virtual meter. Pure: no I/O, no clock.
 *
 * STAND-IN, NOT THE LAB SOLVER. This file answers two questions about a
 * circuit as built on the breadboards, with the USB cable unplugged:
 *   1. which holes are electrically joined (zero ohms): breadboard strips and
 *      rails, wires, legs of one part pin (a 4-leg button's paired legs), DevKit
 *      pins that share a printed label (the two GND pins), and a held part's
 *      switch contacts;
 *   2. what a multimeter reads between two probe holes: a beep (joined), the
 *      sum of a single series chain of resistors (nominal and tolerance band,
 *      value from the plan, tolerance from the card), or open (OL).
 * Anything else (parallel paths, LEDs in diode mode, the ESP32's internal
 * diodes and capacitors) is out of scope: an LED is open to this meter, and a
 * pair of probes joined by more than one resistor path reads `unknown`, which
 * never passes a gate. The DC solver of spec 5 (virtual-lab) replaces this.
 *
 * Electrical facts come from part cards: a card whose interface is a resistor
 * (`passive_kind: "resistor"`) is a resistor between its two pins; a card meter
 * check with a `user_action` that expects continuity between two pins says
 * those pins join while the part is held (a push button).
 */
import { parseValue } from "../parts";
import type { IGORPartCard, Library } from "../parts";
import { stripOfHole } from "./breadboard";
import type { BreadboardGrid } from "./breadboard";

/** A DevKit pin sitting in a breadboard hole. `id` is unique (`left.GND`); `label` is as printed. */
export interface BenchPin {
  id: string;
  label: string;
  hole: string;
}

export interface BenchLeg {
  /** Card pin id, for example `A`, `K`, `1`. Several legs may share one pin. */
  pin: string;
  hole: string;
}

export interface BenchPart {
  ref: string;
  /** Card id. */
  part: string;
  /** Plan value, for example `220R`. */
  value?: string;
  variant?: string;
  legs: BenchLeg[];
}

export interface BenchWire {
  id: string;
  from: string;
  to: string;
}

/** The circuit as built: what sits in which hole. USB is never part of it. */
export interface Bench {
  /** The breadboard grid the holes are on (from the board profile, via `gridOf`). */
  grid: BreadboardGrid;
  pins: BenchPin[];
  parts: BenchPart[];
  wires: BenchWire[];
}

export interface MeterContext {
  library: Library;
  /** Refs of parts the person is holding down (a pressed button). */
  held?: ReadonlySet<string>;
}

export type MeterReading =
  /** Joined: about 0 Ω, the meter beeps. */
  | { kind: "short" }
  /** One series chain of resistors. */
  | { kind: "ohms"; nominal: number; min: number; max: number; through: string[] }
  /** Nothing joins the probes: OL. */
  | { kind: "open" }
  /** Needs the real solver (parallel paths, a resistor of unknown value). */
  | { kind: "unknown"; reason: string };

export type MeterExpect = { state: "continuity" | "no-continuity" } | { min: number; max: number };

// ---------------------------------------------------------------------------
// Union-find over strips
// ---------------------------------------------------------------------------

class UnionFind {
  private parent = new Map<string, string>();
  find(x: string): string {
    if (!this.parent.has(x)) {
      this.parent.set(x, x);
      return x;
    }
    let r = x;
    while (this.parent.get(r) !== r) r = this.parent.get(r) as string;
    // Path compression.
    let c = x;
    while (c !== r) {
      const n = this.parent.get(c) as string;
      this.parent.set(c, r);
      c = n;
    }
    return r;
  }
  union(a: string, b: string): void {
    const ra = this.find(a);
    const rb = this.find(b);
    if (ra === rb) return;
    // Deterministic: the smaller id becomes the root.
    if (ra < rb) this.parent.set(rb, ra);
    else this.parent.set(ra, rb);
  }
}

interface ResistorModel {
  ref: string;
  a: string;
  b: string;
  ohms: number | null;
  tolerancePct: number | null;
}

function cardOf(library: Library, part: BenchPart): IGORPartCard | undefined {
  return library.partCards.get(part.part)?.card;
}

function isResistorCard(card: IGORPartCard | undefined): boolean {
  const i = card?.interface as { passive_kind?: string } | undefined;
  return i?.passive_kind === "resistor" && (card?.pins.length ?? 0) === 2;
}

function resistorModel(part: BenchPart, card: IGORPartCard): ResistorModel {
  const [a, b] = card.pins.map((p) => p.id);
  const variant = card.variants?.find((v) => v.id === part.variant) ?? card.variants?.find((v) => v.default);
  const vTol = (variant?.interface as { tolerance_pct?: number } | undefined)?.tolerance_pct;
  const tol = vTol ?? (card.interface as { tolerance_pct?: number }).tolerance_pct ?? null;
  let ohms: number | null = null;
  if (part.value !== undefined) {
    const parsed = parseValue(part.value);
    if (parsed.ok && parsed.value.unit === "ohm") ohms = parsed.value.value;
  }
  return { ref: part.ref, a, b, ohms, tolerancePct: tol };
}

/** Pin pairs a card says join while the part is held (from its meter checks). */
export function heldJoins(card: IGORPartCard): [string, string][] {
  const out: [string, string][] = [];
  for (const m of card.checks.meter) {
    const e = m.expect as { state?: string } | undefined;
    const action = (m as { user_action?: string }).user_action;
    if (action === undefined || e?.state !== "continuity") continue;
    if (!m.red.startsWith("pin:") || !m.black.startsWith("pin:")) continue;
    out.push([m.red.slice(4), m.black.slice(4)]);
  }
  return out;
}

/** Node id of a part pin (all its legs), used inside the union-find. */
function pinNode(ref: string, pin: string): string {
  return `#${ref}.${pin}`;
}

interface Net {
  uf: UnionFind;
  resistors: ResistorModel[];
}

function buildNet(bench: Bench, ctx: MeterContext): Net {
  const uf = new UnionFind();
  // DevKit pins sit in their strips; pins with one printed label are one net.
  const byLabel = new Map<string, string>();
  for (const p of bench.pins) {
    const s = stripOfHole(bench.grid, p.hole);
    uf.find(s);
    const first = byLabel.get(p.label);
    if (first === undefined) byLabel.set(p.label, s);
    else uf.union(first, s);
  }
  for (const w of bench.wires) uf.union(stripOfHole(bench.grid, w.from), stripOfHole(bench.grid, w.to));
  const resistors: ResistorModel[] = [];
  for (const part of bench.parts) {
    const card = cardOf(ctx.library, part);
    // Every leg of one pin is the same metal: join the leg's strip to the pin node.
    for (const leg of part.legs) uf.union(pinNode(part.ref, leg.pin), stripOfHole(bench.grid, leg.hole));
    if (card === undefined) continue;
    if (isResistorCard(card)) resistors.push(resistorModel(part, card));
    if (ctx.held?.has(part.ref) === true) {
      for (const [a, b] of heldJoins(card)) uf.union(pinNode(part.ref, a), pinNode(part.ref, b));
    }
  }
  return { uf, resistors };
}

/** True when two holes are joined at zero ohms. */
export function joined(bench: Bench, a: string, b: string, ctx: MeterContext): boolean {
  const { uf } = buildNet(bench, ctx);
  return uf.find(stripOfHole(bench.grid, a)) === uf.find(stripOfHole(bench.grid, b));
}

/** Group label of every hole in `holes`: equal labels mean joined. */
export function groupsOf(bench: Bench, holes: readonly string[], ctx: MeterContext): string[] {
  const { uf } = buildNet(bench, ctx);
  return holes.map((h) => uf.find(stripOfHole(bench.grid, h)));
}

/**
 * Canonical text of which part pins and DevKit pins are joined to which
 * (released, nothing held). Two benches with the same signature are the same
 * circuit to this model; a fault that leaves it unchanged cannot matter
 * electrically before power.
 */
export function terminalSignature(bench: Bench, ctx: MeterContext): string {
  const { uf } = buildNet(bench, { library: ctx.library });
  const groups = new Map<string, string[]>();
  const add = (name: string, node: string) => {
    const r = uf.find(node);
    const g = groups.get(r);
    if (g === undefined) groups.set(r, [name]);
    else g.push(name);
  };
  for (const p of bench.pins) add(`board.${p.label}`, stripOfHole(bench.grid, p.hole));
  for (const part of bench.parts) {
    for (const pin of [...new Set(part.legs.map((l) => l.pin))].sort()) add(`${part.ref}.${pin}`, pinNode(part.ref, pin));
  }
  return [...groups.values()]
    .map((g) => [...new Set(g)].sort().join("="))
    .sort()
    .join(" | ");
}

/** What the meter shows with the red probe in `red` and the black in `black`. */
export function measure(bench: Bench, red: string, black: string, ctx: MeterContext): MeterReading {
  const { uf, resistors } = buildNet(bench, ctx);
  const start = uf.find(stripOfHole(bench.grid, red));
  const goal = uf.find(stripOfHole(bench.grid, black));
  if (start === goal) return { kind: "short" };
  // Resistors as edges between joined groups; a resistor whose legs share a group is shorted out.
  const edges = resistors
    .map((r) => ({ r, a: uf.find(pinNode(r.ref, r.a)), b: uf.find(pinNode(r.ref, r.b)) }))
    .filter((e) => e.a !== e.b);
  const paths: ResistorModel[][] = [];
  const visit = (node: string, seen: Set<string>, used: ResistorModel[]) => {
    if (paths.length > 1) return;
    if (node === goal) {
      paths.push([...used]);
      return;
    }
    for (const e of edges) {
      if (used.includes(e.r)) continue;
      const next = e.a === node ? e.b : e.b === node ? e.a : null;
      if (next === null || seen.has(next)) continue;
      seen.add(next);
      used.push(e.r);
      visit(next, seen, used);
      used.pop();
      seen.delete(next);
    }
  };
  visit(start, new Set([start]), []);
  if (paths.length === 0) return { kind: "open" };
  if (paths.length > 1) return { kind: "unknown", reason: "More than one path joins the probes; that needs the circuit solver." };
  const path = paths[0];
  let nominal = 0;
  let min = 0;
  let max = 0;
  for (const r of path) {
    if (r.ohms === null || r.tolerancePct === null) {
      return { kind: "unknown", reason: `${r.ref} has no value or tolerance to read.` };
    }
    nominal += r.ohms;
    min += r.ohms * (1 - r.tolerancePct / 100);
    max += r.ohms * (1 + r.tolerancePct / 100);
  }
  return { kind: "ohms", nominal, min, max, through: path.map((r) => r.ref) };
}

/**
 * Whether a reading meets a gate's expectation. Fails closed: `unknown` never
 * passes. A continuity meter is modelled as beeping only for a join (0 Ω).
 */
export function meetsExpect(reading: MeterReading, expect: MeterExpect): boolean {
  if (reading.kind === "unknown") return false;
  if ("state" in expect) {
    return expect.state === "continuity" ? reading.kind === "short" : reading.kind !== "short";
  }
  return reading.kind === "ohms" && reading.nominal >= expect.min && reading.nominal <= expect.max;
}
