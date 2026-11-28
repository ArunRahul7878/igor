# Implementation Plan: rules-and-recipes

## Overview

Implementation language is TypeScript, as in the design. The plan builds the pure `src/rules` module in layers: foundations and boundary tests, resolution and netlist, worst-case analysis, the generic rules (pins, supplies and levels, loads and currents, interfaces), the recipe engine, gates, fixes, and finally integration against the example plans. Each group ends with its own commit, so the repository is green after every group.

Rules that apply to every task:

- Shell commands are limited to `npm`, `npx`, `node` and `git`, plus read-only PowerShell reads. Create, edit and delete files with the file tools.
- `src/rules` is pure: no file access, no Node-only APIs, no network, no clock, no randomness, no AI call. It imports only from `src/parts/index.ts` and from inside `src/rules`.
- Every electrical limit comes from a part card or the board profile. The only table of electrical values in `src/rules` is the default fix table in `defaults.ts`. Never write `if (card.id === ...)` or compare an id with a string literal.
- Never set `trust.verified` to true, never write `verified_by`, never tick a hand check, and never edit a card, board or recipe in `data/`. A test that needs a verified card builds it in memory.
- Property tests use fast-check through `tests/property/helpers/fc-config.ts` (500-run floor, seed from an env var). No test timeout above 60 000 ms. If a property is slow, shrink the generated plans (at most 6 parts), never the run count. Tag each with `// Feature: rules-and-recipes, Property N: <title>`.
- While developing, run one test file (`npx vitest run <file>`), not the whole suite. Run the full gate (`npm run validate:data`, `npm run typecheck`, `npm run lint`, `npm test`) once per group, just before its commit. Whole `npm test` must stay under 120 s; put the measured time in the commit body.
- The commit task ends each group. Commit message form: `type(rules): what changed [spec rules-and-recipes task N]`, where `N` is the group number, then `git push origin main`. Add changed files by name.
- A shrunk counterexample goes to `tests/fixtures/counterexamples/` as a named example test and into `docs/kiro-log.md` with its seed. Never weaken a property. At the end of each session append to `docs/kiro-log.md` (date, tasks, Kiro features used, anything surprising).

## Tasks

- [x] 1. Foundations, public API skeleton and boundary tests
  - [x] 1.1 Create types, problem codes, defaults and interval helpers
    - Create `src/rules/types.ts` (`Problem`, `Fix`, `PatchOp`, `GateRequirement`, `ConstraintReport`, `CheckResult`, `RuleContext`, `AcceptResult`), `src/rules/problems.ts` (stable code list and severities), `src/rules/defaults.ts` (the one table of default fix values from `electrical-safety.md`), `src/rules/interval.ts` (add, sub, mul, div, hull, contains, round toward safety) and `src/rules/corners.ts` (enumerate 2^n corners, error above 12 quantities).
    - Import `IGORPlan`, `IGORPartCard`, `IGORBoardProfile`, `IGORRecipe`, `Library`, `SchemaValidator` from `src/parts` only.
    - _Requirements: 13.2, 17.1, 17.14, 19.1, 19.4_

  - [x] 1.2 Create the rule runner and `checkPlan` skeleton
    - Create `src/rules/index.ts` exporting `checkPlan`, `applyFixes`, `acceptFixes`, `validateRecipes`, `runRecipeTests` (later groups fill the bodies; until then they return an empty, valid result or empty lists).
    - Implement `checkPlan` steps 1 and 2 only: validate with `validateDocument(context.validator, "igor-plan", ...)`, return one `PLAN_INVALID` blocker with the first failing path and run nothing else.
    - Implement the rule registry and runner: each rule runs in `try/catch`, a throw becomes a `RULE_FAILED` blocker naming the rule, problems and gates are sorted into one total order, `buildable` is true exactly when there is no blocker.
    - _Requirements: 1.1, 1.6, 2.1, 17.12, 19.1, 19.5_

  - [x] 1.3 Write the module boundary scan tests
    - File `src/rules/boundary.test.ts`. Read `src/rules/**/*.ts` with `node:fs` (tests may use Node APIs) and assert: every import is `src/parts/index` (relative path form used in the repo) or inside `src/rules`; no string-literal comparison with a card, recipe or board id (ids collected from `data/`); no numeric literal that is an electrical limit outside `defaults.ts`, `interval.ts`, `corners.ts` (allow 0, 1, 2, 10, 100, 1000 and array indexes).
    - Include one failing fixture per scan, kept in memory, to show each scan can fail.
    - _Requirements: 1.4, 19.2, 19.3, 19.4_

  - [x] 1.4 Write unit tests for the interval helpers, corners and runner
    - Interval arithmetic with the divider worked values; `corners` returns 2^n corners and throws above 12 quantities; the runner turns a throwing rule into `RULE_FAILED` and `buildable` false; `PLAN_INVALID` stops all other rules.
    - _Requirements: 1.6, 2.1, 13.2_

  - [x] 1.5 Create the property arbitraries
    - In `tests/property/arbitraries/`: `arbRulePlan(library)` (valid plans from real cards and the real board, at most 6 parts, legal pins, random passives), `arbFault(plan)` (one mutation per fault class: wrong rail, swapped supply pins, wire one row off, missing resistor, resistor ×10 or ÷10, reversed polarised part, two outputs tied, 5 V output on a board pin), `arbTolerance()`, `arbRecipeLibrary()`. Reuse the spec 1 arbitraries where they exist.
    - Add a helper that loads the real `data/` into a `Library` once per test file.
    - _Requirements: 1.2, 5.1, 6.1, 7.1, 8.1, 13.1, 14.2_

  - [x] 1.6 Commit and push group 1
    - Run `npm run validate:data`, `npm run typecheck`, `npm run lint`, `npm test`. When all pass, commit `feat(rules): add foundations and boundary tests [spec rules-and-recipes task 1]` with the `npm test` time in the body, then `git push origin main`.
    - _Requirements: 19.1_

