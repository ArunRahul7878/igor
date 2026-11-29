/**
 * Virtual Bench glue between a BuildGuide and the lab's virtual meter. Pure.
 *
 * Turns the circuit drawn at a screen into a lab `Bench`, reads a gate with
 * the virtual meter, applies one lab fault to what is drawn, and matches a
 * fault to the gate's likely causes. No electrical logic here: joins and
 * readings come from `src/lab`, expected readings from the rule check.
 */
import type { IGORBoardProfile, Library } from "../parts";
import { gridOf } from "../planner";
import type { GateRequirement } from "../rules";
import {
  applyBenchFault as applyFault,
  enumerateBenchFaults as enumerateFaults,
  faultApplies,
  faultMatters,
  faultTarget,
  measureBench as measure,
  meetsBenchExpect as meetsExpect,
} from "../lab";
import type { Bench, BenchFault as Fault, MeterExpect, MeterReading } from "../lab";
import { placeDevkit } from "./breadboard/devkit";
import type { PlacedPin } from "./breadboard/devkit";
import { flattenGuide, probeHole, sceneAt } from "./breadboard/scene";
import type { SceneState, Screen } from "./breadboard/scene";
import type { BuildGuide, FaultSignature, Gate } from "./guide";

export interface BenchContext {
  guide: BuildGuide;
  profile: IGORBoardProfile;
  library: Library;
  ruleGates: readonly GateRequirement[];
}

export function benchFromScene(scene: SceneState, ctx: BenchContext): Bench {
  const pins = scene.devkit === null ? [] : placeDevkit(ctx.profile, scene.devkit);
  return {
    grid: gridOf(ctx.profile),
    pins: pins.map((p) => ({ id: p.id, label: p.label, hole: p.hole })),
    parts: scene.parts.map((p) => {
      const entry = ctx.guide.plan.parts.find((x) => x.ref === p.ref);
      return {
        ref: p.ref,
        part: p.part,
        ...(entry?.value !== undefined ? { value: entry.value } : {}),
        ...(entry?.variant !== undefined ? { variant: entry.variant } : {}),
        legs: p.legs.map((l) => ({ pin: l.pin, hole: l.hole })),
      };
    }),
    wires: scene.wires.map((w) => ({ id: w.id, from: w.from, to: w.to })),
  };
}

/** The drawn scene with one fault applied, so the drawing shows the mistake truthfully. */
export function applyFaultToScene(scene: SceneState, fault: Fault | null, ctx: BenchContext): SceneState {
  if (fault === null) return scene;
  const bench = applyFault(benchFromScene(scene, ctx), fault);
  return {
    ...scene,
    wires: scene.wires.flatMap((w) => {
      const b = bench.wires.find((x) => x.id === w.id);
      return b === undefined ? [] : [{ ...w, from: b.from, to: b.to }];
    }),
    parts: scene.parts.map((p) => {
      const b = bench.parts.find((x) => x.ref === p.ref);
      return b === undefined ? p : { ...p, legs: p.legs.map((l, i) => ({ ...l, hole: b.legs[i]?.hole ?? l.hole })) };
    }),
  };
}

/** The plain expectation of a gate: from the rule check's gate, or a layout fact. */
export function gateMeterExpect(gate: Gate, ruleGates: readonly GateRequirement[]): MeterExpect | null {
  if ("layout" in gate.expectFrom) return { state: gate.expectFrom.layout };
  if ("planner" in gate.expectFrom) {
    const p = gate.expectFrom.planner;
    return "state" in p ? { state: p.state } : { min: p.min, max: p.max };
  }
  const ruleId = gate.expectFrom.rule;
  const e = ruleGates.find((g) => g.id === ruleId)?.check.expect as
    | { state?: string; min?: number; max?: number }
    | undefined;
  if (e === undefined) return null;
  if (e.state === "continuity" || e.state === "no-continuity") return { state: e.state };
  if (e.min !== undefined && e.max !== undefined) return { min: e.min, max: e.max };
  return null;
}

