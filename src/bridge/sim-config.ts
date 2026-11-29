/**
 * Run-mode config validation (contract sections 8.7 and 10, Clarifications to
 * v1 C-01, C-09, C-12, C-14). This is a line-by-line port of the firmware's
 * `parseConfig` (firmware/lib/igor_core/config.cpp), so the simulator accepts
 * and refuses exactly what the board does, with the same `path` and `reason`.
 * Everything is checked before anything is stored.
 *
 * `reason` is an error code name when the pin policy refused a GPIO (B-03),
 * otherwise one of the firmware's words: `missing`, `type`, `value`, `range`,
 * `length`, `duplicate`, `unknown_role`, `unknown_driver`, `unknown_device`,
 * `unknown_reading`, `unknown_action`, `no_readings`, `address_in_use`, ...
 */
import { DRIVER_NAMES } from "./protocol";
import type { DriverName, PinEcho } from "./protocol";
import type { PinPolicy } from "./pin-policy";

export const RULE_OPS = ["lt", "le", "gt", "ge", "eq", "ne"] as const;
export type RuleOp = (typeof RULE_OPS)[number];

/** Largest stored record (C-12): the config text plus its storage wrapper, in bytes. */
export const CONFIG_STORE_MAX_BYTES = 6_000;
/** Run-mode pulse-count inputs the board can capture at once (firmware kCaptureChannels - 1). */
export const MAX_PULSE_INPUTS = 3;

export interface I2cInitStep { reg: number; value: number }
export interface I2cReadSpec { reading: string; reg: number; len: 1 | 2 | 4; signed: boolean; bigEndian: boolean; scale: number; offset: number }

export interface ParsedDevice {
  ref: string;
  driver: DriverName;
  pins: PinEcho[];
  readings: string[];
  attenTenths: number;
  samples: number;
  activeHigh: boolean;
  pull: "none" | "up" | "down";
  debounceMs: number;
  address: number;
  khz: number;
  init: I2cInitStep[];
  initDelayMs: number;
  id: { reg: number; expect: number[] } | null;
  reads: I2cReadSpec[];
}

export type ParsedCond =
  | { kind: "leaf"; dev: number; reading: string; op: RuleOp; value: number; forMs: number }
  | { kind: "all" | "any"; children: ParsedCond[] };

export interface ParsedAction { dev: number; act: "on" | "off" | "beep" | "mute" | "release" | "set_angle" | "show" | "clear" | "tare" }
export interface ParsedRule { cond: ParsedCond; then: ParsedAction[]; otherwise: ParsedAction[] }

export interface ParsedConfig {
  planHash: string;
  title: string | null;
  rev: string | null;
  sampleMs: number;
  devices: ParsedDevice[];
  rules: ParsedRule[];
}

export type ConfigCheck =
  | { ok: true; pinsEcho: PinEcho[]; parsed: ParsedConfig }
  | { ok: false; path: string; reason: string; pin?: number };

class Bad extends Error {
  constructor(readonly path: string, readonly reason: string, readonly pin?: number) {
    super(`${path}: ${reason}`);
  }
}
const bad = (path: string, reason: string, pin?: number): never => {
  throw new Bad(path, reason, pin);
};

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const isNull = (v: unknown): boolean => v === undefined || v === null;
const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const isInt = (v: unknown): v is number => isNum(v) && Number.isInteger(v);
const utf8 = (s: string): number => new TextEncoder().encode(s).length;

const isRef = (s: string): boolean => /^[A-Z]{1,3}[0-9]{1,2}$/.test(s);
const isId = (s: string): boolean => /^[a-z][a-z0-9_]*$/.test(s) && s.length <= 31;

