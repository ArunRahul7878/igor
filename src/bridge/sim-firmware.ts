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
import { checkConfig } from "./sim-config";
import { buildPinPolicy } from "./pin-policy";
import type { PinPolicy, PolicyProfileLike } from "./pin-policy";
import {
  COMMAND_NAMES,
  HOST_SILENCE_RELEASE_MS,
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
  RunConfig,
} from "./protocol";
import { realTimers } from "./timers";
import type { TimerHandle, Timers } from "./timers";
import type { Transport } from "./transport";
import { emptyWorld, simulateCount, trainLevel } from "./sim-world";
import type { CountRun, PinTie, SimWorld } from "./sim-world";
import boardJson from "../../data/boards/esp32-devkit-v1-30pin.json";

export const RUN_MODE_NOTE =
  "Run mode in the simulator: outputs go inactive on entry, `reading` events every sample_ms, rules with for_ms, actions on/off (anything else counts as on). Readings: ADC `*_mv` is the pin voltage, `*_pct` is mv/3300*100, digital-in `pressed` is the active level. No other drivers.";

/** ADC full-scale per attenuation in mV: an ESP32 fact, used only to scale the profile's 11 dB usable range. */
const ADC_FULL_SCALE_MV: Record<string, number> = { "0": 1100, "2.5": 1500, "6": 2200, "11": 3900 };