- [x] 2. Resolution, netlist and refusals
  - [x] 2.1 Implement plan resolution
    - Create `src/rules/context.ts` and `src/rules/resolve.ts`: board lookup (`BOARD_UNKNOWN`), part lookup (`PART_NEEDS_IDENTIFY` for `unknown` or a missing card, no wording such as "not supported"), variant rules (`VARIANT_UNCONFIRMED`, `VARIANT_UNKNOWN`), pin resolution through `resolvePin` (`ENDPOINT_UNKNOWN`, `ENDPOINT_AMBIGUOUS`), board pin lookup by exact label ignoring case (`PIN_NOT_ON_BOARD` for a missing label or a flash GPIO), `PIN_UNCONNECTED`, `VALUE_MISSING` (uses `parseValue`), `REF_DUPLICATE`.
    - Produce `NodeKey` strings: `board:<label>`, `rail:<provides>` (every ground header pin is `rail:GND`), `part:<ref>.<pinId>`.
    - Register the resolution rule in the runner.
    - _Requirements: 2.2, 2.3, 2.4, 2.5, 2.6, 2.7, 2.8, 2.9, 2.10, 2.11, 3.2_

  - [x] 2.2 Implement the netlist
    - Create `src/rules/netlist.ts`: union-find over connections (symmetric), net classes (`ground`, `supply-3v3`, `supply-5v`, `signal`), names from members only, `SUPPLY_SHORT` when a net holds two rails or a rail and ground, `PART_BYPASSED` warning when both pins of a passive share a net. Convert maps to sorted arrays at the result boundary.
    - _Requirements: 3.1, 3.2, 3.3, 3.4, 3.5, 3.6, 6.1_

  - [x] 2.3 Implement the refusals
    - Create `src/rules/refuse.ts`: `REFUSED_VOLTAGE`, `REFUSED_HIGH_POWER`, `REFUSED_HAZARD` in that order, one plain sentence each, no fix. When any refusal applies, `checkPlan` returns only the refusal blockers. `DATA_MISSING` for a non-passive card with no current at all.
    - _Requirements: 4.1, 4.2, 4.3, 4.4, 4.5, 4.6_

  - [x] 2.4 Write example tests for resolution, netlist and refusals
    - One passing and one failing case per criterion of Requirements 2, 3.6 and 4, using the real `data/` cards (`hc-sr04`, `resistor`, `hx711`) and small in-memory cards for `hazard` and the 12 V and 1000 mA cases.
    - _Requirements: 2.1 to 2.11, 3.6, 4.1 to 4.6_

  - [x] 2.5 Write property test for the netlist
    - File `tests/property/rules-netlist.property.test.ts`. Oracle: a depth-first walk over the connection graph written in the test.
    - **Property 3: Netlist equals a naive walk**
    - **Validates: Requirements 3.1, 3.2, 3.3, 3.4**

  - [x] 2.6 Write property test for refusals
    - File `tests/property/rules-refusals.property.test.ts`.
    - **Property 4: Refusals decide first and leave no fix**
    - **Validates: Requirements 4.1, 4.2, 4.3, 4.4, 4.5**

  - [x] 2.7 Commit and push group 2
    - Run the full gate. Commit `feat(rules): add resolution, netlist and refusals [spec rules-and-recipes task 2]` with the `npm test` time in the body, then `git push origin main`.
    - _Requirements: 2.1, 3.1, 4.1_

