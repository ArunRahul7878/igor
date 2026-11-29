/**
 * IGOR firmware serial protocol v1: types and the data tables the codec, the
 * client and the simulator all read. Source of truth:
 * docs/contracts/firmware-serial-protocol.md. No DOM or Node APIs here.
 *
 * The command tables (parameter ranges, defaults, result shapes, maximum
 * durations) are data, so one table drives encoding, validation, timeouts and
 * the arbitraries of the property tests. The TypeScript interfaces below are
 * written by hand and are cross-checked by the tests: the simulator returns
 * `ResultOf<C>` values and the client validates every one against the table.
 */

export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
export type JsonObject = { [key: string]: Json };

export const PROTO_MAJOR = 1;
/** 1: Clarifications to v1 (contract, 2026-11-29): i2c-generic init/id/reads, config_get summary, E_DEVICE_ID. */
export const PROTO_MINOR = 1;
export const BAUD_RATE = 115200;
/** Longest line the host may send (contract section 2). */
export const MAX_HOST_LINE_BYTES = 12_000;
/** Longest line the board promises to send (contract section 2). */
export const MAX_BOARD_LINE_BYTES = 4_096;
/**
 * Longest board line the host accepts: the contract's 4 096. `config_get`
 * returns a summary, not the body (Clarifications to v1, C-02), so no board
 * line is longer.
 */
export const MAX_BOARD_LINE_ACCEPTED_BYTES = MAX_BOARD_LINE_BYTES;
/** Contract section 3 and 5. */
/** Run-mode config limits (contract section 10): devices, rules and displays per config. */
export const MAX_RUN_DEVICES = 12;
export const MAX_RUN_RULES = 8;
export const MAX_RUN_DISPLAYS = 2;
export const BOOT_WAIT_MS = 3_000;
export const HELLO_WAIT_MS = 1_000;
export const TIMEOUT_MARGIN_MS = 1_000;
export const CANCEL_GRACE_MS = 1_000;
export const HOST_SILENCE_RELEASE_MS = 10_000;

// ---------------------------------------------------------------------------
// Names

export const COMMAND_NAMES = [
  "hello",
  "ping",
  "cancel",
  "release_all",
  "mode_set",
  "gpio_read",
  "gpio_write",
  "gpio_pulse",
  "line_probe",
  "short_scan",
  "adc_read",
  "wait_edge",
  "i2c_scan",
  "i2c_id",
  "i2c_read",
  "oled_pattern",
  "hx711_read",
  "pulse_echo",
  "count_pulses",
  "servo_write",
  "servo_sweep",
  "config_set",
  "config_get",
  "config_clear",
  "read_now",
  "cal_set",
] as const;
export type CommandName = (typeof COMMAND_NAMES)[number];

export function isCommandName(name: string): name is CommandName {
  return (COMMAND_NAMES as readonly string[]).includes(name);
}

export const ERROR_CODES = [
  "E_BAD_JSON",
  "E_UNKNOWN_CMD",
  "E_BAD_PARAM",
  "E_BUSY",
  "E_CANCELLED",
  "E_WRONG_MODE",
  "E_PIN_FORBIDDEN",
  "E_PIN_INPUT_ONLY",
  "E_NO_INTERNAL_PULL",
  "E_PIN_STRAPPING",
  "E_NO_CONFIG",
  "E_CONFIG_INVALID",
  "E_STORAGE",
  "E_DEVICE_SILENT",
  "E_DEVICE_ID",
  "E_INTERNAL",
] as const;
export type ErrorCode = (typeof ERROR_CODES)[number];
export function isKnownErrorCode(code: string): code is ErrorCode {
  return (ERROR_CODES as readonly string[]).includes(code);
}

export const RESET_REASONS = ["poweron", "external", "software", "brownout", "watchdog", "panic", "other"] as const;
export type ResetReason = (typeof RESET_REASONS)[number];

export const EVENT_NAMES = ["boot", "pulses", "released", "reading", "rule", "fault", "log"] as const;
export type KnownEventName = (typeof EVENT_NAMES)[number];

