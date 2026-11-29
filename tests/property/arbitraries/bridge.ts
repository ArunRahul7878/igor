/**
 * Arbitraries for the bridge protocol, generated from the contract tables in
 * src/bridge/protocol.ts, so a new command or field is covered without a new
 * generator.
 */
import fc from "fast-check";
import {
  COMMAND_NAMES,
  DRIVER_PIN_KEYS,
  ERROR_CODES,
  EVENT_NAMES,
  EVENT_SPECS,
  PARAM_SPECS,
  RESULT_SPECS,
} from "../../../src/bridge/protocol";
import type { CommandName, DriverName, FieldType, JsonObject, KnownEventName, PinEcho, RunConfig, Spec } from "../../../src/bridge/protocol";

const clean = (x: unknown): unknown => JSON.parse(JSON.stringify(x));
const safeKey = fc.string({ minLength: 1, maxLength: 6 }).filter((k) => k !== "__proto__" && k !== "constructor");

export function arbField(t: FieldType): fc.Arbitrary<unknown> {
  switch (t.t) {
    case "int":
      return fc.integer({ min: t.min ?? -1_000_000, max: t.max ?? 1_000_000 });
    case "num":
      return fc
        .double({ min: t.min ?? -1e9, max: t.max ?? 1e9, noNaN: true, noDefaultInfinity: true })
        .map((x) => (Object.is(x, -0) ? 0 : x));
    case "bool":
      return fc.boolean();
    case "str":
      return fc.string({ maxLength: 12 });
    case "enum":
      return fc.constantFrom(...t.values);
    case "hex":
      return fc.tuple(fc.integer({ min: 0, max: 255 }), fc.boolean()).map(([n, upper]) => {
        const h = n.toString(16).padStart(2, "0");
        return `0x${upper ? h.toUpperCase() : h}`;
      });
    case "array":
      return fc.array(arbField(t.of), { minLength: t.min ?? 0, maxLength: t.max ?? 5 });
    case "object":
      if (t.fields !== undefined) return arbSpec(t.fields);
      if (t.values !== undefined) return fc.dictionary(safeKey, arbField(t.values), { maxKeys: 4 });
      return fc.dictionary(safeKey, fc.jsonValue().map(clean), { maxKeys: 4 });
    case "nullable":
      return fc.oneof(fc.constant(null), arbField(t.of));
    case "json":
      return fc.jsonValue().map(clean);
  }
}

/** An object that satisfies `spec`. Optional keys appear at random; conditional ones when their condition holds. */
export function arbSpec(spec: Spec): fc.Arbitrary<Record<string, unknown>> {
  const keys = Object.keys(spec);
  const base: Record<string, fc.Arbitrary<unknown>> = {};
  const required: string[] = [];
  for (const k of keys) {
    const f = spec[k]!;
    if (f.requiredIf !== undefined) continue;
    base[k] = arbField(f);
    if (f.required === true) required.push(k);
  }
  const conditional = keys.filter((k) => spec[k]!.requiredIf !== undefined);
  return fc.record(base, { requiredKeys: required }).chain((obj) => {
    if (conditional.length === 0) return fc.constant(obj as Record<string, unknown>);
    const extra: Record<string, fc.Arbitrary<unknown>> = {};
    for (const k of conditional) {
      const cond = spec[k]!.requiredIf!;
      if (obj[cond.field] === cond.equals) extra[k] = arbField(spec[k]!);
    }
    return fc.record(extra).map((e) => ({ ...obj, ...e }) as Record<string, unknown>);
  });
}

export const arbCommandName: fc.Arbitrary<CommandName> = fc.constantFrom(...COMMAND_NAMES);

export function arbParams(cmd: CommandName): fc.Arbitrary<Record<string, unknown>> {
  const a = arbSpec(PARAM_SPECS[cmd]);
  if (cmd !== "count_pulses") return a;
  // Contract section 9: progress_ms is 0, or 100..1000.
  return a.map((p) => (typeof p.progress_ms === "number" && p.progress_ms > 0 && p.progress_ms < 100 ? { ...p, progress_ms: 0 } : p));
}

export function arbResult(cmd: CommandName): fc.Arbitrary<Record<string, unknown>> {
  return arbSpec(RESULT_SPECS[cmd]);
}

export function arbEvent(name: KnownEventName): fc.Arbitrary<Record<string, unknown>> {
  return arbSpec(EVENT_SPECS[name]).map((e) => ({ evt: name, ...e }));
}
export const arbKnownEventName: fc.Arbitrary<KnownEventName> = fc.constantFrom(...EVENT_NAMES);

export const arbErrorCode: fc.Arbitrary<string> = fc.oneof(
  fc.constantFrom(...ERROR_CODES),
  fc.stringMatching(/^E_[A-Z0-9_]{1,12}$/),
);

export const arbRequestId: fc.Arbitrary<number> = fc.integer({ min: 1, max: 2_147_483_647 });

// ---------------------------------------------------------------------------
// Run configs

