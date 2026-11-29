/**
 * The simulated electrical world: what each GPIO is tied to. Small, explicit
 * and configurable. A pin with no entry is open (floating).
 */
import type { CountPulsesResult, Level } from "./protocol";

export type PinTie =
  | { type: "open" }
  | { type: "ground" }
  | { type: "vcc" }
  /** A switch to ground (a button). Open when not pressed. */
  | { type: "switch_to_ground"; pressed: boolean }
  /** An LED with its resistor to ground. Electrically open from the board's side. */
  | { type: "led" }
  /** A resistor from the pin to 3V3. */
  | { type: "external_pullup" }
  /** An analog source. */
  | { type: "voltage"; mv: number }
  /**
   * A square wave, 50 % duty, `hz` per second, rising edges at `phase_us + k/hz`.
   * `glitches`: after each of the first `count` real edges, a spurious edge of
   * the same kind `offset_us` later.
   */
  | { type: "pulse_train"; hz: number; phase_us?: number; glitches?: { count: number; offset_us: number } };

export interface SimI2cDevice {
  /** `"0x76"`. */
  address: string;
  /** Register bytes by register address, `"0xd0"` to bytes. */
  regs: Record<string, number[]>;
}

export interface SimWorld {
  ties: Record<number, PinTie>;
  /** Pairs of GPIOs with a wire between them. */
  shorts: [number, number][];
  i2c: {
    sda: number;
    scl: number;
    externalPullups: boolean;
    stuck?: "sda_low" | "scl_low";
    devices: SimI2cDevice[];
  } | null;
  hx711: {
    dout: number;
    sck: number;
    ready: boolean;
    ready_ms: number;
    baseline: number;
    noise_pp: number;
    saturate: boolean;
    samples_per_s: number;
  } | null;
  echo: {
    trig: number;
    echo: number;
    /** Echo high time. `null`: nothing answers. */
    echo_us: number | null;
    jitter_us: number;
    stuck_high: boolean;
  } | null;
  /** The supply cannot carry a servo: a sweep browns the board out. */
  brownoutOnServo: boolean;
  /** Run-mode device refs that stop answering. */
  silentDevices: string[];
  /** Peak-to-peak noise added to each ADC sample, in mV. Default 6. */
  adcNoiseMv: number;
}

export function emptyWorld(): SimWorld {
  return { ties: {}, shorts: [], i2c: null, hx711: null, echo: null, brownoutOnServo: false, silentDevices: [], adcNoiseMv: 6 };
}

// ---------------------------------------------------------------------------
// Pulse counting

export interface CountParams {
  edge: "rising" | "falling" | "both";
  window_ms: number;
  glitch_us: number;
  stop_after: number;
}

export interface TrainEdge {
  t: number; // microseconds
  kind: "rising" | "falling";
  spurious: boolean;
}

function firstAfterZero(base: number, period: number): number {
  let t = base - Math.floor(base / period) * period;
  if (t <= 0) t += period;
  return t;
}

/** Signal level of a pulse train at time `t` (microseconds). */
export function trainLevel(tie: Extract<PinTie, { type: "pulse_train" }>, t: number): Level {
  const T = 1e6 / tie.hz;
  const x = (((t - (tie.phase_us ?? 0)) % T) + T) % T;
  return x < T / 2 ? 1 : 0;
}

/** Real and spurious edges of a train in (0, until], time ordered. */
export function trainEdges(tie: Extract<PinTie, { type: "pulse_train" }>, until: number, kinds: "rising" | "falling" | "both"): TrainEdge[] {
  const T = 1e6 / tie.hz;
  const phase = tie.phase_us ?? 0;
  const out: TrainEdge[] = [];
  const add = (kind: "rising" | "falling", base: number): void => {
    let n = 0;
    for (let t = firstAfterZero(base, T); t <= until; t += T) {
      out.push({ t, kind, spurious: false });
      if (tie.glitches !== undefined && n < tie.glitches.count) {
        const g = t + tie.glitches.offset_us;
        if (g <= until) out.push({ t: g, kind, spurious: true });
      }
      n++;
    }
  };
  if (kinds !== "falling") add("rising", phase);
  if (kinds !== "rising") add("falling", phase + T / 2);
  out.sort((a, b) => a.t - b.t);
  return out;
}

