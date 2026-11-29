/**
 * The Virtual Lab's reading API (spec 5, virtual-lab). Pure; every result says `simulated: true`.
 *
 * Three questions about a build as it stands on the bench, each answered from the guide, the plan,
 * the part cards and the board profile, never from the screen:
 *   - `readGateAt`: what does one planner gate read, does it pass, fail or stay unknown, and on what basis?
 *   - `readProbes`: what does the meter read between two probes the caller picks, in a chosen mode?
 *   - `runState`: what do the LEDs, buzzer and sensor do when USB is in, and is the build alive?
 * The bench state is `step` (default: the finished build), `held` (buttons down), `fault` (a planner
 * fault injected) and `powered`. Readings of an unknown path are `unknown` and never pass. With
 * `ctx.assume = "healthy"` a reading the model cannot decide is retried on a card's own stated healthy
 * reading and comes back with `basis: "assumed-healthy"`, the missing fact and the assumptions; nothing is
 * written to a card and no hand check is ticked. With `ctx.unknown = "report"`, `runState` lists the gates the lab
 * cannot decide in `unknownGates` and decides `alive` from the decided gates only (default: an unknown gate keeps
 * the build from being alive). An unknown gate is never reported as passed.
 */
import type { GuideGate } from "../parts";
import { gridOf } from "../planner";
import { stripOfHole } from "./breadboard";
import { circuitAt, flatSteps, poweredAt, stepOfGate } from "./build";
import { circuitFromBench } from "./circuit";
import type { Bench } from "./connectivity";
import type { AssumedFact, MeterMode } from "./circuit";
import { simulateRun } from "./devices";
import type { RunState } from "./devices";
import type { PlannerFault } from "./fault-apply";
import { measureBased, nodeOfKey, readGate } from "./gate-read";
import type { Basis, LabContext } from "./gate-read";
import { missingWords } from "./meter";
import type { MissingFact, Reading } from "./meter";

/** The state of the bench a reading is taken on. Every field is optional. */
export interface BenchState {
  /** Steps of the guide done, as the index of the last one (default: the last step, the finished build). */
  readonly step?: number;
  /** Refs of parts held down (a pressed button). */
  readonly held?: ReadonlySet<string>;
  /** A planner fault injected into the build (default none). */
  readonly fault?: PlannerFault | null;
  /** Force USB in or out; default follows the guide's plug-in and unplug steps up to `step`. */
  readonly powered?: boolean;
  /**
   * The bench as the person built it (what sits in which hole), in place of the guide's own build. A gate is then read on this
   * circuit; with `ctx.assume = "healthy"` it takes the planner's expected reading only where this circuit is the plan on
   * every net the probes reach (by the plan's own netlist).
   */
  readonly bench?: Bench;
  /** Values of sensor readings (`REF.reading`) for `runState`: what the plan's rules see. */
  readonly readings?: ReadonlyMap<string, number>;
}

export type Verdict = "pass" | "fail" | "unknown";

export interface GateReading {
  readonly simulated: true;
  readonly gateId: string;
  /** Null when the gate is not a meter reading (a self-test, a label) or does not exist. */
  readonly mode: MeterMode | null;
  readonly reading: Reading | null;
  /** `unknown` never passes; `fail` is a decided reading outside the gate's expectation. */
  readonly verdict: Verdict;
  readonly basis: Basis;
  /** The missing fact behind an unknown or assumed-healthy reading, else null. */
  readonly missing: string | null;
  /** The missing fact, structured: which part or board, which pins. */
  readonly fact: MissingFact | null;
  /** The missing fact in a few words for a person. */
  readonly words: string | null;
  readonly assumed: readonly AssumedFact[];
  readonly note: string;
}

export interface ProbeReading {
  readonly simulated: true;
  readonly mode: MeterMode;
  readonly reading: Reading;
  readonly basis: Basis;
  readonly missing: string | null;
  readonly fact: MissingFact | null;
  readonly words: string | null;
  readonly assumed: readonly AssumedFact[];
}

function verdictOf(pass: boolean | null, reading: Reading | null): Verdict {
  if (pass === true) return "pass";
  return reading === null || reading.kind === "unknown" ? "unknown" : "fail";
}

