/**
 * Worst-case analyzer. A constraint is a function of a corner: one choice of
 * minimum or maximum for every toleranced quantity it depends on. The analyzer
 * evaluates it at every corner, reports the worst value, the limit, the margin
 * and the corner, and turns violations into problems.
 *
 * - Safety constraint violated at any corner: blocker naming the corner and the worst value.
 * - Function constraint violated at any corner: warning with the margin.
 * - Function constraint that holds with a thin margin: MARGIN_TIGHT info.
 * - A tolerance that is not available is assumed (resistor +-10 %, full supply range)
 *   and DATA_ASSUMED says so.
 *
 * Pure: limits and ranges come from the caller (cards and board profile).
 * Rounding goes toward safety: a maximum rounds up, a minimum rounds down.
 */
import { ANALYSIS_THRESHOLDS } from "./defaults";
import { corners } from "./corners";
import type { Corner, Quantity } from "./corners";
import {
  REPORT_DECIMALS,
  interval,
  marginAbove,
  marginBelow,
  roundMaxUp,
  roundMinDown,
  withTolerance,
} from "./interval";
import type { Interval } from "./interval";
import { defaultSeverity } from "./problems";
import type { ConstraintReport, Problem } from "./types";

const MV_PER_V = 1000;
const PCT = 100;

export type ConstraintUnit = "V" | "mA" | "ohm" | "ratio";

export interface ConstraintSpec {
  /** Stable id of the constraint, unique in one check. */
  id: string;
  kind: "safety" | "function";
  ref?: string;
  /** Toleranced quantities the value depends on. At most 12. */
  quantities: readonly Quantity[];
  /** The value at one corner. Must be a pure function of the corner. */
  evaluate(corner: Corner): number;
  /** `max`: the value must stay at or below `limit`. `min`: at or above. */
  direction: "max" | "min";
  limit: number;
  unit: ConstraintUnit;
  /** Problem code used when the constraint is violated. */
  code: string;
  /** Rule id, or `recipe:<id>`. */
  rule: string;
  refs?: readonly string[];
  endpoints?: readonly string[];
  /** What is measured, in plain words: "the voltage on board.D19". */
  what: string;
  /** For MARGIN_TIGHT: the change that would widen a thin margin. */
  widenHint?: string;
  /** Fields that were assumed to build the quantities (see `assumedFieldProblems`). */
  assumed?: readonly AssumedField[];
}

export interface AssumedField {
  field: string;
  value: string;
  ref?: string;
}

export interface ConstraintEvaluation {
  report: ConstraintReport;
  /** Interval that contains the value at every corner. */
  range: Interval;
  violated: boolean;
  /** Function constraint that holds with a thin margin. */
  tight: boolean;
  problems: Problem[];
}