interface ProfileJson extends PolicyProfileLike {
  gpio_electrical: { vih_min_v: number; vil_max_v: number; adc: { usable_min_mv: number; usable_max_mv: number } };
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
  readonly observed: { oled: { address: string; pattern: string; width: number; height: number } | null; servo: Record<number, number> } = {
    oled: null,
    servo: {},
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
  private readonly holds = new Map<number, TimerHandle>();
  private lingering = new Set<number>();
  private running: Running | null = null;
  private slots: { A: Slot; B: Slot; active: "A" | "B" | null };
  private cal: Record<string, JsonObject> = {};
  private mode: Mode = "test";
  private resetReason: ResetReason = "poweron";
  private bootAt = 0;
  private lastRx = 0;
  private silenceTimer: TimerHandle | null = null;
  private closed = false;
  private rngState: number;
  private runState: { timer: TimerHandle | null; held: Map<number, number>; sinceTrue: Map<number, number>; ruleState: Map<number, boolean>; faulted: Set<string>; driven: Set<number> } | null = null;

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
      this.emitLine(encodeOk(id as number, cmd as CommandName, d.res as never));
    } catch (e) {
      this.emitLine(encodeErr(id, { code: "E_INTERNAL", msg: e instanceof Error ? e.message : "bad result" }));
    }
  }

  // -- reset and boot ---------------------------------------------------------

  private hardReset(reason: ResetReason, delayMs: number): void {
    this.clearAllTimers();
    this.running = null;
    this.holds.clear();
    this.lingering = new Set();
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
      if (slot?.config != null && slot.autostart && checkConfig(slot.config, this.policy).ok) this.enterRun();
      this.emitEvent({
        evt: "boot",
        fw: "igor",
        fw_version: this.opts.fwVersion ?? "0.1.0",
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
      if (this.holds.has(pin) || this.lingering.has(pin)) continue;
      if (this.pinState.delete(pin)) this.pinChanged(pin);
    }
  }
  private releaseAllPins(): number {
    const pins = new Set<number>([...this.pinState.keys(), ...this.holds.keys(), ...this.lingering]);
    for (const h of this.holds.values()) this.cancelTimer(h);
    this.holds.clear();
    this.lingering.clear();
    this.running?.claims.forEach((p) => pins.add(p));
    for (const pin of pins) {
      if (this.pinState.delete(pin)) this.pinChanged(pin);
    }
    this.clearHeldObservations();
    return pins.size;
  }
  private clearHeldObservations(): void {
    if (this.observed.oled !== null) {
      this.observed.oled = null;
      for (const o of [...this.observers]) o({ type: "oled", shown: false });
    }
    for (const pin of Object.keys(this.observed.servo)) {
      delete this.observed.servo[Number(pin)];
      for (const o of [...this.observers]) o({ type: "servo", pin: Number(pin), us: null });
    }
  }
  /** Keep `pins` as they are for `ms` (null: until released or the host goes silent). */
  private holdPins(pins: number[], ms: number | null, after?: () => void): void {
    for (const pin of pins) {
      const prev = this.holds.get(pin);
      if (prev !== undefined) this.cancelTimer(prev);
      if (ms === null) {
        this.lingering.add(pin);
        this.holds.delete(pin);
      } else {
        this.holds.set(pin, this.later(ms, () => {
          this.holds.delete(pin);
          this.release([pin]);
          after?.();
        }));
      }
    }
    this.armSilence();
  }
  private anyHeld(): boolean {
    return this.holds.size > 0 || this.lingering.size > 0;
  }
  private armSilence(): void {
    if (this.silenceTimer !== null || !this.anyHeld()) return;
    const wait = Math.max(0, this.lastRx + HOST_SILENCE_RELEASE_MS - this.now());
    this.silenceTimer = this.later(wait, () => {
      this.silenceTimer = null;
      if (!this.anyHeld()) return;
      if (this.now() - this.lastRx >= HOST_SILENCE_RELEASE_MS) {
        this.releaseAllPins();
        this.emitEvent({ evt: "released", reason: "host_silent" });
      } else this.armSilence();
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
    if (this.running !== null && cmd !== "ping" && cmd !== "cancel") {
      this.respond(id, cmd, err("E_BUSY", `${this.running.cmd} is running`, { running: this.running.cmd }));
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
    if (this.lingering.size > 0 && usesAnyPin(params, this.lingering)) {
      const was = [...this.lingering];
      this.lingering.clear();
      this.release(was);
      this.clearHeldObservations();
    }
    const allowStrap = params.allow_strapping === true;
    let outcome: Done | Op;
    try {
      outcome = (HANDLERS[cmd] as (this: SimFirmware, p: unknown, c: { id: number; allowStrap: boolean }) => Done | Op).call(this, params, { id, allowStrap });
    } catch (e) {
      outcome = err("E_INTERNAL", e instanceof Error ? e.message : "internal error");
    }
    if (isOp(outcome)) {
      this.startOp(id, cmd, outcome, claimsOf(cmd, params));
      return;
    }
    this.respond(id, cmd, outcome);
    this.release(claimsOf(cmd, params));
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

  /** @internal */
  _adcMv(pin: number, atten: number): { mv: number; clipped: boolean; raw: number } {
    const base = this.analogMv(pin);
    const fs = ADC_FULL_SCALE_MV[String(atten)] ?? 3900;
    const { usable_min_mv, usable_max_mv } = this.profile.gpio_electrical.adc;
    const lo = usable_min_mv;
    const hi = (usable_max_mv * fs) / 3900;
    return { mv: base, clipped: base < lo || base > hi, raw: Math.round((Math.min(base, fs) / fs) * 4095) };
  }

  /** @internal */
  _noise(): number {
    return this.rand();
  }

  // -- run mode -------------------------------------------------------------

  /** @internal */
  _setMode(mode: Mode): Done {
    if (mode === this.mode) return ok({ mode });
    if (mode === "run") {
      const slot = this.activeSlot();
      if (slot?.config == null) return err("E_NO_CONFIG", "no stored config");
      this.enterRun();
    } else {
      this.leaveRun();
    }
    return ok({ mode: this.mode });
  }

  private runConfig(): RunConfig | null {
    return (this.activeSlot()?.config ?? null) as RunConfig | null;
  }

  private enterRun(): void {
    const cfg = this.runConfig();
    if (cfg === null) return;
    this.releaseAllPins();
    this.mode = "run";
    for (const o of [...this.observers]) o({ type: "mode", mode: "run" });
    const state = { timer: null as TimerHandle | null, held: new Map<number, number>(), sinceTrue: new Map<number, number>(), ruleState: new Map<number, boolean>(), faulted: new Set<string>(), driven: new Set<number>() };
    this.runState = state;
    // Every output goes to its inactive level before the first sample.
    for (const d of cfg.devices) {
      if (d.driver === "digital-out") this.runDrive(d.ref, "off");
    }
    const sample = (): void => {
      if (this.runState !== state) return;
      this.runSample(cfg, state);
      state.timer = this.later(cfg.sample_ms ?? 1000, sample);
    };
    state.timer = this.later(cfg.sample_ms ?? 1000, sample);
  }

  private leaveRun(): void {
    const st = this.runState;
    if (st !== null) {
      this.cancelTimer(st.timer);
      for (const p of st.driven) {
        this.pinState.delete(p);
        this.pinChanged(p);
      }
    }
    this.runState = null;
    this.mode = "test";
    for (const o of [...this.observers]) o({ type: "mode", mode: "test" });
  }

  private runDevice(ref: string): RunConfig["devices"][number] | undefined {
    return this.runConfig()?.devices.find((d) => d.ref === ref);
  }

  private runDrive(ref: string, action: "on" | "off"): void {
    const d = this.runDevice(ref);
    if (d === undefined || d.driver !== "digital-out") return;
    const pin = d.pins.signal!;
    const activeHigh = (d.opts?.active ?? "high") !== "low";
    const level: Level = (action === "on") === activeHigh ? 1 : 0;
    this.drive(pin, level, false);
    this.runState?.driven.add(pin);
  }

  private deviceValues(d: RunConfig["devices"][number]): Record<string, number | null> {
    const out: Record<string, number | null> = {};
    const names = d.readings ?? (d.driver === "digital-in" ? ["pressed"] : []);
    const silent = this.world.silentDevices.includes(d.ref);
    for (const name of names) {
      let v: number | null = null;
      if (!silent) {
        if (d.driver === "adc") {
          const mv = this.analogMv(d.pins.signal!);
          if (name.endsWith("_mv")) v = mv;
          else if (name.endsWith("_pct")) v = Math.round((mv / 3300) * 1000) / 10;
        } else if (d.driver === "digital-in" && (name === "pressed" || name === "level")) {
          const activeLow = (d.opts?.active ?? "low") === "low";
          const pull = (d.opts?.pull ?? "none") as Pull;
          const lvl = this.levelOf(d.pins.signal!, pull);
          v = name === "level" ? lvl : (lvl === 0) === activeLow ? 1 : 0;
        }
      }
      if (v !== null) v = this.applyCal(d.ref, v);
      out[`${d.ref}.${name}`] = v;
    }
    return out;
  }

  private applyCal(ref: string, raw: number): number {
    const c = this.cal[ref];
    if (c === undefined) return raw;
    if (c.kind === "two-point") {
      const lo = c.raw_lo as number, hi = c.raw_hi as number, ol = c.out_lo as number, oh = c.out_hi as number;
      return hi === lo ? ol : ol + ((raw - lo) * (oh - ol)) / (hi - lo);
    }
    return (raw - (c.offset as number)) * (c.scale as number);
  }

  private runSample(cfg: RunConfig, st: NonNullable<SimFirmware["runState"]>): void {
    const values: Record<string, number | null> = {};
    for (const d of cfg.devices) Object.assign(values, this.deviceValues(d));
    for (const d of cfg.devices) {
      if (this.world.silentDevices.includes(d.ref) && !st.faulted.has(d.ref)) {
        st.faulted.add(d.ref);
        this.emitEvent({ evt: "fault", t_ms: this.uptimeMs(), ref: d.ref, code: "E_DEVICE_SILENT" });
      }
    }
    const t = this.uptimeMs();
    (cfg.rules ?? []).forEach((rule, i) => {
      const when = rule.when as { reading: string; op: string; value: number; for_ms?: number };
      const ref = when.reading.split(".")[0]!;
      const v = values[when.reading];
      const targets = [...((rule.then as { target: string }[] | undefined) ?? []), ...((rule.otherwise as { target: string }[] | undefined) ?? [])];
      if (v === null || v === undefined) {
        if (this.world.silentDevices.includes(ref)) for (const a of targets) this.runDrive(a.target, "off");
        return;
      }
      const holds = compare(v, when.op, when.value);
      if (holds && !st.sinceTrue.has(i)) st.sinceTrue.set(i, t);
      if (!holds) st.sinceTrue.delete(i);
      const state = holds && t - (st.sinceTrue.get(i) ?? t) >= (when.for_ms ?? 0);
      if (st.ruleState.get(i) !== state) {
        st.ruleState.set(i, state);
        this.emitEvent({ evt: "rule", t_ms: t, index: i, state });
      }
      const branch = (state ? rule.then : rule.otherwise) as { target: string; action: string }[] | undefined;
      for (const a of branch ?? []) this.runDrive(a.target, a.action === "off" ? "off" : "on");
    });
    this.emitEvent({ evt: "reading", t_ms: t, values });
  }

  /** @internal */
  _readNow(refs: string[] | undefined): Done {
    const cfg = this.runConfig();
    if (cfg === null) return err("E_NO_CONFIG", "no stored config");
    if (refs !== undefined) {
      const known = new Set(cfg.devices.map((d) => d.ref));
      const unknown = refs.find((r) => !known.has(r));
      if (unknown !== undefined) return err("E_BAD_PARAM", `no device ${unknown}`, { param: "refs", ref: unknown });
    }
    const values: Record<string, number | null> = {};
    for (const d of cfg.devices) if (refs === undefined || refs.includes(d.ref)) Object.assign(values, this.deviceValues(d));
    return ok({ values });
  }

  /** @internal */
  _storeConfig(config: JsonObject, autostart: boolean, echo: PinEcho[]): Done {
    const bytes = utf8Length(JSON.stringify(config));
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
    this.slots = { A: { config: null, autostart: false, partial: false }, B: { config: null, autostart: false, partial: false }, active: null };
    this.cal = {};
    return ok({ cleared: true });
  }
  /** @internal */
  _setCal(ref: string, cal: JsonObject): Done {
    const cfg = this.runConfig();
    if (cfg === null) return err("E_NO_CONFIG", "no stored config");
    if (!cfg.devices.some((d) => d.ref === ref)) return err("E_BAD_PARAM", `no device ${ref}`, { param: "ref" });
    this.cal[ref] = cal;
    return ok({ stored: true });
  }
  /** @internal */
  _helloConfig(): ResultOf<"hello">["config"] {
    const c = this.activeSlot()?.config;
    if (c == null) return null;
    return { plan_hash: c.plan_hash as string, rev: (c.rev as string | undefined) ?? null, title: (c.title as string | undefined) ?? null };
  }
  /** @internal */
  _hello(): ResultOf<"hello"> {
    return {
      fw: "igor",
      fw_version: this.opts.fwVersion ?? "0.1.0",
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
    const c = this.activeSlot()?.config;
    if (c == null) return [];
    const r = checkConfig(c, this.policy);
    return r.ok ? r.pinsEcho : [];
  }
  /** @internal */
  _autostart(): boolean {
    return this.activeSlot()?.autostart ?? false;
  }
  /** @internal */
  _releaseAll(): number {
    return this.releaseAllPins();
  }
  /** @internal */
  _brownout(): void {
    this.hardReset("brownout", this.opts.bootDelayMs ?? 100);
  }
  /** @internal */
  _doHold(pins: number[], ms: number | null, after?: () => void): void {
    this.holdPins(pins, ms, after);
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
function usesAnyPin(params: JsonObject, set: Set<number>): boolean {
  return pinsOf(params).some((p) => set.has(p));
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
    return ok({ released: this._releaseAll() });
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
    const pullable = p.pins.filter((pin) => this.policy.classOf(pin) !== "input_only");
    const stuck_low = pullable.filter((pin) => this._level(pin, "up") === 0);
    const stuck_high = pullable.filter((pin) => this._level(pin, "down") === 1);
    const pairs = new Map<string, [number, number]>();
    for (const a of pullable) {
      this._drive(a, 0, c.allowStrap); // one pin at a time, never two
      for (const b of pullable) {
        if (b === a || stuck_low.includes(b)) continue;
        if (this._level(b, "up") === 0) pairs.set([a, b].sort((x, y) => x - y).join(","), [Math.min(a, b), Math.max(a, b)]);
      }
      this._release([a]);
    }
    return ok({ shorts: [...pairs.values()], stuck_low, stuck_high });
  },
  adc_read(p, c) {
    const e = this._policy([{ pin: p.pin, name: "pin", use: "in" }], c.allowStrap);
    if (e) return e;
    if (!this.policy.hasAdc(p.pin)) return err("E_BAD_PARAM", `GPIO${p.pin} has no ADC`, { param: "pin" });
    const n = d(p, "samples", PARAM_DEFAULTS.adc_read.samples);
    const atten = d(p, "atten_db", PARAM_DEFAULTS.adc_read.atten_db);
    const base = this._adcMv(p.pin, atten);
    let sum = 0, min = Infinity, max = -Infinity;
    for (let i = 0; i < n; i++) {
      const v = base.mv + Math.round((this._noise() - 0.5) * 6);
      sum += v;
      min = Math.min(min, v);
      max = Math.max(max, v);
    }
    return ok({ mv: Math.round(sum / n), mv_min: min, mv_max: max, raw: base.raw, clipped: base.clipped });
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
      const bytes = present.get(parseHex(address))!.regs[hexByte(parseHex(p.reg))];
      if (bytes !== undefined) data = bytes.slice(0, d(p, "len", PARAM_DEFAULTS.i2c_id.len)).map(hexByte);
    }
    return ok({ bus: bus.bus, found, address, data });
  },
  i2c_read(p, c) {
    const e = this._policy([{ pin: p.sda, name: "sda", use: "out" }, { pin: p.scl, name: "scl", use: "out" }], c.allowStrap, [["sda", p.sda], ["scl", p.scl]]);
    if (e) return e;
    const bus = this._i2c(p.sda, p.scl, 100);
    const dev = bus.devices.find((x) => parseHex(x.address) === parseHex(p.address));
    const bytes = dev?.regs[hexByte(parseHex(p.reg))];
    return ok({ data: bytes === undefined ? null : bytes.slice(0, p.len).map(hexByte) });
  },
  oled_pattern(p, c) {
    const e = this._policy([{ pin: p.sda, name: "sda", use: "out" }, { pin: p.scl, name: "scl", use: "out" }], c.allowStrap, [["sda", p.sda], ["scl", p.scl]]);
    if (e) return e;
    const bus = this._i2c(p.sda, p.scl, 100);
    const present = new Set(bus.devices.map((x) => parseHex(x.address)));
    const found = p.addresses.filter((a) => present.has(parseHex(a))).map((a) => hexByte(parseHex(a)));
    const address = found[0] ?? null;
    if (address !== null) {
      const hold = d(p, "hold_ms", PARAM_DEFAULTS.oled_pattern.hold_ms);
      this._seenOled({ address, pattern: d(p, "pattern", PARAM_DEFAULTS.oled_pattern.pattern), width: d(p, "width", PARAM_DEFAULTS.oled_pattern.width), height: d(p, "height", PARAM_DEFAULTS.oled_pattern.height) });
      this._pull(p.sda, "up");
      this._pull(p.scl, "up");
      this._doHold([p.sda, p.scl], hold === 0 ? null : hold, () => this._seenOled(null));
    }
    return ok({ bus: bus.bus, found, address });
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
      return err("E_CONFIG_INVALID", `config invalid at ${checked.path}`, { path: checked.path, reason: checked.reason, ...(checked.pin !== undefined ? { pin: checked.pin } : {}) } as JsonObject);
    }
    return this._storeConfig(p.config as JsonObject, d(p, "autostart", PARAM_DEFAULTS.config_set.autostart), checked.pinsEcho);
  },
  config_get() {
    const cfg = this.storedConfig;
    return ok({ config: cfg, autostart: this._autostart(), pins_echo: this._configEcho() });
  },
  config_clear() {
    return this._clearConfig();
  },
  read_now(p) {
    return this._readNow(p.refs);
  },
  cal_set(p) {
    const { ref, ...rest } = p as { ref: string } & JsonObject;
    return this._setCal(ref, rest as JsonObject);
  },
};

export type { CountPulsesResult, Json };
