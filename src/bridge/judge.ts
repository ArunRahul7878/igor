/**
 * Pass or fail of one stage-check step (spec firmware-and-bridge task 3.2).
 * The board measures and the host judges, from the card's `self_test.pass` and
 * the gate's `expect` only. The table below says, per pass key, which answer
 * field it compares with and how; it holds no numbers (planner gap 2: this is
 * the key vocabulary per method). A key the table does not know fails closed
 * with `PASS_KEY_UNKNOWN`. Powered gates compare through `src/rules`'
 * `contains`, after one unit conversion. Pure.
 */
import { contains, interval } from "../rules";
import type { Json, JsonObject } from "./protocol";
import type { Expectation, StageCheckStep } from "./stage-steps";

export type Verdict = { status: "passed" } | { status: "failed"; code: string; detail?: JsonObject } | { status: "unknown" };

/** What the board and the person answered for one step. */
export interface StepAnswers {
  /** The board's result (`res`) of the step's command, when there was one. */
  res?: JsonObject;
  /** `hx711-read`: the two results, at rest then pressed. */
  rest?: JsonObject;
  pressed?: JsonObject;
  /** `adc-range`: one `adc_read` result per phase, by phase name. */
  phases?: Record<string, JsonObject>;
  /** The person's yes or no, for `user_confirms` and `needs_user`. Absent or null: not answered. */
  confirmed?: boolean | null;
  /** A typed meter value or a board reading, in its unit. */
  value?: { amount: number; unit: "mV" | "V" | "mA" | "ohm" } | null;
  /** A `boot` event with `reset_reason: "brownout"` arrived during the command. */
  brownout?: boolean;
  /** The board refused the command (`ok:false`). Only the code is ever read. */
  error?: { code: string };
}

type KeyCheck = "pass" | "fail" | "unknown";
type KeyRule = (limit: Json, a: StepAnswers, all: JsonObject) => KeyCheck;

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const list = (v: Json): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string").map((x) => x.toLowerCase()) : []);
const lower = (v: unknown): string | null => (typeof v === "string" ? v.toLowerCase() : null);
const bool = (ok: boolean): KeyCheck => (ok ? "pass" : "fail");
const atLeast = (have: number | null, limit: Json): KeyCheck => (have === null || num(limit) === null ? "unknown" : bool(have >= num(limit)!));
const atMost = (have: number | null, limit: Json): KeyCheck => (have === null || num(limit) === null ? "unknown" : bool(have <= num(limit)!));

function countValid(a: StepAnswers, all: JsonObject): number | null {
  if (!Array.isArray(a.res?.echoes_us)) return null;
  const lo = num(all.echo_us_min);
  const hi = num(all.echo_us_max);
  return (a.res!.echoes_us as Json[]).map(num).filter((e): e is number => e !== null && (lo === null || e >= lo) && (hi === null || e <= hi)).length;
}
function validEchoes(a: StepAnswers, all: JsonObject): KeyCheck {
  const v = countValid(a, all);
  return v === null ? "unknown" : bool(v >= 1);
}

/** One rule per pass key. The limits come from the card's `pass`, never from here. */
export const PASS_KEYS: Record<string, KeyRule> = {
  found_one_of: (l, a) => {
    const addr = lower(a.res?.address);
    return a.res === undefined ? "unknown" : bool(addr !== null && list(l).includes(addr));
  },
  id_one_of: (l, a) => {
    const data = a.res?.data;
    const first = Array.isArray(data) ? lower(data[0]) : null;
    return a.res === undefined ? "unknown" : bool(first !== null && list(l).includes(first));
  },
  // Valid echoes are the non-null ones inside [echo_us_min, echo_us_max] (whichever the card gives).
  echo_us_min: (_l, a, all) => validEchoes(a, all),
  echo_us_max: (_l, a, all) => validEchoes(a, all),
  min_valid_of_repeats: (l, a, all) => {
    const v = countValid(a, all);
    return v === null ? "unknown" : atLeast(v, l);
  },
  noise_pp_max_counts: (l, a) => atMost(num((a.rest ?? a.res)?.noise_pp), l),
  press_delta_min_counts: (l, a) => {
    const r = num(a.rest?.mean);
    const p = num(a.pressed?.mean);
    return r === null || p === null ? "unknown" : atLeast(Math.abs(p - r), l);
  },
  not_saturated: (l, a) => {
    const rs = [a.rest, a.pressed, a.res].filter((x): x is JsonObject => x !== undefined);
    return rs.length === 0 ? "unknown" : bool(rs.every((r) => (r.saturated === true) !== (l === true)));
  },
  not_stuck: (l, a) => {
    const rs = [a.rest, a.pressed, a.res].filter((x): x is JsonObject => x !== undefined);
    return rs.length === 0 ? "unknown" : bool(rs.every((r) => (r.stuck === true) !== (l === true)));
  },
  ready: (l, a) => {
    const rs = [a.rest, a.pressed, a.res].filter((x): x is JsonObject => x !== undefined);
    return rs.length === 0 ? "unknown" : bool(rs.every((r) => (r.ready === true) === (l === true)));
  },
  min_count: (l, a) => atLeast(num(a.res?.count), l),
  edge_seen: (l, a) => (a.res === undefined ? "unknown" : bool((a.res.edge_seen === true) === (l === true))),
  idle_level: (l, a) => (a.res === undefined ? "unknown" : bool(num(a.res.idle_level) === num(l))),
  no_brownout: (l, a) => bool((a.brownout === true) !== (l === true)),
  user_confirms: (l, a) => (a.confirmed === undefined || a.confirmed === null ? "unknown" : bool(a.confirmed === (l === true))),
  phases: (l, a) => {
    const names = list(l);
    if (names.length === 0) return "fail";
    return names.every((n) => a.phases?.[n] !== undefined) ? "pass" : "unknown";
  },
  wet_drop_min_mv: (l, a, all) => {
    const names = list(all.phases ?? []);
    if (names.length < 2) return "fail";
    const first = num(a.phases?.[names[0]!]?.mv);
    const last = num(a.phases?.[names[names.length - 1]!]?.mv);
    return first === null || last === null ? "unknown" : atLeast(first - last, l);
  },
};