export const DRIVER_NAMES = [
  "adc",
  "digital-in",
  "digital-out",
  "pwm-servo",
  "pulse-echo",
  "pulse-count",
  "hx711",
  "i2c-generic",
  "bme280",
  "ssd1306",
] as const;
export type DriverName = (typeof DRIVER_NAMES)[number];

/** Pin keys each run-mode driver takes (contract section 10). */
export const DRIVER_PIN_KEYS: Record<DriverName, readonly string[]> = {
  adc: ["signal"],
  "digital-in": ["signal"],
  "digital-out": ["signal"],
  "pwm-servo": ["signal"],
  "pulse-count": ["signal"],
  "pulse-echo": ["trig", "echo"],
  hx711: ["dout", "sck"],
  "i2c-generic": ["sda", "scl"],
  bme280: ["sda", "scl"],
  ssd1306: ["sda", "scl"],
};

// ---------------------------------------------------------------------------
// Field specification DSL (used for parameters, results and events)

export type FieldType =
  | { t: "int"; min?: number; max?: number }
  | { t: "num"; min?: number; max?: number }
  | { t: "bool" }
  | { t: "str" }
  | { t: "enum"; values: readonly (string | number)[] }
  /** A byte or 7-bit address as the contract writes it: `"0x76"`. */
  | { t: "hex" }
  | { t: "array"; of: FieldType; min?: number; max?: number }
  /** An object. `fields` are the known keys; `values` types every value of a free-keyed map. */
  | { t: "object"; fields?: Record<string, FieldSpec>; values?: FieldType }
  | { t: "nullable"; of: FieldType }
  | { t: "json" };

export type FieldSpec = FieldType & {
  /** Must be present. */
  required?: boolean;
  /** Must be present when the named sibling field has this value. */
  requiredIf?: { field: string; equals: string | number | boolean };
};

export type Spec = Record<string, FieldSpec>;

const int = (min?: number, max?: number): FieldType => ({ t: "int", ...(min !== undefined ? { min } : {}), ...(max !== undefined ? { max } : {}) });
const num = (min?: number, max?: number): FieldType => ({ t: "num", ...(min !== undefined ? { min } : {}), ...(max !== undefined ? { max } : {}) });
const bool: FieldType = { t: "bool" };
const str: FieldType = { t: "str" };
const hex: FieldType = { t: "hex" };
const en = (...values: (string | number)[]): FieldType => ({ t: "enum", values });
const arr = (of: FieldType, min?: number, max?: number): FieldType => ({ t: "array", of, ...(min !== undefined ? { min } : {}), ...(max !== undefined ? { max } : {}) });
const nullable = (of: FieldType): FieldType => ({ t: "nullable", of });
const req = (f: FieldType): FieldSpec => ({ ...f, required: true });
const opt = (f: FieldType): FieldSpec => ({ ...f });
const level: FieldType = en(0, 1);

/** A GPIO number on the wire. Range is policy, not shape (a GPIO off the headers is `E_PIN_FORBIDDEN`). */
const PIN: FieldType = int(0);
const PULL: FieldType = en("none", "up", "down");
const ALLOW_STRAPPING: FieldSpec = opt(bool);

export const I2C_BUSES = ["ok", "sda_low", "scl_low", "no_pullups"] as const;
export type I2cBus = (typeof I2C_BUSES)[number];

// ---------------------------------------------------------------------------
// Parameters