function compareText(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

function sortedRefs(values: readonly string[] | undefined): string[] {
  return [...(values ?? [])].sort(compareText);
}

function unitSuffix(unit: ConstraintUnit): string {
  return unit === "ratio" ? "" : ` ${unit}`;
}

function formatNumber(v: number): string {
  if (!Number.isFinite(v)) return v > 0 ? "more than any limit" : "less than any limit";
  return String(roundMaxUp(Math.abs(v), REPORT_DECIMALS) * Math.sign(v));
}

export function describeCorner(corner: Corner): string {
  const keys = Object.keys(corner).sort(compareText);
  if (keys.length === 0) return "no tolerances";
  return keys.map((k) => `${k} = ${formatNumber(corner[k])}`).join(", ");
}

/** Margin in the constraint's own unit, rounded down. Negative when the limit is missed. */
function marginOf(spec: ConstraintSpec, worst: number): number {
  if (!Number.isFinite(worst)) return -Infinity;
  return spec.direction === "max"
    ? marginBelow(spec.limit, worst, REPORT_DECIMALS)
    : marginAbove(worst, spec.limit, REPORT_DECIMALS);
}

function isTight(spec: ConstraintSpec, margin: number): boolean {
  if (spec.kind !== "function" || margin < 0) return false;
  const pct = (Math.abs(spec.limit) * ANALYSIS_THRESHOLDS.tight_margin_pct) / PCT;
  if (spec.unit === "V") {
    return margin < ANALYSIS_THRESHOLDS.tight_margin_mv / MV_PER_V || margin < pct;
  }
  return margin < pct;
}

function marginText(spec: ConstraintSpec, margin: number): string {
  if (spec.unit === "V") {
    return `${formatNumber(roundMinDown(margin * MV_PER_V, REPORT_DECIMALS))} mV`;
  }
  return `${formatNumber(margin)}${unitSuffix(spec.unit)}`;
}

/** Evaluates one constraint at every corner. Throws on a NaN value, so the runner reports RULE_FAILED. */
export function evaluateConstraint(spec: ConstraintSpec): ConstraintEvaluation {
  const all = corners(spec.quantities);
  let worst = spec.direction === "max" ? -Infinity : Infinity;
  let best = spec.direction === "max" ? Infinity : -Infinity;
  let worstCorner: Corner = all[0] ?? {};
  for (const corner of all) {
    const value = spec.evaluate(corner);
    if (Number.isNaN(value)) {
      throw new RangeError(`constraint ${spec.id}: value is NaN at ${describeCorner(corner)}`);
    }
    if (spec.direction === "max" ? value > worst : value < worst) {
      worst = value;
      worstCorner = corner;
    }
    if (spec.direction === "max" ? value < best : value > best) best = value;
  }

  // Rounding goes toward safety but never inside the raw extreme: the rounding helpers allow a
  // few ulps of slack, which could otherwise leave a corner value just outside the range.
  const worstRounded =
    spec.direction === "max"
      ? Math.max(worst, roundMaxUp(worst, REPORT_DECIMALS))
      : Math.min(worst, roundMinDown(worst, REPORT_DECIMALS));
  const bestRounded =
    spec.direction === "max"
      ? Math.min(best, roundMinDown(best, REPORT_DECIMALS))
      : Math.max(best, roundMaxUp(best, REPORT_DECIMALS));
  const range = interval(worstRounded, bestRounded);
  const margin = marginOf(spec, worstRounded);
  const violated = margin < 0;
  const tight = isTight(spec, margin);

  const report: ConstraintReport = {
    id: spec.id,
    kind: spec.kind,
    ...(spec.ref === undefined ? {} : { ref: spec.ref }),
    worst: worstRounded,
    limit: spec.limit,
    margin,
    corner: worstCorner,
  };

  const base = {
    refs: sortedRefs(spec.refs ?? (spec.ref === undefined ? [] : [spec.ref])),
    endpoints: sortedRefs(spec.endpoints),
    rule: spec.rule,
    fix: null,
  };
  const problems: Problem[] = [];
  const bound = spec.direction === "max" ? "above" : "below";
  const cornerText = describeCorner(worstCorner);

  if (violated && spec.kind === "safety") {
    problems.push({
      ...base,
      code: spec.code,
      severity: "blocker",
      message: `${capitalize(spec.what)} can reach ${formatNumber(worstRounded)}${unitSuffix(spec.unit)}, ${bound} the limit of ${formatNumber(spec.limit)}${unitSuffix(spec.unit)}.`,
      reason: `Worst corner: ${cornerText}.`,
    });
  } else if (violated) {
    problems.push({
      ...base,
      code: spec.code,
      severity: "warning",
      message: `${capitalize(spec.what)} can reach ${formatNumber(worstRounded)}${unitSuffix(spec.unit)}, ${marginText(spec, -margin)} ${bound} the limit of ${formatNumber(spec.limit)}${unitSuffix(spec.unit)}.`,
      reason: `Worst corner: ${cornerText}.`,
    });
  } else if (tight) {
    const hint = spec.widenHint === undefined ? "" : ` ${spec.widenHint}`;
    problems.push({
      ...base,
      code: "MARGIN_TIGHT",
      severity: defaultSeverity("MARGIN_TIGHT"),
      message: `${capitalize(spec.what)} has only ${marginText(spec, margin)} of margin at the worst case.${hint}`,
      reason: `Worst corner: ${cornerText}.`,
    });
  }

  return { report, range, violated, tight, problems };
}

function capitalize(text: string): string {
  return text.length === 0 ? text : text[0].toUpperCase() + text.slice(1);
}

/** Evaluates many constraints. Reports and problems keep the input order; the runner sorts them. */
export function analyzeConstraints(specs: readonly ConstraintSpec[]): {
  evaluations: ConstraintEvaluation[];
  reports: ConstraintReport[];
  problems: Problem[];
} {
  const evaluations = specs.map(evaluateConstraint);
  const problems: Problem[] = [];
  for (let i = 0; i < specs.length; i++) {
    problems.push(...evaluations[i].problems, ...assumedFieldProblems(specs[i]));
  }
  return { evaluations, reports: evaluations.map((e) => e.report), problems };
}

// ---------------------------------------------------------------------------
// Quantities with fallbacks (Requirement 13.5)
// ---------------------------------------------------------------------------

export interface ResistorRange {
  range: Interval;
  /** True when the card gave no tolerance and the default was used. */
  assumed: boolean;
}

/**
 * Resistance interval from a nominal value and a tolerance in percent.
 * A null or missing tolerance uses the assumed default and is flagged.
 */
export function resistorRange(nominalOhm: number, tolerancePct: number | null | undefined): ResistorRange {
  if (tolerancePct === null || tolerancePct === undefined || Number.isNaN(tolerancePct)) {
    return {
      range: withTolerance(nominalOhm, ANALYSIS_THRESHOLDS.assumed_resistor_tolerance_pct),
      assumed: true,
    };
  }
  return { range: withTolerance(nominalOhm, tolerancePct), assumed: false };
}

export interface SupplyRange {
  range: Interval;
  assumed: boolean;
}

/**
 * Voltage interval of a rail or output. When the board or card gives no range,
 * the full supply range is used instead and flagged. Never a typical value.
 */
export function voltageRange(
  given: Interval | null | undefined,
  fullSupplyRange: Interval,
): SupplyRange {
  if (given === null || given === undefined) return { range: fullSupplyRange, assumed: true };
  return { range: given, assumed: false };
}

/** DATA_ASSUMED info for each assumed field of a constraint. */
export function assumedFieldProblems(spec: Pick<ConstraintSpec, "assumed" | "rule" | "ref">): Problem[] {
  return (spec.assumed ?? []).map((a) => {
    const ref = a.ref ?? spec.ref;
    return {
      code: "DATA_ASSUMED",
      severity: defaultSeverity("DATA_ASSUMED"),
      refs: ref === undefined ? [] : [ref],
      endpoints: [],
      message: `No value for ${a.field}, so IGOR assumed ${a.value} and checked the worst case with it.`,
      reason: `Assumed ${a.field} = ${a.value}.`,
      rule: spec.rule,
      fix: null,
    };
  });
}
