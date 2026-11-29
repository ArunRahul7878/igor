/**
 * Run-mode config validation, as the simulated board does it (contract
 * section 8.7 and 10). Everything is checked before anything is stored.
 * Failures report `path` and `reason`; `reason` is an error code name when the
 * pin policy refused a GPIO (see firmware-protocol-questions.md B-03).
 */
import { DRIVER_NAMES, DRIVER_PIN_KEYS } from "./protocol";
import type { DriverName, PinEcho } from "./protocol";
import type { PinPolicy } from "./pin-policy";

export type ConfigCheck =
  | { ok: true; pinsEcho: PinEcho[] }
  | { ok: false; path: string; reason: string; pin?: number };

const OUTPUT_ROLES: Record<DriverName, readonly string[]> = {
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
const I2C_DRIVERS: readonly string[] = ["i2c-generic", "bme280", "ssd1306"];
export const RULE_OPS = ["lt", "le", "gt", "ge", "eq", "ne"] as const;

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const fail = (path: string, reason: string, pin?: number): ConfigCheck => ({ ok: false, path, reason, ...(pin !== undefined ? { pin } : {}) });

export function checkConfig(config: unknown, policy: PinPolicy): ConfigCheck {
  if (!isObj(config)) return fail("config", "not_an_object");
  if (typeof config.plan_hash !== "string" || config.plan_hash === "") return fail("config.plan_hash", "missing_or_not_string");
  for (const k of ["title", "rev"] as const) {
    if (config[k] !== undefined && typeof config[k] !== "string") return fail(`config.${k}`, "not_string");
  }
  if (config.sample_ms !== undefined && (!Number.isInteger(config.sample_ms) || (config.sample_ms as number) < 1)) {
    return fail("config.sample_ms", "bad_value");
  }
  if (!Array.isArray(config.devices)) return fail("config.devices", "missing_or_not_array");
  if (config.devices.length > 12) return fail("config.devices", "too_many_devices");

  const refs = new Set<string>();
  const echo: PinEcho[] = [];
  const used = new Map<number, string>(); // gpio -> "bus:sda,scl" or "owner:role"
  for (let i = 0; i < config.devices.length; i++) {
    const d: unknown = config.devices[i];
    const at = `devices[${i}]`;
    if (!isObj(d)) return fail(at, "not_an_object");
    if (typeof d.ref !== "string" || d.ref === "") return fail(`${at}.ref`, "missing_or_not_string");
    if (refs.has(d.ref)) return fail(`${at}.ref`, "duplicate_ref");
    refs.add(d.ref);
    if (typeof d.driver !== "string" || !(DRIVER_NAMES as readonly string[]).includes(d.driver)) return fail(`${at}.driver`, "unknown_driver");
    const driver = d.driver as DriverName;
    if (!isObj(d.pins)) return fail(`${at}.pins`, "missing_or_not_object");
    const keys = DRIVER_PIN_KEYS[driver];
    for (const k of keys) if (!(k in d.pins)) return fail(`${at}.pins.${k}`, "missing_pin");
    for (const k of Object.keys(d.pins)) if (!keys.includes(k)) return fail(`${at}.pins.${k}`, "unexpected_pin_role");
    if (d.opts !== undefined && !isObj(d.opts)) return fail(`${at}.opts`, "not_an_object");
    const opts = (d.opts ?? {}) as Record<string, unknown>;
    if (d.readings !== undefined && (!Array.isArray(d.readings) || d.readings.some((r) => typeof r !== "string"))) {
      return fail(`${at}.readings`, "not_string_array");
    }
    if (I2C_DRIVERS.includes(driver) && (typeof opts.address !== "string" || !/^0x[0-9a-fA-F]{2}$/.test(opts.address))) {
      return fail(`${at}.opts.address`, "missing_or_bad_address");
    }
    const busKey = I2C_DRIVERS.includes(driver) ? `bus:${String(d.pins.sda)},${String(d.pins.scl)}` : null;

    // Policy first, across all of this device's pins, as the contract orders it.
    const entries = Object.entries(d.pins);
    for (const [role, gpio] of entries) {
      if (typeof gpio !== "number" || !Number.isInteger(gpio) || gpio < 0) return fail(`${at}.pins.${role}`, "bad_gpio");
    }
    for (const [role, gpio] of entries as [string, number][]) {
      if (policy.classOf(gpio) === "forbidden") return fail(`${at}.pins.${role}`, "E_PIN_FORBIDDEN", gpio);
    }
    for (const [role, gpio] of entries as [string, number][]) {
      if (policy.classOf(gpio) === "input_only") {
        if (OUTPUT_ROLES[driver].includes(role)) return fail(`${at}.pins.${role}`, "E_PIN_INPUT_ONLY", gpio);
        const pull = opts.pull;
        if (driver === "digital-in" && (pull === "up" || pull === "down")) return fail(`${at}.opts.pull`, "E_NO_INTERNAL_PULL", gpio);
      }
    }
    for (const [role, gpio] of entries as [string, number][]) {
      if (policy.classOf(gpio) === "strapping") return fail(`${at}.pins.${role}`, "E_PIN_STRAPPING", gpio);
    }
    if (driver === "adc") {
      const g = (d.pins as Record<string, number>).signal!;
      if (!policy.hasAdc(g)) return fail(`${at}.pins.signal`, "E_BAD_PARAM", g);
    }
    const seen = new Set<number>();
    for (const [role, gpio] of entries as [string, number][]) {
      if (seen.has(gpio)) return fail(`${at}.pins.${role}`, "E_BAD_PARAM", gpio);
      seen.add(gpio);
      const owner = busKey ?? `${d.ref}:${role}`;
      const prev = used.get(gpio);
      if (prev !== undefined && !(busKey !== null && prev === busKey)) return fail(`${at}.pins.${role}`, "E_BAD_PARAM", gpio);
      used.set(gpio, owner);
      echo.push({ ref: d.ref, role, gpio });
    }
  }

  if (config.rules !== undefined) {
    if (!Array.isArray(config.rules) || config.rules.length > 8) return fail("config.rules", "not_array_or_too_many");
    for (let i = 0; i < config.rules.length; i++) {
      const r: unknown = config.rules[i];
      const at = `rules[${i}]`;
      if (!isObj(r) || !isObj(r.when)) return fail(`${at}.when`, "missing_or_not_object");
      const reading = r.when.reading;
      if (typeof reading !== "string" || !reading.includes(".")) return fail(`${at}.when.reading`, "bad_reading_name");
      if (!refs.has(reading.split(".")[0]!)) return fail(`${at}.when.reading`, "unknown_ref");
      if (!(RULE_OPS as readonly string[]).includes(r.when.op as string)) return fail(`${at}.when.op`, "bad_op");
      if (typeof r.when.value !== "number") return fail(`${at}.when.value`, "not_number");
      if (r.when.for_ms !== undefined && (!Number.isInteger(r.when.for_ms) || (r.when.for_ms as number) < 0)) return fail(`${at}.when.for_ms`, "bad_value");
      for (const branch of ["then", "otherwise"] as const) {
        const list = r[branch];
        if (list === undefined) {
          if (branch === "then") return fail(`${at}.then`, "missing");
          continue;
        }
        if (!Array.isArray(list)) return fail(`${at}.${branch}`, "not_array");
        for (let j = 0; j < list.length; j++) {
          const a: unknown = list[j];
          if (!isObj(a) || typeof a.target !== "string" || typeof a.action !== "string") return fail(`${at}.${branch}[${j}]`, "bad_action");
          if (!refs.has(a.target)) return fail(`${at}.${branch}[${j}].target`, "unknown_ref");
        }
      }
    }
  }
  if (config.display !== undefined && (!Array.isArray(config.display) || config.display.length > 2 || config.display.some((x) => !isObj(x)))) {
    return fail("config.display", "not_array_or_too_many");
  }
  return { ok: true, pinsEcho: echo };
}