/** Firmware `parseHex`: "0x" or "0X", 1 to 4 hex digits, at most `max`. */
export function parseHexByte(s: unknown, max: number): number | null {
  if (typeof s !== "string" || s.length < 3 || s.length > 6 || s[0] !== "0" || (s[1] !== "x" && s[1] !== "X")) return null;
  if (!/^[0-9a-fA-F]+$/.test(s.slice(2))) return null;
  const v = parseInt(s.slice(2), 16);
  return v > max ? null : v;
}

function optInt(o: Obj, p: string, k: string, lo: number, hi: number, def: number, required = false): number {
  const v = o[k];
  if (isNull(v)) return required ? bad(`${p}.${k}`, "missing") : def;
  if (!isInt(v)) return bad(`${p}.${k}`, "type");
  if (v < lo || v > hi) return bad(`${p}.${k}`, "range");
  return v;
}
function optNum(o: Obj, p: string, k: string, def: number, required = false): number {
  const v = o[k];
  if (isNull(v)) return required ? bad(`${p}.${k}`, "missing") : def;
  if (!isNum(v)) return bad(`${p}.${k}`, "type");
  return v;
}
function optEnum<T extends string>(o: Obj, p: string, k: string, opts: readonly T[], def: T): T {
  const v = o[k];
  if (isNull(v)) return def;
  if (typeof v !== "string") return bad(`${p}.${k}`, "type");
  return (opts as readonly string[]).includes(v) ? (v as T) : bad(`${p}.${k}`, "value");
}
function optAddr(o: Obj, p: string, k: string): number {
  const v = o[k];
  if (isNull(v)) return bad(`${p}.${k}`, "missing");
  const a = parseHexByte(v, 0x7f);
  return a === null || a < 0x08 || a > 0x77 ? bad(`${p}.${k}`, "value") : a;
}
function optHexByte(o: Obj, p: string, k: string): number {
  const v = o[k];
  if (isNull(v)) return bad(`${p}.${k}`, "missing");
  const a = parseHexByte(v, 0xff);
  return a === null ? bad(`${p}.${k}`, "value") : a;
}

const USE_IN = 1, USE_OUT = 2, USE_PULL = 4;
const I2C: readonly DriverName[] = ["i2c-generic", "bme280", "ssd1306"];

/** Firmware `pinPolicyError`. */
export function pinPolicyError(policy: PinPolicy, g: number, use: number, allowStrapping: boolean): string | null {
  const cls = policy.classOf(g);
  if (cls === "forbidden") return "E_PIN_FORBIDDEN";
  if (cls === "input_only") {
    if (use & USE_OUT) return "E_PIN_INPUT_ONLY";
    if (use & USE_PULL) return "E_NO_INTERNAL_PULL";
  }
  if (use & USE_PULL && !policy.hasInternalPull(g)) return "E_NO_INTERNAL_PULL";
  if (cls === "strapping" && !allowStrapping) return "E_PIN_STRAPPING";
  return null;
}

function rolesFor(d: DriverName, pull: ParsedDevice["pull"]): [string, number][] {
  const pinPull = pull === "none" ? 0 : USE_PULL;
  switch (d) {
    case "adc": return [["signal", USE_IN]];
    case "digital-in":
    case "pulse-count": return [["signal", USE_IN | pinPull]];
    case "digital-out":
    case "pwm-servo": return [["signal", USE_OUT]];
    case "pulse-echo": return [["trig", USE_OUT], ["echo", USE_IN]];
    case "hx711": return [["dout", USE_IN], ["sck", USE_OUT]];
    default: return [["sda", USE_OUT | USE_PULL], ["scl", USE_OUT | USE_PULL]];
  }
}

interface Opts {
  attenTenths: number; samples: number; activeHigh: boolean; pull: ParsedDevice["pull"]; debounceMs: number;
  hasUsPerUnit: boolean; address: number; khz: number; init: I2cInitStep[]; initDelayMs: number;
  id: ParsedDevice["id"]; reads: I2cReadSpec[];
}

