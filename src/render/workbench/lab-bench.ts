/**
 * The lab on the as-built bench (brief workbench). Pure.
 *
 * The meter, the ready-to-power checklist and the powered run all read the
 * circuit the person has built: the as-built guide (`analysis.ts`) handed to the
 * lab's own `circuitAt`, `probeNode`, `measure`, `meetsReading` and `runOf`.
 * Every reading is simulated and says so.
 */
import type { GuideGate } from "../../parts";
import { circuitAt, flatSteps, heldOf, measure, meetsReading, modeOf, probeNode, runOf } from "../../lab";
import type { Circuit, GateExpect, LabContext, MeterMode, Reading, RunState } from "../../lab";
import { expectWords, stripNode, stripOfId, parseHoleId } from "../../planner";
import { readProbes, readingMatches } from "../../rules";
import type { Reading as NaiveReading } from "../../rules";
import { deRef } from "../planner-guide";
import { asBuiltGuide, damageOf, damageWords, meteredOf, nodeName, remaining, wrongItems } from "./analysis";
import type { Reaction } from "./analysis";
import type { BenchSpec } from "./spec";
import type { BenchState, Placed } from "./state";
import { isWirePlaced, plannedAll } from "./state";

type PlacedMap = Readonly<Record<string, Placed>>;

export function labContext(spec: BenchSpec, placed: PlacedMap): LabContext {
  return { guide: asBuiltGuide(spec, placed), plan: spec.plan, library: spec.library, profile: spec.profile };
}

export interface CircuitOptions {
  readonly powered?: boolean;
  readonly held?: ReadonlySet<string>;
}

/** The as-built circuit with everything on the bench. */
export function benchCircuit(spec: BenchSpec, placed: PlacedMap, options: CircuitOptions = {}): { ok: true; circuit: Circuit } | { ok: false; reasons: string[] } {
  const ctx = labContext(spec, placed);
  const last = flatSteps(ctx.guide).length - 1;
  return circuitAt(ctx.guide, ctx.plan, ctx.library, ctx.profile, last, null, { powered: options.powered ?? false, held: options.held });
}

function withNodes(c: Circuit, nodes: readonly string[]): Circuit {
  const missing = nodes.filter((n) => !c.nodes.includes(n));
  return missing.length === 0 ? c : { ...c, nodes: [...c.nodes, ...missing].sort() };
}

/** The meter on two holes of the bench as built now. */
export function meterRead(spec: BenchSpec, placed: PlacedMap, red: string, black: string, mode: MeterMode, options: CircuitOptions = {}): Reading {
  const built = benchCircuit(spec, placed, options);
  if (!built.ok) return { kind: "unknown", reason: built.reasons.join(" "), simulated: true };
  const a = stripOfId(spec.grid, red);
  const b = stripOfId(spec.grid, black);
  const r = measure(withNodes(built.circuit, [a, b]), a, b, mode);
  if (r.kind !== "unknown" || mode === "dc-voltage") return r;
  const h1 = parseHoleId(red);
  const h2 = parseHoleId(black);
  if (h1 === null || h2 === null) return r;
  const naive = naiveRead(spec, placed, mode, stripNode(h1), stripNode(h2));
  return naive ?? r;
}

/** The planner's own connection meter (rules `readProbes`) as a lab reading, or null when it cannot decide either. */
function naiveRead(spec: BenchSpec, placed: PlacedMap, mode: MeterMode, red: string, black: string): Reading | null {
  if (mode === "dc-voltage") return null;
  const m = meteredOf(spec, placed);
  return fromNaive(readProbes(mode, red, black, m.circuit, m.nets));
}

function fromNaive(r: NaiveReading): Reading | null {
  switch (r.kind) {
    case "continuity":
      return { kind: "continuity", state: r.value ? "beep" : "no-beep", simulated: true };
    case "diode":
      return { kind: "diode", state: r.conducts ? "drop" : "OL", v: null, simulated: true };
    case "resistance":
      return r.min === Infinity
        ? { kind: "resistance", state: "OL", nominal_ohm: Infinity, min_ohm: Infinity, max_ohm: Infinity, simulated: true }
        : { kind: "resistance", state: "value", nominal_ohm: (r.min + r.max) / 2, min_ohm: r.min, max_ohm: r.max, simulated: true };
    case "undecided":
      return null;
  }
}

function num(v: number): string {
  return String(Number(v.toPrecision(3)));
}