- [x] 3. Worst-case analyzer and conservative card view
  - [x] 3.1 Implement the worst-case analyzer
    - Create `src/rules/worst-case.ts`: constraints as functions of a corner, evaluated at every corner, reporting worst value, limit, margin and corner for each (`ConstraintReport`). Rail ranges from the board profile, resistor tolerance from the card and chosen variant, forward voltage and output levels from cards. Missing tolerance: ±10 % and the full supply range with a `DATA_ASSUMED` info. Round toward safety.
    - Safety violations are blockers naming the corner and worst value; function violations are warnings with the margin; function margins below 100 mV or 10 % add `MARGIN_TIGHT` with the change that widens it.
    - _Requirements: 13.2, 13.4, 13.5, 13.6, 13.7, 13.8, 13.10, 18.2_

  - [x] 3.2 Implement the conservative card view
    - Create `src/rules/conservative.ts` with `CardView`: imported cards ignore `output_high_max_v` and `tolerant_5v`, take the supplying rail's maximum as the output level, and treat inputs as not 5 V tolerant. Null `tolerant_5v` means not tolerant; null `output_high_max_v` means the rail maximum. `community-tested` is treated as verified for levels.
    - _Requirements: 7.5, 7.6, 15.2, 15.8, 18.1_

  - [x] 3.3 Write the HC-SR04 divider worked example
    - In `src/rules/worst-case.test.ts`: 2.2 kΩ over 3.3 kΩ, 5 % resistors, rail 4.3 to 5.25 V, tap 2.476 to 3.275 V, limit 3.6 V, margin 1 mV above 2.475 V, `MARGIN_TIGHT` suggests 1 % resistors (margin about 84 mV). Arithmetic in a comment. Add the LED resistor at 3.3 V example.
    - _Requirements: 13.2, 13.7, 13.8, 13.10_

  - [x] 3.4 Write property test for interval soundness
    - File `tests/property/p04-worst-case.property.test.ts`. Oracle: a brute-force loop over every corner, written in the test and not importing `corners.ts`.
    - **Property 11: P4, interval soundness against a brute-force oracle**
    - **Validates: Requirements 13.1, 13.2, 13.3, 13.4**

  - [x] 3.5 Write property test for imported cards
    - File `tests/property/rules-imported-levels.property.test.ts`.
    - **Property 17: Imported cards ignore claimed levels**
    - **Validates: Requirements 15.2, 7.5, 7.6**

  - [x] 3.6 Commit and push group 3
    - Run the full gate. Commit `feat(rules): add worst-case analyzer and conservative card view [spec rules-and-recipes task 3]` with the `npm test` time in the body, then `git push origin main`.
    - _Requirements: 13.2, 15.2_

- [x] 4. Pin legality rules and the pin chooser
  - [x] 4.1 Implement role mapping and the pin rules
    - Create `src/rules/roles.ts` (table from the design) and `src/rules/rules/pins.ts`: role not in `roles`, `PIN_RESERVED`, `PIN_NOT_ANALOG`, `PIN_INPUT_ONLY`, `PULLUP_MISSING`, `STRAPPING_PIN` (blocker when anything on the net can drive or pull at reset, warning for a high-impedance input), `ADC2_WITH_WIFI`, `ADC1_PREFERRED`, `PIN_SHARED`, `BOOT_PULSE_PIN` (uses `off_at_power_up`). Every fact comes from the board profile pin entry.
    - _Requirements: 5.1, 5.2, 5.3, 5.4, 5.5, 5.6, 5.7, 5.8, 5.9, 5.10, 5.11_

  - [x] 4.2 Implement the pin chooser
    - Create `src/rules/fixes/chooser.ts`: first label in `assignment_order` (or `analog_pins`) that is unused and passes every pin legality test for the role; `NO_PIN_AVAILABLE` with no fix when none remains. Attach move fixes to the pin problems of 4.1.
    - _Requirements: 5.2, 5.4, 5.6, 5.7, 5.12, 5.13_

  - [x] 4.3 Write example tests for the pin rules
    - One passing and one failing case for each of 5.1 to 5.13, using the real board: D12 strapping with a load, D34 as an output, TX0, GPIO 6, D13 analog with Wi-Fi on, D14 buzzer with `off_at_power_up`.
    - _Requirements: 5.1 to 5.13_

  - [x] 4.4 Write property test for pin legality
    - File `tests/property/p08-pin-legality.property.test.ts`. Oracle: read class, flags and roles straight from the board profile.
    - **Property 5: P8, pin legality**
    - **Validates: Requirements 5.1, 5.2, 5.3, 5.4, 5.6, 5.7, 5.9**

  - [x] 4.5 Write property test for the pin chooser
    - File `tests/property/rules-pin-chooser.property.test.ts`.
    - **Property 6: Pin chooser**
    - **Validates: Requirements 5.12, 5.13**

  - [x] 4.6 Commit and push group 4
    - Run the full gate. Commit `feat(rules): add pin legality rules and pin chooser [spec rules-and-recipes task 4]` with the `npm test` time in the body, then `git push origin main`.
    - _Requirements: 5.1, 5.12_