export const GENERAL_PINS = [4, 13, 14, 16, 17, 18, 19, 21, 22, 23, 25, 26, 27, 32, 33];
export const ADC_GENERAL_PINS = [4, 13, 14, 25, 26, 27, 32, 33];
export const INPUT_ONLY_PINS = [34, 35, 36, 39];

const ADC_PINS_ALL = [...ADC_GENERAL_PINS];

/**
 * A valid config: unique GPIOs, drivers with the right pin keys, policy respected, and the
 * firmware's own limits (Clarifications to v1, C-13/C-14): at least one device, one address per
 * I2C device on a bus, servo pulse limits, at most three pulse-count inputs. Returns the config
 * and the pin map it implies.
 */
export const arbValidConfig: fc.Arbitrary<{ config: RunConfig; pins: PinEcho[] }> = fc
  .record({
    drivers: fc.array(
      fc.constantFrom<DriverName>("adc", "digital-in", "digital-out", "pwm-servo", "pulse-count", "pulse-echo", "hx711", "i2c-generic", "bme280", "ssd1306"),
      { minLength: 1, maxLength: 5 },
    ),
    adcOrder: fc.shuffledSubarray(ADC_PINS_ALL, { minLength: ADC_PINS_ALL.length }),
    otherOrder: fc.shuffledSubarray(GENERAL_PINS.filter((p) => !ADC_GENERAL_PINS.includes(p)), { minLength: 7 }),
    inputOnly: fc.shuffledSubarray(INPUT_ONLY_PINS, { minLength: 4 }),
    inputOnlyDevices: fc.integer({ min: 0, max: 2 }),
    title: fc.string({ maxLength: 10 }),
    hash: fc.stringMatching(/^[a-f0-9]{8}$/),
    sampleMs: fc.integer({ min: 100, max: 5000 }),
  })
  .map((g) => {
    const adc = [...g.adcOrder];
    const other = [...g.otherOrder];
    const takeOther = (): number => (other.length > 0 ? other.shift()! : adc.shift()!);
    const devices: RunConfig["devices"] = [];
    let n = 0;
    let bus: { sda: number; scl: number } | null = null;
    let nextAddress = 0x3c;
    let pulseInputs = 0;
    for (const driver of g.drivers) {
      if (driver === "pulse-count" && ++pulseInputs > 3) continue;
      const ref = `D${n++}`;
      const pins: Record<string, number> = {};
      if (driver === "adc") pins.signal = adc.shift()!;
      else if (driver === "i2c-generic" || driver === "bme280" || driver === "ssd1306") {
        bus ??= { sda: takeOther(), scl: takeOther() };
        pins.sda = bus.sda;
        pins.scl = bus.scl;
      } else for (const k of DRIVER_PIN_KEYS[driver]) pins[k] = takeOther();
      const opts: JsonObject | undefined =
        driver === "digital-in"
          ? { pull: "up", active: "low" }
          : driver === "bme280" || driver === "ssd1306" || driver === "i2c-generic"
            ? { address: `0x${(nextAddress++).toString(16)}` }
            : driver === "pwm-servo"
              ? { min_us: 500, max_us: 2400 }
              : undefined;
      devices.push({ ref, driver, pins, ...(opts !== undefined ? { opts } : {}) });
    }
    for (let i = 0; i < g.inputOnlyDevices; i++) {
      if (i % 2 === 1 && ++pulseInputs > 3) continue;
      devices.push({ ref: `IO${i}`, driver: i % 2 === 0 ? "digital-in" : "pulse-count", pins: { signal: g.inputOnly[i]! }, opts: { pull: "none" } });
    }
    const config: RunConfig = { plan_hash: `sha256:${g.hash}`, title: g.title, rev: "A", sample_ms: g.sampleMs, devices, rules: [], display: [] };
    const pins: PinEcho[] = devices.flatMap((d) => Object.entries(d.pins).map(([role, gpio]) => ({ ref: d.ref, role, gpio })));
    return { config, pins };
  });

/** A config with arbitrary pins and drivers, mostly invalid: for refusal properties. */
export const arbWildConfig: fc.Arbitrary<Record<string, unknown>> = fc.record({
  plan_hash: fc.constant("sha256:wild"),
  sample_ms: fc.constant(500),
  devices: fc.array(
    fc
      .record({
        ref: fc.stringMatching(/^[A-Z]{1,2}[0-9]$/),
        driver: fc.constantFrom<DriverName>(...(Object.keys(DRIVER_PIN_KEYS) as DriverName[])),
        a: fc.integer({ min: -2, max: 45 }),
        b: fc.integer({ min: -2, max: 45 }),
        pull: fc.constantFrom("none", "up", "down"),
      })
      .map(({ ref, driver, a, b, pull }) => {
        const keys = DRIVER_PIN_KEYS[driver];
        const pins: Record<string, number> = {};
        keys.forEach((k, i) => (pins[k] = i === 0 ? a : b));
        return { ref, driver, pins, opts: { pull, address: "0x3c", active: "high" } };
      }),
    { maxLength: 4 },
  ),
});
