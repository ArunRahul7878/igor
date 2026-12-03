/**
 * Simulated devices (spec 5, task 5.2). Pure. Every value is `simulated: true`.
 *
 * Nothing here knows a part by its id. A self-test asks one generic question:
 * is each connection the plan makes to this part really joined on the bench
 * (the meter's continuity through the circuit, faults included)? If so it returns
 * a value taken from inside the card's `checks.self_test.pass` bounds, else the
 * card's `if_fail`. A card without a self-test gives `unknown`.
 *
 * The run state drives the board's output pins from the plan's behaviour rules
 * that depend on a button, solves the powered circuit, and reads what the
 * solution says: an LED is lit when current flows in it, a buzzer sounds when
 * its trigger pin sits at the card's active electrical level (LOW means under the
 * profile's `vil_max_v`, HIGH over `vih_min_v`, compared directly, no
 * inversion), a soil sensor's output is the middle of its card's output range.
 * `alive` is derived, never typed in.
 */
import type { FailureHint, IGORBoardProfile, IGORPlan, Library } from "../parts";
import { resolvePlan } from "../rules";
import { circuitAt, flatSteps } from "./build";
import type { AssumedFact, Circuit, NodeId } from "./circuit";
import { interfaceOf } from "./circuit";
import type { PlannerFault } from "./fault-apply";
import { nodeOfKey, readAllGates } from "./gate-read";
import type { GateRead, LabContext } from "./gate-read";
import { conditionLeaves, displayLines, evaluateRules } from "./rules-run";
import type { Command, Readings, RuleFire } from "./rules-run";
import { measure } from "./meter";
import { solveDC } from "./solve";

/** Current below this (mA) is solver noise, not a lit LED. Numerical, not electrical: the card gives no visible-current threshold. */
export const LIT_MIN_MA = 1e-6;

export type SelfTestResult =
  | { readonly ok: true; readonly value: Readonly<Record<string, unknown>>; readonly simulated: true }
  | { readonly ok: false; readonly if_fail: FailureHint; readonly broken: string; readonly simulated: true }
  | { readonly ok: "unknown"; readonly reason: string; readonly simulated: true };

/** A gate the lab cannot decide (listed only with `LabContext.unknown = "report"`). It never counts as passed. */
export interface UnknownGate {
  readonly gateId: string;
  /** The missing fact, in a sentence. */
  readonly missing: string;
}

/** Why the lab cannot simulate a build, typed so a screen can say it in words. `words` is plain language; no ids of the model. */
export interface CannotSimulate {
  readonly code: "missing-value" | "no-ground" | "supply-shorted" | "no-convergence" | "build-invalid";
  /** The part the missing fact belongs to (a ref), or null when it belongs to the whole build or the board. */
  readonly ref: string | null;
  readonly card: string | null;
  /** The missing fact, in a few words ("a value", "a forward voltage", "the board's GND pin"). */
  readonly fact: string;
  readonly words: string;
}

/** A condition that would hurt a part, found in the solved run (not in a gate). */
export interface Harm {
  readonly kind: "capacitor-reversed";
  readonly ref: string;
  readonly card: string;
  readonly words: string;
}

/** A part in the plan whose behaviour the lab has no model of (the circuit still solves with it as an undescribed path). */
export interface UnmodelledPart {
  readonly ref: string;
  readonly card: string;
  /** What is missing, in a few words. */
  readonly fact: string;
}

/**
 * The most reverse voltage a polarised electrolytic is taken to stand, in volts. A model constant, not a card value
 * (the card has no rating field): datasheets of aluminium electrolytics allow about one volt for a moment.
 */
export const REVERSE_TOLERATED_V = 1;

