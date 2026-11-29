/**
 * A TypeScript simulation of the IGOR firmware as the contract describes it
 * (docs/contracts/firmware-serial-protocol.md). It is a `Transport`, so the
 * real client runs against it in tests and in the no-hardware demo.
 *
 * - The pin policy is derived from the board profile JSON (`pin-policy.ts`).
 * - The electrical world is small and explicit: `SimWorld` says what each GPIO
 *   is tied to (a button, an LED, a pulse train, an I2C bus ...).
 * - Time comes from injected `Timers`; every delayed action is a timer, so a
 *   test advances time and the board behaves.
 * - Run mode is a deliberate approximation (see `RUN_MODE_NOTE`): readings and
 *   simple rules, enough for the contract cases, not a driver library.
 *
 * Nothing here is a measurement of real hardware.
 */
import {
  badParamDetail,
  encodeErr,
  encodeEvent,
  encodeOk,
  parseRequestEnvelope,
  utf8Length,
} from "./codec";
import { CONFIG_STORE_MAX_BYTES, checkConfig, storedRecordBytes } from "./sim-config";
import type { ParsedConfig, ParsedCond, ParsedDevice } from "./sim-config";
import { buildPinPolicy } from "./pin-policy";
import type { PinPolicy, PolicyProfileLike } from "./pin-policy";
import {
  COMMAND_NAMES,
  HOST_SILENCE_RELEASE_MS,
  MAX_BOARD_LINE_BYTES,
  PARAM_DEFAULTS,
  PROTO_MAJOR,
  PROTO_MINOR,
} from "./protocol";
import type {
  CommandName,
  CountPulsesResult,
  I2cBus,
  Json,
  JsonObject,
  KnownEvent,
  Level,
  Mode,
  ParamsOf,
  PinEcho,
  Pull,
  ResetReason,
  ResultOf,
} from "./protocol";
import { realTimers } from "./timers";
import type { TimerHandle, Timers } from "./timers";
import type { Transport } from "./transport";
import { emptyWorld, simulateCount, trainLevel } from "./sim-world";
import type { CountRun, PinTie, SimWorld } from "./sim-world";
import boardJson from "../../data/boards/esp32-devkit-v1-30pin.json";

/** The firmware version the simulator reports: the one in firmware/lib/igor_core/core.h (checked by a test). */
export const FW_VERSION = "0.2.0";

export const RUN_MODE_NOTE =
  "Run mode in the simulator: outputs go inactive on entry, the first sample at once and then one every sample_ms, rules (all/any, for_ms) act when their state changes, a rule whose reading is null drives its outputs inactive. Actions: digital-out on/off (beep, blink count as on; mute as off). Readings: adc `*_mv` is the pin voltage and any other reading needs a two-point calibration (null without one), digital-in readings are the active level, i2c-generic follows its init, id and reads steps against the simulated registers. Other drivers read null.";

interface AdcRangeJson {
  atten_db: number;
  usable_min_mv: number;
  usable_max_mv: number;
  full_scale_mv: number;
}
interface ProfileJson extends PolicyProfileLike {
  gpio_electrical: {
    vih_min_v: number;
    vil_max_v: number;
    adc: { bits: number; attenuation_db?: number; usable_min_mv: number; usable_max_mv: number; attenuations?: { ranges: AdcRangeJson[] } };
  };
}
export const SIM_BOARD_PROFILE = boardJson as unknown as ProfileJson;

export interface SimOptions {
  timers?: Timers;
  profile?: ProfileJson;
  world?: Partial<SimWorld>;
  seed?: number;
  /** Delay from power-on to the `boot` event (contract: within 2 000 ms). Default 100. */
  bootDelayMs?: number;
  fwVersion?: string;
  proto?: number;
  mac?: string;
  chip?: string;
  /** Edge rate (both edges, per second) beyond which `count_pulses` reports overflow. Default 50 000. */
  overflowEdgesPerS?: number;
  /** Stored config at power-on, as a previous session would have left it. */
  storedConfig?: { config: JsonObject; autostart: boolean };
}

type Done = { ok: true; res: unknown } | { ok: false; code: string; msg: string; detail?: JsonObject };
interface OpApi {
  later(ms: number, fn: () => void): void;
  /** Move the end of the command to `ms` from its start. */
  finishAt(ms: number): void;
  elapsedMs(): number;
  emit(event: KnownEvent): void;
  id: number;
}
interface Op {
  durationMs: number;
  start?(api: OpApi): void;
  finish(elapsedMs: number): Done;
  partial(elapsedMs: number): JsonObject;
  onPin?(pin: number): void;
}

const NO_REPLY = "__NO_REPLY__";
const ok = (res: unknown): Done => ({ ok: true, res });
const err = (code: string, msg: string, detail?: JsonObject): Done => ({ ok: false, code, msg, ...(detail !== undefined ? { detail } : {}) });
const isOp = (x: Done | Op): x is Op => "durationMs" in x;

type PinUse = { pin: number; name: string; use: "in" | "out" | { pull: Pull } };

interface PinState {
  kind: "in" | "out" | "servo";
  level?: Level;
  pull?: Pull;
}
interface Running {
  id: number;
  cmd: CommandName;
  op: Op;
  startMs: number;
  claims: number[];
  timers: Set<TimerHandle>;
  finishTimer: TimerHandle | null;
}
interface Slot {
  config: JsonObject | null;
  autostart: boolean;
  /** A write that was started and not finished. Never loadable. */
  partial: boolean;
}

export type SimObservation = { type: "pin"; pin: number; driven: Level | null } | { type: "oled"; shown: boolean } | { type: "servo"; pin: number; us: number | null } | { type: "mode"; mode: Mode };

interface RunState {
  timer: TimerHandle | null;
  condSince: Map<number, number>;
  ruleState: Map<number, -1 | 0 | 1>;
  faulted: Set<string>;
  wrongId: Set<string>;
  /** i2c-generic devices whose init (and id check) is done. */
  ready: Set<string>;
  driven: Set<number>;
}

/**
 * `len` bytes from register `reg` on. A register map entry `"0x3b": [a, b, c]` holds registers
 * 0x3b, 0x3c and 0x3d; a later single-byte entry wins over a block. `null` when a byte is unknown.
 */
function readRegs(dev: { regs: Record<string, number[]> }, reg: number, len: number): number[] | null {
  const out: number[] = [];
  for (let k = 0; k < len; k++) {
    const a = reg + k;
    let b: number | undefined = dev.regs[hexByte(a)]?.[0];
    if (b === undefined) {
      for (const [key, arr] of Object.entries(dev.regs)) {
        const base = parseHex(key);
        if (a > base && a < base + arr.length) b = arr[a - base];
      }
    }
    if (b === undefined) return null;
    out.push(b);
  }
  return out;
}

const hexByte = (n: number): string => `0x${(n & 0xff).toString(16).padStart(2, "0")}`;
const parseHex = (s: string): number => parseInt(s.slice(2), 16);

export class SimFirmware implements Transport {
  readonly policy: PinPolicy;
  readonly world: SimWorld;
  readonly profile: ProfileJson;
  /** Every pin drive the board ever made, for policy audits. */
  readonly driveLog: { pin: number; level: Level; cls: string; allowStrap: boolean }[] = [];
  /** Longest line the board has sent, in bytes. */
  maxLineBytes = 0;
  /** What the outside world would see: OLED pattern, servo positions. */
  readonly observed: {
    oled: { address: string; pattern: string; width: number; height: number } | null;
    servo: Record<number, number>;
    /** Every I2C register write the board made (only declared init steps can cause one, C-01). */
    i2cWrites: { address: string; reg: string; value: string }[];
  } = {
    oled: null,
    servo: {},
    i2cWrites: [],
  };
  /** Test hook for CT-20: lose power at this stage of the next `config_set`. */
  failNextConfigWrite: "before-commit" | "after-commit" | null = null;

  private readonly timers: Timers;
  private readonly opts: SimOptions;
  private readonly lineHandlers = new Set<(line: string) => void>();
  private readonly closeHandlers = new Set<(r?: Error) => void>();
  private readonly observers = new Set<(o: SimObservation) => void>();
  private readonly allTimers = new Set<TimerHandle>();
  private readonly pinState = new Map<number, PinState>();
  private readonly holds = new Map<number, { handle: TimerHandle; after?: () => void }>();
  private running: Running | null = null;
  private slots: { A: Slot; B: Slot; active: "A" | "B" | null };
  private cal: Record<string, JsonObject> = {};
  private mode: Mode = "test";
  private resetReason: ResetReason = "poweron";
  private bootAt = 0;
  private lastRx = 0;
  private silenceTimer: TimerHandle | null = null;
  /** C-05: the display-off timer of the last oled_pattern with hold_ms > 0. */
  private oledTimer: { sda: number; scl: number; handle: TimerHandle } | null = null;
  private closed = false;
  private rngState: number;
  private runState: RunState | null = null;

