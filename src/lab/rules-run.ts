/**
 * The plan's behaviour rules, evaluated for one moment (spec 5 extension: inputs you can move).
 * Pure. No part is named here: a rule reads `REF.reading`, a reading's value is a button held
 * (`REF.pressed`) or a number the caller gives (a slider, a test). A rule whose reading has no
 * value is skipped, never guessed.
 *
 * A rule's `for_ms` is a delay in the real firmware. The lab shows the steady state (as if the
 * condition has already held that long) and reports `holdMs` so a screen can say so.
 */
import type { IGORPlan } from "../parts";

/**
 * A reading key a screen may add to `readings` to run a rule's `for_ms` delay: the milliseconds its conditions have
 * held so far. A rule whose condition holds but whose `for_ms` is longer than this is still waiting and has not acted.
 * With no such reading the lab shows the steady state, as if the delay had passed.
 */
export const WAITED_MS = "@waited_ms";

/** Values of readings by `REF.reading`. */
export type Readings = ReadonlyMap<string, number>;

interface RuleShape {
  when?: { reading?: string; op?: string; value?: unknown; for_ms?: unknown };
  then?: ActionShape[];
  otherwise?: ActionShape[];
}
interface ActionShape {
  target?: string;
  action?: string;
  params?: Record<string, unknown>;
}

/** What one rule did at this moment. */
export interface RuleFire {
  readonly index: number;
  readonly reading: string;
  /** The reading's value (1/0 for a button), or null when nothing gave one. */
  readonly value: number | null;
  /** Whether the condition holds; null when the value is missing (rule skipped). */
  readonly holds: boolean | null;
  /** The delay the real plan waits before acting, 0 if none. */
  readonly holdMs: number;
  /** The condition holds but its delay has not passed yet (only when `WAITED_MS` is given). */
  readonly waiting: boolean;
}

/** What a target is told to do: the last rule that spoke wins. */
export interface Command {
  readonly action: string;
  readonly params: Readonly<Record<string, number>>;
  readonly rule: number;
  readonly branch: "then" | "otherwise";
}

function compare(op: string | undefined, a: number, b: number): boolean | null {
  switch (op) {
    case "lt": return a < b;
    case "le": return a <= b;
    case "gt": return a > b;
    case "ge": return a >= b;
    case "eq": return a === b;
    case "ne": return a !== b;
    default: return null;
  }
}

/** Value of `REF.reading`: a button is 1 while held; anything else comes from `readings`. */
export function readingValue(plan: IGORPlan, held: ReadonlySet<string>, readings: Readings, key: string): number | null {
  const [ref, what] = key.split(".");
  if (what === "pressed" && plan.parts.some((p) => p.ref === ref)) return held.has(ref) ? 1 : 0;
  const v = readings.get(key);
  return v === undefined || !Number.isFinite(v) ? null : v;
}

export function evaluateRules(plan: IGORPlan, held: ReadonlySet<string>, readings: Readings): { commands: Map<string, Command>; fires: RuleFire[] } {
  const rules = (plan.behavior as { rules?: RuleShape[] } | undefined)?.rules ?? [];
  const commands = new Map<string, Command>();
  const fires: RuleFire[] = [];
  rules.forEach((rule, index) => {
    const reading = rule.when?.reading ?? "";
    const want = rule.when?.value;
    const value = readingValue(plan, held, readings, reading);
    const holdRaw = rule.when?.for_ms;
    const holdMs = typeof holdRaw === "number" && holdRaw > 0 ? holdRaw : 0;
    const holds = value === null || typeof want !== "number" ? null : compare(rule.when?.op, value, want);
    const waited = readings.get(WAITED_MS);
    const waiting = holds === true && holdMs > 0 && waited !== undefined && waited < holdMs;
    fires.push({ index, reading, value, holds, holdMs, waiting });
    if (holds === null) return;
    const acts = holds && !waiting;
    const branch = acts ? "then" : "otherwise";
    for (const a of (acts ? rule.then : rule.otherwise) ?? []) {
      if (a.target === undefined || a.action === undefined) continue;
      const params: Record<string, number> = {};
      for (const [k, v] of Object.entries(a.params ?? {})) if (typeof v === "number") params[k] = v;
      commands.set(a.target, { action: a.action, params, rule: index, branch });
    }
  });
  return { commands, fires };
}

/** A display's lines with `{REF.reading:decimals}` filled from `readings`; a reading with no value prints `--`. */
export function displayLines(lines: readonly string[], plan: IGORPlan, held: ReadonlySet<string>, readings: Readings): string[] {
  return lines.map((line) =>
    line.replace(/\{([A-Za-z0-9_]+\.[A-Za-z0-9_]+)(?::(\d+))?\}/g, (_m, key: string, dec: string | undefined) => {
      const v = readingValue(plan, held, readings, key);
      return v === null ? "--" : v.toFixed(dec === undefined ? 0 : Number(dec));
    }),
  );
}