export const PARAM_SPECS: Record<CommandName, Spec> = {
  hello: {},
  ping: {},
  cancel: {},
  release_all: {},
  mode_set: { mode: req(en("test", "run")) },
  gpio_read: { pin: req(PIN), pull: opt(PULL), allow_strapping: ALLOW_STRAPPING },
  gpio_write: { pin: req(PIN), level: req(level), hold_ms: opt(int(1, 5000)), allow_strapping: ALLOW_STRAPPING },
  gpio_pulse: {
    pin: req(PIN),
    active: opt(en("high", "low")),
    on_ms: opt(int(1, 2000)),
    off_ms: opt(int(1, 2000)),
    count: opt(int(1, 20)),
    allow_strapping: ALLOW_STRAPPING,
  },
  line_probe: { pin: req(PIN), allow_strapping: ALLOW_STRAPPING },
  short_scan: { pins: req(arr(PIN, 2, 16)), allow_strapping: ALLOW_STRAPPING },
  adc_read: { pin: req(PIN), samples: opt(int(1, 256)), atten_db: opt(en(0, 2.5, 6, 11)), allow_strapping: ALLOW_STRAPPING },
  wait_edge: {
    pin: req(PIN),
    pull: req(PULL),
    edge: req(en("rising", "falling", "both")),
    timeout_ms: opt(int(100, 30000)),
    glitch_us: opt(int(0, 10000)),
    allow_strapping: ALLOW_STRAPPING,
  },
  i2c_scan: { sda: req(PIN), scl: req(PIN), khz: opt(int(10, 400)), allow_strapping: ALLOW_STRAPPING },
  i2c_id: {
    sda: req(PIN),
    scl: req(PIN),
    addresses: req(arr(hex, 1, 16)),
    reg: req(hex),
    len: opt(int(1, 4)),
    khz: opt(int(10, 400)),
    allow_strapping: ALLOW_STRAPPING,
  },
  i2c_read: { sda: req(PIN), scl: req(PIN), address: req(hex), reg: req(hex), len: req(int(1, 32)), allow_strapping: ALLOW_STRAPPING },
  oled_pattern: {
    sda: req(PIN),
    scl: req(PIN),
    addresses: req(arr(hex, 1, 16)),
    width: opt(int(1, 256)),
    height: opt(int(1, 256)),
    pattern: opt(en("border-and-text", "checker", "blank")),
    hold_ms: opt(int(0, 60000)),
    allow_strapping: ALLOW_STRAPPING,
  },
  hx711_read: {
    dout: req(PIN),
    sck: req(PIN),
    samples: opt(int(1, 80)),
    gain: opt(en(128, 64, 32)),
    ready_timeout_ms: opt(int(100, 3000)),
    allow_strapping: ALLOW_STRAPPING,
  },
  pulse_echo: {
    trig: req(PIN),
    echo: req(PIN),
    trig_us: opt(int(5, 1000)),
    timeout_ms: opt(int(10, 200)),
    repeats: opt(int(1, 20)),
    gap_ms: opt(int(20, 500)),
    allow_strapping: ALLOW_STRAPPING,
  },
  count_pulses: {
    pin: req(PIN),
    pull: req(PULL),
    edge: opt(en("rising", "falling", "both")),
    window_ms: opt(int(10, 10000)),
    glitch_us: opt(int(0, 10000)),
    // Contract: 0, or 100..1000. The gap 1..99 is a bad parameter.
    progress_ms: opt({ t: "int", min: 0, max: 1000 }),
    stop_after: opt(int(0, 1_000_000)),
    allow_strapping: ALLOW_STRAPPING,
  },
  servo_write: { pin: req(PIN), us: req(int(500, 2500)), hold_ms: opt(int(100, 5000)), allow_strapping: ALLOW_STRAPPING },
  servo_sweep: {
    pin: req(PIN),
    from_us: req(int(500, 2500)),
    to_us: req(int(500, 2500)),
    step_us: opt(int(5, 200)),
    step_ms: opt(int(5, 200)),
    end_us: opt(int(500, 2500)),
    allow_strapping: ALLOW_STRAPPING,
  },
  config_set: { config: req({ t: "object" }), autostart: opt(bool) },
  config_get: {},
  config_clear: {},
  read_now: { refs: opt(arr(str)) },
  cal_set: {
    ref: req(str),
    kind: req(en("two-point", "tare-and-scale")),
    raw_lo: { ...num(), requiredIf: { field: "kind", equals: "two-point" } },
    raw_hi: { ...num(), requiredIf: { field: "kind", equals: "two-point" } },
    out_lo: { ...num(), requiredIf: { field: "kind", equals: "two-point" } },
    out_hi: { ...num(), requiredIf: { field: "kind", equals: "two-point" } },
    offset: { ...num(), requiredIf: { field: "kind", equals: "tare-and-scale" } },
    scale: { ...num(), requiredIf: { field: "kind", equals: "tare-and-scale" } },
  },
};

