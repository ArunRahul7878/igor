/**
 * The ordered board checks of one stage (spec firmware-and-bridge task 3.1):
 * `hello`, `config` (autostart false, then pin sync), `short_scan` on the
 * stage's signal pins in chunks of 2 to 16, `line_probe` where the guide plans an
 * external pull-up, one `card_self_test` per self-test gate (or `manual_only` for
 * a part whose card has no self-test), one `powered_gate` per powered gate.
 *
 * Every step carries what the runner needs to judge it (the card's `pass`, the
 * gate's `expect`, the hints), so `runStageCheck` needs nothing else. No part id,
 * no pass or fail number: every number in a step is copied from a card, a gate or
 * the board profile. Pure.
 *
 * Planner gap 5: `GuideSelfTest` has no `method`, `needs_user` or `prompt`; they
 * come from the card, found through the gate's `ref` and the plan. Planner gap 3:
 * a powered gate is read by the board only when it is a `rail-voltage` or `bound`
 * gate, its black node is ground, its red node is on an ADC1 `analog-in` GPIO in
 * the pin map, and its whole expected range lies inside the ADC's usable range at
 * the profile's attenuation. Everything else is typed in by the person. A 5 V
 * rail is never on a GPIO, so it is never board-read.
 */
import type { FailureHint, IGORBoardProfile, IGORPartCard, IGORPlan } from "../parts";
import type { BuildGuide, FaultEntry, GuideGate } from "../planner";
import { guideGraph, resolvedParts } from "./guide-graph";
import type { NodeGraph } from "./guide-graph";
import { pinMapOf } from "./pin-map";
import type { PartLibrary, PinMapEntry } from "./pin-map";
import type { ExpectedBuild } from "./pin-sync";
import type { BridgeProblem } from "./problems";
import { problem } from "./problems";
import { isCommandName } from "./protocol";
import type { CommandName, JsonObject, RunConfig } from "./protocol";
import { effectiveInterface, runConfigFor } from "./run-config";
import { runtimePinKeys } from "./value-keys";

/** The contract's `short_scan` takes 2 to 16 pins (section 8.2). */
export const SHORT_SCAN_MIN_PINS = 2;
export const SHORT_SCAN_MAX_PINS = 16;

export interface Expectation {
  min: number;
  max: number;
  unit: "ohm" | "V" | "mV" | "mA";
}

export interface BoardRead {
  by: "board";
  gpio: number;
  label: string;
  atten_db: number;
}
export interface PersonRead {
  by: "person";
  prompt: string;
}

export type StageCheckStep =
  | { kind: "hello" }
  | { kind: "config"; config: RunConfig; expected: ExpectedBuild; autostart: false }
  | { kind: "short_scan"; pins: number[] }
  | { kind: "line_probe"; pin: number; ref: string }
  | {
      kind: "card_self_test";
      gateId: string;
      ref: string;
      card: string;
      method: string;
      command: string;
      params: JsonObject;
      pass: JsonObject;
      needsUser: boolean;
      prompt: string | null;
      ifFail: FailureHint[];
      faults: FaultEntry[];
    }
  | {
      kind: "powered_gate";
      gateId: string;
      ref: string | null;
      read: BoardRead | PersonRead;
      expect: Expectation | null;
      protectsAgainst: string[] | null;
      ifFail: FailureHint[];
      faults: FaultEntry[];
    }
  | { kind: "manual_only"; ref: string; card: string };

export type StageStepsResult = { ok: true; steps: StageCheckStep[] } | { ok: false; problems: BridgeProblem[] };

/** Contract section 11: which run-mode pin key fills which command parameter. */
const COMMAND_PIN_PARAMS: Partial<Record<CommandName, Record<string, string>>> = {
  i2c_id: { sda: "sda", scl: "scl" },
  oled_pattern: { sda: "sda", scl: "scl" },
  hx711_read: { dout: "dout", sck: "sck" },
  pulse_echo: { trig: "trig", echo: "echo" },
  count_pulses: { pin: "signal" },
  adc_read: { pin: "signal" },
  wait_edge: { pin: "signal" },
  gpio_pulse: { pin: "signal" },
  servo_sweep: { pin: "signal" },
};

/** Split pins into chunks of 2..16 covering each pin once; a one-pin remainder joins the previous chunk. */
export function chunkPins(pins: readonly number[]): number[][] {
  if (pins.length < SHORT_SCAN_MIN_PINS) return [];
  const out: number[][] = [];
  for (let i = 0; i < pins.length; i += SHORT_SCAN_MAX_PINS) out.push(pins.slice(i, i + SHORT_SCAN_MAX_PINS));
  const last = out[out.length - 1]!;
  if (last.length === 1 && out.length > 1) {
    // Move one pin from the previous full chunk so both stay within 2..16.
    const prev = out[out.length - 2]!;
    last.unshift(prev.pop()!);
  }
  return out;
}

