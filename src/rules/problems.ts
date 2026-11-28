/**
 * Stable problem codes. Codes are public API: the UI, MCP clients and tests key on them.
 * Never rename one. Recipes may raise further codes of their own; those are not listed here.
 *
 * Each entry lists the severities the code may carry. The first one is the default.
 */
import type { Severity } from "./types";

export const PROBLEM_CODES = {
  // Resolution
  PLAN_INVALID: ["blocker"],
  BOARD_UNKNOWN: ["blocker"],
  PART_NEEDS_IDENTIFY: ["blocker"],
  VARIANT_UNCONFIRMED: ["blocker"],
  VARIANT_UNKNOWN: ["blocker"],
  ENDPOINT_UNKNOWN: ["blocker"],
  ENDPOINT_AMBIGUOUS: ["blocker"],
  PIN_UNCONNECTED: ["blocker"],
  VALUE_MISSING: ["blocker"],
  REF_DUPLICATE: ["blocker"],
  // Netlist
  SUPPLY_SHORT: ["blocker"],
  PART_BYPASSED: ["warning"],
  // Refusals
  REFUSED_VOLTAGE: ["blocker"],
  REFUSED_HIGH_POWER: ["blocker"],
  REFUSED_HAZARD: ["blocker"],
  // Missing data
  DATA_MISSING: ["blocker"],
  DATA_ASSUMED: ["info"],
  // Pins
  PIN_RESERVED: ["blocker"],
  PIN_NOT_ON_BOARD: ["blocker"],
  PIN_ROLE_UNSUPPORTED: ["blocker"],
  PIN_INPUT_ONLY: ["blocker"],
  PULLUP_MISSING: ["blocker"],
  STRAPPING_PIN: ["blocker", "warning"],
  ADC2_WITH_WIFI: ["blocker"],
  ADC1_PREFERRED: ["warning"],
  PIN_NOT_ANALOG: ["blocker"],
  PIN_SHARED: ["blocker"],
  BOOT_PULSE_PIN: ["warning"],
  NO_PIN_AVAILABLE: ["blocker"],
  // Supplies
  SUPPLY_OVERVOLTAGE: ["blocker"],
  SUPPLY_MARGINAL: ["warning"],
  POWER_FROM_GPIO: ["blocker"],
  RAIL_BACKFEED: ["blocker"],
  GROUND_MISSING: ["blocker"],
  EXTERNAL_V_MISSING: ["blocker"],
  EXTERNAL_V_OUT_OF_RANGE: ["blocker"],
  MOVE_TO_3V3: ["blocker"],
  SUPPLY_ON_GROUND: ["blocker"],
  // Levels
  LEVEL_5V_ON_3V3: ["blocker"],
  OUTPUT_CONFLICT: ["blocker"],
  LEVEL_TOO_LOW: ["warning"],
  PULLUP_TO_5V: ["blocker"],
  // Loads and budgets
  SERIES_RESISTOR_MISSING: ["blocker"],
  LED_TOO_DIM: ["warning"],
  LOAD_NEEDS_DRIVER: ["blocker"],
  FLYBACK_MISSING: ["blocker"],
  BULK_CAP_MISSING: ["blocker"],
  SURGE_ABOVE_BUDGET: ["warning"],
  RAIL_OVER_BUDGET: ["blocker"],
  RESISTOR_OVERPOWER: ["blocker"],
  // Interfaces
  I2C_PINS: ["blocker"],
  I2C_ADDRESS_CLASH: ["blocker"],
  I2C_PULLUPS_MISSING: ["blocker"],
  I2C_PULLUPS_STRONG: ["warning"],
  ANALOG_OVER_RANGE: ["blocker"],
  ADC_CLIPPING: ["info"],
  UART_NOT_CROSSED: ["blocker"],
  ONEWIRE_PULLUP_MISSING: ["blocker"],
  BRIDGE_NEEDS_AMPLIFIER: ["blocker"],
  BRIDGE_SIGN_REVERSED: ["info"],
  BRIDGE_MISWIRED: ["blocker"],
  // Worst case
  MARGIN_TIGHT: ["info"],
  // Recipes
  RECIPE_CONFLICT: ["blocker"],
  RECIPE_FACT_UNKNOWN: ["warning"],
  // Gates and fixes
  GATE_COVERAGE_GAP: ["blocker"],
  FIX_DID_NOT_CONVERGE: ["blocker"],
  // Engine
  RULE_FAILED: ["blocker"],
} as const satisfies Record<string, readonly Severity[]>;

export type ProblemCode = keyof typeof PROBLEM_CODES;

/** Refusal codes in the order they are reported. */
export const REFUSAL_CODES = [
  "REFUSED_VOLTAGE",
  "REFUSED_HIGH_POWER",
  "REFUSED_HAZARD",
] as const satisfies readonly ProblemCode[];

/** All listed codes, in listing order. */
export const ALL_PROBLEM_CODES: readonly ProblemCode[] = Object.keys(
  PROBLEM_CODES,
) as ProblemCode[];

/** The default severity of a listed code. */
export function defaultSeverity(code: ProblemCode): Severity {
  return PROBLEM_CODES[code][0];
}

/** True when `severity` is allowed for `code`. Unlisted (recipe) codes allow any severity. */
export function severityAllowed(code: string, severity: Severity): boolean {
  if (!Object.prototype.hasOwnProperty.call(PROBLEM_CODES, code)) return true;
  return (PROBLEM_CODES[code as ProblemCode] as readonly Severity[]).includes(
    severity,
  );
}

/** Sort rank: blocker first, then warning, then info. */
export const SEVERITY_RANK: Readonly<Record<Severity, number>> = {
  blocker: 0,
  warning: 1,
  info: 2,
};