export interface RunState {
  readonly simulated: true;
  /** False when the solver could not solve the powered circuit; then nothing below is claimed. */
  readonly solved: boolean;
  readonly reason: string;
  readonly leds: ReadonlyMap<string, { readonly lit: boolean; readonly current_ma: number }>;
  /** `pattern` is the beep the plan commands (on and off times), null for a steady tone. */
  readonly buzzers: ReadonlyMap<string, { readonly sounding: boolean; readonly pattern: { readonly on_ms: number; readonly off_ms: number } | null }>;
  /** `driven` is true when the output is the value a caller set for the sensor; false is the middle of the card's range. */
  readonly soil: ReadonlyMap<string, { readonly aout_v: number; readonly driven: boolean }>;
  /** Servos (a card with a pulse-width input) whose signal reaches a board pin: the angle the plan commands, null when it commands none. */
  readonly servos: ReadonlyMap<string, { readonly angle_deg: number | null }>;
  /** Displays (card category display) wired to the board: the plan's lines with the readings filled in. */
  readonly displays: ReadonlyMap<string, { readonly lines: readonly string[] }>;
  /** What each rule of the plan did at this moment (rules with no reading value are listed with `holds: null`). */
  readonly rules: readonly RuleFire[];
  readonly alive: boolean;
  /** `assumed-healthy` when `LabContext.assume` was set and the powered circuit used a card's stated healthy reading; else `solved`. */
  readonly basis: "solved" | "assumed-healthy";
  /** The assumptions the powered circuit rests on; empty unless the basis is assumed-healthy. */
  readonly assumed: readonly AssumedFact[];
  /** With `LabContext.unknown = "report"`: the gates the lab cannot decide, in step order; they do not stop `alive`. Always empty otherwise (they stop `alive` instead). */
  readonly unknownGates: readonly UnknownGate[];
  /** Null when the circuit solved; else the typed reason the lab cannot simulate it (then `solved` is false and `reason` is its words). */
  readonly cannot: CannotSimulate | null;
  /** Harm conditions in the solved run (a polarised capacitor across the supply the wrong way round). Empty when it did not solve. */
  readonly harms: readonly Harm[];
  /** Parts of the plan with no device model: what the part does is not simulated. */
  readonly unmodelled: readonly UnmodelledPart[];
}

function cardOf(ctx: Pick<LabContext, "plan" | "library">, ref: string) {
  const entry = ctx.plan.parts.find((p) => p.ref === ref);
  return entry === undefined ? undefined : { entry, card: ctx.library.partCards.get(entry.part)?.card };
}

/** A pass value chosen inside the card's bounds: the middle of a min/max pair, a lone bound as it stands, anything else copied. */
function passValue(pass: Readonly<Record<string, unknown>>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(pass)) {
    if (k.endsWith("_min") && typeof v === "number") {
      const base = k.slice(0, -4);
      const max = pass[`${base}_max`];
      out[base] = typeof max === "number" ? (v + max) / 2 : v;
    } else if (k.endsWith("_max") && typeof v === "number") {
      if (typeof pass[`${k.slice(0, -4)}_min`] !== "number") out[k.slice(0, -4)] = v;
    } else out[k] = v;
  }
  return out;
}

/**
 * The part's self-test on a powered circuit (an unpowered one is fine for the
 * wiring question). `ok: true` only when every connection of the plan to this
 * part is joined and the card has a self-test.
 */
export function simulateSelfTest(ctx: LabContext, ref: string, circuit: Circuit): SelfTestResult {
  const found = cardOf(ctx, ref);
  const test = found?.card?.checks.self_test;
  if (found === undefined || found.card === undefined) return { ok: "unknown", reason: `${ref} is not a part of this plan.`, simulated: true };
  if (test === undefined || test === null) return { ok: "unknown", reason: `The card for ${ref} has no self-test.`, simulated: true };
  const resolved = resolvePlan(ctx.plan, ctx.library).resolved;
  if (resolved === null) return { ok: "unknown", reason: "The plan does not resolve.", simulated: true };
  for (const c of resolved.connections) {
    if (c.from === null || c.to === null) continue;
    if (c.from.ref !== ref && c.to.ref !== ref) continue;
    const a = nodeOfKey(circuit, ctx.profile, c.from.key);
    const b = nodeOfKey(circuit, ctx.profile, c.to.key);
    const what = `${c.from.text} to ${c.to.text}`;
    if (a === null || b === null || !circuit.nodes.includes(a) || !circuit.nodes.includes(b)) {
      return { ok: false, if_fail: test.if_fail[0], broken: what, simulated: true };
    }
    const r = measure(circuit, a, b, "continuity");
    if (r.kind === "unknown") return { ok: "unknown", reason: r.reason, simulated: true };
    if (r.kind !== "continuity" || r.state !== "beep") return { ok: false, if_fail: test.if_fail[0], broken: what, simulated: true };
  }
  return { ok: true, value: passValue(test.pass as Record<string, unknown>), simulated: true };
}

// ---------------------------------------------------------------------------
// Run state
// ---------------------------------------------------------------------------

interface Rule {
  when?: unknown;
  then?: { target?: string; action?: string }[];
  otherwise?: { target?: string; action?: string }[];
}