  constructor(options: SimOptions = {}) {
    this.opts = options;
    this.timers = options.timers ?? realTimers;
    this.profile = options.profile ?? SIM_BOARD_PROFILE;
    this.policy = buildPinPolicy(this.profile);
    this.world = { ...emptyWorld(), ...(options.world ?? {}) };
    this.rngState = (options.seed ?? 12345) >>> 0;
    this.slots = { A: { config: null, autostart: false, partial: false }, B: { config: null, autostart: false, partial: false }, active: null };
    if (options.storedConfig !== undefined) {
      this.slots.A = { config: options.storedConfig.config, autostart: options.storedConfig.autostart, partial: false };
      this.slots.active = "A";
    }
  }

  // -- Transport ------------------------------------------------------------

  send(line: string): Promise<void> {
    if (this.closed) return Promise.reject(new Error("the simulated port is closed"));
    this.receiveLine(line);
    return Promise.resolve();
  }
  onLine(handler: (line: string) => void): () => void {
    this.lineHandlers.add(handler);
    return () => this.lineHandlers.delete(handler);
  }
  onClose(handler: (reason?: Error) => void): () => void {
    this.closeHandlers.add(handler);
    return () => this.closeHandlers.delete(handler);
  }
  close(): Promise<void> {
    this.closed = true;
    this.clearAllTimers();
    return Promise.resolve();
  }

  // -- Controls for tests and the demo --------------------------------------

  /** Power the board on: the `boot` event follows after `bootDelayMs`. */
  powerOn(): void {
    this.hardReset("poweron", this.opts.bootDelayMs ?? 100);
  }
  /** Reset the board (EN button, DTR, ...). Everything in flight is lost. */
  reset(reason: ResetReason = "external"): void {
    this.hardReset(reason, this.opts.bootDelayMs ?? 100);
  }
  /** The cable is pulled: the host's `onClose` handlers fire. */
  disconnect(reason = new Error("the simulated cable was unplugged")): void {
    this.closed = true;
    this.clearAllTimers();
    for (const h of [...this.closeHandlers]) h(reason);
  }
  observe(listener: (o: SimObservation) => void): () => void {
    this.observers.add(listener);
    return () => this.observers.delete(listener);
  }
  setTie(pin: number, tie: PinTie): void {
    this.world.ties[pin] = tie;
    this.pinChanged(pin);
  }
  pressButton(pin: number): void {
    this.setTie(pin, { type: "switch_to_ground", pressed: true });
  }
  releaseButton(pin: number): void {
    this.setTie(pin, { type: "switch_to_ground", pressed: false });
  }
  /** Pins that are not in the safe state now (driven, pulled, held). */
  get unsafePins(): number[] {
    return [...this.pinState.keys()].sort((a, b) => a - b);
  }
  get currentMode(): Mode {
    return this.mode;
  }
  get busy(): boolean {
    return this.running !== null;
  }
  get storedConfig(): JsonObject | null {
    return this.activeSlot()?.config ?? null;
  }
  /** Level the board drives on `pin` now, or null. */
  drivenLevel(pin: number): Level | null {
    const s = this.pinState.get(pin);
    return s?.kind === "out" && s.level !== undefined ? s.level : null;
  }

  // -- time and randomness --------------------------------------------------