export interface CountRun {
  result: CountPulsesResult;
  /** Accepted edge times in microseconds, for progress events. */
  accepted: number[];
}

/**
 * Count edges the way the contract describes. `untilUs` is the end of the
 * counting (the window, or the moment of a cancel). `overflowEdgesPerS` is the
 * edge rate beyond which the simulated board can no longer timestamp.
 */
export function simulateCount(
  tie: PinTie | undefined,
  constLevel: Level,
  p: CountParams,
  untilUs: number,
  overflowEdgesPerS: number,
): CountRun {
  const windowUs = p.window_ms * 1000;
  if (tie === undefined || tie.type !== "pulse_train") {
    const elapsed = Math.min(untilUs, windowUs) / 1000;
    return {
      accepted: [],
      result: {
        count: 0,
        elapsed_ms: elapsed,
        hz: 0,
        period_us: null,
        first_edge_ms: null,
        level_start: constLevel,
        level_end: constLevel,
        rejected: 0,
        stuck: constLevel === 1 ? "high" : "low",
        overflow: false,
      },
    };
  }
  const level_start = trainLevel(tie, 0);
  if (tie.hz * 2 > overflowEdgesPerS) {
    const s = untilUs / 1e6;
    const count = Math.floor((overflowEdgesPerS * s) / (p.edge === "both" ? 1 : 2));
    return {
      accepted: [],
      result: {
        count,
        elapsed_ms: untilUs / 1000,
        hz: round1((count * 1000) / (untilUs / 1000) / (p.edge === "both" ? 2 : 1)),
        period_us: null,
        first_edge_ms: null,
        level_start,
        level_end: trainLevel(tie, untilUs),
        rejected: 0,
        stuck: null,
        overflow: true,
      },
    };
  }
  const edges = trainEdges(tie, untilUs, p.edge);
  const acceptedEdges: TrainEdge[] = [];
  const lastByKind: Partial<Record<"rising" | "falling", number>> = {};
  let rejected = 0;
  let endUs = untilUs;
  for (const e of edges) {
    const last = lastByKind[e.kind];
    if (last !== undefined && e.t - last < p.glitch_us) {
      rejected++;
      continue;
    }
    lastByKind[e.kind] = e.t;
    acceptedEdges.push(e);
    if (p.stop_after > 0 && acceptedEdges.length >= p.stop_after) {
      endUs = Math.min(untilUs, Math.ceil(e.t / 1000) * 1000);
      break;
    }
  }
  const count = acceptedEdges.length;
  const elapsedMs = endUs / 1000;
  const gaps: number[] = [];
  for (const kind of ["rising", "falling"] as const) {
    const ts = acceptedEdges.filter((e) => e.kind === kind).map((e) => Math.round(e.t / 10) * 10);
    for (let i = 1; i < ts.length; i++) gaps.push(ts[i]! - ts[i - 1]!);
  }
  const period_us =
    gaps.length === 0
      ? null
      : { min: Math.min(...gaps), avg: Math.round(gaps.reduce((a, b) => a + b, 0) / gaps.length), max: Math.max(...gaps) };
  const anyRealChange = trainEdges(tie, endUs, "both").length > 0;
  return {
    accepted: acceptedEdges.map((e) => e.t),
    result: {
      count,
      elapsed_ms: elapsedMs,
      hz: elapsedMs === 0 ? 0 : round1(((count * 1000) / elapsedMs) / (p.edge === "both" ? 2 : 1)),
      period_us,
      first_edge_ms: count === 0 ? null : round1(Math.round(acceptedEdges[0]!.t / 10) * 10 / 1000),
      level_start,
      level_end: trainLevel(tie, endUs),
      rejected,
      stuck: count === 0 && !anyRealChange ? (level_start === 1 ? "high" : "low") : null,
      overflow: false,
    },
  };
}

function round1(x: number): number {
  return Math.round(x * 10) / 10;
}