/** Rules with a condition on a button being pressed (in a joined condition too): the ones the lab can try by holding it. */
function buttonRules(plan: IGORPlan): { button: string; rule: Rule }[] {
  const rules = (plan.behavior as { rules?: Rule[] } | undefined)?.rules ?? [];
  const out: { button: string; rule: Rule }[] = [];
  for (const rule of rules) {
    for (const leaf of conditionLeaves(rule.when)) {
      const [button, what] = leaf.reading.split(".");
      if (what === "pressed" && leaf.op === "eq" && leaf.value === 1) out.push({ button, rule });
    }
  }
  return out;
}

/** What each target should do while `held` buttons are down and `readings` are as given, from the rules: true = active, false = inactive. Without `readings` only button rules speak. */
function expectedActive(plan: IGORPlan, held: ReadonlySet<string>, readings: Readings = new Map()): Map<string, boolean> {
  const out = new Map<string, boolean>();
  for (const [target, c] of evaluateRules(plan, held, readings).commands) {
    if (c.action === "on" || c.action === "beep") out.set(target, true);
    else if (c.action === "off" || c.action === "mute") out.set(target, false);
  }
  return out;
}

/** The board pin (printed label) that drives a part: through the plan's connections, across two-pin passives, to a GPIO. */
function drivingPin(plan: IGORPlan, library: Library, profile: IGORBoardProfile, ref: string): string | null {
  const resolved = resolvePlan(plan, library).resolved;
  if (resolved === null) return null;
  const rails = new Set(profile.power.rails.map((r) => r.pin.toLowerCase()));
  const edges: [string, string][] = resolved.connections.flatMap((c) => (c.from !== null && c.to !== null ? [[c.from.key, c.to.key] as [string, string]] : []));
  const twoPin = (r: string) => (resolved.parts.find((p) => p.ref === r)?.pins.length ?? 0) === 2;
  const seen = new Set<string>();
  const queue: string[] = resolved.parts.find((p) => p.ref === ref)?.pins.map((p) => `part:${ref}.${p.id}`) ?? [];
  for (const q of queue) seen.add(q);
  while (queue.length > 0) {
    const k = queue.shift() as string;
    for (const [a, b] of edges) {
      const other = a === k ? b : b === k ? a : null;
      if (other === null || seen.has(other)) continue;
      seen.add(other);
      if (other.startsWith("board:") && !rails.has(other.slice(6).toLowerCase())) return other.slice(6);
      if (other.startsWith("part:")) {
        const r = other.slice(5, other.indexOf("."));
        if (r !== ref && twoPin(r)) for (const p of resolved.parts.find((x) => x.ref === r)?.pins ?? []) if (!seen.has(`part:${r}.${p.id}`)) { seen.add(`part:${r}.${p.id}`); queue.push(`part:${r}.${p.id}`); }
      }
      queue.push(other);
    }
  }
  return null;
}

function activeLevel(ctx: Pick<LabContext, "plan" | "library">, ref: string): "high" | "low" | null {
  const f = cardOf(ctx, ref);
  if (f === undefined || f.card === undefined) return null;
  const level = interfaceOf(f.card, f.entry.variant).active_level;
  return level === "low" ? "low" : level === "high" ? "high" : null;
}

function driveFor(ctx: LabContext, held: ReadonlySet<string>, readings?: Readings): Map<string, "high" | "low"> {
  const drive = new Map<string, "high" | "low">();
  for (const [target, active] of expectedActive(ctx.plan, held, readings)) {
    const level = activeLevel(ctx, target);
    const pin = drivingPin(ctx.plan, ctx.library, ctx.profile, target);
    if (level === null || pin === null) continue;
    drive.set(pin, active ? level : level === "high" ? "low" : "high");
  }
  return drive;
}

const FACT_WORDS: Record<string, string> = {
  value: "a value",
  "interface.forward_voltage_v": "a forward voltage",
  voltage: "a voltage in the board profile",
};

