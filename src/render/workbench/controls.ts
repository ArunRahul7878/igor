/**
 * The controls of a powered bench: one for every input the plan's rules (and displays) read,
 * derived from the part cards only (`compose` reads the card's own readings, units and ranges).
 * No part is named here. A reading whose card states no range cannot be driven honestly, so its
 * control is `simulated: false` with one plain line; the screen shows it disabled.
 */
import { behaviourOptions, conditionWords, defaultValue } from "../../compose";
import type { ActionOption, ReadingOption } from "../../compose";
import type { Cmp } from "../../compose/types";
import type { RuleFire } from "../../lab";
import type { BenchSpec } from "./spec";

export const CANNOT_SIMULATE = "IGOR cannot simulate this part yet";

export interface Control {
  /** `REF.reading`, the key the lab reads. */
  readonly key: string;
  readonly ref: string;
  readonly reading: string;
  /** "Soil sensor moisture". */
  readonly label: string;
  /** The card's unit as a person reads it: "mV", "cm", "%". */
  readonly unitText: string;
  readonly unit: string;
  readonly min: number;
  readonly max: number;
  readonly step: number;
  readonly initial: number;
  /** The card's own words for the reading. */
  readonly hint: string;
  /** What each end of the slider means, in the card's words, or null. */
  readonly ends: readonly [string, string] | null;
  /** False: the card states no range, so the lab has nothing honest to drive. */
  readonly simulated: boolean;
  readonly why: string | null;
}

const PRESSED = (r: ReadingOption): boolean => r.kind === "bool" && r.reading === "pressed";

/** Ends of the scale in the card's words: "0 = dry air, 100 = in water" or "Higher is drier". */
function endsOf(hint: string): readonly [string, string] | null {
  const m = /0\s*=\s*([^,.;]+?)\s*,\s*100\s*=\s*([^,.;]+)/i.exec(hint);
  if (m !== null) return [m[1], m[2]];
  const h = /higher is ([a-z ]+?)(?:[.,;]|$)/i.exec(hint);
  return h === null ? null : ["lower", h[1]];
}

/** The readings the plan's rules and displays read, except buttons (those have their own hold control). */
export function readKeys(spec: BenchSpec): string[] {
  const b = spec.plan.behavior as { rules?: { when?: { reading?: string } }[]; display?: { lines?: string[] }[] } | undefined;
  const out = new Set<string>();
  for (const r of b?.rules ?? []) if (r.when?.reading !== undefined) out.add(r.when.reading);
  for (const d of b?.display ?? []) for (const line of d.lines ?? []) for (const m of line.matchAll(/\{([A-Za-z0-9_]+\.[A-Za-z0-9_]+)(?::\d+)?\}/g)) out.add(m[1]);
  return [...out];
}

export function controlsOf(spec: BenchSpec): Control[] {
  const opts = behaviourOptions(spec.plan.parts, spec.library);
  const out: Control[] = [];
  for (const key of readKeys(spec)) {
    const r = opts.readings.find((x) => `${x.ref}.${x.reading}` === key);
    if (r === undefined || PRESSED(r)) continue;
    const label = `${r.partName} ${r.label}`;
    const base = { key, ref: r.ref, reading: r.reading, label, unitText: r.unitText, unit: r.unit, hint: r.description, ends: r.kind === "bool" ? (["off", r.label] as const) : endsOf(r.description), step: r.step };
    if (r.kind === "bool") out.push({ ...base, min: 0, max: 1, initial: 0, simulated: true, why: null });
    else if (r.min === undefined || r.max === undefined) out.push({ ...base, min: 0, max: 0, initial: 0, simulated: false, why: CANNOT_SIMULATE });
    else out.push({ ...base, min: r.min, max: r.max, initial: defaultValue(r), simulated: true, why: null });
  }
  return out;
}

export function initialReadings(controls: readonly Control[]): Map<string, number> {
  return new Map(controls.filter((c) => c.simulated).map((c) => [c.key, c.initial]));
}

/** One rule as words, with its live value and which half is true now. */
export interface RuleView {
  readonly index: number;
  readonly condition: string;
  /** "pressed", "1.5 V" ...: the live value, or null when no control gives one. */
  readonly live: string | null;
  readonly then: string;
  readonly otherwise: string | null;
  /** The half that is true now, or null when the rule cannot be evaluated. */
  readonly active: "then" | "otherwise" | null;
  /** The plan waits this long before acting. */
  readonly holdMs: number;
  /** The condition holds but the wait is not over: the rule has not acted yet. */
  readonly waiting: boolean;
}

/** A length of time in the plainest unit ("500 ms", "2 s", "10 minutes"). */
export function durationWords(ms: number): string {
  const n = (x: number) => String(Number(x.toFixed(1)));
  if (ms < 1000) return `${n(ms)} ms`;
  if (ms < 120_000) return `${n(ms / 1000)} s`;
  if (ms < 7_200_000) return `${n(ms / 60_000)} minutes`;
  return `${n(ms / 3_600_000)} hours`;
}

