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

/**
 * A reading with where it comes from (the shape the lab is adding for screens; this is the
 * Workbench's own adapter until it lands):
 *   - `solved`: the lab's solver decided it on the circuit as built;
 *   - `assumed-healthy`: the solver could not (a part or the board has no description of its
 *     inside, `missing` says which), so the reading is the planner's connection meter (rules
 *     `readProbes`) on the as-built circuit, which treats every part as healthy;
 *   - `unknown`: neither could decide.
 */
export type Basis = "solved" | "assumed-healthy" | "unknown";

export interface BenchReading {
  readonly reading: Reading;
  readonly basis: Basis;
  /** The fact the solver lacked, for `assumed-healthy` and `unknown`; empty when solved. */
  readonly missing: string;
}

/** The meter on two holes of the bench as built now. */
export function meterRead(spec: BenchSpec, placed: PlacedMap, red: string, black: string, mode: MeterMode, options: CircuitOptions = {}): BenchReading {
  const built = benchCircuit(spec, placed, options);
  if (!built.ok) return { reading: { kind: "unknown", reason: built.reasons.join(" "), simulated: true }, basis: "unknown", missing: built.reasons.join(" ") };
  const a = stripOfId(spec.grid, red);
  const b = stripOfId(spec.grid, black);
  const r = measure(withNodes(built.circuit, [a, b]), a, b, mode);
  if (r.kind !== "unknown") return { reading: r, basis: "solved", missing: "" };
  const h1 = parseHoleId(red);
  const h2 = parseHoleId(black);
  const naive = mode === "dc-voltage" || h1 === null || h2 === null ? null : naiveRead(spec, placed, mode, stripNode(h1), stripNode(h2));
  return naive === null ? { reading: r, basis: "unknown", missing: r.reason } : { reading: naive, basis: "assumed-healthy", missing: r.reason };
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
  /** true / false; null when not decided (real mode not yet answered, or a reading IGOR cannot simulate). */
  readonly pass: boolean | null;
  /** Where a virtual reading comes from; `asked` in real mode (the person's own meter). */
  readonly basis: Basis | "asked";
  /** The fact the lab lacked, when the reading is assumed or unknown. */
  readonly missing: string;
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

export type Verdict3 = "pass" | "fail" | "unknown";

/** One gate read on the whole as-built bench: pass / fail / unknown, with its basis. */
export function readGateOnBench(spec: BenchSpec, placed: PlacedMap, gate: GuideGate): BenchReading & { verdict: Verdict3 } {
  const unknown = (reason: string) => ({ reading: { kind: "unknown" as const, reason, simulated: true as const }, basis: "unknown" as const, missing: reason, verdict: "unknown" as const });
  const mode = modeOf(gate);
  if (mode === null || gate.expect === null) return unknown("This check is not a meter reading.");
  const ctx = labContext(spec, placed);
  const built = benchCircuit(spec, placed, { held: heldOf(gate, ctx) });
  if (!built.ok) return unknown(built.reasons.join(" "));
  const red = probeNode(built.circuit, spec.profile, gate, "red");
  const black = probeNode(built.circuit, spec.profile, gate, "black");
  const absent = [red, black].some((n) => n !== null && n.startsWith("part:") && !built.circuit.nodes.includes(n));
  if (red === null || black === null || absent) {
    // A probe on a part that is not on the bench: the check reads open, which is a wrong reading when it expects a join.
    const m = meteredOf(spec, placed);
    const naive = readProbes(mode, gate.red_node ?? holeNode(gate.red), gate.black_node ?? holeNode(gate.black), m.circuit, m.nets);
    const as = fromNaive(naive);
    return as === null ? unknown("A probe is not on anything on the bench yet.") : { reading: as, basis: "assumed-healthy", missing: "A probe's part is not on the bench.", verdict: readingMatches(naive, gate.expect) ? "pass" : "fail" };
  }
  const reading = measure(withNodes(built.circuit, [red, black]), red, black, mode);
  if (reading.kind !== "unknown") return { reading, basis: "solved", missing: "", verdict: meetsReading(reading, gate.expect as GateExpect) ? "pass" : "fail" };
  if (mode === "dc-voltage") return unknown(reading.reason);
  // The solver lacks a fact (a part or the board with no description of its inside): the planner placed
  // this gate with its own connection meter, so read it that way, on the circuit as built, parts assumed healthy.
  const m = meteredOf(spec, placed);
  const naive = readProbes(mode, gate.red_node ?? holeNode(gate.red), gate.black_node ?? holeNode(gate.black), m.circuit, m.nets);
  const as = fromNaive(naive);
  if (as === null) return unknown(reading.reason);
  return { reading: as, basis: "assumed-healthy", missing: reading.reason, verdict: readingMatches(naive, gate.expect) ? "pass" : "fail" };
}

/** Planner text with part refs and wire ids in words ("W01" -> "the black wire from ... to ..."). */
export function plainWords(spec: BenchSpec, text: string): string {
  const ids = new Set(spec.guide.wires.map((w) => w.id));
  const de = deRef(text, spec.plan.parts.map((p) => p.ref), spec.words);
  return de.replace(/\b(?:wire )?(W\d+)\b/g, (m, id: string) => (ids.has(id) ? spec.words.wire(id).text : m));
}

function holeNode(h: GuideGate["red"]): string | null {
  return h === null || "body" in h ? null : stripNode(h);
}

function gateTitle(spec: BenchSpec, g: GuideGate): string {
  let t = plainWords(spec, g.title);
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
    const base = { gateId: g.id, title: gateTitle(spec, g), expect: expectWords(g), holes, why: plainWords(spec, g.why), gate: g };
    if (real) {
      const a = answers[g.id];
      return { ...base, pass: a === undefined ? null : a, basis: "asked" as const, missing: "", reading: a === undefined ? "" : a ? "As expected" : "Not what I see", note: "" };
    }
    const r = readGateOnBench(spec, placed, g);
    return {
      ...base,
      pass: r.verdict === "unknown" ? null : r.verdict === "pass",
      basis: r.basis,
      missing: r.missing,
      reading: r.basis === "unknown" ? "" : readingText(r.reading),
      note: r.basis === "unknown" ? "IGOR cannot simulate this check yet." : r.basis === "assumed-healthy" ? "Assumed: part not measured yet." : "",
    };
  });
  // Wrong readings first, then the ones IGOR cannot simulate, then passes.
  const rank = (r: CheckRow) => (r.pass === false ? 0 : r.pass === null ? 1 : 2);
  rows.sort((a, b) => rank(a) - rank(b));
  const why = real ? null : damageOf(spec, state.placed);
  const damage = why === null ? null : damageWords(spec, why);
  const wrong = real ? [] : wrongItems(spec, state);
  // Virtual: a wrong reading always blocks; a check IGOR cannot simulate does not. Real: every check is the person's.
  const wrongReads = rows.filter((r) => r.pass === false).length;
  const open = rows.filter((r) => r.pass === null).length;
  const block = powerBlock(spec, state);
  const canPower = block === null && wrongReads === 0 && (!real || open === 0);
  let summary: string;
  if (block !== null) summary = block;
  else if (wrongReads > 0) summary = `Not yet: ${wrongReads} ${wrongReads === 1 ? "check reads" : "checks read"} wrong on the bench as built.`;
  else if (real && open > 0) summary = `Do the ${open} meter ${open === 1 ? "check" : "checks"} below first.`;
  else if (open > 0) summary = `Safe to power. ${open} ${open === 1 ? "check" : "checks"} IGOR cannot simulate yet; the rest pass.`;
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
export function runBench(spec: BenchSpec, placed: PlacedMap, held: ReadonlySet<string>): Omit<RunState, "alive" | "unknownGates"> {
  return runOf(labContext(spec, placed), held, null);
}