  private now(): number {
    return this.timers.now();
  }
  private later(ms: number, fn: () => void): TimerHandle {
    const h = this.timers.setTimeout(() => {
      this.allTimers.delete(h);
      fn();
    }, Math.max(0, ms));
    this.allTimers.add(h);
    return h;
  }
  private cancelTimer(h: TimerHandle | null): void {
    if (h === null) return;
    this.timers.clearTimeout(h);
    this.allTimers.delete(h);
  }
  private clearAllTimers(): void {
    for (const h of this.allTimers) this.timers.clearTimeout(h);
    this.allTimers.clear();
  }
  private rand(): number {
    // mulberry32
    this.rngState = (this.rngState + 0x6d2b79f5) >>> 0;
    let t = this.rngState;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  private uptimeMs(): number {
    return Math.max(0, this.now() - this.bootAt);
  }

  // -- output ---------------------------------------------------------------

  private emitLine(line: string): void {
    if (this.closed) return;
    this.maxLineBytes = Math.max(this.maxLineBytes, utf8Length(line));
    for (const h of [...this.lineHandlers]) h(line);
  }
  private emitEvent(e: KnownEvent): void {
    this.emitLine(encodeEvent(e));
  }
  private respond(id: number | null, cmd: CommandName | null, d: Done): void {
    if (!d.ok && d.code === NO_REPLY) return; // the board lost power; nothing is sent
    if (!d.ok) {
      this.emitLine(encodeErr(id, { code: d.code, msg: d.msg, ...(d.detail !== undefined ? { detail: d.detail } : {}) }));
      return;
    }
    try {
      const line = encodeOk(id as number, cmd as CommandName, d.res as never);
      if (utf8Length(line) + 1 > MAX_BOARD_LINE_BYTES) {
        // As the firmware does: a response that would break the 4 096-byte line limit is an E_INTERNAL.
        this.emitLine(encodeErr(id, { code: "E_INTERNAL", msg: "response too large", detail: { reason: "response_too_large", bytes: utf8Length(line) } }));
        return;
      }
      this.emitLine(line);
    } catch (e) {
      this.emitLine(encodeErr(id, { code: "E_INTERNAL", msg: e instanceof Error ? e.message : "bad result" }));
    }
  }

  // -- reset and boot ---------------------------------------------------------

  private hardReset(reason: ResetReason, delayMs: number): void {
    this.clearAllTimers();
    this.running = null;
    this.holds.clear();
    this.oledTimer = null;
    this.runState = null;
    this.silenceTimer = null;
    const hadPins = this.pinState.size > 0;
    this.pinState.clear();
    if (hadPins) this.notifyAllPins();
    this.observed.oled = null;
    this.observed.servo = {};
    this.resetReason = reason;
    this.mode = "test";
    this.bootAt = this.now() + delayMs;
    this.lastRx = this.now();
    this.later(delayMs, () => {
      this.bootAt = this.now();
      const slot = this.activeSlot();
      if (slot?.config != null && slot.autostart && this.parsedConfig() !== null) this.enterRun();
      this.emitEvent({
        evt: "boot",
        fw: "igor",
        fw_version: this.opts.fwVersion ?? FW_VERSION,
        proto: this.opts.proto ?? PROTO_MAJOR,
        proto_minor: PROTO_MINOR,
        board: this.policy.boardId,
        mode: this.mode,
        reset_reason: this.resetReason,
      });
    });
  }

  private activeSlot(): Slot | null {
    return this.slots.active === null ? null : this.slots[this.slots.active];
  }

  // -- pins -----------------------------------------------------------------

  private netPins(pin: number): number[] {
    const seen = new Set<number>([pin]);
    const queue = [pin];
    while (queue.length > 0) {
      const p = queue.pop()!;
      for (const [a, b] of this.world.shorts) {
        const other = a === p ? b : b === p ? a : null;
        if (other !== null && !seen.has(other)) {
          seen.add(other);
          queue.push(other);
        }
      }
    }
    return [...seen];
  }

  /** The logic level `pin` reads, with `pull` applied. Drive beats ties beats pull. */
  private levelOf(pin: number, pull: Pull): Level {
    const net = this.netPins(pin);
    let driven: Level | null = null;
    for (const p of net) {
      const s = this.pinState.get(p);
      if (s?.kind === "out" && s.level !== undefined) driven = driven === 0 || s.level === 0 ? 0 : 1;
    }
    if (driven !== null) return driven;
    const ties = net.map((p) => this.world.ties[p]).filter((t): t is PinTie => t !== undefined);
    const e = this.profile.gpio_electrical;
    if (ties.some((t) => t.type === "ground" || (t.type === "switch_to_ground" && t.pressed))) return 0;
    if (ties.some((t) => t.type === "vcc")) return 1;
    for (const t of ties) {
      if (t.type === "pulse_train") return trainLevel(t, this.uptimeMs() * 1000);
      if (t.type === "voltage") return t.mv >= e.vih_min_v * 1000 ? 1 : t.mv <= e.vil_max_v * 1000 ? 0 : pull === "up" ? 1 : 0;
    }
    if (ties.some((t) => t.type === "external_pullup")) return 1;
    return pull === "up" ? 1 : 0;
  }

  private analogMv(pin: number): number {
    const net = this.netPins(pin);
    const ties = net.map((p) => this.world.ties[p]).filter((t): t is PinTie => t !== undefined);
    for (const t of ties) if (t.type === "voltage") return t.mv;
    return this.levelOf(pin, "none") === 1 ? 3300 : 0;
  }

  private notifyPin(pin: number): void {
    const s = this.pinState.get(pin);
    const driven = s?.kind === "out" && s.level !== undefined ? s.level : null;
    for (const o of [...this.observers]) o({ type: "pin", pin, driven });
  }
  private notifyAllPins(): void {
    for (const pin of this.policy.headerGpios) this.notifyPin(pin);
  }
  private pinChanged(pin: number): void {
    const net = this.netPins(pin);
    for (const p of net) {
      this.running?.op.onPin?.(p);
      this.notifyPin(p);
    }
  }

  /** The one place a pin is driven. It refuses what the policy forbids. */
  private drive(pin: number, level: Level, allowStrap: boolean): void {
    const cls = this.policy.classOf(pin);
    if (cls === "forbidden" || cls === "input_only" || (cls === "strapping" && !allowStrap)) {
      throw new Error(`policy violation: drive of GPIO${pin} (${cls})`);
    }
    this.driveLog.push({ pin, level, cls, allowStrap });
    this.pinState.set(pin, { kind: "out", level });
    this.pinChanged(pin);
  }
  private setPull(pin: number, pull: Pull): void {
    if (pull !== "none" && this.policy.classOf(pin) === "input_only") throw new Error(`policy violation: pull on GPIO${pin}`);
    if (this.pinState.get(pin)?.kind !== "out") this.pinState.set(pin, { kind: "in", pull });
  }
  private release(pins: Iterable<number>): void {
    for (const pin of pins) {
      if (this.holds.has(pin)) continue;
      if (this.pinState.delete(pin)) this.pinChanged(pin);
    }
  }
  /** Release every pin (holds too) and stop the display-off timer. The picture stays (C-05). Returns the count of pins that were not safe. */
  private releaseAllPins(): number {
    const pins = new Set<number>([...this.pinState.keys(), ...this.holds.keys()]);
    for (const h of this.holds.values()) this.cancelTimer(h.handle);
    this.holds.clear();
    this.running?.claims.forEach((p) => pins.add(p));
    let count = 0;
    for (const pin of pins) {
      if (this.pinState.delete(pin)) {
        count++;
        this.pinChanged(pin);
      }
    }
    this.dropOledTimer();
    this.clearServoObservations();
    return count;
  }
  /** C-10: end every hold on these pins (and the display-off timer if it uses one of them). */
  private dropHoldsOn(pins: number[]): void {
    for (const pin of pins) {
      const h = this.holds.get(pin);
      if (h !== undefined) {
        this.cancelTimer(h.handle);
        this.holds.delete(pin);
        if (this.pinState.delete(pin)) this.pinChanged(pin);
        h.after?.();
      }
      if (this.oledTimer !== null && (this.oledTimer.sda === pin || this.oledTimer.scl === pin)) this.dropOledTimer();
    }
  }
  private dropOledTimer(): void {
    if (this.oledTimer === null) return;
    this.cancelTimer(this.oledTimer.handle);
    this.oledTimer = null;
  }
  private clearServoObservations(): void {
    for (const pin of Object.keys(this.observed.servo)) {
      delete this.observed.servo[Number(pin)];
      for (const o of [...this.observers]) o({ type: "servo", pin: Number(pin), us: null });
    }
  }
  /** Keep `pins` as they are for `ms` (gpio_write and servo_write, contract section 6). */
  private holdPins(pins: number[], ms: number, after?: () => void): void {
    for (const pin of pins) {
      const prev = this.holds.get(pin);
      if (prev !== undefined) this.cancelTimer(prev.handle);
      const handle = this.later(ms, () => {
        this.holds.delete(pin);
        this.release([pin]);
        after?.();
      });
      this.holds.set(pin, { handle, ...(after !== undefined ? { after } : {}) });
    }
  }
  /** C-05: picture sent, pins already released; after `ms` the board sends display-off. */
  private startOledTimer(sda: number, scl: number, ms: number): void {
    this.dropOledTimer();
    const handle = this.later(ms, () => {
      this.oledTimer = null;
      this._seenOled(null);
    });
    this.oledTimer = { sda, scl, handle };
  }
  private anyHeld(): boolean {
    return this.holds.size > 0 || this.oledTimer !== null;
  }
  /** C-10: the 10 s silence rule runs only between commands, and only in test mode. */
  private armSilence(): void {
    if (this.silenceTimer !== null || !this.anyHeld()) return;
    const wait = Math.max(0, this.lastRx + HOST_SILENCE_RELEASE_MS - this.now());
    this.silenceTimer = this.later(wait, () => {
      this.silenceTimer = null;
      if (!this.anyHeld()) return;
      if (this.running === null && this.mode === "test" && this.now() - this.lastRx >= HOST_SILENCE_RELEASE_MS) {
        this.releaseAllPins();
        this.emitEvent({ evt: "released", reason: "host_silent" });
      } else if (this.running === null) this.armSilence();
    });
  }

  private pinError(uses: PinUse[], allowStrap: boolean): Done | null {
    for (const u of uses) {
      if (this.policy.classOf(u.pin) === "forbidden") return err("E_PIN_FORBIDDEN", `GPIO${u.pin} is not usable on this board`, { pin: u.pin, param: u.name });
    }
    for (const u of uses) {
      if (this.policy.classOf(u.pin) !== "input_only") continue;
      if (u.use === "out") return err("E_PIN_INPUT_ONLY", `GPIO${u.pin} is input only`, { pin: u.pin, param: u.name });
      if (typeof u.use === "object" && u.use.pull !== "none") return err("E_NO_INTERNAL_PULL", `GPIO${u.pin} has no internal pull`, { pin: u.pin, param: u.name });
    }
    if (!allowStrap) {
      for (const u of uses) {
        if (this.policy.classOf(u.pin) === "strapping") return err("E_PIN_STRAPPING", `GPIO${u.pin} is a strapping pin`, { pin: u.pin, param: u.name });
      }
    }
    return null;
  }
  private duplicateError(named: [string, number][]): Done | null {
    const seen = new Set<number>();
    for (const [name, pin] of named) {
      if (seen.has(pin)) return err("E_BAD_PARAM", `GPIO${pin} is used twice`, { param: name });
      seen.add(pin);
    }
    return null;
  }

  // -- incoming lines ---------------------------------------------------------

  private receiveLine(raw: string): void {
    this.lastRx = this.now();
    const line = raw.replace(/[\r\n]+$/, "");
    if (line.trim() === "") return;
    const env = parseRequestEnvelope(line);
    if (!env.ok) {
      this.respond(env.id, null, err(env.code, `bad request (${env.code})`, env.detail));
      return;
    }
    const { id, cmd } = env;
    const params = env.params;
    if (this.running !== null && id === this.running.id) {
      // C-11: an id still in flight would give that request two responses.
      this.respond(null, null, err("E_BAD_PARAM", "parameter id: in_flight", { param: "id", reason: "in_flight", value: id }));
      return;
    }
    if (this.running !== null && cmd !== "ping" && cmd !== "cancel") {
      this.respond(id, cmd, err("E_BUSY", "another command is running", { running: this.running.id }));
      return;
    }
    if (cmd === "ping") {
      this.respond(id, cmd, ok({ uptime_ms: this.uptimeMs() }));
      return;
    }
    if (cmd === "cancel") {
      this.handleCancel(id);
      return;
    }
    const bad = badParamDetail(cmd, params);
    if (this.mode === "run" && TEST_ONLY.has(cmd)) {
      this.respond(id, cmd, err("E_WRONG_MODE", `${cmd} is a test command`, { mode: this.mode }));
      return;
    }
    if (bad !== null) {
      this.respond(id, cmd, err("E_BAD_PARAM", `bad parameter ${String(bad.param)}`, bad));
      return;
    }
    // C-10: a command that uses a held pin ends that hold first; holds on other pins survive.
    this.dropHoldsOn(pinsOf(params));
    const allowStrap = params.allow_strapping === true;
    let outcome: Done | Op;
    try {
      outcome = (HANDLERS[cmd] as (this: SimFirmware, p: unknown, c: { id: number; allowStrap: boolean; raw: string }) => Done | Op).call(this, params, { id, allowStrap, raw: line });
    } catch (e) {
      outcome = err("E_INTERNAL", e instanceof Error ? e.message : "internal error");
    }
    if (isOp(outcome)) {
      this.startOp(id, cmd, outcome, claimsOf(cmd, params));
      return;
    }
    this.respond(id, cmd, outcome);
    this.release(claimsOf(cmd, params));
    this.armSilence();
  }

  private handleCancel(id: number): void {
    const r = this.running;
    if (r === null) {
      this.respond(id, "cancel", ok({ cancelled: false }));
      return;
    }
    const elapsed = this.now() - r.startMs;
    const partial = r.op.partial(elapsed);
    this.endRun(r);
    this.respond(r.id, r.cmd, err("E_CANCELLED", `${r.cmd} was cancelled`, partial));
    this.respond(id, "cancel", ok({ cancelled: true }));
    this.armSilence();
  }

  // -- long commands ----------------------------------------------------------

  private startOp(id: number, cmd: CommandName, op: Op, claims: number[]): void {
    const run: Running = { id, cmd, op, startMs: this.now(), claims, timers: new Set(), finishTimer: null };
    this.running = run;
    const api: OpApi = {
      id,
      later: (ms, fn) => {
        const h = this.later(ms, () => {
          run.timers.delete(h);
          if (this.running === run) fn();
        });
        run.timers.add(h);
      },
      finishAt: (ms) => {
        this.cancelTimer(run.finishTimer);
        run.finishTimer = this.later(ms - (this.now() - run.startMs), () => this.finishRun(run));
      },
      elapsedMs: () => this.now() - run.startMs,
      emit: (e) => this.emitEvent(e),
    };
    op.start?.(api);
    if (this.running !== run) return; // the op reset the board
    api.finishAt(op.durationMs);
  }
  private endRun(r: Running): void {
    this.cancelTimer(r.finishTimer);
    for (const h of r.timers) this.cancelTimer(h);
    if (this.running === r) this.running = null;
    this.release(r.claims);
  }
  private finishRun(r: Running): void {
    if (this.running !== r) return;
    const done = r.op.finish(this.now() - r.startMs);
    this.endRun(r);
    this.respond(r.id, r.cmd, done);
    this.armSilence();
  }

  // -- handlers (called with `this` bound to the board) -----------------------

  /** @internal Shared by handlers. */
  _i2c(sda: number, scl: number, khz: number): { bus: I2cBus; devices: { address: string; regs: Record<string, number[]> }[] } {
    const w = this.world.i2c;
    if (w === null || w.sda !== sda || w.scl !== scl) return { bus: "no_pullups", devices: [] };
    if (w.stuck !== undefined) return { bus: w.stuck, devices: [] };
    if (!w.externalPullups) return { bus: "no_pullups", devices: khz <= 100 ? w.devices : [] };
    return { bus: "ok", devices: w.devices };
  }

  /** @internal */
  _hx(dout: number, sck: number): SimWorld["hx711"] {
    const h = this.world.hx711;
    return h !== null && h.dout === dout && h.sck === sck ? h : null;
  }

  /**
   * @internal The ADC range for an attenuation, from the board profile only
   * (gpio_electrical.adc.attenuations, C-03). `null` when the profile has none.
   */
  _adcRange(atten: number): { usable_min_mv: number; usable_max_mv: number; full_scale_mv: number | null } | null {
    const adc = this.profile.gpio_electrical.adc;
    const row = adc.attenuations?.ranges.find((r) => Math.round(r.atten_db * 10) === Math.round(atten * 10));
    if (row !== undefined) return row;
    if (adc.attenuation_db !== undefined && Math.round(adc.attenuation_db * 10) === Math.round(atten * 10)) {
      return { usable_min_mv: adc.usable_min_mv, usable_max_mv: adc.usable_max_mv, full_scale_mv: null };
    }
    return null;
  }

  /** @internal One ADC sample: the pin voltage, saturating at the profile's full scale. */
  _adcSample(pin: number, atten: number, noiseMv: number): { mv: number; raw: number } {
    const fs = this._adcRange(atten)?.full_scale_mv ?? null;
    let v = Math.max(0, this.analogMv(pin) + noiseMv);
    if (fs !== null) v = Math.min(v, fs);
    const top = 2 ** this.profile.gpio_electrical.adc.bits - 1;
    // Without a full-scale voltage in the profile the raw count is unknown: 0 (clipped then falls back to saturation).
    const raw = fs === null ? 0 : Math.min(top, Math.floor((v * top) / fs));
    return { mv: v, raw };
  }

  /** @internal */
  _noise(): number {
    return this.rand();
  }

  // -- run mode -------------------------------------------------------------

  /** @internal */
  _setMode(mode: Mode): Done {
    if (mode === "run") {
      if (this.parsedConfig() === null) return err("E_NO_CONFIG", "no valid config is stored");
      if (this.mode !== "run") this.enterRun();
      return ok({ mode: "run" });
    }
    this.leaveRun();
    return ok({ mode: "test" });
  }

  private parsedConfig(): ParsedConfig | null {
    const c = this.activeSlot()?.config ?? null;
    if (c === null) return null;
    const r = checkConfig(c, this.policy);
    return r.ok ? r.parsed : null;
  }

  private enterRun(): void {
    const cfg = this.parsedConfig();
    if (cfg === null) return;
    this.releaseAllPins();
    this.mode = "run";
    for (const o of [...this.observers]) o({ type: "mode", mode: "run" });
    const state: RunState = { timer: null, condSince: new Map(), ruleState: new Map(), faulted: new Set(), wrongId: new Set(), ready: new Set(), driven: new Set() };
    this.runState = state;
    // Every output goes to its inactive level before the first sample (contract 10, CT-21);
    // inputs are set up as the firmware does (pulls on, ADC pins as plain inputs).
    cfg.devices.forEach((d, i) => this.runInactive(cfg, i));
    for (const d of cfg.devices) {
      const sig = d.pins.find((x) => x.role === "signal")?.gpio;
      if (sig === undefined) continue;
      if (d.driver === "adc" || d.driver === "digital-in" || d.driver === "pulse-count") {
        this.pinState.set(sig, { kind: "in", pull: d.pull });
        state.driven.add(sig);
      }
    }
    const sample = (): void => {
      if (this.runState !== state) return;
      this.runSample(cfg, state);
      state.timer = this.later(cfg.sampleMs, sample);
    };
    // The firmware samples at once on entering run mode, then every sample_ms.
    state.timer = this.later(0, sample);
  }

  private leaveRun(): void {
    const st = this.runState;
    if (st !== null) this.cancelTimer(st.timer);
    this.runState = null;
    const was = this.mode;
    this.mode = "test";
    this.releaseAllPins();
    if (was === "run") for (const o of [...this.observers]) o({ type: "mode", mode: "test" });
  }

  private runInactive(cfg: ParsedConfig, i: number): void {
    const d = cfg.devices[i]!;
    if (d.driver !== "digital-out") return;
    this.runDriveOut(d, false);
  }
  private runDriveOut(d: ParsedDevice, on: boolean): void {
    const pin = d.pins.find((x) => x.role === "signal")!.gpio;
    this.drive(pin, on === d.activeHigh ? 1 : 0, false);
    this.runState?.driven.add(pin);
  }

  /** Values of one device's readings, as the firmware computes them; `alive` false means the device did not answer. */
  private sampleDevice(d: ParsedDevice, st: RunState | null): { values: (number | null)[]; alive: boolean; wrongId: boolean } {
    const nulls = d.readings.map(() => null);
    if (this.world.silentDevices.includes(d.ref)) return { values: nulls, alive: false, wrongId: false };
    const pin = (role: string): number => d.pins.find((x) => x.role === role)!.gpio;
    switch (d.driver) {
      case "adc": {
        let sum = 0;
        const atten = d.attenTenths / 10;
        for (let k = 0; k < d.samples; k++) sum += this._adcSample(pin("signal"), atten, 0).mv;
        const mv = sum / d.samples;
        const cal = this.cal[d.ref];
        return {
          values: d.readings.map((id) => {
            if (id.endsWith("_mv")) return Math.round(mv);
            if (cal?.kind !== "two-point") return null; // C-06: fail closed
            const lo = cal.raw_lo as number, hi = cal.raw_hi as number, ol = cal.out_lo as number, oh = cal.out_hi as number;
            return round1(ol + ((mv - lo) * (oh - ol)) / (hi - lo));
          }),
          alive: true,
          wrongId: false,
        };
      }
      case "digital-in": {
        const lvl = this.levelOf(pin("signal"), d.pull);
        const active = lvl === (d.activeHigh ? 1 : 0) ? 1 : 0;
        return { values: d.readings.map(() => active), alive: true, wrongId: false };
      }
      case "i2c-generic": {
        const bus = this._i2c(pin("sda"), pin("scl"), d.khz);
        const dev = bus.bus === "sda_low" || bus.bus === "scl_low" ? undefined : bus.devices.find((x) => parseHex(x.address) === d.address);
        if (dev === undefined) {
          st?.ready.delete(d.ref);
          return { values: nulls, alive: false, wrongId: false };
        }
        if (st === null || !st.ready.has(d.ref)) {
          for (const step of d.init) this.i2cWrite(dev, step.reg, step.value);
          if (d.id !== null) {
            const v = readRegs(dev, d.id.reg, 1);
            if (v === null) return { values: nulls, alive: false, wrongId: false };
            if (!d.id.expect.includes(v[0]!)) return { values: nulls, alive: false, wrongId: true };
          }
          st?.ready.add(d.ref);
        }
        const byReading = new Map<string, number | null>();
        for (const r of d.reads) {
          const b = readRegs(dev, r.reg, r.len);
          if (b === null) {
            st?.ready.delete(d.ref);
            return { values: nulls, alive: false, wrongId: false };
          }
          let u = 0;
          for (let k = 0; k < r.len; k++) u = r.bigEndian ? u * 256 + b[k]! : u + b[k]! * 256 ** k;
          const bits = r.len * 8;
          const raw = r.signed && u >= 2 ** (bits - 1) ? u - 2 ** bits : u;
          byReading.set(r.reading, Math.round((raw * r.scale + r.offset) * 1000) / 1000);
        }
        return { values: d.readings.map((id) => byReading.get(id) ?? null), alive: true, wrongId: false };
      }
      default:
        return { values: nulls, alive: true, wrongId: false };
    }
  }

  private i2cWrite(dev: { address: string; regs: Record<string, number[]> }, reg: number, value: number): void {
    dev.regs[hexByte(reg)] = [value];
    this.observed.i2cWrites.push({ address: dev.address, reg: hexByte(reg), value: hexByte(value) });
  }

  private runSample(cfg: ParsedConfig, st: RunState): void {
    const t = this.uptimeMs();
    const values: Record<string, number | null> = {};
    const devValues: (number | null)[][] = [];
    cfg.devices.forEach((d) => {
      const r = this.sampleDevice(d, st);
      devValues.push(r.values);
      if (!r.alive) {
        if (!st.faulted.has(d.ref)) {
          st.faulted.add(d.ref);
          this.emitEvent({ evt: "fault", t_ms: t, ref: d.ref, code: r.wrongId ? "E_DEVICE_ID" : "E_DEVICE_SILENT" });
        }
      } else st.faulted.delete(d.ref);
      d.readings.forEach((id, k) => { values[`${d.ref}.${id}`] = r.values[k]!; });
    });
    // Rules (firmware evaluateRules): act and report only when the state changes.
    const condSince = st.condSince;
    let leafIndex = 0;
    const evalCond = (c: ParsedCond): -1 | 0 | 1 => {
      if (c.kind === "leaf") {
        const key = leafIndex++;
        const dev = cfg.devices[c.dev]!;
        const k = dev.readings.indexOf(c.reading.slice(c.reading.indexOf(".") + 1));
        const v = k < 0 ? null : devValues[c.dev]![k]!;
        if (v === null) {
          condSince.delete(key);
          return -1;
        }
        if (!compare(v, c.op, c.value)) {
          condSince.delete(key);
          return 0;
        }
        if (c.forMs === 0) return 1;
        if (!condSince.has(key)) condSince.set(key, t);
        return t - condSince.get(key)! >= c.forMs ? 1 : 0;
      }
      let unknown = false;
      let result: 0 | 1 | 2 = c.kind === "all" ? 1 : 0;
      for (const ch of c.children) {
        const v = evalCond(ch);
        if (v < 0) unknown = true;
        else if (c.kind === "all" && v === 0) result = 0;
        else if (c.kind === "any" && v === 1) result = 2;
      }
      if (c.kind === "all") return result === 0 ? 0 : unknown ? -1 : 1;
      return result === 2 ? 1 : unknown ? -1 : 0;
    };
    cfg.rules.forEach((rule, i) => {
      const state = evalCond(rule.cond);
      if (st.ruleState.get(i) === state) return;
      st.ruleState.set(i, state);
      const act = (list: typeof rule.then, inactive: boolean): void => {
        for (const a of list) {
          const dev = cfg.devices[a.dev]!;
          if (dev.driver !== "digital-out") continue;
          this.runDriveOut(dev, inactive ? false : a.act === "on" || a.act === "beep");
        }
      };
      if (state === 1) act(rule.then, false);
      else if (state === 0) act(rule.otherwise, false);
      else {
        act(rule.then, true);
        act(rule.otherwise, true);
      }
      this.emitEvent({ evt: "rule", t_ms: t, index: i, state: state === 1, ...(state < 0 ? { unknown: true } : {}) } as KnownEvent);
    });
    this.emitEvent({ evt: "reading", t_ms: t, values });
  }

  /** @internal */
  _readNow(refs: unknown): Done {
    const cfg = this.parsedConfig();
    if (cfg === null) return err("E_NO_CONFIG", "no valid config is stored");
    let wanted: string[] | null = null;
    if (refs !== undefined) {
      if (!Array.isArray(refs)) return err("E_BAD_PARAM", "parameter refs: type", { param: "refs", reason: "type" });
      for (const r of refs) {
        if (typeof r !== "string") return err("E_BAD_PARAM", "parameter refs: type", { param: "refs", reason: "type" });
        if (!cfg.devices.some((d) => d.ref === r)) return err("E_BAD_PARAM", "parameter refs: unknown_ref", { param: "refs", reason: "unknown_ref", ref: r });
      }
      wanted = refs as string[];
    }
    const values: Record<string, number | null> = {};
    for (const d of cfg.devices) {
      if (wanted !== null && wanted.length > 0 && !wanted.includes(d.ref)) continue;
      const r = this.sampleDevice(d, this.runState);
      d.readings.forEach((id, k) => { values[`${d.ref}.${id}`] = r.values[k]!; });
    }
    return ok({ values });
  }

  /** @internal */
  _storeConfig(config: JsonObject, autostart: boolean, echo: PinEcho[], text: string): Done {
    const bytes = utf8Length(text);
    // C-12: the stored record (config text plus wrapper) is at most 6 000 bytes.
    if (storedRecordBytes(text, autostart) > CONFIG_STORE_MAX_BYTES) {
      return err("E_CONFIG_INVALID", "config too large to store", { path: "", reason: "too_large", max_bytes: CONFIG_STORE_MAX_BYTES });
    }
    const spare: "A" | "B" = this.slots.active === "A" ? "B" : "A";
    // Write to the spare slot, verify, then switch. A power loss can land between the steps.
    this.slots[spare] = { config: null, autostart: false, partial: true };
    if (this.failNextConfigWrite === "before-commit") {
      this.failNextConfigWrite = null;
      this.hardReset("poweron", this.opts.bootDelayMs ?? 100);
      return err(NO_REPLY, "power lost");
    }
    this.slots[spare] = { config, autostart, partial: false };
    this.slots.active = spare;
    if (this.failNextConfigWrite === "after-commit") {
      this.failNextConfigWrite = null;
      this.hardReset("poweron", this.opts.bootDelayMs ?? 100);
      return err(NO_REPLY, "power lost");
    }
    return ok({ stored: true, bytes, plan_hash: config.plan_hash as string, pins_echo: echo });
  }

  /** @internal */
  _clearConfig(): Done {
    const had = this.parsedConfig() !== null;
    this.slots = { A: { config: null, autostart: false, partial: false }, B: { config: null, autostart: false, partial: false }, active: null };
    this.cal = {};
    return ok({ cleared: had });
  }
  /** @internal */
  _setCal(p: JsonObject): Done {
    const cfg = this.parsedConfig();
    if (cfg === null) return err("E_NO_CONFIG", "no valid config is stored");
    const badParam = (param: string, reason: string, extra: JsonObject = {}): Done => err("E_BAD_PARAM", `parameter ${param}: ${reason}`, { param, reason, ...extra });
    if (typeof p.ref !== "string") return badParam("ref", p.ref === undefined || p.ref === null ? "missing" : "type");
    const dev = cfg.devices.find((d) => d.ref === p.ref);
    if (dev === undefined) return badParam("ref", "unknown_ref");
    if (p.kind === undefined || p.kind === null) return badParam("kind", "missing");
    if (typeof p.kind !== "string") return badParam("kind", "type");
    if (p.kind !== "two-point" && p.kind !== "tare-and-scale") return badParam("kind", "value");
    // C-06: two-point calibrates an adc device, tare-and-scale an hx711.
    if ((p.kind === "two-point" && dev.driver !== "adc") || (p.kind === "tare-and-scale" && dev.driver !== "hx711")) return badParam("kind", "driver", { driver: dev.driver });
    const keys = p.kind === "two-point" ? ["raw_lo", "raw_hi", "out_lo", "out_hi"] : ["offset", "scale"];
    for (const k of keys) {
      const v = p[k];
      if (v === undefined || v === null) return badParam(k, "missing");
      if (typeof v !== "number") return badParam(k, "type");
    }
    if (p.kind === "two-point" && p.raw_lo === p.raw_hi) return badParam("raw_hi", "equals_raw_lo");
    if (p.kind === "tare-and-scale" && p.scale === 0) return badParam("scale", "zero");
    const cal: JsonObject = { kind: p.kind };
    for (const k of keys) cal[k] = p[k] as number;
    this.cal[dev.ref] = cal;
    return ok({ stored: true });
  }
  /** @internal */
  _helloConfig(): ResultOf<"hello">["config"] {
    const c = this.parsedConfig();
    if (c === null) return null;
    return { plan_hash: c.planHash, rev: c.rev === "" ? null : c.rev, title: c.title === "" ? null : c.title };
  }
  /** @internal */
  _hello(): ResultOf<"hello"> {
    return {
      fw: "igor",
      fw_version: this.opts.fwVersion ?? FW_VERSION,
      proto: this.opts.proto ?? PROTO_MAJOR,
      proto_minor: PROTO_MINOR,
      board: this.policy.boardId,
      chip: this.opts.chip ?? "ESP32-D0WD-V3",
      mac: this.opts.mac ?? "24:6f:28:00:00:01",
      mode: this.mode,
      reset_reason: this.resetReason,
      uptime_ms: this.uptimeMs(),
      caps: [...COMMAND_NAMES],
      config: this._helloConfig(),
    };
  }
  /** @internal */
  _configEcho(): PinEcho[] {
    return this.parsedConfig()?.devices.flatMap((d) => d.pins) ?? [];
  }
  /** @internal C-02: the identity of the stored config, never its body. */
  _configSummary(): ResultOf<"config_get">["config"] {
    const c = this.parsedConfig();
    if (c === null) return null;
    const text = JSON.stringify(this.activeSlot()!.config);
    return { plan_hash: c.planHash, rev: c.rev === "" ? null : c.rev, title: c.title === "" ? null : c.title, sample_ms: c.sampleMs, bytes: utf8Length(text) };
  }
  /** @internal */
  _autostart(): boolean {
    return this.activeSlot()?.autostart ?? false;
  }
  /** @internal */
  _releaseAll(): Done {
    // C-04: in run mode the rules would drive the outputs again, so release_all also leaves run mode.
    if (this.mode === "run") {
      const n = this.unsafePins.length;
      this.leaveRun();
      return ok({ released: n, mode: "test" });
    }
    return ok({ released: this.releaseAllPins() });
  }
  /** @internal */
  _brownout(): void {
    this.hardReset("brownout", this.opts.bootDelayMs ?? 100);
  }
  /** @internal */
  _doHold(pins: number[], ms: number, after?: () => void): void {
    this.holdPins(pins, ms, after);
  }
  /** @internal */
  _oledTimer(sda: number, scl: number, ms: number): void {
    this.startOledTimer(sda, scl, ms);
  }
  /** @internal */
  _policy(uses: PinUse[], allowStrap: boolean, named?: [string, number][]): Done | null {
    if (named !== undefined) {
      const dup = this.duplicateError(named);
      if (dup !== null) return dup;
    }
    return this.pinError(uses, allowStrap);
  }
  /** @internal */
  _release(pins: number[]): void {
    this.release(pins);
  }
  /** @internal */
  _drive(pin: number, level: Level, allowStrap: boolean): void {
    this.drive(pin, level, allowStrap);
  }
  /** @internal */
  _pull(pin: number, pull: Pull): void {
    this.setPull(pin, pull);
  }
  /** @internal */
  _level(pin: number, pull: Pull): Level {
    return this.levelOf(pin, pull);
  }
  /** @internal */
  _net(pin: number): number[] {
    return this.netPins(pin);
  }
  /** @internal */
  _tie(pin: number): PinTie | undefined {
    return this.world.ties[pin];
  }
  /** @internal */
  _upMs(): number {
    return this.uptimeMs();
  }
  /** @internal */
  _overflow(): number {
    return this.opts.overflowEdgesPerS ?? 50_000;
  }
  /** @internal */
  _seenOled(o: { address: string; pattern: string; width: number; height: number } | null): void {
    this.observed.oled = o;
    for (const ob of [...this.observers]) ob({ type: "oled", shown: o !== null });
  }
  /** @internal */
  _seenServo(pin: number, us: number | null): void {
    if (us === null) delete this.observed.servo[pin];
    else this.observed.servo[pin] = us;
    for (const ob of [...this.observers]) ob({ type: "servo", pin, us });
  }
}

// ---------------------------------------------------------------------------
// Which commands are test commands, which pins they claim

const TEST_ONLY: ReadonlySet<CommandName> = new Set<CommandName>([
  "gpio_read", "gpio_write", "gpio_pulse", "line_probe", "short_scan", "adc_read", "wait_edge",
  "i2c_scan", "i2c_id", "i2c_read", "oled_pattern", "hx711_read", "pulse_echo", "count_pulses",
  "servo_write", "servo_sweep", "config_set", "config_clear",
]);

const PIN_PARAMS = ["pin", "sda", "scl", "dout", "sck", "trig", "echo"] as const;
function pinsOf(params: JsonObject): number[] {
  const out: number[] = [];
  for (const k of PIN_PARAMS) if (typeof params[k] === "number") out.push(params[k] as number);
  if (Array.isArray(params.pins)) for (const p of params.pins) if (typeof p === "number") out.push(p);
  return out;
}
function claimsOf(cmd: CommandName, params: JsonObject): number[] {
  return TEST_ONLY.has(cmd) && cmd !== "config_set" && cmd !== "config_clear" ? pinsOf(params) : [];
}

function compare(v: number, op: string, x: number): boolean {
  switch (op) {
    case "lt": return v < x;
    case "le": return v <= x;
    case "gt": return v > x;
    case "ge": return v >= x;
    case "eq": return v === x;
    default: return v !== x;
  }
}

const d = <T extends object, K extends keyof T>(p: T, k: K, fallback: NonNullable<T[K]>): NonNullable<T[K]> => (p[k] ?? fallback) as NonNullable<T[K]>;
const round1 = (x: number): number => Math.round(x * 10) / 10;

// ---------------------------------------------------------------------------
// The command handlers. Each runs with `this` = the board.

const HANDLERS: { [C in CommandName]: (this: SimFirmware, p: ParamsOf<C>, c: { id: number; allowStrap: boolean }) => Done | Op } = {
  hello() {
    return ok(this._hello());
  },
  ping() {
    return ok({ uptime_ms: this._upMs() });
  },
  cancel() {
    return ok({ cancelled: false });
  },
  release_all() {
    return this._releaseAll();
  },
  mode_set(p) {
    return this._setMode(p.mode);
  },

  gpio_read(p, c) {
    const pull = d(p, "pull", PARAM_DEFAULTS.gpio_read.pull) as Pull;
    const e = this._policy([{ pin: p.pin, name: "pin", use: { pull } }], c.allowStrap);
    if (e) return e;
    this._pull(p.pin, pull);
    return ok({ level: this._level(p.pin, pull) });
  },
  gpio_write(p, c) {
    const e = this._policy([{ pin: p.pin, name: "pin", use: "out" }], c.allowStrap);
    if (e) return e;
    const hold = d(p, "hold_ms", PARAM_DEFAULTS.gpio_write.hold_ms);
    this._drive(p.pin, p.level, c.allowStrap);
    this._doHold([p.pin], hold);
    return ok({ level: p.level });
  },
  gpio_pulse(p, c) {
    const e = this._policy([{ pin: p.pin, name: "pin", use: "out" }], c.allowStrap);
    if (e) return e;
    const active = d(p, "active", PARAM_DEFAULTS.gpio_pulse.active);
    const on = d(p, "on_ms", PARAM_DEFAULTS.gpio_pulse.on_ms);
    const off = d(p, "off_ms", PARAM_DEFAULTS.gpio_pulse.off_ms);
    const count = d(p, "count", PARAM_DEFAULTS.gpio_pulse.count);
    const act: Level = active === "high" ? 1 : 0;
    const idle: Level = act === 1 ? 0 : 1;
    this._drive(p.pin, idle, c.allowStrap);
    let done = 0;
    return {
      durationMs: count * (on + off),
      start: (api) => {
        for (let i = 0; i < count; i++) {
          api.later(i * (on + off), () => this._drive(p.pin, act, c.allowStrap));
          api.later(i * (on + off) + on, () => {
            this._drive(p.pin, idle, c.allowStrap);
            done++;
          });
        }
      },
      finish: () => ok({ count }),
      partial: () => ({ count: done }),
    };
  },
  line_probe(p, c) {
    const e = this._policy([{ pin: p.pin, name: "pin", use: { pull: "up" } }], c.allowStrap);
    if (e) return e;
    const up = this._level(p.pin, "up");
    const down = this._level(p.pin, "down");
    return ok({ with_pullup: up, with_pulldown: down, state: up !== down ? "floating" : up === 1 ? "pulled_or_driven_high" : "pulled_or_driven_low" });
  },
  short_scan(p, c) {
    const named = p.pins.map((pin, i): [string, number] => [`pins[${i}]`, pin]);
    const e = this._policy(p.pins.map((pin, i) => ({ pin, name: `pins[${i}]`, use: "in" as const })), c.allowStrap, named);
    if (e) return e;
    // Firmware order: stuck lines first (input-only pins are read without a pull and never judged
    // stuck), then each pullable pin driven low in turn while the others read with pull-ups.
    const inOnly = (pin: number): boolean => this.policy.classOf(pin) === "input_only";
    const pullOf = (pin: number, pull: Pull): Pull => (inOnly(pin) ? "none" : pull);
    const pins = p.pins;
    const stuck_low = pins.filter((pin) => !inOnly(pin) && this._level(pin, "up") === 0);
    const stuck_high = pins.filter((pin) => !inOnly(pin) && this._level(pin, "down") === 1);
    // An input-only pin sees a pull-up through a wire to a pulled-up neighbour.
    const readUp = (pin: number): Level => (inOnly(pin) && this._net(pin).some((q) => q !== pin && pins.includes(q) && !inOnly(q)) ? this._level(pin, "up") : this._level(pin, pullOf(pin, "up")));
    const withUp = pins.map(readUp);
    const pair: boolean[][] = pins.map(() => pins.map(() => false));
    pins.forEach((a, di) => {
      if (inOnly(a)) return; // never a driver
      this._drive(a, 0, c.allowStrap); // one pin at a time, never two
      pins.forEach((b, i) => {
        if (i === di || withUp[i] === 0) return;
        if (readUp(b) === 0) pair[Math.min(di, i)]![Math.max(di, i)] = true;
      });
      this._release([a]);
    });
    const shorts: [number, number][] = [];
    for (let i = 0; i < pins.length; i++) for (let j = i + 1; j < pins.length; j++) if (pair[i]![j]) shorts.push([pins[i]!, pins[j]!]);
    return ok({ shorts, stuck_low, stuck_high });
  },
  adc_read(p, c) {
    const e = this._policy([{ pin: p.pin, name: "pin", use: "in" }], c.allowStrap);
    if (e) return e;
    if (!this.policy.hasAdc(p.pin)) return err("E_BAD_PARAM", `GPIO${p.pin} has no ADC`, { param: "pin" });
    const n = d(p, "samples", PARAM_DEFAULTS.adc_read.samples);
    const atten = d(p, "atten_db", PARAM_DEFAULTS.adc_read.atten_db);
    let sum = 0, rawSum = 0, min = Infinity, max = -Infinity, rawMin = Infinity, rawMax = -Infinity;
    for (let i = 0; i < n; i++) {
      const s = this._adcSample(p.pin, atten, Math.round((this._noise() - 0.5) * this.world.adcNoiseMv));
      sum += s.mv;
      rawSum += s.raw;
      min = Math.min(min, s.mv);
      max = Math.max(max, s.mv);
      rawMin = Math.min(rawMin, s.raw);
      rawMax = Math.max(rawMax, s.raw);
    }
    // Same rule as the firmware: the profile's usable range for this attenuation, else saturation only.
    const range = this._adcRange(atten);
    const top = 2 ** this.profile.gpio_electrical.adc.bits - 1;
    const clipped = range !== null ? min < range.usable_min_mv || max > range.usable_max_mv : rawMin <= 0 || rawMax >= top;
    return ok({ mv: Math.round(sum / n), mv_min: min, mv_max: max, raw: Math.round(rawSum / n), clipped });
  },
  wait_edge(p, c) {
    const e = this._policy([{ pin: p.pin, name: "pin", use: { pull: p.pull } }], c.allowStrap);
    if (e) return e;
    this._pull(p.pin, p.pull);
    const timeout = d(p, "timeout_ms", PARAM_DEFAULTS.wait_edge.timeout_ms);
    const glitchMs = d(p, "glitch_us", PARAM_DEFAULTS.wait_edge.glitch_us) / 1000;
    const idle = this._level(p.pin, p.pull);
    let last: Level = idle;
    let lastAccepted = -Infinity;
    let first: number | null = null;
    let count = 0;
    let api: OpApi | null = null;
    return {
      durationMs: timeout,
      start: (a) => {
        api = a;
      },
      onPin: () => {
        if (api === null) return;
        const lvl = this._level(p.pin, p.pull);
        if (lvl === last) return;
        const kind = lvl === 1 ? "rising" : "falling";
        last = lvl;
        const t = api.elapsedMs();
        if (t - lastAccepted < glitchMs) return;
        if (p.edge !== "both" && p.edge !== kind) return;
        lastAccepted = t;
        if (first === null) {
          first = t;
          api.finishAt(t + 500);
        }
        if (t - first <= 500) count++;
      },
      finish: () => ok({ idle_level: idle, edge_seen: first !== null, t_ms: first, edge_count: count }),
      partial: () => ({ idle_level: idle, edge_seen: first !== null, t_ms: first, edge_count: count }),
    };
  },

  i2c_scan(p, c) {
    const e = this._policy([{ pin: p.sda, name: "sda", use: "out" }, { pin: p.scl, name: "scl", use: "out" }], c.allowStrap, [["sda", p.sda], ["scl", p.scl]]);
    if (e) return e;
    const bus = this._i2c(p.sda, p.scl, d(p, "khz", PARAM_DEFAULTS.i2c_scan.khz));
    const found = bus.devices.map((x) => parseHex(x.address)).filter((a) => a >= 0x08 && a <= 0x77).sort((a, b) => a - b).map(hexByte);
    return ok({ found, bus: bus.bus });
  },
  i2c_id(p, c) {
    const e = this._policy([{ pin: p.sda, name: "sda", use: "out" }, { pin: p.scl, name: "scl", use: "out" }], c.allowStrap, [["sda", p.sda], ["scl", p.scl]]);
    if (e) return e;
    const bus = this._i2c(p.sda, p.scl, d(p, "khz", PARAM_DEFAULTS.i2c_id.khz));
    const present = new Map(bus.devices.map((x) => [parseHex(x.address), x]));
    const found = p.addresses.filter((a) => present.has(parseHex(a))).map((a) => hexByte(parseHex(a)));
    const address = found[0] ?? null;
    let data: string[] | null = null;
    if (address !== null) {
      const bytes = readRegs(present.get(parseHex(address))!, parseHex(p.reg), d(p, "len", PARAM_DEFAULTS.i2c_id.len));
      if (bytes !== null) data = bytes.map(hexByte);
    }
    return ok({ bus: bus.bus, found, address, data });
  },
  i2c_read(p, c) {
    const e = this._policy([{ pin: p.sda, name: "sda", use: "out" }, { pin: p.scl, name: "scl", use: "out" }], c.allowStrap, [["sda", p.sda], ["scl", p.scl]]);
    if (e) return e;
    const bus = this._i2c(p.sda, p.scl, 100);
    const dev = bus.devices.find((x) => parseHex(x.address) === parseHex(p.address));
    const bytes = dev === undefined ? null : readRegs(dev, parseHex(p.reg), p.len);
    return ok({ bus: bus.bus, data: bytes === null ? null : bytes.map(hexByte) });
  },
  oled_pattern(p, c) {
    const e = this._policy([{ pin: p.sda, name: "sda", use: "out" }, { pin: p.scl, name: "scl", use: "out" }], c.allowStrap, [["sda", p.sda], ["scl", p.scl]]);
    if (e) return e;
    const bus = this._i2c(p.sda, p.scl, 100);
    const present = new Set(bus.devices.map((x) => parseHex(x.address)));
    const found = p.addresses.filter((a) => present.has(parseHex(a))).map((a) => hexByte(parseHex(a)));
    const address = found[0] ?? null;
    // C-05: the picture is sent, SDA and SCL go back to the safe state at once (the SSD1306 keeps
    // its picture); hold_ms > 0 only arms a display-off timer.
    const drawn = address !== null && bus.bus !== "sda_low" && bus.bus !== "scl_low";
    if (drawn) {
      const hold = d(p, "hold_ms", PARAM_DEFAULTS.oled_pattern.hold_ms);
      this._seenOled({ address, pattern: d(p, "pattern", PARAM_DEFAULTS.oled_pattern.pattern), width: d(p, "width", PARAM_DEFAULTS.oled_pattern.width), height: d(p, "height", PARAM_DEFAULTS.oled_pattern.height) });
      if (hold > 0) this._oledTimer(p.sda, p.scl, hold);
    }
    return ok({ bus: bus.bus, found, address, drawn });
  },

  hx711_read(p, c) {
    const e = this._policy([{ pin: p.dout, name: "dout", use: "in" }, { pin: p.sck, name: "sck", use: "out" }], c.allowStrap, [["dout", p.dout], ["sck", p.sck]]);
    if (e) return e;
    const hx = this._hx(p.dout, p.sck);
    const timeout = d(p, "ready_timeout_ms", PARAM_DEFAULTS.hx711_read.ready_timeout_ms);
    const n = d(p, "samples", PARAM_DEFAULTS.hx711_read.samples);
    if (hx === null || !hx.ready || hx.ready_ms > timeout) {
      return { durationMs: timeout, finish: () => ok({ ready: false, ready_ms: null, samples: [], mean: 0, noise_pp: 0, saturated: false, stuck: false, samples_per_s: 0 }), partial: () => ({ ready: false }) };
    }
    const build = (count: number): ResultOf<"hx711_read"> => {
      const samples: number[] = [];
      for (let i = 0; i < count; i++) {
        const v = hx.saturate ? 8388607 : hx.baseline + Math.round((this._noise() - 0.5) * hx.noise_pp);
        samples.push(Math.max(-8388608, Math.min(8388607, v)));
      }
      const mean = samples.length === 0 ? 0 : round1(samples.reduce((a, b) => a + b, 0) / samples.length);
      return {
        ready: true,
        ready_ms: hx.ready_ms,
        samples,
        mean,
        noise_pp: samples.length === 0 ? 0 : Math.max(...samples) - Math.min(...samples),
        saturated: samples.some((s) => s === 8388607 || s === -8388608),
        stuck: samples.length > 0 && samples.every((s) => s === samples[0]),
        samples_per_s: round1(hx.samples_per_s),
      };
    };
    const per = 1000 / hx.samples_per_s;
    return { durationMs: hx.ready_ms + (n + 1) * per, finish: () => ok(build(n)), partial: (el) => ({ samples_done: Math.max(0, Math.floor((el - hx.ready_ms) / per) - 1) }) };
  },

  pulse_echo(p, c) {
    const e = this._policy([{ pin: p.trig, name: "trig", use: "out" }, { pin: p.echo, name: "echo", use: "in" }], c.allowStrap, [["trig", p.trig], ["echo", p.echo]]);
    if (e) return e;
    const w = this.world.echo !== null && this.world.echo.trig === p.trig && this.world.echo.echo === p.echo ? this.world.echo : null;
    const timeout = d(p, "timeout_ms", PARAM_DEFAULTS.pulse_echo.timeout_ms);
    const repeats = d(p, "repeats", PARAM_DEFAULTS.pulse_echo.repeats);
    const gap = d(p, "gap_ms", PARAM_DEFAULTS.pulse_echo.gap_ms);
    const echoes: (number | null)[] = [];
    let total = 0;
    for (let i = 0; i < repeats; i++) {
      let us: number | null = null;
      if (w !== null && w.echo_us !== null) {
        us = Math.max(0, Math.round(w.echo_us + (this._noise() - 0.5) * 2 * w.jitter_us));
        if (us > timeout * 1000) us = null;
      }
      echoes.push(us);
      total += (us === null ? timeout : us / 1000) + (i < repeats - 1 ? gap : 0);
    }
    return {
      durationMs: Math.ceil(total),
      finish: () => ok({ echoes_us: echoes, valid: echoes.filter((x) => x !== null).length, echo_idle_level: w?.stuck_high === true ? 1 : 0 }),
      partial: () => ({ echoes_us: [] }),
    };
  },

  count_pulses(p, c) {
    const e = this._policy([{ pin: p.pin, name: "pin", use: { pull: p.pull } }], c.allowStrap);
    if (e) return e;
    this._pull(p.pin, p.pull);
    const prm = {
      edge: d(p, "edge", PARAM_DEFAULTS.count_pulses.edge),
      window_ms: d(p, "window_ms", PARAM_DEFAULTS.count_pulses.window_ms),
      glitch_us: d(p, "glitch_us", PARAM_DEFAULTS.count_pulses.glitch_us),
      stop_after: d(p, "stop_after", PARAM_DEFAULTS.count_pulses.stop_after),
    };
    const progress = d(p, "progress_ms", PARAM_DEFAULTS.count_pulses.progress_ms);
    const tie = this._tie(p.pin);
    const constLevel = this._level(p.pin, p.pull);
    const full: CountRun = simulateCount(tie, constLevel, prm, prm.window_ms * 1000, this._overflow());
    const duration = Math.max(1, full.result.elapsed_ms);
    return {
      durationMs: duration,
      start: (api) => {
        if (progress === 0) return;
        for (let t = progress; t < duration; t += progress) {
          api.later(t, () => {
            const upTo = full.accepted.filter((x) => x <= t * 1000).length;
            api.emit({ evt: "pulses", id: api.id, count: upTo, t_ms: t, level: tie?.type === "pulse_train" ? trainLevel(tie, t * 1000) : constLevel });
          });
        }
      },
      finish: () => ok(full.result),
      partial: (elapsed) => simulateCount(tie, constLevel, prm, Math.min(elapsed, duration) * 1000, this._overflow()).result as unknown as JsonObject,
    };
  },

  servo_write(p, c) {
    const e = this._policy([{ pin: p.pin, name: "pin", use: "out" }], c.allowStrap);
    if (e) return e;
    const hold = d(p, "hold_ms", PARAM_DEFAULTS.servo_write.hold_ms);
    this._drive(p.pin, 1, c.allowStrap);
    this._seenServo(p.pin, p.us);
    this._doHold([p.pin], hold, () => this._seenServo(p.pin, null));
    return ok({ us: p.us });
  },
  servo_sweep(p, c) {
    const e = this._policy([{ pin: p.pin, name: "pin", use: "out" }], c.allowStrap);
    if (e) return e;
    const stepUs = d(p, "step_us", PARAM_DEFAULTS.servo_sweep.step_us);
    const stepMs = d(p, "step_ms", PARAM_DEFAULTS.servo_sweep.step_ms);
    const k = Math.ceil(Math.abs(p.to_us - p.from_us) / stepUs);
    const steps = 2 * k + 2;
    const duration = steps * stepMs;
    if (duration > 30_000) return err("E_BAD_PARAM", "sweep would take longer than 30 s", { param: "step_ms" });
    this._drive(p.pin, 0, c.allowStrap);
    let done = 0;
    return {
      durationMs: duration,
      start: (api) => {
        if (this.world.brownoutOnServo) api.later(Math.max(1, Math.floor(duration * 0.3)), () => this._brownout());
        for (let i = 0; i < steps; i++) api.later(i * stepMs, () => { done = i + 1; });
        this._seenServo(p.pin, p.from_us);
      },
      finish: () => {
        this._seenServo(p.pin, null);
        return ok({ steps, done: true });
      },
      partial: () => ({ steps: done, done: false }),
    };
  },

  config_set(p) {
    const checked = checkConfig(p.config, this.policy);
    if (!checked.ok) {
      return err("E_CONFIG_INVALID", "config failed validation", { path: checked.path, reason: checked.reason, ...(checked.pin !== undefined ? { pin: checked.pin } : {}) } as JsonObject);
    }
    return this._storeConfig(p.config as JsonObject, d(p, "autostart", PARAM_DEFAULTS.config_set.autostart), checked.pinsEcho, JSON.stringify(p.config));
  },
  config_get() {
    const summary = this._configSummary();
    return ok({ config: summary, autostart: summary === null ? false : this._autostart(), pins_echo: this._configEcho() });
  },
  config_clear() {
    return this._clearConfig();
  },
  read_now(p) {
    return this._readNow(p.refs);
  },
  cal_set(p) {
    return this._setCal(p as unknown as JsonObject);
  },
};

export type { CountPulsesResult, Json };