function parseOpts(dv: Obj, p: string, driver: DriverName): Opts {
  const ov = dv.opts;
  if (!isNull(ov) && !isObj(ov)) bad(`${p}.opts`, "type");
  const o: Obj = isObj(ov) ? ov : {};
  const op = `${p}.opts`;
  const out: Opts = { attenTenths: 110, samples: 8, activeHigh: true, pull: "none", debounceMs: 20, hasUsPerUnit: false, address: 0, khz: 100, init: [], initDelayMs: 0, id: null, reads: [] };
  switch (driver) {
    case "adc": {
      const a = optNum(o, op, "atten_db", 11);
      const t = Math.trunc(a * 10 + 0.5); // C++ (int) truncation
      if (![0, 25, 60, 110].includes(t)) bad(`${op}.atten_db`, "value");
      out.attenTenths = t;
      out.samples = optInt(o, op, "samples", 1, 64, 8);
      return out;
    }
    case "digital-out":
      out.activeHigh = optEnum(o, op, "active", ["high", "low"], "high") === "high";
      return out;
    case "digital-in":
      out.pull = optEnum(o, op, "pull", ["none", "up", "down"], "none");
      out.activeHigh = optEnum(o, op, "active", ["high", "low"], "high") === "high";
      out.debounceMs = optInt(o, op, "debounce_ms", 0, 1000, 20);
      return out;
    case "pwm-servo": {
      // Pulse limits come from the part card (C-14); no default.
      const min = optInt(o, op, "min_us", 500, 2500, 0, true);
      const max = optInt(o, op, "max_us", 500, 2500, 0, true);
      if (max <= min) bad(`${op}.max_us`, "range");
      return out;
    }
    case "pulse-echo":
      optInt(o, op, "timeout_ms", 10, 200, 60);
      if (!isNull(o.us_per_unit)) {
        const u = optNum(o, op, "us_per_unit", 0, true);
        if (!(u > 0)) bad(`${op}.us_per_unit`, "range");
        out.hasUsPerUnit = true;
      }
      optInt(o, op, "trig_us", 5, 1000, 10);
      return out;
    case "pulse-count":
      out.pull = optEnum(o, op, "pull", ["none", "up", "down"], "none");
      optEnum(o, op, "edge", ["rising", "falling", "both"], "falling");
      optInt(o, op, "glitch_us", 0, 10000, 100);
      return out;
    case "hx711": {
      const g = optInt(o, op, "gain", 32, 128, 128);
      if (g !== 32 && g !== 64 && g !== 128) bad(`${op}.gain`, "value");
      return out;
    }
    default: {
      out.address = optAddr(o, op, "address");
      out.khz = optInt(o, op, "khz", 10, 400, 100);
      if (driver === "ssd1306") {
        const w = optInt(o, op, "width", 64, 128, 128);
        if (w !== 64 && w !== 128) bad(`${op}.width`, "value");
        const h = optInt(o, op, "height", 32, 64, 64);
        if (h !== 32 && h !== 64) bad(`${op}.height`, "value");
      }
      if (driver !== "i2c-generic") return out;
      // C-01: declarative register steps. No general write exists.
      const iv = o.init;
      if (!isNull(iv)) {
        if (!Array.isArray(iv)) bad(`${op}.init`, "type");
        const ia = iv as unknown[];
        if (ia.length > 4) bad(`${op}.init`, "range");
        ia.forEach((s, i) => {
          const sp = `${op}.init[${i}]`;
          if (!isObj(s)) bad(sp, "type");
          out.init.push({ reg: optHexByte(s as Obj, sp, "reg"), value: optHexByte(s as Obj, sp, "value") });
        });
      }
      out.initDelayMs = optInt(o, op, "init_delay_ms", 0, 500, 0);
      const idv = o.id;
      if (!isNull(idv)) {
        if (!isObj(idv)) bad(`${op}.id`, "type");
        const io = idv as Obj;
        const reg = optHexByte(io, `${op}.id`, "reg");
        const ev = io.expect;
        if (isNull(ev)) bad(`${op}.id.expect`, "missing");
        if (!Array.isArray(ev)) bad(`${op}.id.expect`, "type");
        const ea = ev as unknown[];
        if (ea.length < 1 || ea.length > 4) bad(`${op}.id.expect`, "range");
        const expect = ea.map((e, k) => parseHexByte(e, 0xff) ?? bad(`${op}.id.expect[${k}]`, "value"));
        out.id = { reg, expect };
      }
      const rv = o.reads;
      if (!isNull(rv)) {
        if (!Array.isArray(rv)) bad(`${op}.reads`, "type");
        const ra = rv as unknown[];
        if (ra.length > 8) bad(`${op}.reads`, "range");
        ra.forEach((s, i) => {
          const sp = `${op}.reads[${i}]`;
          if (!isObj(s)) bad(sp, "type");
          const so = s as Obj;
          if (typeof so.reading !== "string" || !isId(so.reading)) bad(`${sp}.reading`, "value");
          const reading = so.reading as string;
          if (out.reads.some((r) => r.reading === reading)) bad(`${sp}.reading`, "duplicate");
          const reg = optHexByte(so, sp, "reg");
          const len = optInt(so, sp, "len", 1, 4, 2);
          if (len === 3) bad(`${sp}.len`, "value");
          if (!isNull(so.signed) && typeof so.signed !== "boolean") bad(`${sp}.signed`, "type");
          if (!isNull(so.big_endian) && typeof so.big_endian !== "boolean") bad(`${sp}.big_endian`, "type");
          const scale = optNum(so, sp, "scale", 1);
          const offset = optNum(so, sp, "offset", 0);
          out.reads.push({ reading, reg, len: len as 1 | 2 | 4, signed: so.signed !== false, bigEndian: so.big_endian !== false, scale, offset });
        });
      }
      return out;
    }
  }
}

