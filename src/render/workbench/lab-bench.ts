/**
 * The lab on the as-built bench (brief workbench). Pure.
 *
 * Nothing here reads a circuit itself: the as-built guide (`analysis.ts`) goes to the
 * lab's reading API (`readGateAt`, `readProbes`, `runState`) with `assume: "healthy"`
 * (a card's own stated healthy reading stands in for a missing model, tagged) and
 * `unknown: "report"` (a check the lab cannot decide is listed, never passed, and does
 * not stop the virtual bench). Every reading is simulated and says so.
 */
import type { GuideGate, IGORBuildGuide } from "../../parts";
import { conditionLeaves, flatSteps, modeOf, readGateAt, readProbes, runState } from "../../lab";
import type { LabContext, MeterMode, Reading, RunState } from "../../lab";
import { expectWords } from "../../planner";
import { deRef } from "../planner-guide";
import { asBuiltGuide, damageOf, damageWords, isComplete, nodeName, remaining, reversedOutcome, wrongItems } from "./analysis";
import type { Reaction } from "./analysis";
import { holeNames } from "./words";
import type { BenchSpec } from "./spec";
import type { BenchState, Placed } from "./state";
import { isWirePlaced, plannedAll } from "./state";

type PlacedMap = Readonly<Record<string, Placed>>;

/** The lab's view of the bench as built: the as-built guide, healthy assumed where a card says so, unknown checks reported. */
export function labContext(spec: BenchSpec, placed: PlacedMap): LabContext {
  return { guide: asBuiltGuide(spec, placed), plan: spec.plan, library: spec.library, profile: spec.profile, assume: "healthy", unknown: "report" };
}

/**
 * The same bench for the unpowered checks. A person places in any order, so each unpowered check is read on the
 * whole bench: the guide's gate steps come last and its plug-in steps are left out (these checks are unpowered).
 */
function checkContext(spec: BenchSpec, placed: PlacedMap): LabContext {
  const ctx = labContext(spec, placed);
  const gates = ctx.guide.stages.flatMap((s) => s.steps.filter((x) => x.kind === "gate"));
  const stages = ctx.guide.stages.map((s, i) => ({
    ...s,
    steps: [...s.steps.filter((x) => x.kind !== "gate" && x.kind !== "plug-in" && x.kind !== "unplug"), ...(i === ctx.guide.stages.length - 1 ? gates : [])],
  }));
  const guide: IGORBuildGuide = { ...ctx.guide, stages };
  return { ...ctx, guide };
}

export interface CircuitOptions {
  readonly powered?: boolean;
  readonly held?: ReadonlySet<string>;
}

/**
 * A reading with where it comes from: `solved` (the lab's solver decided it), `assumed-healthy`
 * (a card's own stated healthy reading stood in for a missing model; `missing` says which) or
 * `unknown` (the lab cannot decide it).
 */
export type Basis = "solved" | "assumed-healthy" | "unknown";

export interface BenchReading {
  readonly reading: Reading;
  readonly basis: Basis;
  /** The fact the lab lacked, for `assumed-healthy` and `unknown`; empty when solved. */
  readonly missing: string;
  /** Continuity with no beep across a real resistance: what a meter shows besides the silence. */
  readonly ohm?: number;
}

/** The meter on two holes of the bench as built now. */
export function meterRead(spec: BenchSpec, placed: PlacedMap, red: string, black: string, mode: MeterMode, options: CircuitOptions = {}): BenchReading {
  const r = readProbes(labContext(spec, placed), red, black, mode, { powered: options.powered ?? false, ...(options.held !== undefined ? { held: options.held } : {}) });
  if (r.reading.kind === "unknown") return { reading: r.reading, basis: "unknown", missing: r.missing ?? r.reading.reason };
  const out: BenchReading = { reading: r.reading, basis: r.basis, missing: r.basis === "solved" ? "" : (r.missing ?? "") };
  if (mode === "continuity" && r.reading.kind === "continuity" && r.reading.state === "no-beep") {
    // A meter on its beep range shows the resistance it measured as well as the silence.
    const ohm = readProbes(labContext(spec, placed), red, black, "resistance", { powered: options.powered ?? false, ...(options.held !== undefined ? { held: options.held } : {}) }).reading;
    if (ohm.kind === "resistance" && ohm.state === "value") return { ...out, ohm: ohm.nominal_ohm };
  }
  return out;
}

const ohms = (v: number): string => (v >= 1000 ? `${num(v / 1000)} kΩ` : `${num(v)} Ω`);