/** Contract defaults, used by the simulator and by `commandMaxMs`. */
export const PARAM_DEFAULTS = {
  gpio_read: { pull: "none" },
  gpio_write: { hold_ms: 1000 },
  gpio_pulse: { active: "high", on_ms: 200, off_ms: 200, count: 3 },
  adc_read: { samples: 32, atten_db: 11 },
  wait_edge: { timeout_ms: 10000, glitch_us: 2000 },
  i2c_scan: { khz: 100 },
  i2c_id: { len: 1, khz: 100 },
  oled_pattern: { width: 128, height: 64, pattern: "border-and-text", hold_ms: 0 },
  hx711_read: { samples: 10, gain: 128, ready_timeout_ms: 1000 },
  pulse_echo: { trig_us: 10, timeout_ms: 60, repeats: 5, gap_ms: 60 },
  count_pulses: { edge: "falling", window_ms: 2000, glitch_us: 100, progress_ms: 0, stop_after: 0 },
  servo_write: { hold_ms: 1000 },
  servo_sweep: { step_us: 20, step_ms: 20, end_us: 1500 },
  config_set: { autostart: true },
} as const;

// ---------------------------------------------------------------------------
// Results

const pinsEchoEntry: FieldType = { t: "object", fields: { ref: req(str), role: req(str), gpio: req(int(0)) } };
const hexArrayOrNull = nullable(arr(hex));

export const RESULT_SPECS: Record<CommandName, Spec> = {
  hello: {
    fw: req(str),
    fw_version: req(str),
    proto: req(int(0)),
    proto_minor: req(int(0)),
    board: req(str),
    chip: req(str),
    mac: req(str),
    mode: req(en("test", "run")),
    reset_reason: req(en(...RESET_REASONS)),
    uptime_ms: req(int(0)),
    caps: req(arr(str)),
    config: req(nullable({ t: "object", fields: { plan_hash: req(str), rev: opt(nullable(str)), title: opt(nullable(str)) } })),
  },
  ping: { uptime_ms: req(int(0)) },
  cancel: { cancelled: req(bool) },
  release_all: { released: req(int(0)), mode: opt(en("test")) },
  mode_set: { mode: req(en("test", "run")) },
  gpio_read: { level: req(level) },
  gpio_write: { level: req(level) },
  gpio_pulse: { count: req(int(0)) },
  line_probe: {
    with_pullup: req(level),
    with_pulldown: req(level),
    state: req(en("floating", "pulled_or_driven_high", "pulled_or_driven_low")),
  },
  short_scan: {
    shorts: req(arr(arr(int(0), 2, 2))),
    stuck_low: req(arr(int(0))),
    stuck_high: req(arr(int(0))),
  },
  adc_read: { mv: req(num()), mv_min: req(num()), mv_max: req(num()), raw: req(num()), clipped: req(bool) },
  wait_edge: { idle_level: req(level), edge_seen: req(bool), t_ms: req(nullable(num(0))), edge_count: req(int(0)) },
  i2c_scan: { found: req(arr(hex)), bus: req(en(...I2C_BUSES)) },
  i2c_id: { bus: req(en(...I2C_BUSES)), found: req(arr(hex)), address: req(nullable(hex)), data: req(hexArrayOrNull) },
  i2c_read: { data: req(hexArrayOrNull), bus: opt(en(...I2C_BUSES)) },
  oled_pattern: { bus: req(en(...I2C_BUSES)), found: req(arr(hex)), address: req(nullable(hex)), drawn: opt(bool) },
  hx711_read: {
    ready: req(bool),
    ready_ms: req(nullable(num(0))),
    samples: req(arr(int(-8388608, 8388607))),
    mean: req(num()),
    noise_pp: req(num(0)),
    saturated: req(bool),
    stuck: req(bool),
    samples_per_s: req(num(0)),
  },
  pulse_echo: { echoes_us: req(arr(nullable(num(0)))), valid: req(int(0)), echo_idle_level: req(level) },
  count_pulses: {
    count: req(int(0)),
    elapsed_ms: req(num(0)),
    hz: req(num(0)),
    period_us: req(nullable({ t: "object", fields: { min: req(num(0)), avg: req(num(0)), max: req(num(0)) } })),
    first_edge_ms: req(nullable(num(0))),
    level_start: req(level),
    level_end: req(level),
    rejected: req(int(0)),
    stuck: req(nullable(en("high", "low"))),
    overflow: req(bool),
  },
  servo_write: { us: req(int(500, 2500)) },
  servo_sweep: { steps: req(int(0)), done: req(bool) },
  config_set: { stored: req(bool), bytes: req(int(0)), plan_hash: req(str), pins_echo: req(arr(pinsEchoEntry)) },
  config_get: {
    config: req(nullable({ t: "object", fields: { plan_hash: req(str), rev: opt(nullable(str)), title: opt(nullable(str)), sample_ms: opt(int(0)), bytes: opt(int(0)) } })),
    autostart: req(bool),
    pins_echo: req(arr(pinsEchoEntry)),
  },
  config_clear: { cleared: req(bool) },
  read_now: { values: req({ t: "object", values: nullable(num()) }) },
  cal_set: { stored: req(bool) },
};