/** `<phase>_mv_min` and `<phase>_mv_max`, for phases the card names. */
function phaseKey(key: string, all: JsonObject): KeyRule | null {
  const m = /^([a-z][a-z0-9]*)_mv_(min|max)$/.exec(key);
  if (m === null || !list(all.phases ?? []).includes(m[1]!)) return null;
  const phase = m[1]!;
  return (l, a) => {
    const r = a.phases?.[phase];
    if (r === undefined) return "unknown";
    if (r.clipped === true) return "unknown";
    return m[2] === "min" ? atLeast(num(r.mv), l) : atMost(num(r.mv), l);
  };
}

/** The one unit conversion: a value into the unit of the gate's expectation. */
export function inUnit(value: { amount: number; unit: string }, unit: Expectation["unit"]): number | null {
  if (value.unit === unit) return value.amount;
  if (value.unit === "mV" && unit === "V") return value.amount / 1000;
  if (value.unit === "V" && unit === "mV") return value.amount * 1000;
  return null;
}

export function judgeStep(step: StageCheckStep, answers: StepAnswers): Verdict {
  if (answers.error !== undefined) return { status: "failed", code: answers.error.code };
  switch (step.kind) {
    case "hello":
    case "config":
      return { status: "unknown" };
    case "manual_only":
      return { status: "unknown" };
    case "short_scan": {
      const r = answers.res;
      if (r === undefined) return { status: "unknown" };
      const shorts = Array.isArray(r.shorts) ? r.shorts : [];
      const low = Array.isArray(r.stuck_low) ? r.stuck_low : [];
      const high = Array.isArray(r.stuck_high) ? r.stuck_high : [];
      if (shorts.length > 0) return { status: "failed", code: "SHORT_FOUND", detail: { shorts } };
      if (low.length > 0 || high.length > 0) return { status: "failed", code: "PIN_STUCK", detail: { stuck_low: low, stuck_high: high } };
      return { status: "passed" };
    }
    case "line_probe": {
      const r = answers.res;
      if (r === undefined) return { status: "unknown" };
      return r.state === "pulled_or_driven_high" ? { status: "passed" } : { status: "failed", code: "PULLUP_NOT_SEEN", detail: { state: r.state ?? null } };
    }
    case "card_self_test": {
      let unknown = false;
      for (const [key, limit] of Object.entries(step.pass)) {
        const rule = PASS_KEYS[key] ?? phaseKey(key, step.pass);
        if (rule === null || rule === undefined) return { status: "failed", code: "PASS_KEY_UNKNOWN", detail: { card: step.card, key } };
        const c = rule(limit, answers, step.pass);
        if (c === "fail") return { status: "failed", code: "SELF_TEST_FAILED", detail: { card: step.card, key } };
        if (c === "unknown") unknown = true;
      }
      if (step.needsUser && answers.confirmed !== true) {
        if (answers.confirmed === false) return { status: "failed", code: "PERSON_SAID_NO", detail: { card: step.card } };
        unknown = true;
      }
      return unknown ? { status: "unknown" } : { status: "passed" };
    }
    case "powered_gate": {
      if (step.expect === null || !(step.expect.min <= step.expect.max)) return { status: "unknown" };
      const v = answers.value;
      if (v === undefined || v === null) return { status: "unknown" };
      const x = inUnit(v, step.expect.unit);
      if (x === null || !Number.isFinite(x)) return { status: "unknown" };
      return contains(interval(step.expect.min, step.expect.max), x) ? { status: "passed" } : { status: "failed", code: "READING_OUT_OF_RANGE", detail: { value: x, unit: step.expect.unit } };
    }
  }
}
