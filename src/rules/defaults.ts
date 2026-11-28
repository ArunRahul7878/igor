/**
 * The one table of electrical values in src/rules.
 *
 * FIX_DEFAULTS are choices a fix may offer (from .kiro/steering/electrical-safety.md).
 * They are not limits. A fix with one of these values is offered only after the
 * worst-case analyzer finds no safety constraint violated at any corner.
 *
 * REFUSAL_LIMITS and ANALYSIS_THRESHOLDS are the product's own fixed numbers
 * (requirements 4, 8.4, 9.6, 13.5, 13.8). No limit of a part or board lives here.
 */

export const FIX_DEFAULTS = {
  led_resistor_ohm: 220,
  divider_top_ohm: 2200,
  divider_bottom_ohm: 3300,
  i2c_pullup_ohm: 4700,
  onewire_pullup_ohm: 4700,
  switch_pullup_ohm: 10000,
  servo_cap_uf: 470,
  base_resistor_ohm: 1000,
  /** Card id of the default flyback diode. */
  flyback_diode_part: "1N4148",
} as const;

export type FixDefaultKey = keyof typeof FIX_DEFAULTS;

/** What IGOR refuses (product.md, electrical-safety.md). */
export const REFUSAL_LIMITS = {
  max_dc_v: 12,
  max_load_ma: 1000,
  hazards: ["mains", "lithium-cell", "charger"],
} as const;

export const ANALYSIS_THRESHOLDS = {
  /** MARGIN_TIGHT: a function margin below this many millivolts ... */
  tight_margin_mv: 100,
  /** ... or below this percentage. */
  tight_margin_pct: 10,
  /** DATA_ASSUMED resistor tolerance when a card gives none. */
  assumed_resistor_tolerance_pct: 10,
  /** LED_TOO_DIM: worst-case minimum current below this. */
  led_dim_ma: 1,
  /** I2C_PULLUPS_STRONG: effective pull-up below this at worst case. */
  i2c_pullup_strong_ohm: 1500,
} as const;

/** Most check-and-apply passes `acceptFixes` runs (Requirement 17.7). */
export const MAX_FIX_PASSES = 3;