- [x] 5. Supplies, shorts and signal levels
  - [x] 5.1 Implement the supply rules
    - Create `src/rules/rules/supply.ts`: `SUPPLY_OVERVOLTAGE` (fix to `recommended_rail` only when in range, otherwise no fix), `SUPPLY_MARGINAL`, `POWER_FROM_GPIO`, `RAIL_BACKFEED`, `GROUND_MISSING`, `EXTERNAL_V_MISSING`, `EXTERNAL_V_OUT_OF_RANGE` (against the 5 V rail's `as_input`), `MOVE_TO_3V3`. Fill the `supply` assignment in the result.
    - _Requirements: 6.1, 6.2, 6.3, 6.4, 6.5, 6.6, 6.7, 6.8_

  - [x] 5.2 Implement the signal level rules
    - Create `src/rules/rules/levels.ts`: `LEVEL_5V_ON_3V3` (divider fix 2.2 kΩ over 3.3 kΩ for push-pull one-directional outputs, level-shifter fix otherwise, no second divider when one exists, blocker without fix when the existing divider fails at any corner), `OUTPUT_CONFLICT`, `LEVEL_TOO_LOW`, `PULLUP_TO_5V` (compares rail `max_v` with the board `abs_max_v`). Every inserted component is vetted by the analyzer before the fix is offered.
    - _Requirements: 7.1, 7.2, 7.3, 7.4, 7.5, 7.6, 7.7, 7.8, 7.9, 17.14_

  - [x] 5.3 Write example tests for supplies and levels
    - One passing and one failing case per criterion of Requirements 6 and 7. Include the ultrasonic plan fixed by the divider, the HX711 on VIN (`MOVE_TO_3V3`), the A3144-style in-memory card (supply minimum above the 3V3 rail maximum, open-collector output: 5 V supply, pull-up to 3V3) and the bidirectional output that gets a level shifter and no divider.
    - _Requirements: 6.1 to 6.8, 7.1 to 7.9, 14.16_

  - [x] 5.4 Write property test for shorts
    - File `tests/property/p03a-shorts.property.test.ts`. Oracle: a naive net walk.
    - **Property 7: P3a, supplies and outputs never short**
    - **Validates: Requirements 6.1, 7.7**

  - [x] 5.5 Write property test for over-voltage
    - File `tests/property/p03b-overvoltage.property.test.ts`. Oracle: enumerate every corner by hand without calling the analyzer.
    - **Property 8: P3b, no voltage above a limit goes unflagged**
    - **Validates: Requirements 6.2, 7.1, 7.9, 9.8, 10.2**

  - [x] 5.6 Commit and push group 5
    - Run the full gate. Commit `feat(rules): add supply and signal level rules [spec rules-and-recipes task 5]` with the `npm test` time in the body, then `git push origin main`.
    - _Requirements: 6.1, 7.1_

- [x] 6. Loads, currents and the power budget
  - [x] 6.1 Implement the load rules
    - Create `src/rules/rules/loads.ts`: `SERIES_RESISTOR_MISSING` (LED resistor sized from the highest driving voltage, lowest forward voltage and lowest resistor value, default 220 Ω only if every corner stays within `design_limit_ma`), `LED_TOO_DIM`, `LOAD_NEEDS_DRIVER` (transistor and base resistor fix), `FLYBACK_MISSING`, `BULK_CAP_MISSING`, `SURGE_ABOVE_BUDGET`.
    - _Requirements: 8.2, 8.3, 8.4, 8.5, 8.6, 8.7, 8.8, 17.14_

  - [x] 6.2 Implement the current and budget rules
    - Add to `loads.ts` or a new `src/rules/rules/budget.ts`: per-pin and total GPIO current against `design_limit_ma` and `total_design_limit_ma`, `RAIL_OVER_BUDGET` listing each part's share, `RESISTOR_OVERPOWER` against `power_rating_w`, `DATA_MISSING` for null currents that a rule needs.
    - _Requirements: 8.1, 8.9, 8.10, 8.11_

  - [x] 6.3 Write example tests for loads and budgets
    - One passing and one failing case per criterion of Requirement 8, including the SG90 surge capacitor, the buzzer driver case and the LED at 3.3 V with its arithmetic in a comment.
    - _Requirements: 8.1 to 8.11_

  - [x] 6.4 Write property test for currents
    - File `tests/property/p03c-currents.property.test.ts`. Oracle: sum currents straight from the cards and the board profile.
    - **Property 9: P3c, no current above a limit goes unflagged**
    - **Validates: Requirements 8.1, 8.2, 8.9, 8.10**

  - [x] 6.5 Write property test for LED sizing
    - File `tests/property/rules-led-resistor.property.test.ts`.
    - **Property 10: LED resistor sizing holds at every corner**
    - **Validates: Requirements 8.3**

  - [x] 6.6 Commit and push group 6
    - Run the full gate. Commit `feat(rules): add load, current and budget rules [spec rules-and-recipes task 6]` with the `npm test` time in the body, then `git push origin main`.
    - _Requirements: 8.1, 8.3_

- [x] 7. Interface rules (I2C, analog, digital, pulse, UART, 1-Wire, hosted passives)
  - [x] 7.1 Implement the I2C and analog rules
    - Create `src/rules/rules/i2c.ts`: `I2C_PINS`, `I2C_ADDRESS_CLASH` (fix with `address_select` when another address exists), effective pull-up from `pullups_onboard` and plan resistors, `I2C_PULLUPS_MISSING` (4.7 kΩ fix, conditional on a reading when `present` is `varies`), `I2C_PULLUPS_STRONG`. Create `src/rules/rules/analog.ts`: `ANALOG_OVER_RANGE` (move to 3V3 or checked divider), null `out_max_v_at_5v` uses the rail maximum, `ADC_CLIPPING` info.
    - _Requirements: 9.1, 9.2, 9.3, 9.4, 9.5, 9.6, 9.7, 9.8, 10.1, 10.2, 10.3, 10.4_

  - [x] 7.2 Implement the digital, pulse, UART, 1-Wire and PWM rules
    - Create `src/rules/rules/digital.ts`: exactly one pull-up to 3V3 for open-collector and switch-to-ground outputs, `UART_NOT_CROSSED` (and reserved UART via `PIN_RESERVED`), `ONEWIRE_PULLUP_MISSING`, `pwm-in` pin on a `pwm-out` board pin, pulse outputs through the level rules.
    - _Requirements: 11.1, 11.2, 11.3, 11.4, 11.5, 11.6_

  - [x] 7.3 Implement the hosted passive rules
    - Create `src/rules/rules/passives.ts`: bridge pins in the nets of the host's `hosts.pin_map`, `BRIDGE_NEEDS_AMPLIFIER` (bridge on a board pin or rail, or no host in the plan, naming the amplifier cards in the library), `BRIDGE_SIGN_REVERSED` info, `BRIDGE_MISWIRED` with fix.
    - _Requirements: 12.1, 12.2, 12.3, 12.4, 12.5_

  - [x] 7.4 Write example tests for the interface rules
    - One passing and one failing case per criterion of Requirements 9 to 12, including two SSD1306 displays (address clash with and without an alternative address), the BME280 plus SSD1306 weather station with no false finding, the load cell on the HX711 with signal wires swapped (info) and excitation swapped (blocker).
    - _Requirements: 9.1 to 9.8, 10.1 to 10.4, 11.1 to 11.6, 12.1 to 12.5_

  - [x] 7.5 Commit and push group 7
    - Run the full gate. Commit `feat(rules): add interface rules [spec rules-and-recipes task 7]` with the `npm test` time in the body, then `git push origin main`.
    - _Requirements: 9.1, 12.1_

- [x] 8. Recipe engine
  - [x] 8.1 Implement facts and conditions
    - Create `src/rules/recipes/facts.ts` (`FactView` interface, the fact vocabulary from the design, one implementation from a model and one from a recipe test's `given` map) and `src/rules/recipes/condition.ts` (closed predicate language; unresolved facts evaluated with each truth value, `RECIPE_FACT_UNKNOWN` warning).
    - _Requirements: 14.2, 14.12_

  - [x] 8.2 Implement recipe actions and ordering
    - Create `src/rules/recipes/actions.ts`: `require-supply`, `constrain-pin`, `add-component` (no duplicate when an equivalent component joins the nets), `add-gate`, `set-runtime` (resolve `param.<name>`), `ask-user` (blocker until the plan `params` has the answer), `raise`. Run recipes after all generic rules, ascending `priority` then `id`. Add `RECIPE_CONFLICT` while keeping the individual blockers and offering no fix for the conflicting wire. A fix identical to one from a generic rule is applied once.
    - _Requirements: 14.3, 14.4, 14.5, 14.6, 14.7, 14.8, 14.9, 14.10, 14.11, 14.17_

  - [x] 8.3 Implement `validateRecipes` and `runRecipeTests`
    - Create `src/rules/recipes/validate.ts` (endpoint pins exist on the target card, `new.<ref>` defined before use, `param.<name>` declared, `when` facts inside the vocabulary, `add-gate` probe points name existing pins) and `src/rules/recipes/tests.ts` (execute each `tests` entry through the same action code and compare `fires`, `problem_codes`, `adds_components`, `adds_gates`). Export both from `src/rules/index.ts`.
    - _Requirements: 14.1, 14.13_

  - [x] 8.4 Write example tests for recipes
    - One data-driven test running `validateRecipes` and `runRecipeTests` over the real `data/recipes/`. Examples: HX711 on VIN gives `HX711_SUPPLY_3V3` and `MOVE_TO_3V3` with one shared fix; `ask-user` blocks until answered; two conflicting recipes give `RECIPE_CONFLICT` and keep their blockers; an unresolved fact under `not` still applies the recipe; a broken in-memory recipe makes `validateRecipes` name it.
    - _Requirements: 14.1, 14.5 to 14.13, 14.15, 14.17_

  - [x] 8.5 Write property test for applicability and order
    - File `tests/property/rules-recipe-applicability.property.test.ts`.
    - **Property 13: Recipe applicability and order**
    - **Validates: Requirements 14.2, 14.3, 14.12**

  - [x] 8.6 Write property test for "only tighten"
    - File `tests/property/rules-recipes-tighten.property.test.ts`.
    - **Property 14: Recipes only tighten**
    - **Validates: Requirements 14.4, 14.11**

  - [x] 8.7 Write property test for the recipe round trip
    - File `tests/property/rules-recipe-round-trip.property.test.ts`. Uses `arbRecipe` and `serializeDocument(recipe, "recipe")` from `src/parts`.
    - **Property 15: Recipe round trip**
    - **Validates: Requirements 14.14**

  - [x] 8.8 Commit and push group 8
    - Run the full gate. Commit `feat(rules): add recipe engine [spec rules-and-recipes task 8]` with the `npm test` time in the body, then `git push origin main`.
    - _Requirements: 14.1, 14.3_

- [x] 9. Gate requirements
  - [x] 9.1 Implement gate generation
    - Create `src/rules/gates/generate.ts`: per-connection and per-part gates of Requirements 16.3 to 16.9 (rail continuity and no-continuity to other rails, ground continuity and no supply-ground continuity per part, rail-to-ground at the board repeated per stage, resistor value, divider tap-to-ground before the tap is wired, polarity, signal continuity and no continuity to a rail), the interface gates (`part-alone` pull-up for `varies`, I2C scan and ID self-test, analog `powered` and `self-test` gates, ADC clipping interval widening, hosted part `part-alone` checks), card meter checks, and recipe gates. Self-test gates carry the card's command, params, pass criteria and hints, attach to the host when `via_host` is true, and always keep phase `self-test`.
    - _Requirements: 9.7, 9.9, 10.4, 10.5, 11.2, 12.6, 16.1, 16.3, 16.4, 16.5, 16.6, 16.7, 16.8, 16.9, 16.12, 16.13_

  - [x] 9.2 Implement the imported-card gates
    - Add to `gates/generate.ts`: for imported cards a `part-alone` pin-label confirmation gate, a `part-alone` supply-to-ground gate, a `powered` output-voltage gate with the signal wire not yet connected (expect at most the 3V3 rail maximum, ordered before the signal wire with `order_before`), `requires_reading` on every gate that involves the card, and a note on any problem that depends on imported data (`dataFrom`). `community-tested` gets the label confirmation gate only.
    - _Requirements: 15.3, 15.4, 15.5, 15.6, 15.7, 15.8_

  - [x] 9.3 Implement gate evaluation and coverage
    - Create `src/rules/gates/evaluate.ts` (continuity by net membership, resistance as 0 or the parallel of resistors that directly join the two nets, otherwise indeterminate) and `src/rules/gates/coverage.ts` (build each damage fault by mutating a copy of the netlist per the design table, a gate claims a fault class only when the faulted reading is decided and disjoint from the expected interval, `GATE_COVERAGE_GAP` for any damage fault without a claiming `part-alone` or `unpowered` gate). Only `part-alone` and `unpowered` gates count as protection.
    - _Requirements: 16.2, 16.10, 16.11_

  - [x] 9.4 Write example tests for gates
    - Per criterion of Requirements 15 and 16: gate lists for the ultrasonic plan, an LED with a missing resistor (`GATE_COVERAGE_GAP` when its resistor gate is removed in memory), the HX711 plus load cell gates before the hosted part is wired, the imported card gate set, `via_host` attachment.
    - _Requirements: 15.3 to 15.8, 16.1 to 16.13_

  - [x] 9.5 Write property test for P12
    - File `tests/property/p12-imported-gates.property.test.ts`. The verified case is built in memory by changing `trust` in a copy of the card, never by editing `data/`.
    - **Property 16: P12, unverified never gets fewer gates**
    - **Validates: Requirements 15.1, 15.3, 15.4, 15.5, 15.6**

  - [x] 9.6 Write property test for gate phases
    - File `tests/property/rules-gate-phases.property.test.ts`.
    - **Property 18: Phase invariants**
    - **Validates: Requirements 16.2, 16.12**

  - [x] 9.7 Write property test for gate claims
    - File `tests/property/rules-gate-claims.property.test.ts`. Oracle: an independent netlist walk in the test.
    - **Property 19: Gate claims are sound**
    - **Validates: Requirements 16.10, 16.11**

  - [x] 9.8 Commit and push group 9
    - Run the full gate. Commit `feat(rules): add gate requirements and coverage [spec rules-and-recipes task 9]` with the `npm test` time in the body, then `git push origin main`.
    - _Requirements: 15.1, 16.1_

- [x] 10. Fixes, convergence and revisions
  - [x] 10.1 Implement patch application
    - Create `src/rules/fixes/patch.ts`: `applyFixes(plan, result)` resolves connection indexes against the original plan, drops identical operations, never mutates the input, never removes a part or changes `behavior`. Operations: move end, add part, add connection, remove connection, set variant, value, param.
    - _Requirements: 17.3, 17.5, 17.9, 17.13_

  - [x] 10.2 Implement fix finalization
    - Create `src/rules/fixes/finalize.ts`: drop a fix that would remove a part, change `behavior`, produce a blocker absent before, or insert a component that violates a safety constraint at any corner (re-check the fixed plan and re-run the analyzer on inserted components). Leave the blocker unfixed and try no other value.
    - _Requirements: 13.9, 17.5, 17.6, 17.14_

  - [x] 10.3 Implement convergence and revisions
    - Create `src/rules/fixes/converge.ts` and `src/rules/fixes/revision.ts`: `acceptFixes(plan, context)` runs check and apply up to three passes, adds `FIX_DID_NOT_CONVERGE` when a blocker with a fix remains, sets `revision` to `A` with one `changes` entry per applied fix, or to the next letter with `based_on`.
    - _Requirements: 17.7, 17.8, 17.10, 17.11_

  - [x] 10.4 Write example tests for fixes
    - Examples: ultrasonic plan with the divider removed converges in one pass; revision `A` then `B`; a fix that would add a blocker is dropped; `FIX_DID_NOT_CONVERGE` with a contrived rule pair; message length of at most two sentences naming printed labels.
    - _Requirements: 17.1 to 17.14_

  - [x] 10.5 Write property test for fix safety
    - File `tests/property/p04-fix-safety.property.test.ts`.
    - **Property 12: P4, offered fixes never violate a safety limit**
    - **Validates: Requirements 13.9, 17.14**

  - [x] 10.6 Write property test for fix soundness
    - File `tests/property/rules-fix-soundness.property.test.ts`. Validates fixed plans with the schema validator from `src/parts`.
    - **Property 20: Fix soundness**
    - **Validates: Requirements 17.3, 17.4, 17.5, 17.6**

  - [x] 10.7 Write property test for idempotence and convergence
    - File `tests/property/rules-fix-convergence.property.test.ts`.
    - **Property 21: Fix idempotence and convergence**
    - **Validates: Requirements 17.7, 17.8, 17.9, 17.13**

  - [x] 10.8 Write property test for the buildable flag and problem shape
    - File `tests/property/rules-buildable.property.test.ts`.
    - **Property 22: Buildable exactly when no blocker, and well-formed problems**
    - **Validates: Requirements 17.1, 17.2, 17.12**

  - [x] 10.9 Commit and push group 10
    - Run the full gate. Commit `feat(rules): add fixes, convergence and revisions [spec rules-and-recipes task 10]` with the `npm test` time in the body, then `git push origin main`.
    - _Requirements: 17.3, 17.7_

- [x] 11. Integration, example plans and data wiring
  - [x] 11.1 Write integration tests on the example plans
    - File `tests/contract/rules-example-plans.test.ts`. Load `data/` and the three plans in `data/plans/examples/`. Assert: the ultrasonic plan reports the HC-SR04 echo divider findings (including `MARGIN_TIGHT`); the weather station reports no false finding; the plant alarm's findings are listed exactly as produced and reviewed. Each result is JSON-serializable.
    - _Requirements: 3.1, 7.4, 13.8, 19.5_

  - [x] 11.2 Write property test for determinism and JSON results
    - File `tests/property/rules-determinism.property.test.ts`.
    - **Property 1: Determinism and plain-JSON results**
    - **Validates: Requirements 1.2, 19.5, 19.6**

  - [x] 11.3 Write property test for order and name independence
    - File `tests/property/rules-order-independence.property.test.ts`.
    - **Property 2: Order and name independence**
    - **Validates: Requirements 1.3, 1.5, 3.5**

  - [x] 11.4 Write property test for missing data
    - File `tests/property/rules-null-monotonic.property.test.ts`.
    - **Property 23: Missing data never removes a blocker**
    - **Validates: Requirements 18.1, 18.3, 18.4, 8.11**

  - [x] 11.5 Write the performance and rule-failure examples
    - In `src/rules/index.test.ts`: a plan with 24 parts and 120 connections, median of five runs under 200 ms; a rule that throws gives `RULE_FAILED` and `buildable` false; `DATA_ASSUMED` and `DATA_MISSING` examples for Requirement 18.
    - _Requirements: 1.6, 1.7, 18.2, 18.3_

  - [x] 11.6 Wire recipe checks into `validate:data`
    - Edit `scripts/validate-data.ts` to call `validateRecipes` and `runRecipeTests` on the loaded library and print each failure with the recipe name. Exit non-zero on any failure. Keep the existing output.
    - _Requirements: 14.1, 14.13_

  - [x] 11.7 Record counterexamples and the log
    - Add every shrunk counterexample found during the spec to `tests/fixtures/counterexamples/` with its seed. Append to `docs/kiro-log.md`: at least one real counterexample with its seed, the property, the fix and the commit hash. If no property failed, state that and do not invent one.
    - _Requirements: 13.1, 16.10_

  - [x] 11.8 Commit and push group 11
    - Run the full gate and `npm run build`. Commit `feat(rules): add integration tests and data wiring [spec rules-and-recipes task 11]` with the `npm test` time in the body, then `git push origin main`.
    - _Requirements: 19.1_

- [x] 12. Final checkpoint
  - Ensure all tests pass, ask the user if questions arise. A clean clone must pass `npm ci`, `validate:data`, `typecheck`, `lint`, `test` and `build`.

## Notes

- Every sub-task is required. Each property test belongs to the group that implements the behaviour it checks, so a group is not done until its property tests pass.
- Property tests in groups 5 and 6 run against the rules registered so far. Their generators only inject faults that those groups' rules handle, and group 11 re-runs the whole suite with every rule present.
- Properties owned by other specs (P1, P2, P5, P6, P7, P9, P10, P11, P13, P14 of `testing.md`) are not implemented here. The design lists what this spec supplies to each.
- Problem codes are stable API. Add codes freely and never rename one.
- Counterexamples are fixed in the code or the generator precondition, never by weakening a property.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1"] },
    { "id": 1, "tasks": ["1.2"] },
    { "id": 2, "tasks": ["1.3", "1.5"] },
    { "id": 3, "tasks": ["1.4"] },
    { "id": 4, "tasks": ["1.6"] },
    { "id": 5, "tasks": ["2.1"] },
    { "id": 6, "tasks": ["2.2"] },
    { "id": 7, "tasks": ["2.3"] },
    { "id": 8, "tasks": ["2.4"] },
    { "id": 9, "tasks": ["2.5", "2.6"] },
    { "id": 10, "tasks": ["2.7"] },
    { "id": 11, "tasks": ["3.1"] },
    { "id": 12, "tasks": ["3.2"] },
    { "id": 13, "tasks": ["3.3"] },
    { "id": 14, "tasks": ["3.4", "3.5"] },
    { "id": 15, "tasks": ["3.6"] },
    { "id": 16, "tasks": ["4.1"] },
    { "id": 17, "tasks": ["4.2"] },
    { "id": 18, "tasks": ["4.3"] },
    { "id": 19, "tasks": ["4.4", "4.5"] },
    { "id": 20, "tasks": ["4.6"] },
    { "id": 21, "tasks": ["5.1"] },
    { "id": 22, "tasks": ["5.2"] },
    { "id": 23, "tasks": ["5.3"] },
    { "id": 24, "tasks": ["5.4", "5.5"] },
    { "id": 25, "tasks": ["5.6"] },
    { "id": 26, "tasks": ["6.1"] },
    { "id": 27, "tasks": ["6.2"] },
    { "id": 28, "tasks": ["6.3"] },
    { "id": 29, "tasks": ["6.4", "6.5"] },
    { "id": 30, "tasks": ["6.6"] },
    { "id": 31, "tasks": ["7.1"] },
    { "id": 32, "tasks": ["7.2"] },
    { "id": 33, "tasks": ["7.3"] },
    { "id": 34, "tasks": ["7.4"] },
    { "id": 35, "tasks": ["7.5"] },
    { "id": 36, "tasks": ["8.1"] },
    { "id": 37, "tasks": ["8.2"] },
    { "id": 38, "tasks": ["8.3"] },
    { "id": 39, "tasks": ["8.4"] },
    { "id": 40, "tasks": ["8.5", "8.6", "8.7"] },
    { "id": 41, "tasks": ["8.8"] },
    { "id": 42, "tasks": ["9.1"] },
    { "id": 43, "tasks": ["9.2"] },
    { "id": 44, "tasks": ["9.3"] },
    { "id": 45, "tasks": ["9.4"] },
    { "id": 46, "tasks": ["9.5", "9.6", "9.7"] },
    { "id": 47, "tasks": ["9.8"] },
    { "id": 48, "tasks": ["10.1"] },
    { "id": 49, "tasks": ["10.2"] },
    { "id": 50, "tasks": ["10.3"] },
    { "id": 51, "tasks": ["10.4"] },
    { "id": 52, "tasks": ["10.5", "10.6", "10.7", "10.8"] },
    { "id": 53, "tasks": ["10.9"] },
    { "id": 54, "tasks": ["11.1", "11.2", "11.3", "11.4", "11.5", "11.6"] },
    { "id": 55, "tasks": ["11.7"] },
    { "id": 56, "tasks": ["11.8"] },
    { "id": 57, "tasks": ["12"] }
  ]
}
```