/** The meter's display for a bench reading: a no-beep across a resistor shows its resistance, not OL. */
export function meterText(r: BenchReading): string {
  if (r.basis === "unknown") return "?";
  if (r.reading.kind === "continuity" && r.reading.state === "no-beep" && r.ohm !== undefined) return `${ohms(r.ohm)}, no beep`;
  return readingText(r.reading);
}

/** Why a reading is "?", in a few words, from the lab's missing fact. */
export function unknownWhy(spec: BenchSpec, missing: string): string {
  const m = /no electrical model of ([A-Za-z0-9_]+)/.exec(missing);
  if (m !== null) return `${spec.words.part(m[1])} is not modelled yet`;
  if (/board|esp32|devkit/i.test(missing)) return "the board's insides are not measured yet";
  const first = missing.split(/(?<=\.)\s/)[0].replace(/\.$/, "");
  const short = first.length > 70 ? `${first.slice(0, 67)}...` : first;
  return short === "" ? "the lab lacks a fact about this part" : short.charAt(0).toLowerCase() + short.slice(1);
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
  /**
   * The same rows in the three groups "Ready to power?" shows. `passing` holds the checks that pass (assumed ones tagged by their basis),
   * `cannotSimulate` the checks IGOR cannot simulate yet (virtual only; never counted as passed, never blocking), `wrongReads` the checks
   * that read wrong (blocking). In real mode a check not yet answered is in `cannotSimulate`'s place: `unanswered`.
   */
  readonly passing: readonly CheckRow[];
  readonly cannotSimulate: readonly CheckRow[];
  readonly wrongReads: readonly CheckRow[];
  readonly unanswered: readonly CheckRow[];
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

/** One gate read on the whole as-built bench by the lab: pass / fail / unknown, with its basis. */
export function readGateOnBench(spec: BenchSpec, placed: PlacedMap, gate: GuideGate): BenchReading & { verdict: Verdict3 } {
  const r = readGateAt(checkContext(spec, placed), gate.id);
  if (r.reading === null || r.reading.kind === "unknown") {
    const why = r.missing ?? r.note;
    return { reading: r.reading ?? { kind: "unknown", reason: why, simulated: true }, basis: "unknown", missing: why === "" ? "This check is not a meter reading." : why, verdict: "unknown" };
  }
  return { reading: r.reading, basis: r.basis, missing: r.basis === "solved" ? "" : (r.missing ?? ""), verdict: r.verdict };
}

/** Planner text with part refs and wire ids in words ("W01" -> "the black wire from ... to ..."). */
export function plainWords(spec: BenchSpec, text: string): string {
  const ids = new Set(spec.guide.wires.map((w) => w.id));
  const de = deRef(text, spec.plan.parts.map((p) => p.ref), spec.words);
  return holeNames(de.replace(/\b(?:wire )?(W\d+)\b/g, (m, id: string) => (ids.has(id) ? spec.words.wire(id).text : m)));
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
 * Why power must stay off, in words, or null. Three sources, in this order:
 *   1. the planner's Damaging_Fault test on the bench as built (against the same items where the plan puts them);
 *   2. the planner's replay: every placed item whose connection is not where the plan joins it, and a bench whose
 *      nets differ from the planned nets (the lab never decides this: its "unknown" only changes how a reading is shown);
 *   3. anything not on the bench yet.
 * Real mode has no as-built circuit to test.
 */
export function powerBlock(spec: BenchSpec, state: BenchState): string | null {
  if (state.mode !== "real") {
    const harm = damageOf(spec, state.placed);
    if (harm !== null) return `Not yet: ${damageWords(spec, harm)}.`;
    const wrong = wrongItems(spec, state);
    if (wrong.length > 0) {
      const first = wrong[0];
      const more = wrong.length > 1 ? ` ${wrong.length - 1} more ${wrong.length === 2 ? "placement is" : "placements are"} also wrong.` : "";
      return `Not yet: ${first.sentence} The build would not work like this.${more}`;
    }
    if (remaining(spec, state).length === 0 && !isComplete(spec, state)) return "Not yet: what is on the bench does not join what the plan joins, so it would not work.";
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
/** The rules say "A part in backwards can be damaged."; the planner says per part whether that is so (a polarised capacitor) or it just will not work (an LED). */
function truthfully(spec: BenchSpec, gateId: string, why: string): string {
  const ref = gateId.startsWith("polarity:") ? gateId.slice(9) : null;
  const said = ref === null ? "A part in backwards will not work." : reversedOutcome(spec, ref) === "harm" ? "Put in backwards, this part can be damaged." : "Put in backwards, this part will not work; it is not harmed.";
  return why.replace(/A part in backwards can be damaged\./g, said);
}

export function powerCheck(spec: BenchSpec, state: BenchState, answers: Readonly<Record<string, boolean>> = {}): PowerCheck {
  const real = state.mode === "real";
  const placed = real ? plannedAll(spec) : state.placed;
  const missing = remaining(spec, state).map((i) => i.id);
  const all: CheckRow[] = benchGates(spec).map((g) => {
    const holes = [probeHole(spec, placed, g, "red"), probeHole(spec, placed, g, "black")].filter((h): h is string => h !== null);
    const base = { gateId: g.id, title: gateTitle(spec, g), expect: expectWords(g), holes, why: truthfully(spec, g.id, plainWords(spec, g.why)), gate: g };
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
  // The same check said twice (a rail's "not shorted to ground" once per part) is listed once.
  const seen = new Set<string>();
  const rows = all.filter((r) => {
    const key = `${r.title}|${r.expect}|${r.pass === false ? "wrong" : "ok"}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  // Wrong readings first, then the ones IGOR cannot simulate, then passes.
  const rank = (r: CheckRow) => (r.pass === false ? 0 : r.pass === null ? 1 : 2);
  rows.sort((a, b) => rank(a) - rank(b));
  const harm = real ? null : damageOf(spec, state.placed);
  const damage = harm === null ? null : damageWords(spec, harm);
  const wrong = real ? [] : wrongItems(spec, state);
  // Virtual: a wrong reading always blocks; a check IGOR cannot simulate does not. Real: every check is the person's.
  const wrongReads = rows.filter((r) => r.pass === false).length;
  const open = rows.filter((r) => r.pass === null).length;
  const block = powerBlock(spec, state);
  const canPower = block === null && wrongReads === 0 && (!real || open === 0);
  const assumedRows = rows.filter((r) => r.pass === true && r.basis === "assumed-healthy").length;
  let summary: string;
  if (block !== null) summary = block;
  else if (wrongReads > 0 && real) summary = `Not yet: you marked ${wrongReads} ${wrongReads === 1 ? "check" : "checks"} "not what I see". Open ${wrongReads === 1 ? "it" : "each"} for the likely causes and fix ${wrongReads === 1 ? "that" : "those"} first.`;
  else if (wrongReads > 0) summary = `Not yet: ${wrongReads} ${wrongReads === 1 ? "check reads" : "checks read"} wrong on the bench as built.`;
  else if (real && open > 0) summary = `Do the ${open} meter ${open === 1 ? "check" : "checks"} below first.`;
  else if (open > 0) summary = `Built as planned. ${open} ${open === 1 ? "check needs" : "checks need"} real parts to confirm.`;
  else if (real) summary = "Every check passes on your bench. Safe to power.";
  else if (assumedRows > 0) summary = `Built as planned. Safe to power. ${assumedRows} ${assumedRows === 1 ? "check assumes" : "checks assume"} healthy parts.`;
  else summary = "Built as planned. Every check passes. Safe to power.";
  return {
    rows,
    passing: rows.filter((r) => r.pass === true),
    cannotSimulate: real ? [] : rows.filter((r) => r.pass === null),
    wrongReads: rows.filter((r) => r.pass === false),
    unanswered: real ? rows.filter((r) => r.pass === null) : [],
    missing,
    damage,
    wrong,
    canPower,
    summary,
  };
}

// ---------------------------------------------------------------------------
// Powered run
// ---------------------------------------------------------------------------

/** Refs of the push buttons the plan's behaviour reads (`SW1.pressed`), in joined conditions too. */
export function buttonRefs(spec: BenchSpec): string[] {
  const rules = (spec.plan.behavior as { rules?: { when?: unknown }[] } | undefined)?.rules ?? [];
  const out = new Set<string>();
  for (const r of rules) {
    for (const leaf of conditionLeaves(r.when)) {
      const [ref, what] = leaf.reading.split(".");
      if (what === "pressed" && spec.plan.parts.some((p) => p.ref === ref)) out.add(ref);
    }
  }
  return [...out];
}

/** The lab's powered run of the bench as built, with `held` buttons down: LEDs, buzzers, sensor, `alive` and the checks it cannot decide. */
export function runBench(spec: BenchSpec, placed: PlacedMap, held: ReadonlySet<string>, readings?: ReadonlyMap<string, number>): RunState {
  return runState(labContext(spec, placed), { held, ...(readings === undefined ? {} : { readings }) });
}