/**
 * One planner gate read where the guide puts it (as built up to its own step), with `fault` injected
 * (default none). Which part is held follows the gate's own user action. A gate the guide does not have is `unknown`.
 */
export function readGateAt(ctx: LabContext, gateId: string, state: Pick<BenchState, "fault" | "bench"> = {}): GateReading {
  const gate: GuideGate | undefined = ctx.guide.gates.find((g) => g.id === gateId);
  if (gate === undefined) {
    return { simulated: true, gateId, mode: null, reading: null, verdict: "unknown", basis: "solved", missing: `The guide has no gate ${gateId}.`, fact: null, words: null, assumed: [], note: `The guide has no gate ${gateId}.` };
  }
  const r = readGate(ctx, gate, state.fault ?? null, state.bench);
  return { simulated: true, gateId, mode: r.mode, reading: r.reading, verdict: verdictOf(r.pass, r.reading), basis: r.basis, missing: r.missing, fact: r.fact, words: r.words, assumed: r.assumed, note: r.note };
}

/**
 * The meter between two probes in `mode`. A probe is a netlist key (`part:R1.1`, `board:D26`, `rail:GND`)
 * or a breadboard hole id (`A.j12`, as the guide's holes read). Returns an `unknown` reading with the reason
 * when a probe is on nothing, never throws.
 */
export function readProbes(ctx: LabContext, red: string, black: string, mode: MeterMode, state: BenchState = {}): ProbeReading {
  const bad = (why: string): ProbeReading => ({ simulated: true, mode, reading: { kind: "unknown", reason: why, missing: { code: "probe-off-circuit" }, simulated: true }, basis: "solved", missing: why, fact: { code: "probe-off-circuit" }, words: missingWords({ code: "probe-off-circuit" }), assumed: [] });
  const steps = flatSteps(ctx.guide);
  const step = state.step ?? steps.length - 1;
  const opts = { ...(state.held !== undefined ? { held: state.held } : {}), ...(state.powered !== undefined ? { powered: state.powered } : {}) };
  const powered = state.powered ?? poweredAt(steps, step);
  const build = (assume?: "healthy") =>
    state.bench !== undefined
      ? circuitFromBench(state.bench, ctx.library, ctx.profile, { ...(state.held !== undefined ? { held: state.held } : {}), powered, ...(assume !== undefined ? { assume } : {}) })
      : circuitAt(ctx.guide, ctx.plan, ctx.library, ctx.profile, step, state.fault ?? null, { ...opts, ...(assume !== undefined ? { assume } : {}) });
  const plain = build();
  if (!plain.ok) return bad(plain.reasons.join(" "));
  const assumed = ctx.assume === "healthy" ? build("healthy") : null;
  const grid = gridOf(ctx.profile);
  const node = (key: string): string | null => {
    if (/^(part|board|rail):/.test(key)) return nodeOfKey(plain.circuit, ctx.profile, key);
    try {
      return stripOfHole(grid, key);
    } catch {
      return null;
    }
  };
  const r = node(red);
  const b = node(black);
  const absent = [r, b].find((n) => n !== null && n.startsWith("part:") && !plain.circuit.nodes.includes(n));
  if (absent !== undefined) return bad(`${absent?.slice(5)} is not a pin of a part placed at step ${step}.`);
  if (r === null) return bad(`The red probe ${red} is not on anything in this build.`);
  if (b === null) return bad(`The black probe ${black} is not on anything in this build.`);
  const based = measureBased(plain.circuit, assumed?.ok === true ? assumed.circuit : null, r, b, mode);
  return { simulated: true, mode, reading: based.reading, basis: based.basis, missing: based.missing, fact: based.fact, words: based.words, assumed: based.assumed };
}

/** The simulated run of the finished build with `held` buttons down and `fault` injected: LEDs, buzzers, sensor, `alive`, and the basis. */
export function runState(ctx: LabContext, state: Pick<BenchState, "held" | "fault" | "readings"> = {}): RunState {
  return simulateRun(ctx, state.held ?? new Set(), state.fault ?? null, state.readings);
}

/** The step index of a gate, or -1 (a convenience for choosing `BenchState.step`). */
export function stepOf(ctx: LabContext, gateId: string): number {
  return stepOfGate(ctx.guide, gateId);
}
