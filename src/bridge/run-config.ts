/**
 * The run-mode config of contract section 10, built from the plan and its build
 * guide (spec firmware-and-bridge task 2.3). Drivers, readings and options come
 * from the part cards (C-01, C-14) and the board profile; pins come from the
 * guide's pin map (`pinMapOf`); rules and displays are copied from the plan's
 * `behavior`. Every limit is checked and every violation reported in one result;
 * an over-limit config is never cut down, the problems point to the sketch
 * export instead. A pin the firmware would refuse is refused here first. As a
 * last check the config goes through the simulator's port of the firmware's own
 * validator. Pure: no part id, no clock, no randomness, no I/O.
 */
import type { IGORBoardProfile, IGORPartCard, IGORPlan } from "../parts";
import type { BuildGuide } from "../planner";
import { rulesWithBlinkDefaults } from "./blink-default";
import { i2cGenericOpts } from "./card-runtime";
import { MAX_REQUEST_ID, encodeRawRequest, utf8Length } from "./codec";
import { guideGraph, isSupply3v3, isTwoTerminalPassive, resolvedParts } from "./guide-graph";
import type { NodeGraph } from "./guide-graph";
import { pinMapOf } from "./pin-map";
import type { PartLibrary, PinMapEntry } from "./pin-map";
import type { PinClass } from "./pin-policy";
import { buildPinPolicy } from "./pin-policy";
import type { ExpectedBuild } from "./pin-sync";
import { planHashOf } from "./plan-hash";
import type { BridgeProblem } from "./problems";
import { SKETCH_POINTER, problem } from "./problems";
import { MAX_HOST_LINE_BYTES, MAX_RUN_DEVICES, MAX_RUN_DISPLAYS, MAX_RUN_RULES } from "./protocol";
import type { DriverName, JsonObject, PinEcho, RunConfig, RunDevice } from "./protocol";
import { CONFIG_STORE_MAX_BYTES, checkConfig, storedRecordBytes } from "./sim-config";
import { runtimePinKeys } from "./value-keys";

export type RunConfigResult = { ok: true; config: RunConfig; expected: ExpectedBuild } | { ok: false; problems: BridgeProblem[] };

/** Pin keys the board drives, per driver. The others it only reads. */
export const OUTPUT_KEYS: Record<DriverName, readonly string[]> = {
  adc: [],
  "digital-in": [],
  "digital-out": ["signal"],
  "pwm-servo": ["signal"],
  "pulse-count": [],
  "pulse-echo": ["trig"],
  hx711: ["sck"],
  "i2c-generic": ["sda", "scl"],
  bme280: ["sda", "scl"],
  ssd1306: ["sda", "scl"],
};

type Iface = Record<string, unknown>;

/** The card's interface with the plan's variant applied over it. */
export function effectiveInterface(card: IGORPartCard, variantId: string | null): Iface {
  const base = card.interface as unknown as Iface;
  const v = variantId === null ? undefined : card.variants?.find((x) => x.id === variantId);
  const over = (v as { interface?: Iface } | undefined)?.interface;
  return over === undefined ? base : { ...base, ...over };
}

function clone<T>(v: T): T {
  return JSON.parse(JSON.stringify(v)) as T;
}

/** The I2C address the build gives the part: the wire on its select pin, else a plan parameter the card lists, else the default. */
export function buildAddress(iface: Iface, ref: string, params: Record<string, unknown> | undefined, graph: NodeGraph): string | null {
  const def = typeof iface.default_address === "string" ? iface.default_address : null;
  const sel = iface.address_pin as { pin: string; low: string; high: string } | undefined;
  if (sel !== undefined) {
    const node = graph.nodeOfPin(ref, sel.pin);
    const hits = node === null ? [] : graph.headersOf(node);
    if (hits.some((h) => isSupply3v3(h.pin))) return sel.high;
    if (hits.some((h) => h.pin.roles.includes("ground"))) return sel.low;
    return def;
  }
  const addresses = Array.isArray(iface.addresses) ? (iface.addresses as string[]) : [];
  const set = params?.address;
  if (typeof set === "string") {
    const hit = addresses.find((a) => a.toLowerCase() === set.toLowerCase());
    if (hit !== undefined) return hit;
  }
  return def;
}

const isLevel = (v: unknown): v is "high" | "low" => v === "high" || v === "low";

