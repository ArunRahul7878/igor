/**
 * Rule registry and runner. Each rule runs in try/catch: a throw becomes a
 * RULE_FAILED blocker. Output is sorted into one total order, so it does not
 * depend on the order of rules or of the plan's arrays.
 */
import type { IGORPlan } from "../parts";
import { SEVERITY_RANK, defaultSeverity } from "./problems";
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
export const RULES: readonly Rule[] = [];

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

export function compareProblems(a: Problem, b: Problem): number {
  return (
    SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity] ||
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
  const problems = [...parts.problems].sort(compareProblems);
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