function cannotOf(ctx: Pick<LabContext, "plan" | "library">, r: { reason: string; detail: string; ref?: string; field?: string }): CannotSimulate {
  const found = r.ref === undefined ? undefined : cardOf(ctx, r.ref);
  const card = found?.entry.part ?? null;
  const name = found?.card?.identity.short_name ?? found?.card?.identity.name ?? card;
  if (r.reason === "MISSING_VALUE") {
    const fact = FACT_WORDS[r.field ?? ""] ?? "a value";
    const who = found === undefined ? "a part" : `${r.ref} (${name})`;
    return { code: "missing-value", ref: found === undefined ? null : (r.ref ?? null), card, fact, words: `The lab cannot simulate this build: ${who} has no ${fact.replace(/^a /, "")} on its card or in the plan.` };
  }
  if (r.reason === "NO_REFERENCE") {
    return { code: "no-ground", ref: null, card: null, fact: "the board's GND pin on the bench", words: "The lab cannot simulate this build: the board's GND pin is not on the bench, so there is nothing to measure from." };
  }
  if (r.reason === "NO_CONVERGENCE") {
    return { code: "no-convergence", ref: null, card: null, fact: "a steady state", words: "The lab cannot simulate this build: the diodes and LEDs in it never settle to a steady state." };
  }
  return { code: "supply-shorted", ref: null, card: null, fact: "a steady state", words: "The lab cannot simulate this build: a supply is joined straight to ground or to another supply, so there is no steady state to solve." };
}

function buildInvalid(): CannotSimulate {
  return { code: "build-invalid", ref: null, card: null, fact: "the build as drawn", words: "The lab cannot rebuild this guide on its bench, so it has nothing to simulate." };
}

/** Parts whose behaviour the lab does not model: what is left once LEDs, switches, passives, a buzzer with a trigger pin and an analog sensor are taken out. */
function unmodelledOf(ctx: Pick<LabContext, "plan" | "library">, circuit: Circuit): UnmodelledPart[] {
  const out: UnmodelledPart[] = [];
  for (const p of ctx.plan.parts) {
    const card = ctx.library.partCards.get(p.part)?.card;
    if (card === undefined) continue;
    const iface = interfaceOf(card, p.variant);
    const hasPath = circuit.elements.some((e) => e.kind === "unknown-path" && e.id.startsWith(`${p.ref}:`));
    const variant = card.variants?.find((v) => v.id === p.variant) ?? card.variants?.find((v) => v.default === true);
    const pins = (variant as { pins?: readonly { role?: string }[] } | undefined)?.pins ?? card.pins;
    const buzzerDriven = iface.load_kind === "buzzer" && pins.some((x) => x.role === "digital-in");
    const analog = iface.type === "analog" && typeof iface.out_min_v === "number" && typeof iface.out_max_v === "number";
    const servo = iface.type === "pwm-in";
    const display = card.identity.category === "display";
    if (buzzerDriven || analog || servo || display) continue;
    if (hasPath) {
      const what = card.identity.short_name ?? card.identity.name;
      out.push({ ref: p.ref, card: card.id, fact: `what the ${what} does when it is powered` });
    }
  }
  return out;
}

/** The powered run of the finished build (or of `stepIndex`) with `held` buttons down. Never throws, never claims what the solver could not solve. */
export function runOf(
  ctx: LabContext,
  held: ReadonlySet<string>,
  fault: PlannerFault | null,
  stepIndex?: number,
  /** Output pin levels to use instead of the ones the plan's behaviour gives (tests, and what-if). */
  drive?: ReadonlyMap<string, "high" | "low">,
  /** Values of sensor readings (`REF.reading`), e.g. from a slider. */
  readings?: Readings,
): Omit<RunState, "alive" | "unknownGates"> {
  try {
    return runOfUnguarded(ctx, held, fault, stepIndex, drive, readings);
  } catch {
    const cannot = buildInvalid();
    return { simulated: true, solved: false, reason: cannot.words, leds: new Map(), buzzers: new Map(), soil: new Map(), servos: new Map(), displays: new Map(), rules: [], basis: "solved", assumed: [], cannot, harms: [], unmodelled: [] };
  }
}