export function runConfigFor(plan: IGORPlan, guide: BuildGuide, library: PartLibrary, profile: IGORBoardProfile): RunConfigResult {
  const problems: BridgeProblem[] = [];
  const hash = planHashOf(plan);
  if (!hash.ok) problems.push(hash.problem);
  const parts = resolvedParts(plan, library);
  if (parts === null) return { ok: false, problems: [...problems, problem("RUN_CONFIG_PART_UNKNOWN", `IGOR does not know the board "${plan.board}".`, { field: "board" })] };
  const map = pinMapOf(guide, plan, library, profile);
  if (!map.ok) problems.push(...map.problems);
  const entries: PinMapEntry[] = map.ok ? map.entries : [];
  const graph = guideGraph(guide, parts, profile);
  const policy = buildPinPolicy(profile as never);

  const devices: RunDevice[] = [];
  const echo: PinEcho[] = [];
  for (const entry of plan.parts) {
    const part = parts.get(entry.ref);
    if (part === undefined || part.card === null) {
      problems.push(problem("RUN_CONFIG_PART_UNKNOWN", `IGOR has no card for ${entry.ref} (${entry.part}), so it cannot set it up on the board.`, { ref: entry.ref }));
      continue;
    }
    const card = part.card;
    const driver = card.runtime.driver;
    if (driver === "none" || isTwoTerminalPassive(card, part.pins)) continue;
    const mine = entries.filter((e) => e.ref === entry.ref);
    const keys = runtimePinKeys({ id: card.id, pins: part.pins, runtime: card.runtime }, new Set(mine.map((e) => e.pin_id)));
    if (!keys.ok) {
      problems.push(...keys.problems.map((p) => ({ ...p, ref: entry.ref })));
      continue;
    }
    const pins: Record<string, number> = {};
    let pinsOk = true;
    for (const [key, pinId] of Object.entries(keys.keys)) {
      const e = mine.find((m) => m.pin_id === pinId);
      if (e === undefined) {
        if (map.ok)
          problems.push(problem("PIN_MAP_MISSING", `The build does not put ${entry.ref} pin ${pinId} on any board pin, so the board cannot use ${entry.ref}.`, { ref: entry.ref, pin: pinId, card: card.id }));
        pinsOk = false;
        continue;
      }
      const cls: PinClass = policy.classOf(e.gpio);
      const output = OUTPUT_KEYS[driver].includes(key);
      if (cls === "forbidden" || cls === "strapping" || (cls === "input_only" && output)) {
        const why =
          cls === "forbidden"
            ? `${e.label} is not usable on this board (it is reserved for the USB link, flash or reset)`
            : cls === "strapping"
              ? `${e.label} decides how the board starts, and the board never runs a project on it`
              : `${e.label} can only read, and ${entry.ref} needs it to drive`;
        problems.push(problem("RUN_CONFIG_PIN_NOT_USABLE", `${entry.ref} is on ${e.label}, but ${why}. Move it to another pin; the board would refuse this config.`, { ref: entry.ref, pin: pinId, card: card.id, field: key }));
        pinsOk = false;
        continue;
      }
      pins[key] = e.gpio;
    }
    const iface = effectiveInterface(card, part.variantId);
    const opts: JsonObject = {};
    const missing = (field: string, what: string) => {
      problems.push(problem("RUNTIME_OPT_MISSING", `The card for ${card.identity.name} does not give ${what}, so IGOR cannot set up ${entry.ref} on the board. A person needs to add it to the card.`, { ref: entry.ref, card: card.id, field }));
      pinsOk = false;
    };
    let readings = card.runtime.readings.map((r) => r.id);
    switch (driver) {
      case "adc": {
        const atten = (profile.gpio_electrical as { adc?: { attenuation_db?: unknown } }).adc?.attenuation_db;
        if (typeof atten === "number") opts.atten_db = atten;
        else missing("gpio_electrical.adc.attenuation_db", "the ADC attenuation");
        break;
      }
      case "digital-out":
        if (isLevel(iface.active_level)) opts.active = iface.active_level;
        else missing("interface.active_level", "which level turns it on");
        break;
      case "digital-in":
      case "pulse-count": {
        if (driver === "digital-in") {
          if (isLevel(iface.active_level)) opts.active = iface.active_level;
          else missing("interface.active_level", "which level means active");
          if (typeof iface.debounce_ms === "number") opts.debounce_ms = iface.debounce_ms;
        }
        const pinId = keys.keys.signal;
        const node = pinId === undefined ? null : graph.nodeOfPin(entry.ref, pinId);
        const gpio = pins.signal;
        if (iface.needs_pullup === true) {
          const external = node !== null && graph.hasPullUpTo3v3(node);
          if (external) opts.pull = "none";
          else if (gpio !== undefined && policy.hasInternalPull(gpio)) opts.pull = "up";
          else if (gpio !== undefined) {
            problems.push(problem("RUN_CONFIG_PIN_NOT_USABLE", `${entry.ref} needs a pull-up, but its pin has no built-in one and the build has no pull-up resistor on it.`, { ref: entry.ref, pin: pinId, card: card.id, field: "pull" }));
            pinsOk = false;
          }
        } else opts.pull = "none";
        break;
      }
      case "pwm-servo":
        if (typeof iface.pulse_min_us === "number") opts.min_us = iface.pulse_min_us;
        else missing("min_us", "the shortest safe pulse (min_us)");
        if (typeof iface.pulse_max_us === "number") opts.max_us = iface.pulse_max_us;
        else missing("max_us", "the longest safe pulse (max_us)");
        readings = [];
        break;
      case "pulse-echo": {
        const trig = iface.trigger as { pulse_us?: unknown } | undefined;
        if (typeof trig?.pulse_us === "number") opts.trig_us = trig.pulse_us;
        if (typeof iface.timeout_us === "number") opts.timeout_ms = Math.ceil(iface.timeout_us / 1000);
        if (readings.some((r) => !r.endsWith("_us"))) {
          if (typeof iface.us_per_unit === "number") opts.us_per_unit = iface.us_per_unit;
          else missing("us_per_unit", "how many microseconds of echo make one unit of its reading (us_per_unit)");
        }
        break;
      }
      case "hx711":
        break;
      case "i2c-generic": {
        const address = buildAddress(iface, entry.ref, entry.params as Record<string, unknown> | undefined, graph);
        const built = i2cGenericOpts(card, address ?? undefined);
        if (!built.ok) missing(`runtime.i2c (${built.reason})`, "the register steps the board needs to read it");
        else {
          Object.assign(opts, built.opts);
          readings = built.readings;
        }
        break;
      }
      case "bme280":
      case "ssd1306": {
        const address = buildAddress(iface, entry.ref, entry.params as Record<string, unknown> | undefined, graph);
        if (address === null) missing("interface.default_address", "its I2C address");
        else opts.address = address;
        break;
      }
    }
    if (!pinsOk) continue;
    const device: RunDevice = { ref: entry.ref, driver, pins };
    if (Object.keys(opts).length > 0) device.opts = opts;
    if (readings.length > 0) device.readings = readings;
    devices.push(device);
    for (const [role, gpio] of Object.entries(pins)) echo.push({ ref: entry.ref, role, gpio });
  }

  const behavior = plan.behavior;
  // A blink or beep with no times gets IGOR's default ones (blink-default.ts): the firmware requires both.
  const rules = rulesWithBlinkDefaults(clone((behavior?.rules ?? []) as unknown as JsonObject[]));
  const display = clone((behavior?.display ?? []) as unknown as JsonObject[]);
  const config: RunConfig = { plan_hash: hash.ok ? hash.hash : "", title: plan.title, devices };
  if (plan.revision?.rev !== undefined) config.rev = plan.revision.rev;
  if (behavior?.sample_ms !== undefined) config.sample_ms = behavior.sample_ms;
  config.rules = rules;
  config.display = display;

  // Limits (contract section 10, C-12): all of them, never cut down.
  const deviceCount = plan.parts.filter((e) => {
    const p = parts.get(e.ref);
    return p !== undefined && p.card !== null && p.card.runtime.driver !== "none";
  }).length;
  if (deviceCount > MAX_RUN_DEVICES)
    problems.push(problem("RUN_CONFIG_TOO_MANY_DEVICES", `This plan has ${deviceCount} parts the board would run, and the board runs at most ${MAX_RUN_DEVICES}. ${SKETCH_POINTER}`, { limit: "devices" }));
  if (rules.length > MAX_RUN_RULES)
    problems.push(problem("RUN_CONFIG_TOO_MANY_RULES", `This plan has ${rules.length} rules, and the board runs at most ${MAX_RUN_RULES}. ${SKETCH_POINTER}`, { limit: "rules" }));
  if (display.length > MAX_RUN_DISPLAYS)
    problems.push(problem("RUN_CONFIG_TOO_MANY_DISPLAYS", `This plan has ${display.length} displays, and the board drives at most ${MAX_RUN_DISPLAYS}. ${SKETCH_POINTER}`, { limit: "displays" }));
  const line = utf8Length(encodeRawRequest(MAX_REQUEST_ID, "config_set", { config: config as unknown as JsonObject, autostart: true }));
  if (line > MAX_HOST_LINE_BYTES)
    problems.push(problem("RUN_CONFIG_LINE_TOO_LONG", `This plan's settings are ${line} bytes, more than the ${MAX_HOST_LINE_BYTES} bytes the board accepts in one message. ${SKETCH_POINTER}`, { limit: "line_bytes" }));
  const stored = storedRecordBytes(JSON.stringify(config), true);
  if (stored > CONFIG_STORE_MAX_BYTES)
    problems.push(problem("RUN_CONFIG_STORE_TOO_LARGE", `This plan's settings need ${stored} bytes of the board's memory, more than the ${CONFIG_STORE_MAX_BYTES} it keeps. ${SKETCH_POINTER}`, { limit: "stored_bytes" }));

  if (problems.length > 0) return { ok: false, problems };

  // Last check: the firmware's own validator (ported in sim-config.ts) must accept it.
  const check = checkConfig(config, policy);
  if (!check.ok) {
    return {
      ok: false,
      problems: [problem("RUN_CONFIG_INVALID", `The board would refuse these settings (${check.path || "config"}: ${check.reason}). This is a gap in IGOR, not in your wiring. ${SKETCH_POINTER}`, { field: check.path })],
    };
  }
  return { ok: true, config, expected: { plan_hash: config.plan_hash, pins: echo } };
}