/** Where a gate's probes go on this (possibly faulty) scene. */
export function gateProbeHoles(gate: Gate, scene: SceneState, pins: readonly PlacedPin[]): { red: string | null; black: string | null } {
  return { red: probeHole(gate.red, pins, scene.parts), black: probeHole(gate.black, pins, scene.parts) };
}

export interface GateRead {
  reading: MeterReading;
  expect: MeterExpect | null;
  pass: boolean;
  red: string;
  black: string;
}

/** Read a gate with the virtual meter. `probes` overrides where the probes sit. */
export function readGate(
  gate: Gate,
  scene: SceneState,
  ctx: BenchContext,
  probes?: { red: string | null; black: string | null },
): GateRead | null {
  const pins = scene.devkit === null ? [] : placeDevkit(ctx.profile, scene.devkit);
  const at = probes ?? gateProbeHoles(gate, scene, pins);
  if (at.red === null || at.black === null) return null;
  const held = new Set(gate.hold === undefined ? [] : [gate.hold]);
  const reading = measure(benchFromScene(scene, ctx), at.red, at.black, { library: ctx.library, held });
  const expect = gateMeterExpect(gate, ctx.ruleGates);
  return { reading, expect, pass: expect !== null && meetsExpect(reading, expect), red: at.red, black: at.black };
}

/**
 * Whether a likely cause names this fault: same wire or part, and the hole it
 * says the thing should be in is the hole the fault moved it out of. A cause
 * with no "should be" hole names a missing wire or a reversed part.
 */
export function causeMatches(sig: FaultSignature, fault: Fault): boolean {
  const t = faultTarget(fault);
  const s = sig.suspect;
  const sameThing = (t.kind === "wire" && s.kind === "wire" && s.id === t.id) || (t.kind === "part" && s.kind === "part" && s.ref === t.ref);
  if (!sameThing) return false;
  if (fault.kind === "wire-end-moved" || fault.kind === "leg-moved") return sig.shouldBe === fault.from;
  return sig.shouldBe === undefined;
}

/** Index of the cause that names this fault, or -1. */
export function trueCauseIndex(gate: Gate, fault: Fault | null): number {
  if (fault === null) return -1;
  return gate.faults.findIndex((f) => causeMatches(f, fault));
}

export interface FaultCoverage {
  fault: Fault;
  /** Placed on this screen. */
  placedAt: number;
  /** Screen indexes of unpowered gates whose reading goes from pass to fail. */
  caughtBy: number[];
}

/** Screens of the guide and the scene at each, computed once. */
export function guideScreens(guide: BuildGuide): { screens: Screen[]; scenes: SceneState[] } {
  const screens = flattenGuide(guide);
  return { screens, scenes: screens.map((_, i) => sceneAt(screens, i)) };
}

/** Every single fault on the finished pre-power circuit that matters, and the gates that catch it. */
export function faultCoverage(ctx: BenchContext): FaultCoverage[] {
  const { screens, scenes } = guideScreens(ctx.guide);
  const usb = screens.findIndex((s) => s.item.type === "step" && s.item.action.kind === "plug-usb");
  const lastBuilt = usb === -1 ? screens.length - 1 : usb - 1;
  const full = benchFromScene(scenes[lastBuilt], ctx);
  const out: FaultCoverage[] = [];
  for (const fault of enumerateFaults(full, ctx.library)) {
    if (!faultMatters(full, fault, ctx.library)) continue;
    const placedAt = scenes.findIndex((sc) => faultApplies(benchFromScene(sc, ctx), fault));
    const caughtBy: number[] = [];
    screens.forEach((s, i) => {
      if (s.item.type !== "gate" || s.item.phase !== "unpowered" || i < placedAt) return;
      const good = readGate(s.item, scenes[i], ctx);
      const bad = readGate(s.item, applyFaultToScene(scenes[i], fault, ctx), ctx);
      if (good?.pass === true && bad?.pass !== true) caughtBy.push(i);
    });
    out.push({ fault, placedAt, caughtBy });
  }
  return out;
}

/**
 * Faults the "Inject a fault" button may pick on screen `at`: placed by then,
 * caught by a gate at or after `at`, and that first catching gate lists the
 * fault among its likely causes (so the walk-through can find and fix it).
 */