/** What the meter's display shows. */
export function readingText(r: Reading): string {
  switch (r.kind) {
    case "continuity":
      return r.state === "beep" ? "Beep (0 Ω)" : "No beep (OL)";
    case "resistance":
      if (r.state === "OL") return "OL (open)";
      return r.nominal_ohm >= 1000 ? `${num(r.nominal_ohm / 1000)} kΩ` : `${num(r.nominal_ohm)} Ω`;
    case "diode":
      return r.state === "OL" ? "OL" : r.v === null ? "Conducts ▶" : `${num(r.v)} V`;
    case "dc-voltage":
      return `${num(r.v)} V`;
    case "unknown":
      return "?";
  }
}

// ---------------------------------------------------------------------------
// Ready to power?
// ---------------------------------------------------------------------------

export interface CheckRow {
  readonly gateId: string;
  readonly title: string;
  /** null when the lab cannot decide (real mode, or an unknown reading). */
  readonly pass: boolean | null;
  readonly reading: string;
  readonly expect: string;
  /** Holes to point at on the board: where the probes go. */
  readonly holes: readonly string[];
  readonly why: string;
  readonly note: string;
  readonly gate: GuideGate;
}

export interface PowerCheck {
  readonly rows: readonly CheckRow[];
  /** Ids of items not on the bench (or not marked done). */
  readonly missing: readonly string[];
  /** The planner's Damaging_Fault reason in words, or null. */
  readonly damage: string | null;
  readonly wrong: readonly Reaction[];
  readonly canPower: boolean;
  /** One sentence. */
  readonly summary: string;
}

/** The unpowered meter checks of the planner's guide, in step order. */
export function benchGates(spec: BenchSpec): GuideGate[] {
  return flatSteps(spec.guide).flatMap((f) => {
    if (f.step.kind !== "gate") return [];
    const id = f.step.gate_id;
    const g = spec.guide.gates.find((x) => x.id === id);
    return g !== undefined && g.phase === "unpowered" && modeOf(g) !== null ? [g] : [];
  });
}

/** Hole a gate's probe touches on this bench: the leg where it really is, the board pin, or the gate's hole. */
export function probeHole(spec: BenchSpec, placed: PlacedMap, gate: GuideGate, which: "red" | "black"): string | null {
  const node = which === "red" ? gate.red_node : gate.black_node;
  if (node !== null && node.startsWith("part:")) {
    const [ref, pin] = node.slice(5).split(".");
    const at = placed[`part:${ref}`];
    if (at !== undefined && !isWirePlaced(at)) return at.legs.find((l) => l.pin === pin)?.hole ?? null;
    return null;
  }
  if (node !== null && (node.startsWith("board:") || node.startsWith("rail:"))) {
    const label = node.startsWith("board:")
      ? node.slice(6)
      : (spec.profile.power.rails.find((r) => r.provides === node.slice(5))?.pin ?? "");
    const pin = spec.boardPins.find((p) => p.label.toLowerCase() === label.toLowerCase());
    if (pin !== undefined) return pin.hole;
  }
  const h = which === "red" ? gate.red : gate.black;
  if (h !== null && !("body" in h)) return "rail" in h ? `${h.breadboard}.${h.rail}${h.index}` : `${h.breadboard}.${h.row}${h.column}`;
  return null;
}

/** One gate read by the lab on the whole as-built bench. */
export function readGateOnBench(spec: BenchSpec, placed: PlacedMap, gate: GuideGate): { reading: Reading; pass: boolean } {
  const mode = modeOf(gate);
  if (mode === null || gate.expect === null) return { reading: { kind: "unknown", reason: "This check is not a meter reading.", simulated: true }, pass: false };
  const ctx = labContext(spec, placed);
  const built = benchCircuit(spec, placed, { held: heldOf(gate, ctx) });
  if (!built.ok) return { reading: { kind: "unknown", reason: built.reasons.join(" "), simulated: true }, pass: false };
  const red = probeNode(built.circuit, spec.profile, gate, "red");
  const black = probeNode(built.circuit, spec.profile, gate, "black");
  const absent = [red, black].some((n) => n !== null && n.startsWith("part:") && !built.circuit.nodes.includes(n));
  if (red === null || black === null || absent) {
    return { reading: { kind: "unknown", reason: "A probe is not on anything on the bench yet.", simulated: true }, pass: false };
  }
  const reading = measure(withNodes(built.circuit, [red, black]), red, black, mode);
  if (reading.kind !== "unknown" || mode === "dc-voltage") return { reading, pass: meetsReading(reading, gate.expect as GateExpect) };
  // The lab has no model for a part in reach: the planner decided this gate with its own connection meter, so read it that way.
  const m = meteredOf(spec, placed);
  const nr = gate.red_node ?? holeNode(gate.red);
  const nb = gate.black_node ?? holeNode(gate.black);
  const naive = readProbes(mode, nr, nb, m.circuit, m.nets);
  const as = fromNaive(naive);
  if (as === null) return { reading, pass: false };
  return { reading: as, pass: readingMatches(naive, gate.expect) };
}

