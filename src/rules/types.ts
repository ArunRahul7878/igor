/**
 * Public types of src/rules. Pure types: no runtime code.
 * Imports only from the public entry of src/parts.
 */
import type {
  FailureHint,
  IGORPlan,
  Library,
  MeterCheck,
  SchemaValidator,
} from "../parts";

export type Severity = "blocker" | "warning" | "info";

/** Plain JSON value. Check results contain nothing else. */
export type JsonValue =
  | string
  | number
  | boolean
  | null
  | JsonValue[]
  | { [key: string]: JsonValue };

/** The input of a check besides the plan. */
export interface RuleContext {
  library: Library;
  validator: SchemaValidator;
}

/** One kind of single wiring mistake (same list as the `protects_against` field of a meter check). */
export type FaultClass = NonNullable<MeterCheck["protects_against"]>[number];

export type GatePhase = "part-alone" | "unpowered" | "powered" | "self-test";

// ---------------------------------------------------------------------------
// Fixes
// ---------------------------------------------------------------------------

export type PlanPartEntry = IGORPlan["parts"][number];

/**
 * Patch operations on a plan. A connection is addressed by its index in the
 * plan the fix was computed for; `applyFixes` resolves all indexes against that
 * original plan before changing anything.
 */
export type PatchOp =
  | { op: "move-end"; connection: number; end: "from" | "to"; to: string }
  | { op: "add-part"; part: PlanPartEntry }
  | { op: "add-connection"; from: string; to: string }
  | { op: "remove-connection"; connection: number }
  | { op: "set-variant"; ref: string; variant: string }
  | { op: "set-value"; ref: string; value: string }
  | { op: "set-param"; ref: string; key: string; value: JsonValue };

export interface Fix {
  id: string;
  /** One line, plain words, for the "Accept fix" button. */
  summary: string;
  ops: PatchOp[];
}

// ---------------------------------------------------------------------------
// Problems
// ---------------------------------------------------------------------------

export interface Problem {
  /** Stable code. Part of the public API. */
  code: string;
  severity: Severity;
  /** Part refs concerned, sorted. */
  refs: string[];
  /** Endpoints concerned, such as `U1.Echo` or `board.D19`, sorted. */
  endpoints: string[];
  /** At most two sentences: printed labels, consequence, fix. */
  message: string;
  reason: string;
  /** Rule id, or `recipe:<id>`. */
  rule: string;
  fix: Fix | null;
  /** Ids of imported cards this finding depends on. */
  dataFrom?: string[];
  /** Set by an `ask-user` recipe action. */
  ask?: { question: string; options: string[]; sets: string };
}

// ---------------------------------------------------------------------------
// Gates
// ---------------------------------------------------------------------------

/** The meter check part of a gate: the fields of the `meterCheck` definition, without id and phase. */
export interface GateCheck {
  title: string;
  /**
   * A meter mode, `self-test` for a check the board runs itself, or `label-confirm`
   * for a look-and-confirm check with no meter (imported cards, Requirement 15.3).
   */
  mode: MeterCheck["mode"] | "self-test" | "label-confirm";
  /** Probe point: `pin:`, `board:`, `ref:` or `body:`. */
  red: string;
  black: string;
  expect?: NonNullable<MeterCheck["expect"]>;
  user_action?: string;
  why: string;
  protects_against?: FaultClass[];
  if_fail?: FailureHint[];
}

export interface GateRequirement {
  id: string;
  /** Part ref the gate belongs to, or null for a board-level gate. */
  ref: string | null;
  /** Rule id or `recipe:<id>` that raised it. */
  source: string;
  phase: GatePhase;
  check: GateCheck;
  requires_reading: boolean;
  /** Id of a gate this one must come before. */
  order_before?: string;
  selfTest?: {
    command: string;
    params: { [key: string]: JsonValue };
    pass: { [key: string]: JsonValue };
    via_host: boolean;
  };
}

// ---------------------------------------------------------------------------
// Netlist, constraints, supply
// ---------------------------------------------------------------------------

export type NetClass = "ground" | "supply-3v3" | "supply-5v" | "signal";

export interface Net {
  /** Depends only on the members. `GND`, `3V3`, `5V` for rails. */
  name: string;
  klass: NetClass;
  /** Node keys, sorted: `board:<label>`, `rail:<provides>`, `part:<ref>.<pinId>`. */
  members: string[];
}

export interface Netlist {
  nets: Net[];
}

export interface ConstraintReport {
  id: string;
  kind: "safety" | "function";
  ref?: string;
  worst: number;
  limit: number;
  margin: number;
  /** The corner where the worst value occurs: quantity name to value. */
  corner: { [quantity: string]: number };
}

export interface SupplyAssignment {
  ref: string;
  rail: "3V3" | "5V" | "none";
  min_v: number;
  max_v: number;
}

// ---------------------------------------------------------------------------
// Results
// ---------------------------------------------------------------------------

export interface CheckResult {
  /** True exactly when there is no blocker. */
  buildable: boolean;
  /** Sorted: harm rank (see `harmRank`), severity, code, first endpoint, rule. */
  problems: Problem[];
  /** Distinct problem codes in problem order, ready for the MCP `check_plan` tool. */
  codes: string[];
  netlist: Netlist | null;
  supply: SupplyAssignment[];
  constraints: ConstraintReport[];
  /** Runtime options set by recipes, per part ref. */
  runtime: { [ref: string]: { [key: string]: JsonValue } };
  /** Sorted: phase order, ref, id. */
  gates: GateRequirement[];
}

export interface AcceptResult {
  plan: IGORPlan;
  result: CheckResult;
  passes: number;
  converged: boolean;
}

export interface RecipeIssue {
  recipe: string;
  path: string;
  message: string;
}

export interface RecipeTestFailure {
  recipe: string;
  test: string;
  message: string;
}