export function injectableFaults(ctx: BenchContext, at: number, coverage = faultCoverage(ctx)): FaultCoverage[] {
  const { screens } = guideScreens(ctx.guide);
  return coverage.filter((c) => {
    if (c.placedAt > at) return false;
    const first = c.caughtBy.find((g) => g >= at);
    if (first === undefined) return false;
    // No earlier gate (already passed) may fail on it either: that screen is behind the person.
    if (c.caughtBy.some((g) => g < at)) return false;
    const item = screens[first].item;
    return item.type === "gate" && trueCauseIndex(item, c.fault) !== -1;
  });
}

/**
 * "Fix it": put the suspect of a cause back where the correct build has it.
 * Only the suspect wire or part moves; everything else stays as drawn.
 */
export function fixWithCause(drawn: SceneState, cause: FaultSignature, correct: SceneState): SceneState {
  const s = cause.suspect;
  if (s.kind === "wire") {
    return {
      ...drawn,
      wires: correct.wires.flatMap((w) => {
        if (w.id === s.id) return [w];
        const d = drawn.wires.find((x) => x.id === w.id);
        return d === undefined ? [] : [d];
      }),
    };
  }
  if (s.kind === "part") {
    return { ...drawn, parts: drawn.parts.map((p) => (p.ref === s.ref ? (correct.parts.find((c) => c.ref === s.ref) ?? p) : p)) };
  }
  return drawn;
}

/** What the virtual meter's display shows. */
export function meterDisplay(reading: MeterReading): { text: string; beep: boolean; words: string } {
  switch (reading.kind) {
    case "short":
      return { text: "0.0 Ω", beep: true, words: "Beeps" };
    case "open":
      return { text: "OL", beep: false, words: "No beep (open)" };
    case "unknown":
      return { text: "?", beep: false, words: reading.reason };
    case "ohms": {
      const v = reading.nominal;
      const text = v >= 1000 ? `${Number((v / 1000).toFixed(2))} kΩ` : `${Number(v.toFixed(1))} Ω`;
      return { text, beep: false, words: text };
    }
  }
}

/** What the gate wants, in words for the meter face. */
export function expectWords(expect: MeterExpect | null): string {
  if (expect === null) return "No reading from the rule check";
  if ("state" in expect) return expect.state === "continuity" ? "a beep" : "no beep";
  const f = (v: number) => (v >= 1000 ? `${Number((v / 1000).toFixed(2))} kΩ` : `${Number(v.toFixed(1))} Ω`);
  return `${f(expect.min)} to ${f(expect.max)}`;
}

export type CoachState =
  | { screen: "step"; nextIsGate: boolean; nextIsAlive: boolean; isPlug: boolean }
  | { screen: "gate"; mode: "ask" | "diagnose" | "fixed" | "stuck"; pass: boolean; trueCause: boolean; expect: string }
  | { screen: "alive" };

/** One line telling a first-time visitor on the judge path what to tap. */
export function judgeCoach(s: CoachState): string {
  if (s.screen === "alive") return "It's alive! Hold the button on the drawing and the LED stays lit.";
  if (s.screen === "step") {
    if (s.isPlug) return s.nextIsAlive ? "Every meter check passed, so power is safe now. Tap “Run it”." : "Every meter check passed, so power is safe now. Tap “Next”.";
    if (s.nextIsAlive) return "Power is on and the board has tested the part. Tap “Run it”.";
    if (s.nextIsGate) return "The last wire is in. Before power, IGOR tests it with a meter. Tap “Next: meter check”.";
    return "Tap “Next”.";
  }
  if (s.mode === "fixed") return "IGOR moved it back. Tap “Re-test”.";
  if (s.mode === "diagnose") {
    return s.trueCause
      ? "Found it: this is the mistake, marked on the drawing. Tap “Fix it”."
      : "IGOR walks through the likely causes. Tap “Next cause”.";
  }
  if (s.mode === "stuck") return "Tap “Re-test”.";
  return s.pass
    ? "The meter reads what IGOR expects. Tap “Next”."
    : `Caught before power: IGOR expected ${s.expect}. Tap “Not what I expected”.`;
}
