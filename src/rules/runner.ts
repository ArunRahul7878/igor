/**
 * Rule registry and runner. Each rule runs in try/catch: a throw becomes a
 * RULE_FAILED blocker. Output is sorted into one total order, so it does not
 * depend on the order of rules or of the plan's arrays.
 */
import type { IGORPlan } from "../parts";
import { REFUSAL_CODES, SEVERITY_RANK, defaultSeverity, harmRank } from "./problems";
import { netlistRule } from "./netlist";
import { dataMissingRule } from "./refuse";
import { resolutionRule } from "./resolve";
import { pinsRule } from "./rules/pins";
import { levelsRule } from "./rules/levels";
import { loadsRule } from "./rules/loads";
import { budgetRule } from "./rules/budget";
import { i2cRule } from "./rules/i2c";
import { analogRule } from "./rules/analog";
import { digitalRule } from "./rules/digital";
import { passivesRule } from "./rules/passives";
import { supplyRule } from "./rules/supply";
import { recipesRule } from "./recipes/actions";
import { gatesRule } from "./gates/generate";
import { coverageRule } from "./gates/coverage";
import type { ResolutionResult } from "./resolve";
import type {
  CheckResult,
  ConstraintReport,
  GatePhase,
  GateRequirement,
  JsonValue,
  Netlist,
  Problem,
  RuleContext,
  SupplyAssignment,
} from "./types";

/** What a rule sees. Later groups add the resolved plan and the netlist. */
export interface Model {
  plan: IGORPlan;
  context: RuleContext;
  netlist: Netlist | null;
  /** Set by `buildModel`. Later rules read the resolved plan from here. */
  resolution?: ResolutionResult;
}

export interface RuleOutput {
  problems?: Problem[];
  constraints?: ConstraintReport[];
  gates?: GateRequirement[];
  supply?: SupplyAssignment[];
  runtime?: { [ref: string]: { [key: string]: JsonValue } };
}

export interface Rule {
  /** Stable id, reported in `Problem.rule`. */
  id: string;
  run(model: Model): RuleOutput;
}

/** The registered generic rules. Later groups add to this list. */
export const RULES: readonly Rule[] = [
  resolutionRule,
  netlistRule,
  dataMissingRule,
  pinsRule,
  supplyRule,
  levelsRule,
  loadsRule,
  budgetRule,
  i2cRule,
  analogRule,
  digitalRule,
  passivesRule,
  // Recipes run after every generic rule and only add to the result.
  recipesRule,
  // Gate requirements read the resolved plan and netlist only.
  gatesRule,
  // Coverage: every damage fault needs a part-alone or unpowered gate that claims it.
  coverageRule,
];

const PHASE_SEQUENCE: readonly GatePhase[] = ["part-alone", "unpowered", "powered", "self-test"];
const PHASE_ORDER: Readonly<Record<GatePhase, number>> = Object.fromEntries(
  PHASE_SEQUENCE.map((phase, index) => [phase, index]),
) as Record<GatePhase, number>;

/** Code-unit comparison: the same order on every machine. */
function compareText(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

/** Refusals keep their documented order (Requirement 4.5); other codes tie at the end. */
function refusalRank(code: string): number {
  const index = (REFUSAL_CODES as readonly string[]).indexOf(code);
  return index < 0 ? REFUSAL_CODES.length : index;
}

export function compareProblems(a: Problem, b: Problem): number {
  // Harm first (can damage now, can damage over time, will not work, advice), then severity.
  return (
    harmRank(a) - harmRank(b) ||
    SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity] ||
    refusalRank(a.code) - refusalRank(b.code) ||
    compareText(a.code, b.code) ||
    compareText(a.endpoints[0] ?? "", b.endpoints[0] ?? "") ||
    compareText(a.rule, b.rule) ||
    compareText(a.refs.join(","), b.refs.join(",")) ||
    compareText(a.message, b.message)
  );
}

export function compareGates(a: GateRequirement, b: GateRequirement): number {
  return (
    PHASE_ORDER[a.phase] - PHASE_ORDER[b.phase] ||
    compareText(a.ref ?? "", b.ref ?? "") ||
    compareText(a.id, b.id)
  );
}

function ruleFailed(rule: Rule, error: unknown): Problem {
  const reason = error instanceof Error ? error.message : String(error);
  return {
    code: "RULE_FAILED",
    severity: defaultSeverity("RULE_FAILED"),
    refs: [],
    endpoints: [],
    message: `The check "${rule.id}" could not finish, so this plan cannot be called safe. Nothing was passed by guessing.`,
    reason,
    rule: rule.id,
    fix: null,
  };
}

export function buildResult(parts: {
  problems: Problem[];
  gates: GateRequirement[];
  constraints: ConstraintReport[];
  supply: SupplyAssignment[];
  runtime: { [ref: string]: { [key: string]: JsonValue } };
  netlist: Netlist | null;
}): CheckResult {
  // `dataFrom` is a set of ids: sorted, so the order of the plan's parts never shows (1.3).
  const problems = parts.problems
    .map((p) => (p.dataFrom === undefined ? p : { ...p, dataFrom: [...new Set(p.dataFrom)].sort(compareText) }))
    .sort(compareProblems);
  const codes: string[] = [];
  for (const p of problems) if (!codes.includes(p.code)) codes.push(p.code);
  return {
    buildable: !problems.some((p) => p.severity === "blocker"),
    problems,
    codes,
    netlist: parts.netlist,
    supply: [...parts.supply].sort((a, b) => compareText(a.ref, b.ref)),
    constraints: [...parts.constraints].sort((a, b) => compareText(a.id, b.id)),
    runtime: parts.runtime,
    gates: [...parts.gates].sort(compareGates),
  };
}

/** Runs the given rules over a model and merges their output into one sorted result. */
export function runRules(model: Model, rules: readonly Rule[]): CheckResult {
  const problems: Problem[] = [];
  const gates: GateRequirement[] = [];
  const constraints: ConstraintReport[] = [];
  const supply: SupplyAssignment[] = [];
  const runtime: { [ref: string]: { [key: string]: JsonValue } } = {};

  for (const rule of rules) {
    try {
      const out = rule.run(model);
      problems.push(...(out.problems ?? []));
      gates.push(...(out.gates ?? []));
      constraints.push(...(out.constraints ?? []));
      supply.push(...(out.supply ?? []));
      for (const [ref, values] of Object.entries(out.runtime ?? {})) {
        runtime[ref] = { ...runtime[ref], ...values };
      }
    } catch (error) {
      problems.push(ruleFailed(rule, error));
    }
  }

  return buildResult({
    problems,
    gates,
    constraints,
    supply,
    runtime,
    netlist: model.netlist,
  });
}