export const EVENT_SPECS: Record<KnownEventName, Spec> = {
  boot: {
    fw: req(str),
    fw_version: req(str),
    proto: req(int(0)),
    proto_minor: req(int(0)),
    board: req(str),
    mode: req(en("test", "run")),
    reset_reason: req(en(...RESET_REASONS)),
  },
  pulses: { id: opt(int(1)), count: req(int(0)), t_ms: req(num(0)), level: req(level) },
  released: { reason: req(str) },
  reading: { t_ms: req(num(0)), values: req({ t: "object", values: nullable(num()) }) },
  rule: { t_ms: req(num(0)), index: req(int(0)), state: req(bool) },
  fault: { t_ms: req(num(0)), ref: req(str), code: req(str) },
  log: {},
};

// ---------------------------------------------------------------------------
// Types (hand written; see the header comment)

export type Level = 0 | 1;
export type Pull = "none" | "up" | "down";
export type Mode = "test" | "run";
type Strap = { allow_strapping?: boolean };
type NoParams = Record<string, never>;

export interface ParamsMap {
  hello: NoParams;
  ping: NoParams;
  cancel: NoParams;
  release_all: NoParams;
  mode_set: { mode: Mode };
  gpio_read: { pin: number; pull?: Pull } & Strap;
  gpio_write: { pin: number; level: Level; hold_ms?: number } & Strap;
  gpio_pulse: { pin: number; active?: "high" | "low"; on_ms?: number; off_ms?: number; count?: number } & Strap;
  line_probe: { pin: number } & Strap;
  short_scan: { pins: number[] } & Strap;
  adc_read: { pin: number; samples?: number; atten_db?: 0 | 2.5 | 6 | 11 } & Strap;
  wait_edge: { pin: number; pull: Pull; edge: "rising" | "falling" | "both"; timeout_ms?: number; glitch_us?: number } & Strap;
  i2c_scan: { sda: number; scl: number; khz?: number } & Strap;
  i2c_id: { sda: number; scl: number; addresses: string[]; reg: string; len?: number; khz?: number } & Strap;
  i2c_read: { sda: number; scl: number; address: string; reg: string; len: number } & Strap;
  oled_pattern: {
    sda: number;
    scl: number;
    addresses: string[];
    width?: number;
    height?: number;
    pattern?: "border-and-text" | "checker" | "blank";
    hold_ms?: number;
  } & Strap;
  hx711_read: { dout: number; sck: number; samples?: number; gain?: 128 | 64 | 32; ready_timeout_ms?: number } & Strap;
  pulse_echo: { trig: number; echo: number; trig_us?: number; timeout_ms?: number; repeats?: number; gap_ms?: number } & Strap;
  count_pulses: {
    pin: number;
    pull: Pull;
    edge?: "rising" | "falling" | "both";
    window_ms?: number;
    glitch_us?: number;
    progress_ms?: number;
    stop_after?: number;
  } & Strap;
  servo_write: { pin: number; us: number; hold_ms?: number } & Strap;
  servo_sweep: { pin: number; from_us: number; to_us: number; step_us?: number; step_ms?: number; end_us?: number } & Strap;
  config_set: { config: RunConfig | JsonObject; autostart?: boolean };
  config_get: NoParams;
  config_clear: NoParams;
  read_now: { refs?: string[] };
  cal_set:
    | { ref: string; kind: "two-point"; raw_lo: number; raw_hi: number; out_lo: number; out_hi: number }
    | { ref: string; kind: "tare-and-scale"; offset: number; scale: number };
}