function checkReading(p: string, driver: DriverName, opts: Opts, id: string): void {
  switch (driver) {
    case "digital-out":
    case "pwm-servo":
    case "ssd1306":
      bad(p, "no_readings");
      return;
    case "bme280":
      if (!["temperature_c", "humidity_pct", "pressure_hpa"].includes(id)) bad(p, "unknown_reading");
      return;
    case "pulse-echo":
      if (!id.endsWith("_us") && !opts.hasUsPerUnit) bad(p, "needs_opts.us_per_unit");
      return;
    case "i2c-generic":
      if (!opts.reads.some((r) => r.reading === id)) bad(p, "unknown_reading");
      return;
    default:
      return;
  }
}

function parse(cfg: unknown, policy: PinPolicy): ParsedConfig {
  if (!isObj(cfg)) return bad("", "type");
  const h = cfg.plan_hash;
  if (typeof h !== "string") bad("plan_hash", isNull(h) ? "missing" : "type");
  const planHash = h as string;
  if (planHash.length === 0 || utf8(planHash) > 80) bad("plan_hash", "length");
  let title: string | null = null;
  let rev: string | null = null;
  if (!isNull(cfg.title)) {
    if (typeof cfg.title !== "string") bad("title", "type");
    title = cfg.title as string;
    if (utf8(title) > 64) bad("title", "length");
  }
  if (!isNull(cfg.rev)) {
    if (typeof cfg.rev !== "string") bad("rev", "type");
    rev = cfg.rev as string;
    if (utf8(rev) > 8) bad("rev", "length");
  }
  let sampleMs = 1000;
  try {
    sampleMs = optInt(cfg, "", "sample_ms", 50, 600000, 1000);
  } catch (e) {
    if (e instanceof Bad) bad("sample_ms", e.reason);
    throw e;
  }
  const dv = cfg.devices;
  if (isNull(dv)) bad("devices", "missing");
  if (!Array.isArray(dv)) bad("devices", "type");
  const da = dv as unknown[];
  if (da.length < 1 || da.length > 12) bad("devices", "range");

  const devices: ParsedDevice[] = [];
  const owner = new Map<number, { dev: number; role: string }>();
  da.forEach((v, di) => {
    const p = `devices[${di}]`;
    if (!isObj(v)) bad(p, "type");
    const o = v as Obj;
    if (typeof o.ref !== "string") bad(`${p}.ref`, isNull(o.ref) ? "missing" : "type");
    const ref = o.ref as string;
    if (!isRef(ref)) bad(`${p}.ref`, "value");
    if (devices.some((d) => d.ref === ref)) bad(`${p}.ref`, "duplicate");
    if (typeof o.driver !== "string") bad(`${p}.driver`, isNull(o.driver) ? "missing" : "type");
    if (!(DRIVER_NAMES as readonly string[]).includes(o.driver as string)) bad(`${p}.driver`, "unknown_driver");
    const driver = o.driver as DriverName;
    const opts = parseOpts(o, p, driver);
    const pv = o.pins;
    if (isNull(pv)) bad(`${p}.pins`, "missing");
    if (!isObj(pv)) bad(`${p}.pins`, "type");
    const roles = rolesFor(driver, opts.pull);
    const pins: PinEcho[] = [];
    for (const [role, g] of Object.entries(pv as Obj)) {
      const pp = `${p}.pins.${role}`;
      const def = roles.find(([r]) => r === role);
      if (def === undefined) bad(pp, "unknown_role");
      if (!isInt(g)) bad(pp, "type");
      const gl = g as number;
      if (gl < 0) bad(pp, "E_BAD_PARAM");
      const gi = gl > 255 ? 255 : gl;
      // Strapping pins are refused here with no override (contract 8.7).
      const code = pinPolicyError(policy, gi, def![1], false);
      if (code !== null) bad(pp, code, gi);
      if (driver === "adc" && !policy.hasAdc(gi)) bad(pp, "E_BAD_PARAM", gi);
      if (pins.some((e) => e.gpio === gi)) bad(pp, "E_BAD_PARAM", gi);
      pins.push({ ref, role, gpio: gi });
    }
    for (const [role] of roles) if (!pins.some((e) => e.role === role)) bad(`${p}.pins.${role}`, "missing");
    const pin = (role: string): number => pins.find((e) => e.role === role)?.gpio ?? -1;
    // Pins shared between devices: only I2C devices on the same bus.
    for (const e of pins) {
      const ow = owner.get(e.gpio);
      if (ow === undefined) continue;
      const other = devices[ow.dev]!;
      const otherPin = (role: string): number => other.pins.find((x) => x.role === role)?.gpio ?? -1;
      const sameBus = I2C.includes(driver) && I2C.includes(other.driver) && ow.role === e.role && otherPin("sda") === pin("sda") && otherPin("scl") === pin("scl");
      if (!sameBus) bad(`${p}.pins.${e.role}`, "E_BAD_PARAM", e.gpio);
      if (other.address === opts.address) bad(`${p}.opts.address`, "address_in_use");
    }
    const readings: string[] = [];
    const rv = o.readings;
    if (!isNull(rv)) {
      if (!Array.isArray(rv)) bad(`${p}.readings`, "type");
      const ra = rv as unknown[];
      if (ra.length > 8) bad(`${p}.readings`, "range");
      ra.forEach((r, ri) => {
        const rp = `${p}.readings[${ri}]`;
        if (typeof r !== "string" || !isId(r)) bad(rp, "value");
        if (readings.includes(r as string)) bad(rp, "duplicate");
        checkReading(rp, driver, opts, r as string);
        readings.push(r as string);
      });
    }
    for (const e of pins) owner.set(e.gpio, { dev: di, role: e.role });
    devices.push({ ref, driver, pins, readings, attenTenths: opts.attenTenths, samples: opts.samples, activeHigh: opts.activeHigh, pull: opts.pull, debounceMs: opts.debounceMs, address: opts.address, khz: opts.khz, init: opts.init, initDelayMs: opts.initDelayMs, id: opts.id, reads: opts.reads });
  });

  if (devices.filter((d) => d.driver === "pulse-count").length > MAX_PULSE_INPUTS) bad("devices", "too_many_pulse_inputs");

  const findDevice = (ref: string): number => devices.findIndex((d) => d.ref === ref);
  const readingRef = (p: string, s: string): number => {
    const dot = s.indexOf(".");
    if (dot < 0) return bad(p, "value");
    const i = findDevice(s.slice(0, dot));
    if (i < 0) return bad(p, "unknown_device");
    return devices[i]!.readings.includes(s.slice(dot + 1)) ? i : bad(p, "unknown_reading");
  };
  let conds = 0;
  const cond = (v: unknown, p: string, depth: number): ParsedCond => {
    if (depth > 3) bad(p, "too_deep");
    if (!isObj(v)) bad(p, "type");
    if (conds >= 48) bad(p, "too_many_conditions");
    const o = v as Obj;
    let out: ParsedCond;
    if (!isNull(o.all) || !isNull(o.any)) {
      const k = !isNull(o.all) ? "all" : "any";
      if (!Array.isArray(o[k])) bad(`${p}.${k}`, "type");
      const a = o[k] as unknown[];
      if (a.length < 2 || a.length > 4) bad(`${p}.${k}`, "range");
      out = { kind: k, children: a.map((e, i) => cond(e, `${p}.${k}[${i}]`, depth + 1)) };
    } else {
      if (typeof o.reading !== "string") bad(`${p}.reading`, isNull(o.reading) ? "missing" : "type");
      const dev = readingRef(`${p}.reading`, o.reading as string);
      if (isNull(o.op)) bad(`${p}.op`, "missing");
      const op = optEnum(o, p, "op", RULE_OPS, "lt");
      const value = optNum(o, p, "value", 0, true);
      const forMs = optInt(o, p, "for_ms", 0, 600000, 0);
      out = { kind: "leaf", dev, reading: o.reading as string, op, value, forMs };
    }
    conds++;
    return out;
  };
  const action = (v: unknown, p: string): ParsedAction => {
    if (!isObj(v)) bad(p, "type");
    const o = v as Obj;
    if (typeof o.target !== "string") bad(`${p}.target`, isNull(o.target) ? "missing" : "type");
    const dev = findDevice(o.target as string);
    if (dev < 0) bad(`${p}.target`, "unknown_device");
    if (typeof o.action !== "string") bad(`${p}.action`, isNull(o.action) ? "missing" : "type");
    const act = o.action as string;
    const pv = o.params;
    if (!isNull(pv) && !isObj(pv)) bad(`${p}.params`, "type");
    const prm: Obj = isObj(pv) ? pv : {};
    const pp = `${p}.params`;
    const d = devices[dev]!.driver;
    if (d === "digital-out") {
      if (act === "on" || act === "off") return { dev, act };
      if (act === "beep" || act === "blink") {
        optInt(prm, pp, "on_ms", 1, 60000, 0, true);
        optInt(prm, pp, "off_ms", 1, 60000, 0, true);
        optInt(prm, pp, "count", 0, 1000, 0);
        return { dev, act: "beep" };
      }
      if (act === "mute") {
        optInt(prm, pp, "for_s", 1, 86400, 0, true);
        return { dev, act: "mute" };
      }
      return bad(`${p}.action`, "unknown_action");
    }
    if (d === "pwm-servo") {
      if (act === "release") return { dev, act };
      if (act === "set_angle") {
        const deg = optNum(prm, pp, "deg", 0, true);
        if (deg < 0 || deg > 180) bad(`${pp}.deg`, "range");
        return { dev, act };
      }
      return bad(`${p}.action`, "unknown_action");
    }
    if (d === "ssd1306" && (act === "show" || act === "clear")) return { dev, act };
    if (d === "hx711" && act === "tare") return { dev, act };
    return bad(`${p}.action`, "unknown_action");
  };

  const rules: ParsedRule[] = [];
  const rv = cfg.rules;
  if (!isNull(rv)) {
    if (!Array.isArray(rv)) bad("rules", "type");
    const ra = rv as unknown[];
    if (ra.length > 8) bad("rules", "range");
    ra.forEach((v, i) => {
      const p = `rules[${i}]`;
      if (!isObj(v)) bad(p, "type");
      const o = v as Obj;
      if (isNull(o.when)) bad(`${p}.when`, "missing");
      const rule: ParsedRule = { cond: cond(o.when, `${p}.when`, 1), then: [], otherwise: [] };
      for (const [li, list] of (["then", "otherwise"] as const).entries()) {
        const lv = o[list];
        if (isNull(lv)) {
          if (li === 0) bad(`${p}.then`, "missing");
          continue;
        }
        if (!Array.isArray(lv)) bad(`${p}.${list}`, "type");
        const la = lv as unknown[];
        if ((li === 0 && la.length < 1) || la.length > 4) bad(`${p}.${list}`, "range");
        la.forEach((av, k) => rule[list].push(action(av, `${p}.${list}[${k}]`)));
      }
      rules.push(rule);
    });
  }

  const pv = cfg.display;
  if (!isNull(pv)) {
    if (!Array.isArray(pv)) bad("display", "type");
    const pa = pv as unknown[];
    if (pa.length > 2) bad("display", "range");
    pa.forEach((v, i) => {
      const p = `display[${i}]`;
      if (!isObj(v)) bad(p, "type");
      const o = v as Obj;
      if (typeof o.target !== "string") bad(`${p}.target`, "missing");
      const dev = findDevice(o.target as string);
      if (dev < 0) bad(`${p}.target`, "unknown_device");
      if (devices[dev]!.driver !== "ssd1306") bad(`${p}.target`, "not_a_display");
      if (!Array.isArray(o.lines)) bad(`${p}.lines`, isNull(o.lines) ? "missing" : "type");
      const la = o.lines as unknown[];
      if (la.length < 1 || la.length > 4) bad(`${p}.lines`, "range");
      la.forEach((l, k) => {
        const lp = `${p}.lines[${k}]`;
        if (typeof l !== "string") bad(lp, "type");
        const s = l as string;
        if (utf8(s) > 48) bad(lp, "length");
        let at = 0;
        while ((at = s.indexOf("{", at)) >= 0) {
          const j = s.indexOf("}", at);
          if (j < 0) bad(lp, "placeholder");
          let ph = s.slice(at + 1, j);
          const colon = ph.indexOf(":");
          if (colon >= 0) {
            const dec = ph.slice(colon + 1);
            if (dec.length !== 1 || dec < "0" || dec > "3") bad(lp, "placeholder");
            ph = ph.slice(0, colon);
          }
          readingRef(lp, ph);
          at = j + 1;
        }
      });
    });
  }
  return { planHash, title, rev, sampleMs, devices, rules };
}

/** Validate a run-mode config exactly as the firmware's `config_set` does. */
export function checkConfig(config: unknown, policy: PinPolicy): ConfigCheck {
  try {
    const parsed = parse(config, policy);
    return { ok: true, pinsEcho: parsed.devices.flatMap((d) => d.pins), parsed };
  } catch (e) {
    if (e instanceof Bad) return { ok: false, path: e.path, reason: e.reason, ...(e.pin !== undefined ? { pin: e.pin } : {}) };
    throw e;
  }
}

/** The bytes the board stores for a config (C-12): the record wrapper around the config text. */
export function storedRecordBytes(configText: string, autostart: boolean): number {
  return utf8(`{"autostart":${autostart ? "true" : "false"},"cal":{},"config":${configText}}`);
}