function runOfUnguarded(
  ctx: LabContext,
  held: ReadonlySet<string>,
  fault: PlannerFault | null,
  stepIndex: number | undefined,
  drive: ReadonlyMap<string, "high" | "low"> | undefined,
  readings: Readings | undefined,
): Omit<RunState, "alive" | "unknownGates"> {
  const last = stepIndex ?? flatSteps(ctx.guide).length - 1;
  const built = circuitAt(ctx.guide, ctx.plan, ctx.library, ctx.profile, last, fault, { held, powered: true, drive: drive ?? driveFor(ctx, held, readings), ...(ctx.assume !== undefined ? { assume: ctx.assume } : {}) });
  const assumed: readonly AssumedFact[] = ctx.assume === "healthy" && built.ok ? (built.circuit.assumed ?? []) : [];
  const base = {
    simulated: true as const,
    leds: new Map(),
    buzzers: new Map(),
    soil: new Map(),
    servos: new Map(),
    displays: new Map(),
    rules: evaluateRules(ctx.plan, held, readings ?? new Map()).fires,
    basis: assumed.length > 0 ? ("assumed-healthy" as const) : ("solved" as const),
    assumed,
    harms: [] as Harm[],
    unmodelled: [] as UnmodelledPart[],
  };
  if (!built.ok) {
    const cannot = buildInvalid();
    return { ...base, solved: false, reason: cannot.words, cannot };
  }
  const sr = solveDC(built.circuit);
  if (!sr.ok) {
    const cannot = cannotOf(ctx, sr);
    return { ...base, solved: false, reason: cannot.words, cannot, unmodelled: unmodelledOf(ctx, built.circuit) };
  }
  const s = { solution: sr.solution };
  const leds = new Map<string, { lit: boolean; current_ma: number }>();
  const buzzers = new Map<string, { sounding: boolean; pattern: { on_ms: number; off_ms: number } | null }>();
  const soil = new Map<string, { aout_v: number; driven: boolean }>();
  const servos = new Map<string, { angle_deg: number | null }>();
  const displays = new Map<string, { lines: readonly string[] }>();
  const evaluated = evaluateRules(ctx.plan, held, readings ?? new Map());
  const g = ctx.profile.gpio_electrical;
  for (const p of ctx.plan.parts) {
    const card = ctx.library.partCards.get(p.part)?.card;
    if (card === undefined) continue;
    const iface = interfaceOf(card, p.variant);
    if (iface.load_kind === "led") {
      const mA = s.solution.branchCurrentsMa.get(p.ref) ?? 0;
      leds.set(p.ref, { lit: mA > LIT_MIN_MA, current_ma: mA });
    } else if (iface.load_kind === "buzzer") {
      const trigger = built.circuit.nodes.filter((n: NodeId) => n.startsWith(`part:${p.ref}.`));
      const role = (card.variants?.find((v) => v.id === p.variant) ?? card.variants?.find((v) => v.default === true))?.pins?.find((x) => x.role === "digital-in");
      const node = role === undefined ? undefined : trigger.find((n: NodeId) => n === `part:${p.ref}.${role.id}`);
      const v = node === undefined ? undefined : s.solution.voltages.get(node);
      const level = iface.active_level;
      const sounding = v !== undefined && (level === "low" ? v <= g.vil_max_v : level === "high" ? v >= g.vih_min_v : false);
      const cmd: Command | undefined = evaluated.commands.get(p.ref);
      buzzers.set(p.ref, { sounding, pattern: sounding && cmd?.action === "beep" && typeof cmd.params.on_ms === "number" && typeof cmd.params.off_ms === "number" ? { on_ms: cmd.params.on_ms, off_ms: cmd.params.off_ms } : null });
    } else if (iface.type === "analog" && typeof iface.out_min_v === "number" && typeof iface.out_max_v === "number") {
      const volts = (card.runtime.readings ?? []).filter((r) => r.unit === "mV").map((r) => readings?.get(`${p.ref}.${r.id}`)).find((v): v is number => v !== undefined && Number.isFinite(v));
      soil.set(p.ref, volts === undefined ? { aout_v: (iface.out_min_v + iface.out_max_v) / 2, driven: false } : { aout_v: volts / 1000, driven: true });
    } else if (iface.type === "pwm-in" && drivingPin(ctx.plan, ctx.library, ctx.profile, p.ref) !== null) {
      const cmd = evaluated.commands.get(p.ref);
      servos.set(p.ref, { angle_deg: cmd?.action === "set_angle" && typeof cmd.params.deg === "number" ? Math.min(180, Math.max(0, cmd.params.deg)) : null });
    } else if (card.identity.category === "display" && drivingPin(ctx.plan, ctx.library, ctx.profile, p.ref) !== null) {
      const shown = (ctx.plan.behavior as { display?: { target?: string; lines?: string[] }[] } | undefined)?.display?.find((d) => d.target === p.ref);
      if (shown?.lines !== undefined) displays.set(p.ref, { lines: displayLines(shown.lines, ctx.plan, held, readings ?? new Map()) });
    }
  }
  const harms: Harm[] = [];
  for (const e of built.circuit.elements) {
    if (e.kind !== "capacitor" || !e.polarised) continue;
    const vp = s.solution.voltages.get(e.plus);
    const vm = s.solution.voltages.get(e.minus);
    if (vp === undefined || vm === undefined || vp - vm >= -REVERSE_TOLERATED_V) continue;
    const entry = ctx.plan.parts.find((x) => x.ref === e.ref);
    const card = entry === undefined ? undefined : ctx.library.partCards.get(entry.part)?.card;
    harms.push({
      kind: "capacitor-reversed",
      ref: e.ref,
      card: entry?.part ?? "",
      words: `${e.ref} (${card?.identity.short_name ?? card?.identity.name ?? "capacitor"}) is in the wrong way round: its stripe leg is on the higher voltage, and a reversed electrolytic can swell and burst.`,
    });
  }
  return { ...base, simulated: true, solved: true, reason: "", cannot: null, leds, buzzers, soil, servos, displays, harms, unmodelled: unmodelledOf(ctx, built.circuit) };
}