export interface PinEcho {
  ref: string;
  role: string;
  gpio: number;
}

export interface HelloResult {
  fw: string;
  fw_version: string;
  proto: number;
  proto_minor: number;
  board: string;
  chip: string;
  mac: string;
  mode: Mode;
  reset_reason: ResetReason;
  uptime_ms: number;
  caps: string[];
  config: { plan_hash: string; rev?: string | null; title?: string | null } | null;
}

export interface CountPulsesResult {
  count: number;
  elapsed_ms: number;
  hz: number;
  period_us: { min: number; avg: number; max: number } | null;
  first_edge_ms: number | null;
  level_start: Level;
  level_end: Level;
  rejected: number;
  stuck: "high" | "low" | null;
  overflow: boolean;
}

export interface ResultMap {
  hello: HelloResult;
  ping: { uptime_ms: number };
  cancel: { cancelled: boolean };
  /** `mode: "test"` when the board was in run mode and left it (C-04). */
  release_all: { released: number; mode?: "test" };
  mode_set: { mode: Mode };
  gpio_read: { level: Level };
  gpio_write: { level: Level };
  gpio_pulse: { count: number };
  line_probe: {
    with_pullup: Level;
    with_pulldown: Level;
    state: "floating" | "pulled_or_driven_high" | "pulled_or_driven_low";
  };
  short_scan: { shorts: [number, number][]; stuck_low: number[]; stuck_high: number[] };
  adc_read: { mv: number; mv_min: number; mv_max: number; raw: number; clipped: boolean };
  wait_edge: { idle_level: Level; edge_seen: boolean; t_ms: number | null; edge_count: number };
  i2c_scan: { found: string[]; bus: I2cBus };
  i2c_id: { bus: I2cBus; found: string[]; address: string | null; data: string[] | null };
  i2c_read: { data: string[] | null; bus?: I2cBus };
  oled_pattern: { bus: I2cBus; found: string[]; address: string | null; drawn?: boolean };
  hx711_read: {
    ready: boolean;
    ready_ms: number | null;
    samples: number[];
    mean: number;
    noise_pp: number;
    saturated: boolean;
    stuck: boolean;
    samples_per_s: number;
  };
  pulse_echo: { echoes_us: (number | null)[]; valid: number; echo_idle_level: Level };
  count_pulses: CountPulsesResult;
  servo_write: { us: number };
  servo_sweep: { steps: number; done: boolean };
  config_set: { stored: boolean; bytes: number; plan_hash: string; pins_echo: PinEcho[] };
  /** `config` is the stored config's identity, never its body (C-02). */
  config_get: { config: StoredConfigSummary | null; autostart: boolean; pins_echo: PinEcho[] };
  config_clear: { cleared: boolean };
  read_now: { values: Record<string, number | null> };
  cal_set: { stored: boolean };
}

export interface StoredConfigSummary {
  plan_hash: string;
  rev?: string | null;
  title?: string | null;
  sample_ms?: number;
  /** Size of the stored config text in bytes. */
  bytes?: number;
}

export type ParamsOf<C extends CommandName> = ParamsMap[C];
export type ResultOf<C extends CommandName> = ResultMap[C];

