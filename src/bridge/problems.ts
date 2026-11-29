/**
 * Problems the bridge's plan-to-board functions return (spec firmware-and-bridge,
 * design "Data Models"). Codes are stable API. Every sentence is plain words for
 * the person building; codes are for tests and logs.
 *
 * Checked against `src/rules/problems.ts` and the planner's codes: none of these
 * codes is used there.
 */

export type BridgeLimit = "devices" | "rules" | "displays" | "line_bytes" | "stored_bytes";

export interface BridgeProblem {
  code: string;
  ref?: string;
  pin?: string;
  card?: string;
  field?: string;
  limit?: BridgeLimit;
  sentence: string;
}

export const BRIDGE_PROBLEM_CODES = [
  "PIN_MAP_MISSING",
  "PIN_MAP_AMBIGUOUS",
  "RUNTIME_PIN_KEY_AMBIGUOUS",
  "RUNTIME_OPT_MISSING",
  "RUN_CONFIG_TOO_MANY_DEVICES",
  "RUN_CONFIG_TOO_MANY_RULES",
  "RUN_CONFIG_TOO_MANY_DISPLAYS",
  "RUN_CONFIG_LINE_TOO_LONG",
  "RUN_CONFIG_STORE_TOO_LARGE",
  "RUN_CONFIG_PIN_NOT_USABLE",
  "RUN_CONFIG_INVALID",
  "RUN_CONFIG_PART_UNKNOWN",
  "STAGE_STEP_UNKNOWN_COMMAND",
  "STAGE_INDEX_OUT_OF_RANGE",
  "PASS_KEY_UNKNOWN",
  "STEP_NO_CAUSE",
  "SKETCH_NO_CODE",
  "SKETCH_PIN_UNKNOWN",
  "SKETCH_RULE_UNSUPPORTED",
  "PLAN_HASH_UNSERIALIZABLE",
] as const;
export type BridgeProblemCode = (typeof BRIDGE_PROBLEM_CODES)[number];

/** The sentence every over-limit problem ends with: the sketch export is the way out. */
export const SKETCH_POINTER = "Use Download sketch to run this project as your own Arduino sketch instead.";

export function problem(code: BridgeProblemCode, sentence: string, extra: Omit<BridgeProblem, "code" | "sentence"> = {}): BridgeProblem {
  return { code, ...extra, sentence };
}