function activeOf(run: Omit<RunState, "alive" | "unknownGates">, ref: string): boolean | null {
  const led = run.leds.get(ref);
  if (led !== undefined) return led.lit;
  const bz = run.buzzers.get(ref);
  return bz === undefined ? null : bz.sounding;
}

/** The first thing that stops the build being alive, or null: a gate not passed, a self-test not passed, or a run that contradicts the plan's button rules. */
export function notAlive(ctx: LabContext, fault: PlannerFault | null): string | null {
  return aliveCheck(ctx, fault, readAllGates(ctx, fault));
}

const isUnknown = (g: GateRead): boolean => g.pass !== true && g.reading !== null && g.reading.kind === "unknown";

function aliveCheck(ctx: LabContext, fault: PlannerFault | null, gates: readonly GateRead[]): string | null {
  const bad = gates.find((g) => g.pass === false && !(ctx.unknown === "report" && isUnknown(g)));
  if (bad !== undefined) return `Check ${bad.gateId} did not pass.${bad.note === "" ? "" : ` ${bad.note}`}`;
  const full = circuitAt(ctx.guide, ctx.plan, ctx.library, ctx.profile, flatSteps(ctx.guide).length - 1, fault, { powered: true, ...(ctx.assume !== undefined ? { assume: ctx.assume } : {}) });
  if (!full.ok) return buildInvalid().words;
  for (const p of ctx.plan.parts) {
    const t = simulateSelfTest(ctx, p.ref, full.circuit);
    if (t.ok === false) return `The self-test of ${p.ref} did not pass: ${t.broken}.`;
  }
  const buttons = [...new Set(buttonRules(ctx.plan).map((b) => b.button))];
  const scenarios: ReadonlySet<string>[] = [new Set<string>(), ...buttons.map((b) => new Set([b]))];
  for (const held of scenarios) {
    const run = runOf(ctx, held, fault);
    if (!run.solved) return run.reason;
    if (run.harms.length > 0) return run.harms[0].words;
    for (const [target, want] of expectedActive(ctx.plan, held)) {
      const got = activeOf(run, target);
      if (got !== null && got !== want) return `With ${held.size === 0 ? "no button" : [...held].join(" and ")} held, ${target} should be ${want ? "on" : "off"} and is not.`;
    }
  }
  return null;
}

/** The run with `held` buttons down, with every value simulated and `alive` derived. */
export function simulateRun(ctx: LabContext, held: ReadonlySet<string> = new Set(), fault: PlannerFault | null = null, readings?: Readings): RunState {
  const run = runOf(ctx, held, fault, undefined, undefined, readings);
  const gates = readAllGates(ctx, fault);
  const unknownGates = ctx.unknown === "report" ? gates.filter(isUnknown).map((g) => ({ gateId: g.gateId, missing: g.missing ?? g.note })) : [];
  // The run rests on every assumption its gates rest on, as well as those in its own powered circuit.
  const fromGates = gates.flatMap((g) => g.assumed);
  const seen = new Set<string>();
  const assumed = [...run.assumed, ...fromGates].filter((a) => {
    const k = `${a.kind ?? "card-statement"}|${a.ref}|${a.source}|${a.pins.join(",")}`;
    return seen.has(k) ? false : (seen.add(k), true);
  });
  return { ...run, unknownGates, assumed, basis: assumed.length > 0 ? "assumed-healthy" : "solved", alive: aliveCheck(ctx, fault, gates) === null };
}