function holeNode(h: GuideGate["red"]): string | null {
  return h === null || "body" in h ? null : stripNode(h);
}

function gateTitle(spec: BenchSpec, g: GuideGate): string {
  let t = deRef(g.title, spec.plan.parts.map((p) => p.ref), spec.words);
  // A title that still names pins by id ("Wire the LED.A to the resistor.2") reads better as the two probe points.
  if (/\b[A-Za-z]+\.[A-Za-z0-9]+\b/.test(t) && g.red_node !== null && g.black_node !== null) {
    t = `${nodeName(spec, g.red_node)} to ${nodeName(spec, g.black_node)}`;
  }
  return t.charAt(0).toUpperCase() + t.slice(1);
}

/**
 * Why power must stay off, in words, or null: the planner's Damaging_Fault test on
 * the bench as built (against the same items where the plan puts them), then
 * anything not on the bench yet. Real mode has no as-built circuit to test.
 */
export function powerBlock(spec: BenchSpec, state: BenchState): string | null {
  if (state.mode !== "real") {
    const why = damageOf(spec, state.placed);
    if (why !== null) return `Not yet: ${damageWords(spec, why)}.`;
  }
  const missing = remaining(spec, state).length;
  if (missing > 0) return `Not yet: ${missing} ${missing === 1 ? "thing is" : "things are"} still to ${state.mode === "real" ? "mark done" : "place"}.`;
  return null;
}

/**
 * "Ready to power?": every unpowered meter check of the guide read by the lab on
 * the bench as built (virtual), or waiting for the person's own reading (real,
 * `answers` by gate id). Power is refused while the planner's Damaging_Fault
 * test finds harm or anything is not on the bench yet.
 */
export function powerCheck(spec: BenchSpec, state: BenchState, answers: Readonly<Record<string, boolean>> = {}): PowerCheck {
  const real = state.mode === "real";
  const placed = real ? plannedAll(spec) : state.placed;
  const missing = remaining(spec, state).map((i) => i.id);
  const rows: CheckRow[] = benchGates(spec).map((g) => {
    const holes = [probeHole(spec, placed, g, "red"), probeHole(spec, placed, g, "black")].filter((h): h is string => h !== null);
    const base = { gateId: g.id, title: gateTitle(spec, g), expect: expectWords(g), holes, why: deRef(g.why, spec.plan.parts.map((p) => p.ref), spec.words), gate: g };
    if (real) {
      const a = answers[g.id];
      return { ...base, pass: a === undefined ? null : a, reading: a === undefined ? "" : a ? "As expected" : "Not what I see", note: "" };
    }
    const r = readGateOnBench(spec, placed, g);
    return { ...base, pass: r.pass, reading: readingText(r.reading), note: r.reading.kind === "unknown" ? r.reading.reason : "" };
  });
  rows.sort((a, b) => Number(a.pass === true) - Number(b.pass === true));
  const why = real ? null : damageOf(spec, state.placed);
  const damage = why === null ? null : damageWords(spec, why);
  const wrong = real ? [] : wrongItems(spec, state);
  const failing = rows.filter((r) => r.pass !== true).length;
  const block = powerBlock(spec, state);
  const canPower = block === null && (!real || failing === 0);
  let summary: string;
  if (block !== null) summary = block;
  else if (real && failing > 0) summary = `Do the ${failing} meter ${failing === 1 ? "check" : "checks"} below first.`;
  else if (failing > 0) summary = `Safe to power, but ${failing} ${failing === 1 ? "check fails" : "checks fail"}, so it will not work as planned.`;
  else summary = "Every check passes. Safe to power.";
  return { rows, missing, damage, wrong, canPower, summary };
}

// ---------------------------------------------------------------------------
// Powered run
// ---------------------------------------------------------------------------

/** Refs of the push buttons the plan's behaviour reads (`SW1.pressed`). */
export function buttonRefs(spec: BenchSpec): string[] {
  const rules = (spec.plan.behavior as { rules?: { when?: { reading?: string } }[] } | undefined)?.rules ?? [];
  const out = new Set<string>();
  for (const r of rules) {
    const [ref, what] = (r.when?.reading ?? "").split(".");
    if (what === "pressed" && spec.plan.parts.some((p) => p.ref === ref)) out.add(ref);
  }
  return [...out];
}

/** The lab's powered run of the bench as built, with `held` buttons down. */
export function runBench(spec: BenchSpec, placed: PlacedMap, held: ReadonlySet<string>): Omit<RunState, "alive"> {
  return runOf(labContext(spec, placed), held, null);
}