const UNIT_MS: Record<string, number> = { ms: 1, s: 1000, min: 60_000, h: 3_600_000 };
const UNIT_TEXT: Record<string, string> = { deg: "°", pct: "%", mv: " mV", v: " V", hz: " Hz", cm: " cm" };

/**
 * An action in plain words with units, read from the parameter keys of the card's action ("off_ms", "for_s", "count"):
 * "buzzer beeps every 2 s", "buzzer beeps 3 times, every 2 s", "buzzer quiet for 10 minutes", "servo set angle to 90°".
 * No raw parameter lists.
 */
export function plainAction(opt: ActionOption, params: Readonly<Record<string, number>> = {}): string {
  const value = (key: string): number => params[key] ?? opt.params.find((p) => p.key === key)?.default ?? 0;
  const keys = new Set(opt.params.map((p) => p.key));
  const verb = opt.action === "mute" ? "quiet" : opt.action === "beep" ? "beeps" : opt.label;
  const parts: string[] = [];
  if (keys.has("count") && value("count") > 0) parts.push(`${trim(value("count"))} ${value("count") === 1 ? "time" : "times"}`);
  if (keys.has("on_ms") && keys.has("off_ms")) parts.push(`every ${durationWords(value("on_ms") + value("off_ms"))}`);
  for (const p of opt.params) {
    if (p.key === "count" || p.key === "on_ms" || p.key === "off_ms") continue;
    const m = /^(.*)_(ms|s|min|h|deg|pct|mv|v|hz|cm)$/.exec(p.key);
    const v = value(p.key);
    if (m === null) { parts.push(`${p.label.replace(/ \(.*\)$/, "")} ${trim(v)}`); continue; }
    const [, name, unit] = m;
    if (UNIT_MS[unit] !== undefined) parts.push(name === "for" ? `for ${durationWords(v * UNIT_MS[unit])}` : `${name.replace(/_/g, " ")} ${durationWords(v * UNIT_MS[unit])}`);
    else parts.push(`${name === "angle" ? "to " : `${name.replace(/_/g, " ")} `}${trim(v)}${UNIT_TEXT[unit]}`);
  }
  return `${opt.partName} ${verb}${parts.length === 0 ? "" : ` ${parts.join(", ")}`}`;
}

interface RuleShape {
  when?: { reading?: string; op?: string; value?: number; for_ms?: number };
  then?: { target?: string; action?: string; params?: Record<string, number> }[];
  otherwise?: { target?: string; action?: string; params?: Record<string, number> }[];
}

const trim = (n: number): string => String(Number(n.toFixed(2)));

export function ruleViews(spec: BenchSpec, fires: readonly RuleFire[]): RuleView[] {
  const opts = behaviourOptions(spec.plan.parts, spec.library);
  const rules = (spec.plan.behavior as { rules?: RuleShape[] } | undefined)?.rules ?? [];
  const words = (list: RuleShape["then"]): string =>
    (list ?? [])
      .map((a) => {
        const opt: ActionOption | undefined = opts.actions.find((x) => x.ref === a.target && x.action === a.action);
        return opt === undefined ? `${a.target ?? "?"} ${a.action ?? "?"}` : plainAction(opt, a.params);
      })
      .join(", ");
  return rules.flatMap((rule, index) => {
    const key = rule.when?.reading ?? "";
    const r = opts.readings.find((x) => `${x.ref}.${x.reading}` === key);
    if (r === undefined || rule.when?.value === undefined) return [];
    const fire = fires.find((f) => f.index === index);
    const live = fire?.value === null || fire === undefined ? null : r.kind === "bool" ? (fire.value >= 0.5 ? r.label : `not ${r.label}`) : `${trim(fire.value)}${r.unitText === "" ? "" : r.unitText === "%" ? "%" : ` ${r.unitText}`}`;
    return [{
      index,
      condition: conditionWords(r, (rule.when.op ?? "eq") as Cmp, rule.when.value),
      live,
      then: words(rule.then),
      otherwise: rule.otherwise === undefined || rule.otherwise.length === 0 ? null : words(rule.otherwise),
      active: fire?.holds === null || fire === undefined ? null : fire.holds && !fire.waiting ? "then" : "otherwise",
      holdMs: fire?.holdMs ?? 0,
      waiting: fire?.waiting ?? false,
    } satisfies RuleView];
  });
}

/** The longest wait any rule of the plan has before it acts, in ms (0 when none waits). */
export function maxHoldMs(spec: BenchSpec): number {
  const rules = (spec.plan.behavior as { rules?: RuleShape[] } | undefined)?.rules ?? [];
  return Math.max(0, ...rules.map((r) => (typeof r.when?.for_ms === "number" ? r.when.for_ms : 0)));
}