/** The stage's gates in step order. */
export function stageGates(guide: BuildGuide, stageIndex: number): GuideGate[] {
  const stage = guide.stages[stageIndex];
  if (stage === undefined) return [];
  const byId = new Map(guide.gates.map((g) => [g.id, g]));
  return stage.steps.flatMap((s) => (s.kind === "gate" ? (byId.get(s.gate_id) === undefined ? [] : [byId.get(s.gate_id)!]) : []));
}

/** Refs placed in the stage (place-part steps), in step order. */
export function stageRefs(guide: BuildGuide, stageIndex: number): string[] {
  const stage = guide.stages[stageIndex];
  if (stage === undefined) return [];
  const out: string[] = [];
  for (const s of stage.steps) if (s.kind === "place-part" && !out.includes(s.ref)) out.push(s.ref);
  return out;
}

/** GPIOs of the stage: the pin-map GPIOs of the parts it places, then those of the board nets its wires carry. */
export function stageSignalPins(guide: BuildGuide, stageIndex: number, entries: readonly PinMapEntry[], profile: IGORBoardProfile): number[] {
  const stage = guide.stages[stageIndex];
  if (stage === undefined) return [];
  const out: number[] = [];
  const add = (g: number) => {
    if (!out.includes(g)) out.push(g);
  };
  const refs = stageRefs(guide, stageIndex);
  for (const e of entries) if (refs.includes(e.ref)) add(e.gpio);
  const wireIds = new Set(stage.steps.flatMap((s) => (s.kind === "place-wire" ? [s.wire_id] : [])));
  for (const w of guide.wires) {
    if (!wireIds.has(w.id) || !w.net.startsWith("board:")) continue;
    const label = w.net.slice("board:".length);
    const pin = profile.pins.find((p) => p.label === label);
    if (pin !== undefined && pin.gpio !== null) add(pin.gpio);
  }
  return out;
}

function nodeOfName(name: string | null, graph: NodeGraph, profile: IGORBoardProfile): { node: string | null; ground: boolean } {
  if (name === null) return { node: null, ground: false };
  if (name.startsWith("part:")) {
    const [ref, pin] = name.slice(5).split(".");
    const node = ref === undefined || pin === undefined ? null : graph.nodeOfPin(ref, pin);
    return { node, ground: node !== null && graph.headersOf(node).some((h) => h.pin.roles.includes("ground")) };
  }
  if (name.startsWith("rail:")) {
    const label = name.slice(5);
    const pin = profile.pins.find((p) => p.label === label);
    return { node: null, ground: pin !== undefined && pin.roles.includes("ground") };
  }
  return { node: null, ground: false };
}

function toMv(v: number, unit: Expectation["unit"]): number | null {
  return unit === "V" ? v * 1000 : unit === "mV" ? v : null;
}

function readOf(gate: GuideGate, graph: NodeGraph, entries: readonly PinMapEntry[], profile: IGORBoardProfile): BoardRead | PersonRead {
  const person: PersonRead = { by: "person", prompt: gate.text ?? gate.title };
  if (gate.kind !== "rail-voltage" && gate.kind !== "bound") return person;
  if (gate.expect === null || !("min" in gate.expect)) return person;
  if (!nodeOfName(gate.black_node, graph, profile).ground) return person;
  const red = gate.red_node;
  let entry: { gpio: number; label: string } | undefined;
  if (red !== null && red.startsWith("part:")) {
    const [ref, pin] = red.slice(5).split(".");
    entry = entries.find((e) => e.ref === ref && e.pin_id === pin);
  } else if (red !== null && red.startsWith("board:")) {
    const label = red.slice(6);
    const p = profile.pins.find((x) => x.label === label);
    if (p !== undefined && p.gpio !== null) entry = { gpio: p.gpio, label };
  }
  if (entry === undefined) return person;
  const pin = profile.pins.find((p) => p.gpio === entry!.gpio);
  const adc = (pin as { adc?: { unit?: number } } | undefined)?.adc;
  if (pin === undefined || adc?.unit !== 1 || !pin.roles.includes("analog-in")) return person;
  const ge = profile.gpio_electrical as { adc?: { attenuation_db?: number; usable_min_mv?: number; usable_max_mv?: number } };
  const atten = ge.adc?.attenuation_db;
  const lo = ge.adc?.usable_min_mv;
  const hi = ge.adc?.usable_max_mv;
  const min = toMv(gate.expect.min, gate.expect.unit);
  const max = toMv(gate.expect.max, gate.expect.unit);
  if (atten === undefined || lo === undefined || hi === undefined || min === null || max === null) return person;
  // The board's reading only decides when the whole expected range is inside what the ADC reads accurately.
  if (min < lo || max > hi) return person;
  return { by: "board", gpio: entry.gpio, label: entry.label, atten_db: atten };
}