/** The run-mode config of contract section 10, as far as the board validates it. */
export interface RunConfig {
  plan_hash: string;
  title?: string;
  rev?: string;
  sample_ms?: number;
  devices: RunDevice[];
  rules?: JsonObject[];
  display?: JsonObject[];
}
export interface RunDevice {
  ref: string;
  driver: DriverName;
  pins: Record<string, number>;
  opts?: JsonObject;
  readings?: string[];
}

// ---------------------------------------------------------------------------
// Frames

export interface Request<C extends CommandName = CommandName> {
  id: number;
  cmd: C;
  params: ParamsOf<C>;
}

/** An error answer. `code` is a string so a board with a newer code does not break the host. */
export interface BoardError {
  code: ErrorCode | (string & {});
  msg: string;
  detail?: JsonObject;
}

export interface BootEvent {
  evt: "boot";
  fw: string;
  fw_version: string;
  proto: number;
  proto_minor: number;
  board: string;
  mode: Mode;
  reset_reason: ResetReason;
}
export interface PulsesEvent { evt: "pulses"; id?: number; count: number; t_ms: number; level: Level }
export interface ReleasedEvent { evt: "released"; reason: string }
export interface ReadingEvent { evt: "reading"; t_ms: number; values: Record<string, number | null> }
export interface RuleEvent { evt: "rule"; t_ms: number; index: number; state: boolean }
export interface FaultEvent { evt: "fault"; t_ms: number; ref: string; code: string }
export interface LogEvent { evt: "log"; [key: string]: Json | undefined }
/** An event name this host does not know. Tolerated: the protocol grows. */
export interface UnknownEvent { evt: string; id?: number; [key: string]: Json | undefined }

export type KnownEvent = BootEvent | PulsesEvent | ReleasedEvent | ReadingEvent | RuleEvent | FaultEvent | LogEvent;
export type BoardEvent = KnownEvent | UnknownEvent;

export function isBootEvent(e: BoardEvent): e is BootEvent {
  return e.evt === "boot";
}

/** What a request resolves to. A link failure rejects instead (see `LinkError`). */
export type Reply<C extends CommandName> =
  | { ok: true; res: ResultOf<C> }
  | { ok: false; kind: "error"; err: BoardError }
  /** The board reset while the command was in flight (contract section 6, CT-19). */
  | { ok: false; kind: "reset"; boot: BootEvent };

// ---------------------------------------------------------------------------
// Timeouts (contract section 8, last column)

/** Maximum duration of a command in ms, with the contract's defaults filled in. */
export function commandMaxMs(cmd: CommandName, params: Record<string, unknown> = {}): number {
  const n = (key: string, fallback: number): number => {
    const v = params[key];
    return typeof v === "number" && Number.isFinite(v) ? v : fallback;
  };
  switch (cmd) {
    case "hello": return 200;
    case "ping": return 100;
    case "cancel": return 500;
    case "release_all": return 200;
    case "mode_set": return 1000;
    case "gpio_read": return 100;
    case "gpio_write": return 100;
    case "gpio_pulse": return n("count", 3) * (n("on_ms", 200) + n("off_ms", 200)) + 200;
    case "line_probe": return 100;
    case "short_scan": return 1000;
    case "adc_read": return 500;
    case "wait_edge": return n("timeout_ms", 10000) + 600;
    case "i2c_scan": return 2000;
    case "i2c_id": return 1000;
    case "i2c_read": return 500;
    case "oled_pattern": return 1500;
    case "hx711_read": return n("ready_timeout_ms", 1000) + n("samples", 10) * 150;
    case "pulse_echo": return n("repeats", 5) * (n("timeout_ms", 60) + n("gap_ms", 60)) + 200;
    case "count_pulses": return n("window_ms", 2000) + 500;
    case "servo_write": return 100;
    case "servo_sweep": return 30_000;
    case "config_set": return 2000;
    case "config_get": return 500;
    case "config_clear": return 1000;
    case "read_now": return 3000;
    case "cal_set": return 1000;
  }
}

/** When the host gives up on a command: its maximum plus 1 000 ms. */
export function hostTimeoutMs(cmd: CommandName, params: Record<string, unknown> = {}): number {
  return commandMaxMs(cmd, params) + TIMEOUT_MARGIN_MS;
}