export function stageCheckSteps(guide: BuildGuide, stageIndex: number, plan: IGORPlan, library: PartLibrary, profile: IGORBoardProfile): StageStepsResult {
  if (guide.stages[stageIndex] === undefined) {
    return { ok: false, problems: [problem("STAGE_INDEX_OUT_OF_RANGE", `The build has no stage ${stageIndex + 1}.`, { field: "stageIndex" })] };
  }
  const problems: BridgeProblem[] = [];
  const run = runConfigFor(plan, guide, library, profile);
  if (!run.ok) return { ok: false, problems: run.problems };
  const map = pinMapOf(guide, plan, library, profile);
  if (!map.ok) return { ok: false, problems: map.problems };
  const parts = resolvedParts(plan, library)!;
  const graph = guideGraph(guide, parts, profile);
  const entries = map.entries;

  const steps: StageCheckStep[] = [{ kind: "hello" }, { kind: "config", config: run.config, expected: run.expected, autostart: false }];

  for (const pins of chunkPins(stageSignalPins(guide, stageIndex, entries, profile))) steps.push({ kind: "short_scan", pins });

  const refs = stageRefs(guide, stageIndex);
  for (const e of entries) {
    if (!refs.includes(e.ref)) continue;
    const node = graph.nodeOfPin(e.ref, e.pin_id);
    if (node !== null && graph.hasPullUpTo3v3(node)) steps.push({ kind: "line_probe", pin: e.gpio, ref: e.ref });
  }

  const gates = stageGates(guide, stageIndex);
  const tested = new Set<string>();
  const cardOf = (ref: string): { card: IGORPartCard; variantId: string | null; pins: readonly IGORPartCard["pins"][number][] } | null => {
    const p = parts.get(ref);
    return p === undefined || p.card === null ? null : { card: p.card, variantId: p.variantId, pins: p.pins };
  };
  for (const gate of gates) {
    if (gate.phase !== "self-test" || gate.self_test === null || gate.ref === null) continue;
    const found = cardOf(gate.ref);
    if (found === null) {
      problems.push(problem("RUN_CONFIG_PART_UNKNOWN", `IGOR has no card for ${gate.ref}, so it cannot run its self-test.`, { ref: gate.ref }));
      continue;
    }
    const { card } = found;
    const st = card.checks.self_test;
    const command = gate.self_test.command;
    if (!isCommandName(command) || st === null || st === undefined) {
      problems.push(problem("STAGE_STEP_UNKNOWN_COMMAND", `The self-test of ${card.id} names "${command}", which the IGOR firmware does not have.`, { ref: gate.ref, card: card.id, field: "self_test.command" }));
      continue;
    }
    const params: JsonObject = JSON.parse(JSON.stringify(gate.self_test.params)) as JsonObject;
    const pinParams = COMMAND_PIN_PARAMS[command] ?? {};
    const mine = entries.filter((e) => e.ref === gate.ref);
    const keys = runtimePinKeys({ id: card.id, pins: found.pins, runtime: card.runtime }, new Set(mine.map((e) => e.pin_id)));
    for (const [param, key] of Object.entries(pinParams)) {
      const pinId = keys.ok ? keys.keys[key] : undefined;
      const entry = pinId === undefined ? undefined : mine.find((m) => m.pin_id === pinId);
      if (entry === undefined) {
        problems.push(problem("PIN_MAP_MISSING", `IGOR cannot tell which board pin ${gate.ref}'s ${key} is on, so it cannot run its self-test.`, { ref: gate.ref, card: card.id, field: param }));
        continue;
      }
      params[param] = entry.gpio;
    }
    const iface = effectiveInterface(card, found.variantId);
    if (command === "gpio_pulse" && (iface.active_level === "high" || iface.active_level === "low")) params.active = iface.active_level;
    if (command === "count_pulses" && params.pull === undefined) params.pull = iface.needs_pullup === true ? "up" : "none";
    tested.add(gate.ref);
    steps.push({
      kind: "card_self_test",
      gateId: gate.id,
      ref: gate.ref,
      card: card.id,
      method: st.method,
      command,
      params,
      pass: JSON.parse(JSON.stringify(gate.self_test.pass)) as JsonObject,
      needsUser: st.needs_user,
      prompt: st.prompt ?? null,
      ifFail: [...gate.if_fail],
      faults: [...gate.fault_signature].sort((a, b) => a.rank - b.rank),
    });
  }
  for (const ref of refs) {
    const found = cardOf(ref);
    if (found === null || tested.has(ref)) continue;
    if (found.card.checks.self_test === null || found.card.checks.self_test === undefined) {
      steps.push({ kind: "manual_only", ref, card: found.card.id });
    }
  }
  for (const gate of gates) {
    if (gate.phase !== "powered") continue;
    const expect = gate.expect !== null && "min" in gate.expect ? { ...gate.expect } : null;
    steps.push({
      kind: "powered_gate",
      gateId: gate.id,
      ref: gate.ref,
      read: readOf(gate, graph, entries, profile),
      expect,
      protectsAgainst: gate.protects_against === null ? null : [...gate.protects_against],
      ifFail: [...gate.if_fail],
      faults: [...gate.fault_signature].sort((a, b) => a.rank - b.rank),
    });
  }
  return problems.length > 0 ? { ok: false, problems } : { ok: true, steps };
}
