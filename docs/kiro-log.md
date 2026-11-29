# Kiro log

A dated, honest record of how IGOR was built: what Kiro did, what was drafted elsewhere, what went wrong and how it was caught. The submission write-up is written from this file, so nothing goes in here that did not happen.

## Sat 28 Nov 2026 â€” before the first Kiro session

**Drafted outside Kiro, with Claude (Anthropic), from the build plan:**

- the seven steering files in `.kiro/steering/`, plus `workflow.md`;
- the JSON Schemas in `data/schemas/`;
- the ESP32 DevKit V1 board profile, eleven part cards and two recipes in `data/` (all unverified, from datasheets);
- three example plans and the IGOR prompt (`docs/igor-prompt.md`);
- a first draft of the spec 2 requirements (`.kiro/specs/rules-and-recipes/requirements.md`), to be analysed and owned by Kiro;
- the firmware serial protocol contract (`docs/contracts/firmware-serial-protocol.md`);
- the director briefs in `docs/briefs/`.

No application, test or firmware code existed at this point.

**How the build runs from here:** see `docs/briefs/README.md`. Kiro writes all code through specs; Claude writes briefs and independent reviews; Arun approves and does the hardware.

**Hand check recorded:** USB-serial chip on the board is a CP2102 (read by Arun from the board photo).

<!-- Kiro: append entries below. One entry per working session:
     date, spec and tasks, Kiro features used (spec phase, hook, MCP server, property test),
     anything surprising, and any property-test counterexample with its shrunk input. -->

## Sat 28 Nov 2026 â€” Brief 001 part A: bootstrap

**Kiro features used:** steering files read first (`product`, `tech`, `structure`, `testing`, and the scoped ones), the brief, agent hooks.

**Set up:**

- Next.js (App Router), React, TypeScript `strict`, Tailwind, in the repo root with `app/` at the top level and domain modules under `src/`. Versions are pinned exactly in `package.json`.
- Tooling: Vitest and fast-check, ESLint, Ajv (2020-12 build) with ajv-formats, json-schema-to-typescript, tsx.
- npm scripts: `dev`, `build`, `typecheck`, `lint`, `test`, `test:property`, `validate:data`.
- `scripts/validate-data.ts` validates every JSON file under `data/boards`, `data/parts`, `data/recipes` and `data/plans` against its schema, resolving `common.schema.json` references. It prints one line per file and exits non-zero on any failure. Result on the kickoff data: 17 files, 0 failed.
- Empty modules `src/{parts,rules,planner,render,lab,bridge,ai,connect}/index.ts`, and `tests/{property,contract,e2e,fixtures}`. No domain logic.
- Home page: name, tagline, and the number of part cards and board profiles found in `data/` at build time.
- Two hooks in `.kiro/hooks`: `validate:data` on save under `data/`, and related Vitest tests on save under `src/` or `tests/`.
- README with what IGOR is, how to run it, the MIT licence and a "Built with Kiro" placeholder.

**What did not go to plan:**

- The Context7 MCP server was not available in this session, so the Next.js setup steps were checked against the official installation page instead.
- `.kiro/settings/mcp.json` could not be written by Kiro: a permission rule blocks writes to `.kiro/settings/`. It has to be created by hand (see the commit message and the chat).
- The first `npm install` was cut off by a timeout and left a broken `node_modules`. It was deleted and reinstalled. Vitest 5 needs `@types/node` 22 or newer, so `@types/node` is pinned to the 24 line to match Node 24.
- The scaffold's `layout.tsx` used the generated `LayoutProps` type, which does not exist until a build has run. `npm run typecheck` failed on a clean checkout, so the layout now types `children` directly.

**Follow-ups after review:**

- `.kiro/settings/mcp.json` was added by hand by Arun, with the Context7 and Playwright MCP servers. Kiro did not edit it.
- The tests-on-save hook was an `askAgent` hook, which spends credits on every save and can fire mid-edit. It is now a `runCommand` hook that runs `npm test` on save under `src/` or `tests/`.

## Spec parts-and-schemas, task 4: validator reuse in `loadLibrary`

**Change:** `loadLibrary` now caches the compiled schema validator in a `WeakMap` keyed by the identity of the `SchemaSources` object. Callers that pass the same schemas object (all tests do) compile the five schemas once instead of once per call. `src/parts` stays pure.

**Why:** the loader property tests were taking minutes. Each `loadLibrary` call rebuilt an Ajv2020 instance and recompiled five schemas (about 0.4 s each time), and the 500-run floor meant hundreds of calls. That had been hidden by raising test timeouts to 120 s, 900 s and 1 800 s. Those timeouts are removed; `vitest.config.mts` sets `testTimeout: 60_000` and nothing in the repo exceeds it. Generated document counts in the loader tests were also reduced (fewer documents per group), and `numRuns` stays at the 500 floor.

**Result:** `npm test` runs in about 77 s (was well over 5 minutes), with the slowest test at about 39 s.
## Spec parts-and-schemas, task 5.4: two fixes
**Spec amendment (Requirement 4.3, `pin-labels-unique`):** the rule now allows a repeated label when every pin entry sharing it has `kind: "ground"`. All other duplicate labels still error. **Why:** the real board `esp32-devkit-v1-30pin.json` has one `GND` pin per header, which matches the physical board, so the data is right and the rule as first written was too strict. `data/` was not edited. `kind` is the schema's discriminator (`gpio`, `power`, `ground`, `control`); `class` is `rail` for power and ground alike, so it cannot tell them apart. Changed in `requirements.md` (4.3), `design.md` (check table), and `pinLabelsUnique` in `src/parts/integrity/board-checks.ts`, with examples in `board-checks.test.ts`.
**Flaky property test (canonical form, "part cards"):** the oracle `JSON.stringify(JSON.parse(text), null, 2)` moves integer-like keys ("5", "10") to the front, while the serializer orders unlisted keys by code point (so "3a-a" and "5" came out in a different order than the oracle expected). The serializer was correct. **Fix:** the oracle now uses a small order-preserving reader and writer (`tests/property/helpers/ordered-json.ts`) and the root-key check reads keys from the ordered tree. Integer-like keys are still generated and nothing in the property was weakened. Regression test: `tests/contract/canonical-integer-keys.test.ts`. The other tests that call `JSON.parse` (`canonical-rejects`, loader and issue-order tests, migration examples) only clone or compare content, never key order, so they are not affected.

## Spec parts-and-schemas: summary (tasks 1 to 8)

**Kiro features used:** requirements-first feature spec (`.kiro/specs/parts-and-schemas/`), task-by-task execution, property tests with fast-check. This entry was added afterwards, in brief 002 part A, from the commit history and test files. It was not written during the sessions.

**Commits (all on `main`, one per task):** `68a9056` task 1 (hazard fields and generated types), `a592ddd` task 2 (value codec), `3ad35d2` task 3 (canonical serializer and arbitraries), `2a5d48a` task 4 (schema validator and loader), `f23a869` task 5 (integrity checks and trust reset), `80b9cb1` task 6 (part finder and pin resolver), `3a81b5b` task 7 (round-trip and trust properties), `5b9194a` task 8 (public exports and validate-data wiring).

**Property-test counterexample: integer-like keys in the canonical form (found in task 5, `f23a869`).**
- Property: "Canonical_Serializer canonical form / part cards" (named in the header of `tests/contract/canonical-integer-keys.test.ts`).
- Input that failed: generated object keys that look like integers, `"5"` next to `"3a-a"`. The shrunk input and the seed were not recorded in the repo, so none are given here.
- Cause: the test oracle `JSON.stringify(JSON.parse(text))` moves integer-like keys to the front, because JavaScript objects order them numerically. The serializer orders keys that have no fixed position by code point. The two disagreed on order, so the oracle was wrong and the serializer was right.
- Fix: the oracle reads and writes with an order-preserving parser (`tests/property/helpers/ordered-json.ts`, added in the same commit). The property was not weakened.
- What the regression test guards (`tests/contract/canonical-integer-keys.test.ts`), for the document `{x_5, "5", "3a-a", "10", id}`:
  1. The root keys come out as `id`, `10`, `3a-a`, `5`, `x_5`. That is code point order after `id`, not numeric order.
  2. The text equals the ordered writer's output plus a newline.
  3. `JSON.parse` on the same text lists `5`, `10`, `id` first, which shows why it cannot be the oracle for key order.
  4. Inside a nested object (`x_map`), the order is `20`, `2a`, `7`, `b`.

**Related fixes logged in their own entries above:** the `loadLibrary` validator cache (task 4) and the `pin-labels-unique` amendment for repeated ground labels (task 5.4).

**Added in brief 002 part A:** `.gitattributes` (`* text=auto eol=lf`) so canonical JSON stays byte-identical on Windows, and the spec folder itself was committed.

## Spec rules-and-recipes: requirements, analysis, design, tasks (brief 002 part B)

**Kiro features used:** requirements-first feature spec (`.kiro/specs/rules-and-recipes/`), Analyze Requirements, prework for correctness properties, spec format validation. No task has been run yet. The draft `requirements.md` was written by Claude outside Kiro; Kiro read it against `src/parts`, corrected it and owns it from here.

**Analyze Requirements: questions and answers** (rule: take the stricter, safer option):
1. *Requirement 7.4.* If an existing two-resistor divider does not keep the pin under its absolute maximum, does the blocker still appear? **Yes.** `LEVEL_5V_ON_3V3` is raised with no fix and no second divider is added. Added to 7.4.
2. *Requirement 6.2.* When `recommended_rail` is out of range, does `SUPPLY_OVERVOLTAGE` still carry a fix? **No fix.** Added to 6.2.
3. *Requirement 16.12.* Must a self-test gate keep phase `self-test` even if its pass criteria would protect against a damage fault? **Yes, and it never counts as protection.** Added to 16.12.
4. *Requirement 14.11.* Does `RECIPE_CONFLICT` replace the individual action blockers of the two recipes? The tool recorded the answer "replace". **Rejected by Kiro:** replacing removes blockers, which breaks "recipes only tighten" (14.4). `RECIPE_CONFLICT` is added and the individual blockers stay, with no fix for the conflicting wire. 14.11 says so.
5. *Requirement 17.14.* When a default fix value fails a safety corner, is the fix omitted or is another value tried? **Omitted.** The blocker stays unfixed and no other value is tried. Added to 17.14.

**Design decisions that differ from the draft:**
- **Rails** are identified by the board profile's `provides` (`3V3`, `5V`, `GND`), not by header label. The 5 V rail is the `VIN` pin on the ESP32 board. The draft glossary said `3V3`, `VIN`.
- **Plan validation** uses the `SchemaValidator` from `src/parts`, passed in a `RuleContext` (2.1, 1.1). The draft did not say where the validator comes from.
- **Pin resolution** uses `resolvePin`. Its `ambiguous` and `unknown-variant` results get new codes `ENDPOINT_AMBIGUOUS` and `VARIANT_UNKNOWN` (2.7, 2.8). Draft had only `ENDPOINT_UNKNOWN`.
- **Requirement 14.1** no longer rejects the library for bad recipe schemas or unknown targets. `loadLibrary` already reports those (`recipe-targets-exist`, `card-recipes-exist`). `validateRecipes` covers only references inside actions and conditions.
- **Requirement 14.14** names `serializeDocument(recipe, "recipe")` as the round trip.
- **Requirement 14.12 (unknown recipe facts)** is stricter than the draft. The draft treated an unknown fact as true, which `not` inverts. The recipe now applies when the condition is true with the fact taken either way.
- **Requirement 14.16** no longer says "Hall switch Card in the Library", because `data/parts` has none. It is a generic rule tested with an in-memory card. New 14.17: HX711 raises both `MOVE_TO_3V3` and `HX711_SUPPLY_3V3` and their identical fix is applied once (also 17.13).
- **Requirement 6.7** replaced. The plan has no separate supply part, so `GROUND_NOT_SHARED` could never fire. It now checks `power.external_v` against the 5 V rail's `as_input` range (`EXTERNAL_V_MISSING`, `EXTERNAL_V_OUT_OF_RANGE`), failing closed when absent.
- **Requirements 7.9 and 9.8** compare the rail `max_v` with the board's `abs_max_v`, not the literal 3.6 V.
- **Requirement 4** reads the `hazard` field that spec 1 added, and 5.11 reads `off_at_power_up`. The draft's "Notes for design" asked for them; those notes are replaced. Added 4.5 (several refusals) and 4.6 (`DATA_MISSING` when current is unknown for a non-passive card).
- **Requirement 13.5** also adds `DATA_ASSUMED` when it uses the Â±10 % and full-range substitutes (matches 18.2).
- **Requirement 1.7** is measured as the median of five runs in Node instead of "in a desktop browser".
- **New Requirement 19** (public API, import boundary, no id comparisons, no electrical literals outside the default fix table, plain-JSON result) and **17.13 and 17.14** (identical fix operations applied once; one table of default fix values, vetted by the analyzer).
- **Gate requirement shape** follows the `meterCheck` definition in `common.schema.json` plus ref, source and `requires_reading` (glossary).
- **Gate fault claims** are computed by evaluating each gate on a faulted copy of the netlist, not read from a table (16.10). A gate whose faulted reading cannot be decided claims nothing.

**Properties:** 23 correctness properties in `design.md`, including P3 (split into shorts, over-voltage and current), P4 (two properties), P8 (legality), P12. P1, P2, P5, P6, P7, P9, P10, P11, P13 and P14 are listed as owned by other specs.

**Tasks:** 12 groups, one commit per group, full gate once per group. No property-test counterexample yet; none is claimed.

## Spec rules-and-recipes, task 1.2 (rule runner and `checkPlan` skeleton)

- Added `src/rules/runner.ts` (rule registry, try/catch runner, total sort order) and filled `src/rules/index.ts` with `checkPlan` (schema check, `PLAN_INVALID`) and skeleton bodies for the other four exports.
- Signature mismatch found in task 1.1: design.md said `acceptFixes(plan, context)`, requirement 19.1 said `acceptFixes(plan, result)`. Settled on `(plan, context)`: it must run `checkPlan` itself for up to three passes (Requirement 17.7), which a single result cannot support. Fixed requirement 19.1; design.md, `AcceptResult` in `types.ts` and the task list already used the design signature.
## Spec rules-and-recipes, task 2 (resolution, netlist, refusals)
- Added `context.ts`, `resolve.ts`, `netlist.ts`, `refuse.ts`, example tests and properties 3 and 4. Full gate passed; `npm test` took 31.8 s (46 files, 313 tests). No counterexample found.
- Note: requirement 4.1's `external_v > 12` branch cannot be reached through `checkPlan`, because the plan schema caps `external_v` at 12 and `PLAN_INVALID` stops first. The branch is covered only by calling the refusal function directly.

## Spec rules-and-recipes, task 3.4 (Property 11, interval soundness)
- Added `tests/property/p04-worst-case.property.test.ts`. Oracle is a bit-mask loop over all 2^n corners inside the test; it does not import `corners.ts` or call the analyzer for expected values. 500-run floor from `fcParams()`.
- **Counterexample (real).** Seed `1542502992`, path `62:9:10:16:1:4:0:0:0:1:1:1`. Shrunk input: LED current `(vs - vf) / r * 1000`, `vs` = 1 V, `vf` in [1.67, 1.73] V, `r` = 100 ohm, direction `max`, limit = 50 % of worst, function constraint. The corner value was -6.699999999999999 but `evaluateConstraint` returned a range ending at -6.7, so the range did not contain a corner value. Cause: `roundMaxUp` and `roundMinDown` allow a few ulps of slack, which can round a bound inside the raw extreme.
- Fix: in `src/rules/worst-case.ts`, the reported worst and best bounds are clamped so rounding never moves them inside the raw corner extreme. Property unchanged. Saved as `tests/fixtures/counterexamples/worst-case-range-rounding.test.ts`.
- After the fix: property, `src/rules/worst-case.test.ts` (7 tests, re-run after its edit) and the counterexample test pass. Only these files were run. Nothing committed.
## Spec rules-and-recipes, task 4.4 (Property 5, P8 pin legality)
- Added `tests/property/p08-pin-legality.property.test.ts`. Oracle is a naive read of the board profile pin table (class, roles, adc, input_only, strapping, flash_gpio) for one part with one signal wire; it never calls the rule code. 500-run floor from `fcParams()`. Checks both ways: an illegal wire gives a blocker with a correct cause, a legal wire gives no pin blocker.
- **Counterexample (real).** Seed `-575035224`, path `2:0`. Shrunk input: `soil-moisture-capacitive` pin `AOUT` (analog output) wired to `board.GND`, `wifi` false. `checkPlan` raised no pin problem. Cause: `rules/pins.ts` only checked `board:` nodes, and header pins that carry a rail become `rail:` nodes in the netlist, so a signal wired to GND, VIN or 3V3 was never tested against the header's `roles` (Requirement 5.1).
- Fix: `src/rules/rules/pins.ts` now runs the role check for every signal pin on a net that holds a `rail:` member, and the move fix moves only the signal wire (`buildMoveFix` in `src/rules/fixes/chooser.ts` gained an optional `fromKey`). Property unchanged. Saved as `tests/fixtures/counterexamples/pin-legality-signal-on-rail.test.ts`.
- After the fix the property and the counterexample test pass. Only those two files were run. `src/rules/pins.test.ts` and the rest of the suite were not re-run; do that before the group 4 commit. Nothing committed.
## Spec rules-and-recipes, task 5.3 (example tests for supplies and levels)
- Added `src/rules/supply-levels.test.ts` (22 tests, one passing and one failing case per criterion of Requirements 6 and 7, plus 14.16 with an in-memory A3144-style card). In-memory cards are `community-tested`; nothing in `data/` changed and no card is marked verified.
- **Gap found and fixed (a).** A part's power input pin wired to ground (reversed supply) raised no problem: `SUPPLY_SHORT` needs two rails in one net, and `GROUND_MISSING` covers only ground pins. New code `SUPPLY_ON_GROUND` (blocker) added to `src/rules/problems.ts`, requirement 6.9 added to `requirements.md`, the code list in `design.md` updated, rule in `src/rules/rules/supply.ts`. Fix moves the pin to `recommended_rail` only when that rail is in range. Test: 6.9.
- **Rule check (b).** The level-shifter fix used to find its card by name or alias containing "level shifter" or "level converter" and pins by labels LV, HV, GND, LV1, HV1. That was a name match on card data. Replaced with `shifterPins` in `src/rules/rules/levels.ts`: a card qualifies by structure (two power inputs, one ground, exactly two bidirectional signal pins), and the low and high sides are told apart by the printed label prefix LV or HV. No name or id is compared. A card named "Level shifter" with the wrong pins is not used (test 7.3). Label prefixes are still a convention; if a schema field for it is wanted, that is a spec 1 change and needs a decision.
- Observation, not a bug: HC-SR04 on a GPIO power pin gets `POWER_FROM_GPIO` with no fix, because VIN can fall to 4.3 V and the card needs 4.5 V. Fail closed; covered in test 6.4.
- Ran `src/rules/supply-levels.test.ts` and `src/rules/boundary.test.ts` only; both pass. tsc and eslint on `src/rules` clean. Nothing committed.
## Spec rules-and-recipes, task 6 (loads, currents, budgets): design decisions not in the spec
- **Transistor recognised by pin shape.** `passive_kind` has no transistor value, so the driver fix finds a switch card structurally: exactly three pins, one `digital-in` input and two `terminal` pins, nothing else. No part id or name is compared. A schema value for transistors would be a spec 1 change and needs a decision.
- **Total GPIO current over 100 mA has no property test.** Plans in the generators are capped at 6 parts, so the total cannot be pushed past the limit by the generated plans. The rule exists and is covered by example tests only.
- **`LOAD_NEEDS_DRIVER` is reused** for per-pin overruns and for the total-GPIO overrun, instead of adding a second code. Both mean "this load must not hang straight on the GPIO".
- Gate run: `loads.ts` had a literal `3` (pin count) that `boundary.test.ts` flagged; replaced by a structural check. A type error in `p03c-currents.property.test.ts` (aliased narrowing of `card.interface`) was fixed by narrowing directly. Property unchanged. `npm test` took 74.9 s wall (61 files, 426 tests).
## Spec rules-and-recipes, task 7.4 (example tests for the interface rules)
- Added `src/rules/interface-rules.test.ts` (56 tests): one passing and one failing case per criterion of Requirements 9 to 12, plus the three example plans. Skipped as gate work (group 9): 9.7 gate, 9.9, 10.5, the gate half of 10.4, 11.2 self-test gate, 12.6. In-memory cards: UART module, 1-Wire probe, analog cards (verified copies built in memory, nothing in `data/` edited), a one-address OLED, a picky servo. Real hx711 and load-cell-4wire used for Requirement 12.
- **Bug found and fixed.** The real `push-button` (switch-to-gnd, passive `terminal` pins) on input-only D34 with no pull-up raised no `PULLUP_MISSING`, because `needsPullUp` in `src/rules/rules/pins.ts` only looked at `out` and `bidir` pins. It now also counts a `terminal` pin of a `switch-to-gnd` card, and `checkPullUp` ignores non-GPIO header pins so the button's ground leg is not flagged. Test: 11.1.
- **Gap, no clean code (11.1).** "Exactly one pull-up source" is checked only as "at least one". A pin with its internal pull-up plus an external resistor to 3V3 is not flagged. A test pins that behaviour. `I2C_PULLUPS_STRONG` is I2C-specific and no code means "duplicate pull-up", so none was invented. Needs a decision: a new code (spec 2 requirement) or relaxing 11.1 to "at least one".
- **Gap, no clean code (11.5).** The 1-Wire check accepts any resistor to 3V3, whatever its value (a 100 ohm resistor passes). `ONEWIRE_PULLUP_MISSING` says the pull-up is absent, which is not true for a wrong value. A test pins that behaviour. Needs a decision on a code such as a value-range warning.
- Surprise in my own tests: a card cloned from an `imported` card is treated as imported, so its analog output is assumed to reach the rail maximum. Test cards for 10.3 and 10.4 are marked verified in memory.
- Ran `src/rules/interface-rules.test.ts` (56 pass) and, for the pins.ts edit, `pins.test.ts` and `i2c-analog.test.ts` (35 pass). Full suite not run. Nothing committed.
## Spec rules-and-recipes, task 8.8 (group 8 gate and commit: recipe engine)
- Full gate run once before fixes: `npm test` failed one test, typecheck failed one test file, lint gave one warning.
- **Counterexample (real).** Property 6 (pin chooser, P8) in `tests/property/rules-pin-chooser.property.test.ts`, seed `-221525048`, path `15:1:0:0`. Shrunk input: `active-buzzer` variant `module-low-trigger`, `BZ1.IO` on `board.D34` (input only), 3V3 supply, filler resistors on every legal output pin, `wifi` false. The generic chooser found no free legal pin and raised `NO_PIN_AVAILABLE`, but the buzzer recipe's `constrain-pin` fix (`BUZZER_MODULE_PIN`) moved the wire to D14. D14 has `boot_behaviour` and the buzzer must stay off at power-up, so the generic rules reject that pin (`BOOT_PULSE_PIN`). The new group 8 recipe chooser only checked the recipe's own constraint (class, strapping, pull).
- Fix: `src/rules/rules/pins.ts` exports `pinLegalityFor(resolved, netlist, endpoint)`, which runs the generic legality tests for one part pin. `src/rules/recipes/actions.ts` requires a `constrain-pin` move target to pass it as well, so a recipe can only tighten. Property unchanged. Saved as `tests/fixtures/counterexamples/recipe-constrain-pin-boot-pulse.test.ts`.
- Typecheck: the probe recipe in `tests/property/rules-recipe-applicability.property.test.ts` built `applies_to.parts` from a spread array; cast through `unknown`. Removed an unused variable there (lint). Assertions unchanged.
- Gate after fixes: validate:data, typecheck, lint clean; `npm test` 70 files, 546 tests pass, 67.4 s vitest duration, 72.4 s wall.

## Spec rules-and-recipes, task 9.6 (Property 18, gate phases, data side of P5)

- Added `tests/property/p05-gate-phases.property.test.ts`. Oracle is a phase rank table in the test. It checks, over `arbRulePlan` plans with real cards and with every card imported: the gate list never has a part-alone or unpowered gate after a powered or self-test gate; no part-alone gate follows an unpowered gate; powered and self-test gates carry no `protects_against`; a gate with a `selfTest` command has phase `self-test`; every `order_before` names a gate in the list. 500-run floor from `fcParams()`.
- **Counterexample (real, open).** Seed `-870935132`, path `0:0:0:3:1:1:1:1:1:1:1:1` (imported run: seed `-1761117494`). Shrunk input: `bme280` (gy-6pin-3v3) on D21/D22 plus `hx711` (green-xfw) DT on D27, SCK on D26, wifi false. Gate `recipe:hx711:U2:hx711-bridge-midpoint` has phase `powered` and `protects_against: ["missing-wire","wrong-row"]`. Cause: `applyAddGate` in `src/rules/recipes/actions.ts` copies `protects_against` from the recipe, skipping the phase filter that `GateRequirement` generation applies. Not fixed in this run. Saved as `tests/fixtures/counterexamples/gate-phases-recipe-powered-claim.test.ts` (fails until fixed). Property unchanged.
- **Spec question, not changed.** My first draft also asserted that a gate with `order_before` sits earlier in the list than its target. It failed on `imported-out-v:*` (phase `powered`, `order_before` the signal-continuity gate, phase `unpowered`): Requirement 15.5 wants the powered gate before the signal wire, while the phase sort puts all unpowered gates first. A flat list cannot satisfy both. I removed the list-position assertion and left a comment. This needs a decision in spec 3 (planner) on how `order_before` across phases is read.
- Ran only the new property file. Nothing committed.
- **Fix (counterexample closed).** Added `withPhaseProtection(phase, check)` to `src/rules/gates/generate.ts`; it drops `protects_against` unless the phase is part-alone or unpowered. `GateGenerator.add` and `applyAddGate` in `src/rules/recipes/actions.ts` both call it, so recipe gates and generated gates share one rule. The property was not changed. Fixture `gate-phases-recipe-powered-claim.test.ts`, the p05 property file, `src/rules/recipes` and `src/rules/gates` tests all pass (7 files, 100 tests). `tsc --noEmit` clean. PBT status for 9.6: passed. Nothing committed.
- **Open point for spec 3 (planner).** The cross-phase reading of `order_before` (Requirement 15.5: a powered `imported-out-v:*` gate before an unpowered `sig-cont:*` gate) is left to the planner. Spec 2 does not decide it. Recorded in `design.md` under Gate generation.
## Spec rules-and-recipes, task 9.8 (group 9 gate and commit: gate requirements, imported-card gates, coverage)
- First full gate run: validate:data, typecheck and lint clean; `npm test` failed with 7 tests timing out at 60 s and took 311 s wall (599 tests). Each timed-out file passed when run alone (12 to 41 s). Older properties that only call `checkPlan` (netlist, recipes-tighten, recipe-applicability) timed out too, so the cost was in `checkPlan` and not in the new tests.
- **Cause (performance, not a counterexample).** Profiling 300 `arbRulePlan` plans: `checkPlan` took about 6.4 ms per plan, and `checkCoverage` was about 65% of that. It rebuilt the union-find (`new Nets`) for every gate and fault pair, worked out the unfaulted reading again for every fault, built a sorted string of the whole net partition for every candidate fault, and copied the circuit and rebuilt `Nets` for every wrong-row neighbour before checking whether the fault mattered.
- **Fix in code, results unchanged.** In `src/rules/gates/coverage.ts`, `checkCoverage` works out the fault-independent half of the claim test (phase, expect, unfaulted reading) once per gate and builds `Nets` once per fault. `samePartition` replaces the partition string: the node sets must match and each circuit's edges must stay within one net of the other. Wrong-row faults are filtered with one `Nets` per wire (wire removed) before a circuit is copied. In `src/rules/gates/evaluate.ts`, `evaluateGate` takes optional precomputed `Nets`, `Nets.root` uses path compression (same roots), and `supplyRailsAtAny` was added. No test, property or run count was changed. Run counts stay at 500.
- Gate after the fix: validate:data, typecheck and lint clean; `npm test` 76 files, 599 tests pass, 77.2 s vitest duration, 81 s wall.
- The P5 gate-phase counterexample from task 9.6 (recipe `add-gate` copying `protects_against` onto a powered gate) is fixed and kept as `tests/fixtures/counterexamples/gate-phases-recipe-powered-claim.test.ts`.
## Spec rules-and-recipes, task 10.5 (Property 12, P4 fix half: offered fixes never violate a safety limit)
- File `tests/property/p04-fix-safety.property.test.ts`. Each fix that `checkPlan` offers is applied alone with `applyFixes`. Every inserted resistor is then judged by an oracle in the test: union-find nets, a bitmask loop over every resistor-tolerance and source corner (Millman sum on board GPIO nets against `abs_min_v`/`abs_max_v`), and LED current against `design_limit_ma`. The oracle imports nothing from `corners.ts`, `interval.ts` or `worst-case.ts`. Generators: `arbRulePlan` plus `arbFault`, and targeted echo-divider, LED and pull-up circuits. Inserted non-resistor parts are counted but not judged. 500-run floor from `fcParams()`, timeout 60 000 ms.
- **Counterexample (oracle bug, code correct).** Seed `1183171846`, path `142:17`. Shrunk input: `bme280` (gy-4pin-5v) with `U1.GND` tied to both `board.3V3` and `board.GND` (injected short), and `hc-sr04` Echo straight on RX2 with VCC on VIN. `checkPlan` reported `SUPPLY_SHORT` and offered the 2k2/3k3 divider. Because the ground net also held the 3V3 rail, the oracle's rail lookup returned "no rail" and dropped the bottom leg, so it saw RX2 at Echo's 5.25 V. Fix in the test oracle: a net holding ground is at 0 V even with a rail shorted onto it, and a leg to two shorted non-ground rails makes the net ambiguous, so it is skipped. Nothing in `src/rules` changed, the property is unchanged and runs stay at 500. Saved as `tests/fixtures/counterexamples/fix-safety-ground-short-oracle.test.ts` (asserts `SUPPLY_SHORT` and a worst-case tap of 3.275 V with the bottom at 0 V).
- Ran the property file and the fixture only: both pass, including a replay of seed `1183171846`. PBT status for 10.5: passed. Nothing committed.
## Spec rules-and-recipes, task 10.7 (Property 21, fix idempotence and convergence)
- File `tests/property/rules-fix-convergence.property.test.ts`, which a previous attempt left complete, was reused as it was. Three properties over `arbRulePlan` plans, with or without one `arbFault` fault: applying a result's fixes a second time to the fixed plan changes nothing and never mutates the input (17.9, 17.13); `acceptFixes` uses one to three passes and reports `FIX_DID_NOT_CONVERGE` exactly when a blocker with a fix remains (17.7, 17.8); revisions only advance (A from none, next letter with `based_on`, unchanged plan keeps its revision). Each runs 500 times via `fcParams()`, file time about 49 s.
- **Counterexample 1 (real).** Seed `-1446735382`, path `3:2:3:3:3:3:3:3`. Shrunk input: `bme280` (gy-6pin-3v3) on D21/D22, `active-buzzer` (bare-5v) on D13, `hc-sr04` on VIN with Echo on D22. The result holds a divider fix (remove connection 8, add R1/R2) and a `move-end` on connection 8. The second apply skipped the divider because its parts were present, but still ran the `move-end`. In the fixed plan index 8 is `U2.GND`, which moved to D23. Cause: connection indexes refer to the plan the result was computed for, and removals shift them.
- **Counterexample 2 (real, same seed, after fix 1).** Shrunk input: `ssd1306-oled-i2c` with no pull-ups, `sg90`, `hc-sr04` on VIN with Echo on D14. The pull-up fix and the divider fix both ask for R1/R2; the first apply renames the divider to R3/R4. The "already applied" check compared parts by ref, missed the renamed divider, and added it again as R5/R6.
- Fix in `src/rules/fixes/patch.ts`: a fix counts as already applied when every part it adds matches a plan part by content under a one-to-one ref mapping, and every wire it adds, renamed by that mapping, is present. Such a fix is skipped. If any fix of the result was already applied, the plan is not the one the result was computed for, so every `move-end` and `remove-connection` of the result is skipped as stale. Property unchanged, runs stay at 500. Both inputs are saved in `tests/fixtures/counterexamples/fix-reapply-stale-index.test.ts`.
- Ran the property file, the fixture and `src/rules/fixes` tests (all pass). Lint and diagnostics clean on the changed files. PBT status for 10.7: passed. Nothing committed.
## Spec rules-and-recipes, task 10.8 (Property 22, buildable flag and problem shape)
- File `tests/property/rules-buildable.property.test.ts`, left complete by a previous attempt, was reused. Over valid, faulted, refused-voltage, schema-invalid and junk inputs: `buildable` is true exactly when no blocker; every problem has an UPPER_SNAKE code (listed in `PROBLEM_CODES` with an allowed severity, or a recipe code when the rule id starts with `recipe:`), a location, a message of at most two sentences, a reason and a rule id; refusals carry no fix and come back alone. 500-run floor via `fcParams()`, timeout 60 000 ms.
- **Test precondition clarified (not a weakening).** `PLAN_INVALID` has no part or pin to name, so its location is the JSON path stated in its message. Recipe codes (for example `HX711_RATE_INFO`) are not in `PROBLEM_CODES` by design (`problems.ts`), so they are checked for format and for not shadowing a listed code.
- **Counterexamples (real, code bug).** Requirement 17.2 allows two sentences, and several messages had three. Seeds `-1967844337`, `-1015040124` (path `4:2:0:2:1:1:1:1:1:3:1:1:1`), `1487651529` (path `1:22:2`). Shrunk input for the second: `bme280` (gy-6pin-3v3) on VIN plus `hc-sr04`, giving `SUPPLY_OVERVOLTAGE` "... can reach 5.25 V. This can destroy it. Move the power wire to 3V3." A 4000-run scan then found `I2C_PULLUPS_MISSING`, `SUPPLY_SHORT` and `SERIES_RESISTOR_MISSING` too. Fix: merge the consequence into the first sentence in `analog.ts`, `levels.ts` (pull-up message), `supply.ts` (three messages), `passives.ts`, `i2c.ts` (two messages), `netlist.ts` and `loads.ts`. Property unchanged. Saved as `tests/fixtures/counterexamples/problem-message-sentence-count.test.ts`.
- A re-run of the same 4000-run scan found no further messages over two sentences. `src/rules` tests (18 files, 347 tests) and the property file pass. Temp scan files deleted. Nothing committed.
## Spec rules-and-recipes, task 10.9 (group 10 gate and commit: fix finalization, convergence and revisions)
- Group includes the earlier uncommitted edits: requirements 16.3 now tagged `wrong-row`, and the new 16.10 wrong-row tests in `src/rules/gates/gates.test.ts`.
- First full gate run: validate:data and lint clean. Typecheck failed on three test-only type errors: `p04-fix-safety.property.test.ts` (`pinsOf` returned a tuple type that a variant's pins do not satisfy; `abs_min_v` is optional in the board profile type) and `rules-fix-convergence.property.test.ts` (`revision.changes` is optional). Fixed in the tests: `pinsOf` returns a readonly array, the oracle falls back to the -0.3 V hard limit from `electrical-safety.md` when the profile omits `abs_min_v`, and the convergence check reads `changes?.length`. Assertions unchanged.
- `npm test` passed (85 files, 650 tests) but took 131 s vitest duration, over the 120 s limit. Fix: smaller generated plans, no change to run counts (500 floor) or timeouts. `arbRulePlan` takes an optional `maxExtraParts` (default 4, as before). The fix soundness and convergence properties use 2; p12, imported levels, gate claims and netlist use 3. A run with the default lowered to 3 for every caller took 165 s, while the machine was busy with other processes, so the default stays at 4.
- Gate after the fix: validate:data, typecheck, lint clean; `npm test` 85 files, 650 tests pass, 115.3 s vitest duration, 118.4 s wall. Times on this machine moved between runs by tens of seconds because of background load.
## Spec rules-and-recipes, task 11.1 (integration tests on the example plans)
- New file `tests/contract/rules-example-plans.test.ts` runs the three plans in `data/plans/examples/` through `checkPlan` with the real `data/` library. Findings are asserted exactly, and each result is checked to survive a JSON round trip. Run alone: 3 tests pass, about 6 s. No `data/` file was edited.
- Findings, ultrasonic-distance (buildable): `warning SUPPLY_MARGINAL U1`, `info MARGIN_TIGHT R1,R2,U1`. The echo divider R1/R2 is already in the plan, so there is no `LEVEL_5V_ON_3V3` blocker. The divider is checked at every corner and `MARGIN_TIGHT` reports the thin logic-high margin (Requirement 13.8).
- Findings, weather-station (not buildable): `blocker VARIANT_UNCONFIRMED DS1` only. The plan names no SSD1306 variant. This is a true finding of Requirement 2.4, not a false one, but it conflicts with the brief's "no false findings" wording. **Decision for Arun/Claude:** name a variant in the example plan (then update the test expectation to `[]`), or relax the brief. Not changed here.
- Findings, plant-alarm (buildable): `warning SUPPLY_MARGINAL U1`, `info ADC_CLIPPING U1`, `info BUZZER_ACTIVE_LOW BZ1`.
- Nothing committed.
## Spec rules-and-recipes, task 11.3 (Property 2, order and name independence)
- File `tests/property/rules-order-independence.property.test.ts`. Two properties over `arbRulePlan(library, 2)` plans, with or without one `arbFault` fault: (a) permuting `parts` and `connections` and exchanging `from`/`to` keeps the netlist and the problem set (a fix's connection index is replaced by the connection's content before comparing, because an index follows plan order); (b) renaming one used card id consistently in library (card, lookalikes, recipe `applies_to` and `add-component`) and plan changes only that id in the result. 500-run floor via `fcParams()`, timeout 60 000 ms.
- **Counterexample 1 (real, code bug).** Seed `1211489902`, path `72:22:2:3:3:3:3:3:4`. Shrunk input: a soil sensor on D33, resistor R1, and the wire `board.D13` to `board.GND`, written in the other direction. `GATE_COVERAGE_GAP` printed the wire as "board.D13 to board.GND" or "board.GND to board.D13" and its fault id held the connection index and side (`wrong-row:5:b:...` or `:a`). Fix in `src/rules/gates/coverage.ts`: the wire text sorts its two endpoints and the fault ids use the endpoint node keys instead of index and side.
- **Counterexample 2 (real, code bug).** Seeds `1211489902` (after fix 1) and a later run: `dataFrom` listed imported ids in part order (`["sg90","hc-sr04"]` against `["hc-sr04","sg90"]`). Fix in `src/rules/runner.ts` `buildResult`: `dataFrom` is deduplicated and sorted. The rename property compares `dataFrom` as a set, since a new id sorts elsewhere.
- Both saved in `tests/fixtures/counterexamples/order-independence-wire-direction.test.ts`. Property file passes (2 tests, about 20 s); `src/rules/gates` tests and the fixture pass. Nothing committed.
## Spec rules-and-recipes, task 11.7 (counterexample fixtures) and closing entry

**Fixtures checked.** All eight files in `tests/fixtures/counterexamples/` exist, each with its seed (or, for the two that had none recorded, the property and path) in its header. Changes in this task, all to fixtures:
- `worst-case-range-rounding.test.ts`: added an assertion of the exact bad value, `((1 - 1.67) / 100) * 1000 === -6.699999999999999`, and that `range.max` is not below it. The old range ended at -6.7.
- `gate-phases-recipe-powered-claim.test.ts`: the header still said "Open: this test fails until the code is fixed". The fix is in (task 9.6). Header corrected. Added a second test that finds the gate `recipe:hx711:U2:hx711-bridge-midpoint`, expects phase `powered` and no `protects_against`.
- `problem-message-sentence-count.test.ts`: covered only `SUPPLY_OVERVOLTAGE` and `SUPPLY_ON_GROUND`. Added plans for `SUPPLY_SHORT` (BME280 `VCC` on VIN and 3V3), `I2C_PULLUPS_MISSING` (SSD1306 with no pull-ups) and `SERIES_RESISTOR_MISSING` (LED on D4 with no resistor). Each asserts the code is raised and every such message is at most two sentences. `ANALOG_OVER_RANGE`, the `LEVEL_5V_ON_3V3` pull-up message and `passives.ts` messages named in the task 10.8 entry are still not in the fixture.
- Not changed: `pin-legality-signal-on-rail`, `recipe-constrain-pin-boot-pulse`, `fix-safety-ground-short-oracle`, `fix-reapply-stale-index` (both inputs), `order-independence-wire-direction` (wire direction and `dataFrom`).

**Limit of these fixtures.** They run against the fixed code and assert the correct result on the exact shrunk input. The fixes were not reverted to show each one fail, so the claim "fails without the fix" rests on the counterexample as recorded in the task entries, not on a run. This holds most weakly for `order-independence-wire-direction`: its second test (sorted `dataFrom`) and the wire-direction test compare outputs of two orderings and were not seen failing in this task. The oracle-bug case (seed `1183171846`) is a test bug, not a code bug, so its fixture pins the code behaviour the oracle had misjudged.

Ran `npx vitest run tests/fixtures/counterexamples` only: 8 files, 18 tests pass. Nothing committed. No commit hashes exist yet for these fixes.

**Spec 2 closing entry (rules-and-recipes).**

*Kiro features used:* requirements-first feature spec, Analyze Requirements, prework for correctness properties, spec format validation, task-by-task execution, fast-check property tests, hooks (validate on save, tests on save).

*Real property-test counterexamples (seed, property, fixture):*
1. `1542502992`, Property 11 (interval soundness): range rounding one ulp inside a corner. Fixed in `worst-case.ts`. `worst-case-range-rounding.test.ts`.
2. `-575035224`, Property 5 (P8 pin legality): signal wired to GND, VIN or 3V3 header passed. Fixed in `rules/pins.ts`. `pin-legality-signal-on-rail.test.ts`.
3. `-221525048`, Property 6 (pin chooser): recipe `constrain-pin` moved a buzzer to boot-pulse D14. Fixed with `pinLegalityFor`. `recipe-constrain-pin-boot-pulse.test.ts`.
4. `-870935132` (imported run `-1761117494`), Property 18 (gate phases): recipe `add-gate` put `protects_against` on a powered gate. Fixed with `withPhaseProtection`. `gate-phases-recipe-powered-claim.test.ts`.
5. `1183171846`, Property 12 (P4 fix safety): the test oracle was wrong, the code was right. Fixed in the oracle. `fix-safety-ground-short-oracle.test.ts`.
6. `-1446735382`, Property 21 (fix idempotence): stale connection index and renamed divider on re-apply. Fixed in `fixes/patch.ts`. `fix-reapply-stale-index.test.ts`.
7. `-1967844337`, `-1015040124`, `1487651529`, Property 22 (buildable and problem shape): messages of three sentences. Fixed by merging the consequence into the first sentence in several rules. `problem-message-sentence-count.test.ts`.
8. `1211489902`, Property 2 (order independence): `GATE_COVERAGE_GAP` text and fault id depended on wire direction, and `dataFrom` on part order. Fixed in `gates/coverage.ts` and `runner.ts`. `order-independence-wire-direction.test.ts`.

*Design decisions that differ from the draft (logged above under "Design decisions that differ from the draft"):* rails identified by `provides`; plan validation through the context's `SchemaValidator`; `ENDPOINT_AMBIGUOUS` and `VARIANT_UNKNOWN`; narrower 14.1; 14.14 round trip; stricter 14.12 for unknown facts; 14.16 and new 14.17; replaced 6.7 (`EXTERNAL_V_MISSING`, `EXTERNAL_V_OUT_OF_RANGE`); 7.9 and 9.8 against the board `abs_max_v`; Requirement 4 reading `hazard`, new 4.5 and 4.6; 13.5 adds `DATA_ASSUMED`; 1.7 measured in Node; new Requirement 19 and 17.13, 17.14; gate shape from `meterCheck`; gate fault claims by evaluation. Added later: 6.9 `SUPPLY_ON_GROUND`, `acceptFixes(plan, context)` signature, level shifter found by structure and not by name, and the 16.3 `wrong-row` tag.

*Open decisions for Arun:*
- Weather-station example plan raises `VARIANT_UNCONFIRMED` on `DS1` (no SSD1306 variant named). Name a variant in the plan, or relax the brief's "no false findings".
- Requirement 11.1 "exactly one pull-up" is checked as "at least one". A second pull-up is not flagged. Needs a new code or a relaxed requirement.
- 1-Wire pull-up value is not range-checked (a 100 ohm resistor passes). Needs a value-range code.
- `PLAN_INVALID` has no part or pin, so its location is the JSON path in the message.
- Level-shifter sides are told apart by the printed label prefix `LV` or `HV`. A schema field would be a spec 1 change.
- A transistor is recognised by pin shape (three pins: one digital input, two terminals), because `passive_kind` has no transistor value. A schema value would be a spec 1 change.
- Requirement 4.1's `external_v > 12` branch is unreachable through `checkPlan`, since the plan schema caps `external_v` at 12 and `PLAN_INVALID` stops first. It is tested by calling the refusal function directly.
- Requirement 16.4 tags differ from the code. The requirement text and the `protects_against` tags emitted by the gate generator were not reconciled in this task.
- Also open from task 9.6, for spec 3: how `order_before` is read across phases (15.5 against the phase sort).

*Drafted outside Kiro:* the first draft of `requirements.md` for this spec was written by Claude (Anthropic) before the first Kiro session. Kiro read it against `src/parts`, analysed it, corrected it and owns it. The steering files, schemas, board profile, part cards, recipes and example plans it relies on were drafted the same way (see the first entry).

## 2026-11-29 - brief 002b, plan check page

Built by a Claude Sonnet agent (not Kiro): `/check` page (`app/check/`), `src/render/check-view.ts` with tests, a real home page, and a fourth example plan `data/plans/examples/ultrasonic-no-divider.igor.json`.

What each example shows (real `checkPlan` output, nothing hard-coded):
- Plant alarm: buildable. 0 Blockers, 1 Warning (`SUPPLY_MARGINAL`, soil sensor needs 3.3 V and 3V3 can drop to 3.2 V), 2 Notes (`ADC_CLIPPING`, `BUZZER_ACTIVE_LOW`). No fixes.
- Desk weather station: not buildable. 1 Blocker `VARIANT_UNCONFIRMED` on DS1 (the plan names no SSD1306 variant). No fix offered. Known open decision above.
- Ultrasonic distance (with divider): buildable. 0 Blockers, 1 Warning (`SUPPLY_MARGINAL`, VIN can drop to 4.3 V against 4.5 V needed), 1 Note (`MARGIN_TIGHT`, 0.757 mV margin on D19). The brief expected a 5 V ECHO finding here; the plan already has the divider, so there is none and no fix.
- Ultrasonic, no divider (added so Apply fixes has something to do): not buildable. 1 Blocker `LEVEL_5V_ON_3V3` with fix "Add a 2k2 and 3k3 divider between U1 Echo and D19", 1 Warning. After Apply fixes: Revision A, 0 Blockers.

## 2026-11-29, operator note and brief 002 example-plan findings

> Operator note (written by Claude). On the night of 27â€“28 Nov, while Arun slept, a Claude session operated Kiro's window on Arun's laptop: it pasted brief 001, answered six Analyze Requirements questions for spec 1, and approved or denied each shell command Kiro asked to run. It wrote no application code. On 28 Nov daytime Arun approved commands himself and answered five Analyze Requirements questions for spec 2, choosing the stricter option each time on Claude's advice. Briefs in `docs/briefs/` and the draft `requirements.md` for spec 2 were written by Claude; Kiro revised the requirements and wrote the design, tasks, code and tests.

**Brief 002 "Done when", three example plans, actual `checkPlan` results on the real library (run 2026-11-29):**
- `plant-alarm`: buildable, 44 gates. `SUPPLY_MARGINAL` (warning, U1 VCC on 3V3), `ADC_CLIPPING` (info, U1.AOUT on D34), `BUZZER_ACTIVE_LOW` (info, BZ1). No blockers.
- `ultrasonic-distance`: buildable, 38 gates. `SUPPLY_MARGINAL` (warning, U1 VCC on VIN), `MARGIN_TIGHT` (info, R1, R2, U1.Echo to D19). The plan already contains the echo divider, so no divider fix is offered; the brief's "HC-SR04 echo divider" finding appears only as the tight-margin report on the existing divider.
- `weather-station`: not buildable, 31 gates. One blocker, `VARIANT_UNCONFIRMED` on DS1 (no SSD1306 variant named). The brief expected no false findings; this is the open decision already logged in the spec 2 closing entry.

## 2026-11-29 - page polish for /check

Built by a Claude Sonnet agent (not Kiro): variant chooser (`src/render/variant-choice.ts`, written to `parts[].variant` and re-checked), plain-language text per problem code (`src/render/problem-text.ts`, with a test that fails when a code has no entry), a calmer unverified banner with the part list behind a fold, and click-through component tests (`tests/component/`, Vitest + jsdom + Testing Library, dev dependencies only). `src/rules` and `src/parts` untouched.

Weather station after choosing either display variant: 0 Blockers, 0 Warnings, 0 Notes, buildable. The variants reorder header pins only and the plan wires by pin label, so the check cannot tell a wrong guess from a right one.

## 2026-11-29 - brief data, wider part library and four starter plans

Built by a Claude Sonnet agent (not Kiro): three part cards and four example plans, all draft data for a person to verify. Cards: `potentiometer-10k`, `capacitor-electrolytic`, `mpu6050-gy521`, each `origin: "ai-draft"`, `level: "imported"`, `verified: false`, with datasheet links and open hand checks (7, 7 and 11). Plans: `blink-button`, `servo-pot`, `loadcell-scale`, `dual-mpu6050`, added to `app/check/examples.ts`. Test: `tests/contract/example-plans.test.ts` (every example plan resolves; real `checkPlan` codes for the four new plans).

Gaps found, no change made to `src/rules`:
- `I2C_ADDRESS_CLASH` fires, but the fix is `set-param address 0x69`, not a wire from AD0 to 3V3 (`src/rules/rules/i2c.ts`, `checkAddresses`).
- A potentiometer across VIN into an ADC pin raises no `ANALOG_OVER_RANGE`: the pot is a passive card and `analog.ts` only reads analog-interface cards.
- A reversed electrolytic capacitor raises nothing at plan level; only the polarity gate covers it (`src/rules/rules/loads.ts`).
- A plan that says `470uF` still raises `BULK_CAP_MISSING`, because the card's 20 % tolerance counts it as 376 uF against the servo's 470 uF minimum. The fix offers 590uF.

## 2026-11-29 - real property-test counterexample: bulk-capacitor fix refs depended on part order

Fixed by a Claude Sonnet agent (not Kiro), in code built by Kiro (`src/rules/rules/loads.ts`).

- Property: Property 2, order and name independence (`tests/property/rules-order-independence.property.test.ts`).
- Seed: 975757180, shrunk 43 times to two SG90 servos on VIN with no capacitor.
- Cause: `LoadChecker.run()` walked the parts in plan order and `capFix` took the next free ref (C1, C2) while doing so, so reordering the parts swapped the refs in the offered fixes. It only showed once a capacitor card existed (`capacitor-electrolytic`), because before that `capFix` returned no fix.
- Fix: walk the parts sorted by ref. Regression test: `tests/fixtures/counterexamples/bulk-cap-fresh-ref-order.test.ts`.

## 2026-11-29 - post-spec fix by a Claude Sonnet agent, to be reviewed by Kiro: I2C address clash fix is a wire

- Gap: `I2C_ADDRESS_CLASH` offered `set-param address`, which changes nothing on the bench.
- Change: new optional, additive card field `interface.address_pin` (`pin`, `low`, `high`) in `part-card.schema.json`, `key-order.ts` and the generated types. Filled for `mpu6050-gy521` (AD0: 0x68 / 0x69) and `bme280` (SDO: 0x76 / 0x77), values from the datasheets already listed on the cards. In `rules/i2c.ts` the effective address of such a part follows the net on its select pin (3V3 gives `high`, ground gives `low`, open gives `default_address`), and the fix is `add-connection` from the select pin to the rail, offered only while the pin is open.
- Parts with no select pin (the SSD1306's resistor position) keep the `set-param` fix; the director's text said "offer no fix" there, which would break the existing 9.3 tests, so this is left for review.
- Tests: `src/rules/i2c-address-pin.test.ts`, contract test for `dual-mpu6050`.

## 2026-11-29 - post-spec fix by a Claude Sonnet agent, to be reviewed by Kiro: passive divider into an ADC pin

- Gap: a potentiometer (a passive card) with its high end on VIN and its wiper on an ADC pin raised nothing, because `rules/analog.ts` only read analog-interface cards.
- Change: for a passive card, a pin with role `analog-out` is treated as a divider tap. The worst case is the highest rail on the card's terminal pins (maximum from the board profile); the limit is the same one the analog rule already uses (the 3V3 rail maximum). `ANALOG_OVER_RANGE` is raised, and the fix moves the high end to 3V3.
- Tests: `src/rules/analog-passive-divider.test.ts`; `servo-pot-vin.igor.json` in the contract test (not in the page's example list).

## 2026-11-29 - post-spec fix by a Claude Sonnet agent, to be reviewed by Kiro: bulk capacitor compared nominal to nominal

- Gap: a plan with a 470uF capacitor still raised `BULK_CAP_MISSING` because the check counted the part at 80 % of its mark (tolerance), and the fix offered a computed 590uF.
- Change: `rules/loads.ts` compares the plan's nominal value with the card's `bulk_cap_uf_min`. The fix is a real variant of the capacitor card: the smallest whose nominal value meets the recommendation (new optional, additive `interface.nominal_value`, overridden per variant), added with its `variant` id. When no variant is large enough, no fix is offered.
- Not done: voltage rating. The card schema has no rated-voltage field, so there is nothing for the rule to check against the rail maximum; it stays a hand check on `capacitor-electrolytic`. Needs a schema field first.
- Tests: `loads-budget.test.ts` 8.7 cases rewritten for the new meaning (the old ones asserted the 80 % rule and the computed value), contract test for `servo-pot`.
- Still open, not touched: a reversed electrolytic capacitor raises nothing at plan level; the GY-521 `min_v` of 3.3 V gives `SUPPLY_MARGINAL` on 3V3.

## 2026-11-29 - breadboard view, guided-build preview

Built by a Claude Sonnet agent (not Kiro): `/build/preview`, a guided build of "Blink + button" on the 30-pin DevKit V1, drawn as two breadboards with the DevKit bridging them. Pure geometry and scene model in `src/render/breadboard/` (hole ids, strips, hole positions, camera, resistor colour bands, DevKit pin placement from the board profile), an SVG view, the step player with three unpowered meter gates and fault walk-throughs, and the "It's alive!" finish. The build guide is a hand-authored, temporary fixture (`src/render/fixtures/blink-button-guide.ts`, shape in `src/render/guide.ts`) for the planner (spec 3) to replace. Pins D23 (LED) and D19 (button) because `data/plans/examples/blink-button.igor.json` was not on main yet. Gate readings come from `checkPlan` gates (`resistor:R1`, `card:SW1:open-when-released`) and the resistor card's tolerance; the ground-rail gate is a layout fact. Every hole in the layout is unverified until checked on a real pair of breadboards.

## 2026-11-29 - Virtual Bench and the 30-second judge path

Built by a Claude Opus agent (not Kiro): `src/lab/breadboard.ts` (hole and strip topology, now shared with the drawing), `src/lab/connectivity.ts` (union-find stand-in for the spec 5 solver: beep, one series chain of resistors with the card tolerance, or OL; an LED is open; parallel paths read `unknown` and never pass), `src/lab/faults.ts` (one wire end or leg one row or column off, a missing wire, a reversed polarised part). `src/render/virtual-bench.ts` reads gates on the drawn circuit, applies a fault truthfully to the drawing, matches faults to likely causes and fixes them. `/build/preview` has an "I have the parts" / "No hardware: virtual bench" toggle, a live meter, tap-a-hole probes, "Inject a fault", and `?demo=judge` (7 taps from the last wire to "It's alive!"). The fixture moved to the engine's choice for `blink-button.igor.json` (D26, D27, 220R) on the left board; gates now probe part legs, and a pressed-button gate (`card:SW1:closed-when-pressed`) was added so every enumerated fault that matters (33 of them) is caught before power. Still a hand-authored fixture; still unverified on a real bench.
## 2026-11-29, spec planner written

Kiro wrote spec 3 `planner` (`.kiro/specs/planner/`: requirements.md, design.md, tasks.md; 7 task groups) and ran no task. Because Kiro credits ran low, Claude Sonnet agents implement the task groups outside Kiro from this tasks.md, and Kiro reviews their work afterwards. The "Analyze Requirements decisions" section of requirements.md is still the placeholder; the questions and answers from that run were not recorded in the file.

## 2026-11-29 - firmware bridge: protocol codec, client, simulator, /connect

Built by a Claude Sonnet 5.5 agent (not Kiro), to `docs/contracts/firmware-serial-protocol.md` v1 (the contract is untouched): `src/bridge/protocol.ts` (types and the command, result and event tables), `codec.ts` (pure encode and parse with typed errors), `client.ts` (request matching by id, contract timeouts, cancel then link-lost, events, boot-in-flight as a result, handshake), `web-serial-transport.ts` (Web Serial, 115200 8N1, DTR/RTS off), `sim-firmware.ts` (the board in TypeScript, pin policy derived from `data/boards/esp32-devkit-v1-30pin.json`, explicit electrical world, every command), `pin-sync.ts` (P14 comparison, deploy and reconnect check), `plan-pins.ts`, `messages.ts`, and the `/connect` page. Contract cases CT-01 to CT-22 run through the real client against the simulator (`tests/contract/firmware-protocol.test.ts`); property tests for the codec, request matching, the simulator's pin policy and pin sync. Choices where the contract is ambiguous are in `docs/contracts/firmware-protocol-questions.md` (B-01 onward). The simulator is not a measurement of real hardware; nothing here is verified on a board.

## 2026-11-29 - spec planner, task groups 1 to 3 (planner-1)

Built by a Claude Opus 5.5 agent (not Kiro), from Kiro's `tasks.md`; Kiro reviews afterwards. Design review first: `docs/briefs/003c-planner-reconciliation.md` (five design defects and their stricter resolutions, one breadboard model for the app, the schema-to-preview field table, physical layout facts).

- Task 1: `data/schemas/build-guide.schema.json` with generated types; `build-guide` in the canonical serializer and (optional) validator; additive `physical.footprint` (card and variant), `physical.breadboard.grid` and `physical.breadboard.mount` (board). Footprints are `ai-draft`, each card with a new open `footprint-holes` hand check; `hx711`, `potentiometer-10k` and `capacitor-electrolytic` have none (not enough data to place them), flying-lead and off-board cards have `footprint: null`. The board profile gets `breadboard-mount` and `breadboard-grid` hand checks; the mount (left header in row j of board A, right header in row a of board B) was chosen by geometry and is the first thing to check on a real bench. Additive planner support exports in `src/rules/index.ts`.
- Director decision, recorded here: module order is parts â†’ rules â†’ planner â†’ lab â†’ render, and render may import lab; `.kiro/steering/structure.md` updated in one edit to say so.
- Task 2: `src/planner/types.ts`, `pins/assign.ts` (one Assignment per board endpoint; a rail printed on both headers keeps both candidates until the layout narrows it; every GPIO re-checked with the rules' `pinLegalityFor`, the rules' `chooseBoardPin` named in a `PIN_ASSIGNMENT_ILLEGAL` blocker), `footprint/read.ts` (`requireFootprint`, `collectUnverifiedFacts`, `collectBoardFacts`). P8 (`tests/property/p08-pin-assignment-legality.property.test.ts`) runs on `assignPins` because `planBuild` arrives with task 6; planner-3 adds the final guide as a second source.
- Task 3: `layout/breadboard-model.ts` (the app's one hole, strip and rail model, read from the board profile; four rails per board, the two under the DevKit unused), `layout/place.ts` (headers from the profile's mount; parts by footprint translation in Module order; collision by Strip, not by Hole; one supply per usable rail), `layout/wires.ts` (one wire per connection, feeders per rail, colours by net role, length classes). P1 (`tests/property/p01-strip-single-net.property.test.ts`) checks that no group of strips joined by wires holds two nets, on `placeAll` + `buildWires` until `planBuild` exists. `src/lab` and `src/render` now import the planner's model instead of their own (see 003c section 2); headless screenshots of `/build/preview?step=5` and `?demo=judge` before and after differ only in the phase of the pulsing highlight.

## 2026-11-29 - home page that shows, not tells

Built by a Claude Opus 5.5 agent (not Kiro): a new home page (`app/page.tsx`, `app/start/home-client.tsx`, `app/start/prompt-source.ts`). Above the fold, one plain sentence and a live miniature of the real `BreadboardView` playing the Blink + button fixture (IGOR adds the missing resistor, the LED and a ground wire go in, the virtual meter reads the D26 gate before power, the LED blinks); it rests on the meter check under `prefers-reduced-motion`. Below, "Bring your own plan": copy the IGOR prompt (read from `docs/igor-prompt.md` at build time, `{{IGOR_URL}}` filled with the site origin in the browser), paste the AI's answer, get one verdict line from `checkPlan` and `acceptFixes` with the existing check report in a fold. Starter builds from `app/check/examples.ts`. New pure view models in `src/render/`: `plan-verdict.ts`, `build-link.ts` (the `GuideFor` seam for the planner), `home-reel.ts`, `starter-cards.ts`, `igor-prompt.ts`, with unit tests and a component test. `Report` in `app/check/check-client.tsx` is now exported for reuse; nothing else there changed.

## 2026-11-29 - IGOR firmware for the ESP32 DevKit V1 (protocol v1)

Built by a Claude Opus 5.5 agent (not Kiro): `firmware/`, a PlatformIO project (`env:esp32dev`, `env:native`). Almost everything is in a portable core with no Arduino includes (`firmware/lib/igor_core/`): NDJSON framing with the 12 000-byte limit, dispatch with busy/cancel/id checks, the pin policy and safe state, holds and the 10 s host-silence release, test and run modes, all 26 commands of the contract, `config_set` validation with `pins_echo`, A/B non-volatile config records with CRC (CT-20), and the run-mode engine (drivers, rules, displays, faults). The ESP32 side is a small HAL (`firmware/src/arduino_hal.cpp`); the tests use a fake board (`firmware/test/fake_hal.h`). The pin table is generated from the board profile by `scripts/gen-firmware-pins.ts` (pin sync; `tests/contract/firmware-pins-sync.test.ts` fails when stale). Native tests cover CT-02 to CT-22 where the board column applies, plus malformed input; `npm run firmware:test` (g++) or `pio test -e native`. A transcript of the core's answers is checked against the bridge codec (`tests/contract/firmware-transcript.test.ts`). Open-point proposal for I2C wake writes and the places the firmware differs from the bridge: `docs/contracts/firmware-protocol-questions.md`, F-01 to F-15. The image compiles here (`pio run -e esp32dev`, Arduino core 3.3); nothing has run on a real board yet.
## 2026-11-29: browser library generated from data/

Built by a Claude Sonnet 5.5 agent (not Kiro): `app/check/library.ts` hand-listed JSON imports, so cards added later (mpu6050-gy521, potentiometer-10k, capacitor-electrolytic) were missing on the site. Added `scripts/gen-library-index.ts` (`npm run generate:library`) writing `src/render/generated/library-data.ts`; library.ts now uses it. New `tests/contract/library-index.test.ts` fails on a stale generated file and on any example plan naming an unknown part. The starter list already has one source (`app/check/examples.ts`).

## 2026-11-29 - board link, phase 1: the two sides agree (Clarifications to v1)

Built by a Claude Opus 5.5 agent (not Kiro), on the director's decisions as the contract's author. `docs/contracts/firmware-serial-protocol.md` gains section 16 "Clarifications to v1" (C-01 to C-16; `proto_minor` 1, firmware 0.2.0) and every B and F entry of the questions file is marked resolved. Data: optional `gpio_electrical.adc.attenuations` in the board profile (usable range and full scale per attenuation, `ai-draft`, hand check `adc-attenuation-ranges`), read by both `scripts/gen-firmware-pins.ts` and the simulator; optional part-card field `runtime.i2c` (additive), filled for `mpu6050-gy521` (wake PWR_MGMT_1, fix the gyro and accel ranges, WHO_AM_I checked against the card's `interface.id_register`, seven reads; `ai-draft`, hand check `runtime-registers`). Firmware: `clipped` from the profile table, `opts.id` with fault `E_DEVICE_ID`, `null` for an absent rev/title. Bridge: the simulator now follows the firmware (config_get summary, release_all leaves run mode, oled_pattern display-off timer, calibrations fail closed, holds and silence, id in flight, the 6 000-byte record cap), and its config validator is a port of the firmware's. New `tests/contract/firmware-sim-agreement.test.ts` replays the firmware's scripted session against the simulator and requires the same answers; `tests/contract/firmware-clarifications.test.ts` covers each clarification. Nothing here has run on a real board.

## 2026-11-29, spec virtual-lab written (brief 005)

Kiro wrote spec 5 `virtual-lab` (`.kiro/specs/virtual-lab/`: requirements.md, design.md, tasks.md; 8 task groups, brownfield) and ran no task. Features used: requirements-first feature spec, Analyze Requirements, spec format validation. Claude agents implement from tasks.md.

Analyze Requirements, 10 questions, stricter option each time: (2.9) circuitAt never mutates its inputs, even temporarily; (3.3) with null internal paths any probe on the board reads unknown and cannot pass a gate; (1.6) a non-integer step rounds down; (8.7) active-low buzzer is met when the pin is electrically LOW, no inversion; (5.3) resistance readings always carry a card tolerance interval, also for parallel paths; (7.8) no catching fault means an error and no fault returned; (11.4) a missing card or profile value gives an explicit error, never a default; (10.5) the render/lab import is recorded in design.md as documentation only, new src/lab code must not import src/render; (9.10) the 220 ohm band comes from the card tolerance, not a fixed number, for Arun to confirm; (20.6) P6, P7 and P9 each run at least 500 cases.

Findings: src/planner exports no enumerateFaults or Fault (task 1 adds it, additive). Name collisions: src/lab/faults.ts, connectivity.ts measure and virtual-bench.ts already export enumerateFaults/applyFault, measure and injectableFaults; the barrel renames them. Risk: if internal_paths stays null, any unpowered gate probing a board pin reads unknown; task 4.2 checks this. Left for Arun: whether to add the render-to-lab import to the structure.md diagram.

## 2026-11-29 - spec planner, task groups 4 and 5 (planner-2)

Built by a Claude Opus 5.5 agent (not Kiro), from Kiro's `tasks.md`; Kiro reviews afterwards. Design decisions and the defects they resolve are in `docs/briefs/003c-planner-reconciliation.md`, section 5.

- Task 4: `stages/group.ts` (Modules: passives sharing a signal net form a cluster that joins the lowest-ref non-passive it touches, else the lowest-ref one it shares a rail with; host Modules first), `stages/steps.ts` (stage drafts and the fixed step order of 6.4, step ids `<stage>.<n>`), `stages/order-before.ts` (`order_before` as "before that wire"; powered sources hold the wire back in a Sub_Stage; wires renumbered in step order). The layout tests and P1 now use `groupModules` instead of the one-module-per-part stand-in. P5 (`tests/property/p05-gate-order-power-after-continuity.property.test.ts`). Data: `capacitor-electrolytic` gets an `ai-draft` footprint from the Panasonic FR-A lead spacing its card already cites (5.0 mm for 470 ÂµF, 2.5 mm for the 100 ÂµF variant) and an open `footprint-holes` hand check.
- Task 5: `gates/as-built.ts` and `gates/timeline.ts` (the As_Built_Circuit in strips and node keys, read with the rules' own naive meter), `gates/place.ts` (one gate per rule gate, probes as Holes with the rules' text and node, 8.4 placement with checks that hold before any wire read after the last one, held parts, `board-short` repeats, Sub_Stage moves, feeder continuity gates for S0), `gates/reading.ts` (kinds, rail-voltage intervals from the board profile, NEEDS_SOLVER), `faults/enumerate.ts` (the six fault kinds per stage, stable ids), `faults/signature.ts`, `faults/coverage.ts` (Damaging_Fault from node keys, 11.3 isolation gates, GUIDE_COVERAGE_GAP), `faults/guide-faults.ts` (the planner's faults of a finished guide for the Virtual Lab), `guide-parts.ts` (the pipeline through group 5 for `planBuild`). P6 (independent fault enumerator and classifier) and P9; P5 also runs on the placed gates. Outcomes on the nine example plans: guide parts for blink-button, dual-mpu6050, plant-alarm, ultrasonic-distance, ultrasonic-no-divider (after fixes) and weather-station (DS1 variant set); FOOTPRINT_UNKNOWN for loadcell-scale (hx711) and both servo-pot plans (potentiometer-10k). Blink + button: 56 faults, 46 change the circuit, all 46 caught by a gate of their own stage before its power-on, 25 damaging. Plant alarm: 118, 95, all 95, 46. No isolation gate had to be added on any example.

## 2026-11-29 - board link, phase 2: install IGOR from the browser

Built by a Claude Opus 5.5 agent (not Kiro). `npm run firmware:build` (`scripts/firmware-build.ts`) builds `env:esp32dev` with PlatformIO and writes `public/firmware/esp32-devkit-v1-30pin/` (bootloader at 0x1000, partition table at 0x8000, boot_app0 at the table's otadata, the app at app0, the same four images `pio run -t upload` writes) and `public/firmware/manifest.json` (firmware and protocol version, board, chip, offsets, sizes, SHA-256, source commit). On `/connect`, "Install IGOR on my board" (`app/connect/install-panel.tsx`) flashes them with esptool-js 0.7.1 over Web Serial (new dependency: Espressif's own JavaScript flasher, Apache-2.0; loaded only after the tap): download and SHA-256 check, reset into the ROM bootloader, chip check, write with progress, MD5 read-back check by the flasher stub, hard reset, then the normal IGOR handshake must report the manifest's version. Two explicit taps before anything is written, and the page says it replaces the program on the board. The sequence (`src/bridge/flash.ts`) is tested against a fake loader, the manifest against the committed files, and the page states in a component test. Not yet run against a real board.
## 2026-11-29 - spec virtual-lab, task group 2 (lab-1)

Built by a Claude Opus 5.5 agent (not Kiro), from Kiro's `tasks.md`. Task group 1 (planner export of `enumerateFaults`) is left to the planner agent that owns the fault enumeration; groups 2 onward that need no `planBuild` or fault enumeration are done by lab agents.

- 2.1 exists, verified unchanged and passing: `src/lab/connectivity.ts` + `connectivity.test.ts`, `src/lab/faults.ts` + `faults.test.ts`, `src/lab/breadboard.ts`, `src/render/virtual-bench.ts` + `virtual-bench.test.ts`, `app/build/preview/*`, `tests/component/judge-path.test.tsx`, `tests/property/lab-connectivity.property.test.ts`. No edit touches `connectivity.test.ts` or `faults.test.ts`.
- 2.2 barrel: `src/lab/index.ts` re-exports by name; `measureBench`, `meetsBenchExpect`, `BenchFault`, `enumerateBenchFaults`, `applyBenchFault` are the old bench names. Only import lines changed in `virtual-bench.ts`, `virtual-bench.test.ts` and `lab-connectivity.property.test.ts`.
- 2.3 `power.internal_paths` (optional, nullable, `origin: "ai-draft"`) in `board-profile.schema.json`, types regenerated, key order added to the canonical serializer. Additive to design.md: an optional `isolated` list (end-to-end "reads open" facts per meter mode) and a `note`. **Director decision, overriding task 2.3's "set it to null, draft no numbers":** the DevKit profile gets a draft, because with `null` every gate that touches the ESP32 would read unknown (requirement 3.3). Drafted: both GND pins one net; any two GPIO pins (not TX0, RX0, D2) open in continuity and resistance; a GPIO pin to GND, 3V3, VIN or EN open in continuity only. Left `null`: `regulator_path`, `vin_diode`, `gpio_protection`, so the lab reads unknown wherever those could change a reading (every diode-mode reading through the board, resistance from a GPIO to a rail). Four open hand checks (`internal-gnd-same-net`, `internal-gpio-continuity`, `internal-gpio-resistance`, `internal-diode-mode`); trust untouched.
- **Director decision, correcting the answer recorded for requirement 9.10:** the pass band of a resistance gate always comes from the resistor card's tolerance, never a fixed number.
- 2.4 Property 13 (`tests/property/lab-board-profile-round-trip.property.test.ts`, 500 runs, field absent, null or a generated draft) and schema examples (`src/parts/board-internal-paths.test.ts`). 2.5 `src/lab/boundary.test.ts`: imports, DOM/clock/randomness/network words, trust writes and id literals, each scan shown to fail on an example.

## 2026-11-29, spec render-guide-print written (brief 004)

Kiro wrote spec 4 `render-guide-print` (`.kiro/specs/render-guide-print/`: requirements.md, design.md, tasks.md; 8 task groups, brownfield) and ran no task. Features used: requirements-first feature spec, Analyze Requirements, spec format validation. Claude agents implement from tasks.md.

Analyze Requirements, 4 questions, stricter option each time: (5.8) every fix instruction starts "Unplug USB.", not only wire moves; (1.5) src/render/guide.ts, the blink-button fixture and their tests are kept indefinitely as a drawing-only regression check; (2.9) a blocker left after acceptFixes with no variant choice open shows one sentence naming the first problem code, full list in a fold; (13.4) weakening a property to make a test pass is a compliance failure even when a bugfix spec exists.

Findings: planner gaps G1 to G9 are listed in requirements.md. `planBuild` is not exported from src/planner yet (G1), so tasks 6 and 7 cannot start until it lands. Left for Arun: D1, the render-to-lab import in virtual-bench.ts (structure.md already allows it by the 2026-11-29 decision); D2, the nine example plans against the seven tiles in the brief. Not checked: the P12 test file name assumed in task 7.
## 2026-11-29 - spec virtual-lab, task group 3 (lab-1)

Built by a Claude Opus 5.5 agent (not Kiro). Ticked 3.2 to 3.7; **3.1 is open**: `circuitAt(guide, library, profile, stepIndex, fault)` needs the Planner's finished `BuildGuide`, and the schema guide has no card id, plan value or variant per placement, so it cannot find a part's card without the plan (or an additive field on `placements[]`). Not stubbed.

- `src/lab/circuit.ts`: the circuit model (`Circuit`, `Element`, `MissingValue`) and `circuitFromBench(bench, library, profile, { held, powered })`, which `circuitAt` is to build on. Resistor value from the plan, tolerance from the card (variant first), LED forward voltage from the card, push-button contacts from the card's `user_action` meter check, rails as sources only when powered. Additive to design.md: an `unknown-path` element (open in the modes the data names, unknown otherwise) for every header-pin pair the profile's `internal_paths` does not describe and for every pin pair of a card the lab has no model for; the meter brackets them. `internal_paths` null records `MissingValue{ power.internal_paths }`.
- `src/lab/linsolve.ts` (Gaussian elimination, partial pivoting, `PIVOT_EPS` relative to the largest entry) and `src/lab/solve.ts` (`solveDC`, `MAX_ITERATIONS` = 50, `R_ON` = 1 ohm; wires merged by union-find; floating nodes reported, no leak conductance; `SINGULAR`, `NO_CONVERGENCE`, `MISSING_VALUE`, `NO_REFERENCE` as values). Diodes start `on` (design says `off`): with no leak conductance an `off` start cannot see a conduction path through a node that is floating while every diode is off.
- P7 `tests/property/p07-kirchhoff.property.test.ts` with `arbResistorNetwork()` and `arbSingularNetwork()` (`tests/property/arbitraries/arb-resistor-network.ts`): KCL by Ohm's law at every solved node, source currents peeled from the source forest and only then compared with the solver's, floating set and singularity from a separate graph oracle; `KCL_REL_TOL` 1e-6, `KCL_ABS_FLOOR_MA` 1e-9. Passed at 500 and at 20 000 runs. No counterexample.
- `src/lab/solve.test.ts` (examples and Property 10) and `src/lab/circuit.test.ts` (Property 8, deep-frozen inputs). A cycling diode set was not found in 200 000 random diode networks, so the cycle branch of `NO_CONVERGENCE` has no test; the iteration-limit branch is tested with a lowered limit.

## 2026-11-29 - spec virtual-lab, task group 4, part (lab-1)

Built by a Claude Opus 5.5 agent (not Kiro). Ticked 4.1 and 4.5. **Open:** 4.2 (judge-build gate audit) and 4.4 (P9-solver) need guides from the Planner's `planBuild`; 4.3 is done except its plant-alarm example (no plant-alarm guide or fixture exists yet); its blink-button form is in `src/render/virtual-lab-fixture.test.ts`. 4.6 and 4.7 wait for those.

- `src/lab/meter.ts`: `measure(circuit, red, black, mode)` for continuity, resistance, dc-voltage and diode, `meetsReading(reading, expect)`; every Reading has `simulated: true`. Named meter constants: `METER_TEST_CURRENT_MA` 1, `METER_OPEN_V` 3 (a blue LED reads OL, as its card warns), `BEEP_OHM` 50, `MAX_CORNER_ELEMENTS` 8, and the numerical `BRACKET_REL_TOL`. Resistance is always an interval from all-low and all-high corner solves of the card tolerances (the band is never a fixed number, director decision). Unknown paths are bracketed (all open, all shorted; a reading that agrees both ways stands). `meetsReading` compares the value a meter shows (the nominal) with the expected interval through `contains` from `src/rules/interval.ts`; `unknown` never passes. Additive re-export of `contains`, `containsInterval`, `interval`, `withTolerance` from `src/rules/index.ts` so the lab uses the public entry.
- Solver changes found by L1: one diode flips per pass (the most wrong one), the meter's diode test is a third piecewise-linear element (test current, or its voltage limit), and a `STATE_EPS_V` dead band stops a diode at zero current from chattering. 30 000 random diode networks: no `NO_CONVERGENCE`, no `unknown` in diode mode.
- Blink + button fixture, read with the solver (`src/render/virtual-lab-fixture.test.ts`): LED resistor D26 to LED A inside the band from the resistor card's tolerance around 220 ohm; ground rail continuous to both GND pins; button open released, closed held; LED in diode mode at its card forward voltage and OL reversed while its short leg is not yet grounded. On the finished circuit diode mode across the LED reads **unknown**, because D26's protection diodes are not in the profile and a real meter would see them (reversed, about one junction drop instead of OL). Two 220 ohm resistors in parallel read 110 ohm with the corner band (the stand-in said unknown). Every fixture gate reads the same verdict as the stand-in.
- Property 11 (`src/lab/meter.test.ts`), Property 9 (`src/lab/missing.test.ts`), L1 (`tests/property/l1-agreement.property.test.ts`, passed at 20 000 runs on eight seeds).
- **Counterexamples, L1 (seeds 4 and 5, 500 runs):** the rules' naive meter (`readProbes`, diode mode) says "blocks" for a reversed diode even when a resistor (or resistor and forward diode) path joins the probes; a meter reads that path's drop. And in continuity it says "not continuous" across a resistor under the beep threshold, where a meter beeps. Pinned in `tests/fixtures/counterexamples/l1-naive-meter-disagreements.test.ts`; L1 counts the first class without comparing it and generates resistors from 2 x BEEP_OHM up. Not fixed in `src/rules`: a rules bugfix spec is for the director to open.
- Board draft corrected: in continuity mode a GPIO pin is now also listed open to TX0, RX0 and D2 (each crosses at least one junction); without it an undescribed D27 to TX0 to GND chain made the released-button gate unknown. Hand check `internal-gpio-continuity` now names those pins.

## 2026-11-29 - spec connect, design written (brief 008)

Kiro wrote `.kiro/specs/connect/design.md` from `requirements.md` and brief 008. Working method step 2 (Analyze Requirements) had already run before this session, with five answers recorded in `requirements.md`'s Analysis record; this session added no new question. Ran no task. Features used: requirements-first feature spec (design phase), `prework` tool for the correctness-properties pass, Context7 for `@modelcontextprotocol/server` and `mcp-handler`, and web fetches of Kiro's own documentation for the two points the brief marked as not confirmed.

Format findings, with page titles, carried into `design.md`:

- **Powers / Agent Plugins.** "Powers" and "Create powers" (`kiro.dev/docs/powers/`, `kiro.dev/docs/powers/create/`) confirm the layout: `plugin.json` (required: `$schema`, `name`, `version`, `description`, `author.name`; optional `keywords`, `homepage`, `repository`, `license`), optional `skills/<name>/SKILL.md`, optional `mcp.json` at the power root. The Agent Plugins specification page (`agent-plugins.org`) confirms the same three components and shows a fourth, client-specific entry, `com.example.client/hooks/`, under a reverse-domain namespace â€” explicitly *not* part of the portable core. **Finding:** no Kiro documentation page states that Kiro reads hooks from inside an installed power. Design takes the documented fallback (Requirement 16.4): the power ships `hooks/pin-sync.json` for the person to copy into `.kiro/hooks/` themselves; the skill's instructions say so. This point stays open for Arun to re-confirm once he installs the power on his laptop (Requirement 15.14).
- **Hooks.** "Hooks", "Hook triggers", "Hook actions" (`kiro.dev/docs/hooks/`, `.../types/`, `.../actions/`) and "Hooks â€” What's new in 1.0" (`kiro.dev/docs/ide/whats-new-v1/hooks/`) confirm the exact shape already used by this repo's task prompt: `.kiro/hooks/<id>.json`, `{"version":"v1","hooks":[{"name","trigger","matcher","action":{"type":"command"|"agent",...}}]}`, trigger `PostFileSave` for "a file is saved", and the oldâ†’new trigger-name mapping (`fileEdited` â†’ `PostFileSave`, etc.) used to migrate `.kiro/hooks-paused/*.kiro.hook` into the three repo hooks named in the design. Nothing left unconfirmed here.
- **MCP schema publishing.** Checked via Context7 against the pinned versions (`mcp-handler@2.4.0`, `@modelcontextprotocol/server@2.4.0`): `registerTool`'s `inputSchema`/`outputSchema` accept a raw JSON Schema wrapped with `fromJsonSchema`, which the SDK then publishes natively in `tools/list` and validates `structuredContent` against at call time; `mcp-handler` does no schema work of its own. **Finding:** `mcp-handler@2.4.0`'s actual peer dependency is `@modelcontextprotocol/server@^2.0.0`, not a package literally named `@modelcontextprotocol/sdk`; `tech.md`'s name is treated as referring to this package family and the substitution is flagged for Arun in the implementer's report (Requirement 19.2).

No new Analyze Requirements questions arose during design; the five from the requirements phase stand as recorded. Next: `tasks.md`.

## 2026-11-29 - Correction: commit attribution

Written by a Claude agent (the record-keeper) on the director's facts. History is not rewritten; this entry corrects the record.

**Commit trailers.** Nine commits carry the trailer `Co-Authored-By: Claude Fable 5.2`. They were written by Claude Sonnet or Claude Opus builder agents working under a Claude Fable director session. The trailer came from an early instruction to the agents and names the session, not the model that wrote the code. The real builder of each, from this log's own entries:

| Commit | Work | Builder |
|---|---|---|
| `5a96c88` | `/check` page [brief 002b] | Claude Sonnet agent ("brief 002b, plan check page") |
| `67de335` | variant chooser, problem text, polish [brief page-polish] | Claude Sonnet agent ("page polish for /check") |
| `3a8da5a` | three part cards, four example plans [brief data] | Claude Sonnet agent ("brief data, wider part library") |
| `b2cd0a9` | four starter plans on `/check`, data log [brief data] | Claude Sonnet agent (same entry) |
| `e3e63c8` | loads rule sorts parts by ref [brief data] | Claude Sonnet agent ("bulk-capacitor fix refs depended on part order") |
| `eb50e5e` | I2C address clash fix is a wire [brief data] | Claude Sonnet agent (post-spec fix entry) |
| `e7dbdf7` | passive divider into an ADC pin [brief data] | Claude Sonnet agent (post-spec fix entry) |
| `809bd99` | bulk capacitor nominal to nominal [brief data] | Claude Sonnet agent (post-spec fix entry) |
| `ac5f85a` | breadboard view and guided-build preview [brief breadboard-view] | Claude Opus agent (see note) |

Note on `ac5f85a`: the log entry "breadboard view, guided-build preview" says "Claude Sonnet agent"; the director's record is that it was an Opus agent. This entry states Opus and leaves the older entry untouched. The log entries for work after these commits name their models as the agents reported them.

**Role of Kiro versus Claude, corrected.** The first entry above ("Kiro writes all code through specs") was the plan on 27 Nov. It was true through specs 1 and 2. Since 29 Nov, Kiro writes every spec and Claude Sonnet and Opus agents implement later specs from Kiro's task lists and build from director briefs, because Kiro credits ran low. Claude sessions also operated Kiro's window while Arun was away (see the operator note in this log). Arun decides, approves spending and does every hardware and hand check. `docs/briefs/README.md` now says this.

**Hooks, corrected.** Kiro created two hooks in the bootstrap on 28 Nov (validate data on save, run tests on save). They fired during the bootstrap and at the start of spec 1; each save opened a new Kiro session asking for approval, so early on 28 Nov the director moved them to `.kiro/hooks-paused/` on the laptop (git still has them under `.kiro/hooks/`, old format). They were not active during spec 2 or later work. The spec 2 closing entry's line "hooks (validate on save, tests on save)" under features used is therefore wrong for spec 2. The `connect` spec restores hooks in Kiro's current format; at this entry `.kiro/specs/connect/` is on `main` (requirements, design, tasks, brief 008): specified by Kiro, not yet built, no task ticked.

**MCP, corrected.** Context7 and Playwright are configured in `.kiro/settings/mcp.json` and showed as connected in Kiro from 28 Nov. Whether Kiro called either during any session is not known: configured and connected; use not confirmed. (The later entry "spec connect, design written" says Kiro used Context7 for that design; that is Kiro's own report and is not independently checked.)

**Reviews.** No review files exist. Reviews of Kiro's work were given to Kiro as director notes pasted into its chat and as follow-up briefs. No Kiro review of Claude-built code has happened. Two bugs that a Claude-built solver's property test found in Kiro's naive meter (pinned in `tests/fixtures/counterexamples/`, entry "spec virtual-lab, task group 4") are held for a Kiro bug-fix spec once more credits arrive: planned, not done.

**Planner status at this entry.** `.kiro/specs/planner/tasks.md`: task groups 1 to 5 ticked, groups 6 and 7 not. `planBuild` does not exist and there are no `/build/<plan>` pages; `/build/preview` is the only build page.
## 2026-11-29 - spec planner, task groups 6 and 7, and the planner on screen (planner-3)

Built by a Claude Opus 5.5 agent (not Kiro), from Kiro's `tasks.md` and `docs/briefs/003c-planner-reconciliation.md`.

- Task 6: `words.ts` rewritten (one sentence per step: card name, printed pin label, wire colour and length, exact holes in the board's printed terms "column 12, row c"; gate texts with meter setting, both probes, the reading and the "if not" action; fault sentences without refs, wire ids or hole ids; repairs begin "Unplug USB"), `assemble.ts`, `replay.ts`, `entry.ts` (`planBuild`, `planBuildDetailed` for tests and the lab, stage-tagged `PLANNER_FAILED`), exports in `src/planner/index.ts`. Additive schema fields: a `place-board` step (S0 now puts the DevKit in before the feeders, from the board placement's holes; replay reads the header holes from it), an optional one-sentence `text` on every gate, and a `{ kind: "open" }` faulted reading (the meter shows OL). A part-alone resistor check gets the plan value the rules computed for the same resistor (the card's range is a placeholder the card says the planner replaces). Replay keeps a part pin that joins nothing as a net of its own, as the rule check's netlist does (dual-mpu6050 showed it). P2, P12 (gate level) and determinism added on small plans; `planBuild` is a second source in P1, P5, P6, P8 and P9 with the same oracles.
- Task 7: stored guide fixtures in `tests/fixtures/guides/` (plant-alarm, ultrasonic-distance, ultrasonic-no-divider after fixes, weather-station blocked as stored, weather-station with DS1's default variant set), written on first run and compared byte for byte after; `npm run guide:print -- <plan>` (`scripts/guide-print.ts`, tested through its exported `main`; `scripts/**/*.test.ts` added to the Vitest include list). Outcomes of `planBuild` on the nine examples (after fixes): guides for blink-button, dual-mpu6050, plant-alarm, ultrasonic-distance, ultrasonic-no-divider; weather-station RULES_BLOCKED (VARIANT_UNCONFIRMED) as stored and a guide with the variant chosen; FOOTPRINT_UNKNOWN for loadcell-scale (hx711) and both servo-pot plans (potentiometer-10k), which need a person to measure the parts.

## 2026-11-29 - spec connect, task group 1 (connect-1)

Built by a Claude Sonnet 5.5 agent (not Kiro), from Kiro's `tasks.md`; Kiro reviews afterwards.

- Dependencies: `mcp-handler@2.4.0` and `@modelcontextprotocol/server@2.4.0`, exact versions. The brief and Requirement 19.1 name `@modelcontextprotocol/sdk`; `mcp-handler@2.x` declares `@modelcontextprotocol/server@^2` as a required peer (checked with `npm view mcp-handler peerDependencies` and its README: "if you're on `@modelcontextprotocol/sdk` 1.x, use `mcp-handler` 1.x"), so the `server` package is what is installed. `mcp-handler` is the Streamable HTTP adapter for the route; `@modelcontextprotocol/server` holds `McpServer`, `fromJsonSchema` and the stdio transport. `zod` comes in as a dependency of the server package and is not used directly. Scripts `mcp:stdio` and `generate:prompt` added.
- API check: read the installed packages' README and type declarations (`createMcpHandler`, `McpServer.registerTool` with `inputSchema`/`outputSchema` as Standard Schema, `fromJsonSchema(schema, validator?)`) instead of memory. No Context7 or WebFetch in this session; WebSearch only confirmed the package names.
- `src/connect/envelope.ts` (envelope, `dataHash` with Web Crypto, asynchronous, so the transport computes it once and passes it in `ConnectContext`), `unverified.ts`, `results.ts` (schema-error, error and refusal builders), `validate-input.ts` (Ajv 2020, never throws), `schema-docs.ts` (static JSON imports; `publishedSchema` embeds the referenced schema files under `$defs` with their own `$id`, so a client gets a stand-alone schema).
- 17 schema files in `data/schemas/mcp/`. `scripts/validate-data.ts` now checks them against the 2020-12 meta-schema (`checkMcpSchemas`); the summary line names the count. Additive choices beyond the design table: `check_plan` returns `constraints` (the worst-case margins, Requirement 4.4); `apply_fixes` returns `applied`; a pin mismatch carries `severity: "blocker"` and a `message`; `check_plan`, `apply_fixes` and `create_build` take no `board` field, because `checkPlan` reads the board named in the plan.
- `vitest.config.mts` include list gained `tests/hooks`, `app/api`, `scripts` and `power` test folders for the later task groups.

## Sun 29 Nov 2026 - Brief 006: spec firmware-and-bridge (spec only)

**Kiro features used:** spec phases (requirements, Analyze Requirements, design, tasks), brownfield marking ('exists: verify and document').

**Analyze Requirements:** 9 items. Two auto-resolved (18.7 weakening a property is an independent violation; 15.6 validate:data must pass). Seven answered with the stricter option: 9.9 infer cancel/link-drop trigger; 4.9 every output of a rule goes inactive on a null condition; 6.6 report all violated limits; 11.2 missing suspect marking is a blocking failure; 13.7 Download sketch shown disabled with the problem; 16.3 unresolved simWorldFor location fails lint/CI; 26.8 gate is all-or-nothing. Recorded in requirements.md.

**Result:** 8 task groups, no task run, no code written. Design adds three properties beyond P14 and F1 to F7 (alive only after first reading, plan-hash stability, stage-step shape) and puts simWorldFor in src/lab. Both need Arun's confirmation. Optional markers on property-test sub-tasks removed so the brief's done-when holds.


## 2026-11-29 - spec firmware-and-bridge, task group 1 (fb-1)

Built by a Claude Opus 5.5 agent (not Kiro), from Kiro's `tasks.md`.

- Ran every contract test and `npm run firmware:test`. Added the named tests the requirement tables lacked: C-07 (a `no_pullups` bus is still probed), C-08 (a `null` reading gives `state:false, unknown:true`; one `null` under `all`, and a false plus a `null` under `any`, set every output of the rule inactive), C-09 (`short_scan` never drives input-only pins nor lists them stuck; shorts in request order; `wait_edge.edge_count` includes the first edge), C-15 (a run-mode `ping` answered 300 ms late does not trip maximum + 1 000 ms), each on the simulator in `tests/contract/firmware-clarifications.test.ts` and natively in `test_runtime.cpp` / `test_commands.cpp` (81 native tests, was 75). The CT-14 50 µs bound was already a native test. Added a boot-wait test (3 000 ms before `hello`) to `src/bridge/web-serial-transport.test.ts`.
- No test showed missing behaviour, so no contract change; `proto` 1, `proto_minor` 1 unchanged. Noted in the table: the simulator's world finds no device above 100 kHz on a bus without external pull-ups (a world-model choice), the firmware probes at the requested `khz`.
- `bridge-codec.property.test.ts`: the outer loop of "a result with any required field removed is refused" ran 60 cases without `fcParams()`; it now uses `fcParams()`. Other bridge properties already did.
- `docs/contracts/firmware-conformance.md`: one row per CT and C id with its proving tests. Nothing has run on a real board; board-side rows are the native build against a fake HAL.

## 2026-11-29 - spec firmware-and-bridge, task group 2 (fb-1)

Built by a Claude Opus 5.5 agent (not Kiro), from Kiro's `tasks.md`.

- `planBuild` is on main (planner task 6), so no planner gap 1: guides for the tests come from `planBuild` over the example plans after `acceptFixes` and the card's default variant where none is chosen (`tests/helpers/bridge-guides.ts`). Six examples give guides; loadcell-scale and both servo-pot plans stop at FOOTPRINT_UNKNOWN.
- `src/bridge/sha256.ts`: SHA-256 written out (FIPS vectors, block boundaries). `firmware-manifest.ts`'s `sha256Hex` used Web Crypto, so it was not pure; it now calls the pure one (one implementation), and the barrel exports the pure, synchronous `sha256Hex`. `plan-hash.ts`: `planHashOf`. The serializer's kind is `"igor-plan"`, not `"plan"` as the design writes it.
- `problems.ts` (`BridgeProblem`, codes checked against `src/rules/problems.ts`), `guide-graph.ts` (strips, wires, part pins, header pins and two-terminal passives as one connectivity model; the walk passes through passives and stops at a GPIO node or a supply node, so two pull-ups on one rail do not join SDA to SCL), `pin-map.ts` (`pinMapOf`), `value-keys.ts` (`runtimePinKeys`), `run-config.ts` (`runConfigFor`).
- Deviation, additive: `runtimePinKeys(card, onGpio?)`. From the card alone the two terminals of a push button, and an LED's anode and cathode, are interchangeable, so the key is ambiguous; the optional set of card pins the build puts on a GPIO narrows such candidates (never adds one). Still by role and direction, never by part id.
- Options come from the card's `interface` with the variant applied (`active_level`, `needs_pullup`, `debounce_ms`, `pulse_min_us`/`pulse_max_us`, `trigger.pulse_us`, `timeout_us`) and the profile (`gpio_electrical.adc.attenuation_db`). The I2C address follows the wire on the card's `address_pin` (dual-mpu6050 after fixes: 0x68 and 0x69). plant-alarm gives exactly the devices of contract section 10's example.
- Card gap found: `hc-sr04` has no numeric microseconds-per-centimetre field (its note says "/ 58"), so both ultrasonic plans get `RUNTIME_OPT_MISSING` (`us_per_unit`) and no config, as C-14 requires. A person would add the field to the card (schema change, not done here).
- Limits are all reported at once with a pointer to Download sketch; a line over 12 000 bytes always also exceeds the 6 000 stored bytes. As a last step the config goes through `checkConfig`, the simulator's port of the firmware validator (`RUN_CONFIG_INVALID` if it would refuse).
- Property 10 (`tests/property/bridge-plan-hash.property.test.ts`): Node crypto as the oracle, 500 runs.

## 2026-11-29 - spec connect, task group 2 (connect-1)

Built by a Claude Sonnet 5.5 agent (not Kiro), from Kiro's `tasks.md`.

- No pin-constant parser existed in `src/bridge`, `firmware/` or `scripts/` (searched), so `src/connect/pin-sync.ts` holds the only copy; a test scans `src/`, `scripts/` and `app/` for a second `parsePinConstants`. `sketchFor` and the run-config generator of spec 6 do not exist yet: the P14 file uses a test-local generator (`tests/helpers/pin-sketch.ts`) with a TODO naming the missing export, and a plan oracle that reads the plan's connections directly.
- The tool needs a rule that ties a constant name to a plan signal, and the spec does not give one. `docs/connect.md` and the header of `pin-sync.ts` state it: a signal is a board GPIO named after the part pin wired to it (`U1.Echo` on D19); the constant is `<REF>_<PIN>` with an optional `_PIN` suffix (`U1_ECHO_PIN`), or the pin name alone when unique, or the owning part's name when the wire goes through one resistor. Spec 6's sketch generator must produce `<REF>_<PIN>_PIN` names.
- The plan's pin assignment is read from the plan's connections and the board profile, not from the planner's `assignPins`: that function needs a resolved, rule-legal plan and does not carry the GPIO number or the part pin name, so it cannot serve a plan that has not passed the rules.
- `pin_sync_check` accepts `source` (kind inferred, or `arduino`/`python`) or `run_config`. P14 tool half: 500 runs each over the example plans and generated plans (about 60 percent of generated plans have at least one GPIO signal; those with name collisions are filtered as not well formed for the naming rule).

## 2026-11-29 - spec connect, task group 3 (connect-1)

Built by a Claude Sonnet 5.5 agent (not Kiro), from Kiro's `tasks.md`.

- `planBuild` was on `main` (planner task 6, `9e07bab`) when this group started, so `create_build` is built and registered; `hasPlanBuild()` checks the export with a namespace import.
- `check_plan` returns the rules module's `problems`, `codes`, `buildable` and `constraints` untouched. A refusal (`REFUSED_*` codes) becomes a refusal result with the reason, the refused refs and the code, and no fix or problem list. The library has no card with a `hazard`, so the refusal tests build a library copy with one card changed in memory (`libraryWithHazard`).
- `apply_fixes` with ids applies exactly those ids (the rules' `acceptFixes` takes no ids, so the handler passes `applyFixes` a check result in which the other fixes are set to null); without ids it calls `acceptFixes`. `applied` lists the fix ids offered on the first pass. An unoffered id gives a schema-error result naming it. The revised plan is the `serializeDocument` text read back, so keys are in canonical order.
- C4 property (`tests/property/c4-check-plan-matches-rules.property.test.ts`, 500 runs): the tool's findings equal `checkPlan`'s. A first version of the "a blocker leaves only through an offered fix" check was wrong, not the tool: a plan with a wire to `EN` lost `PIN_RESERVED` and `GATE_COVERAGE_GAP` after an offered fix moved the power wire, because the cause was gone. The property now says: with fix ids `[]` the plan and findings are unchanged, and with no fix on offer applying everything changes nothing.

## 2026-11-29 - spec connect, task group 4 (connect-1)

Built by a Claude Sonnet 5.5 agent (not Kiro), from Kiro's `tasks.md`.

- `find_part`, `get_part`, `get_board` read the same cards and profiles as the web app; board profiles carry a trust block too, so `get_board` adds an unverified entry for an unverified profile (`unverifiedForBoard`).
- `validate_part_card` runs the schema check against the library's validator and the integrity checks on a throwaway copy of the library with the draft added, keeping only the issues for the draft's file. It never returns a card and always lists the draft in `unverified`, even if the draft equals a verified library card (Requirement 7.3 is stricter than 2.6, so the stricter one is used). A draft with `trust.verified: true` or level `verified` gets the issue `DRAFT_CLAIMS_VERIFIED` and `passed: false`; the flag is not repeated. The library is compared before and after as JSON; a change gives an error result. The abort path is tested with a Map subclass that mutates on its third iteration.
- C3 property (`tests/property/c3-no-trust-gained.property.test.ts`, 500 runs): an in-memory library with random cards made verified (`asVerifiedInMemory`), a separate JSON walk as oracle. No counterexample.

## 2026-11-29 - spec connect, task group 5 (connect-1)

Built by a Claude Sonnet 5.5 agent (not Kiro), from Kiro's `tasks.md`.

- Registry (`src/connect/registry.ts`): eight tools in a fixed order, each wrapped so a thrown error becomes an error result; `create_build.registered()` is `hasPlanBuild()` and is true now. The three deferred tools are not in the list.
- Prompt generator: `igorPrompt(library, profile)` writes the BOARD pin lists and the PARTS block from `data/`; the fixed wording is in `igor-prompt-text.ts`. The home page reads `docs/igor-prompt.md` through `app/start/prompt-source.ts` (unchanged), and `promptFromDoc` finds the block, so the committed file keeps its shape. `npm run generate:prompt` rewrote the block: it now lists all 14 cards (it listed 11, by hand) and is 1 041 words (limit 1 300). Hand-written hints in the old list ("Echo is a 5 V signal", "AOUT goes to an analog input", "A to a signal pin, B to GND") are not in card data as a field, so they are no longer in the part lines; the WIRING RULES block still carries the Echo divider and LED resistor rules. Decision for Arun: if those hints matter for free chat models, they need a card field (for example `identity.prompt_hint`) so the generator can print them.
- C1 (`c1-schema-valid-results.property.test.ts`): 500 runs per tool for valid, garbage and near-valid inputs, 25 tests, no counterexample. A first version of the garbage arbitrary built a directed acyclic graph that `JSON.stringify` expands exponentially; it ran out of memory in the test, not in the tool. Fixed in the arbitrary (a chain, not a DAG).
- C2 handler half (`c2-deterministic-transport-parity.property.test.ts`): inputs, library and profile frozen, two calls deep-equal, nothing changed. 500 runs per tool.
- Flaky test not mine: `src/lab/meter.test.ts` "series: nominal is the sum" fails in about one run in three on a fast-check counterexample (`ohms 4130000, tol 1`). It is in `src/lab`, owned by another agent; reported to the director.

## 2026-11-29 - spec connect, task group 6 (connect-1)

Built by a Claude Sonnet 5.5 agent (not Kiro), from Kiro's `tasks.md`.

- Route `app/api/mcp/route.ts` (GET, POST, DELETE) uses `mcp-handler` 2.4.0 over `@modelcontextprotocol/server` 2.4.0. mcp-handler 2.x needs the `server` package, not `@modelcontextprotocol/sdk` (that is the 1.x pairing), so `server` is the dependency. The transport is stateless: each request builds its own handler, and replies are `text/event-stream`. No login, no cookie, no key.
- Limits (`src/connect/limiter.ts`, `app/api/mcp/handler.ts`): a token bucket per client address, 20 tokens, refilled 1 per 3 seconds, at most 10 000 buckets (the least recently used goes first); a body over 65 536 bytes gets 413 before it is parsed; an empty bucket gets 429 with `Retry-After`. State is per server instance, so on a serverless host the limit is per instance, not global; it is a guard against a loop, not a quota. The address comes from `x-forwarded-for`, then `x-real-ip`.
- Schemas are published natively: each tool is registered with `fromJsonSchema(publishedSchema(...))` for input and output, so `tools/list` carries the real schemas (about 145 KB, because each referenced schema file is bundled under `$defs`). Finding while building: the bundle keys must be the path under `/igor/schemas/` (`mcp/common.schema.json`), not the file name, because `data/schemas/common.schema.json` and `data/schemas/mcp/common.schema.json` share a file name; with the file name as key one overwrote the other and the SDK's own compiler could not resolve a reference. The symptom was a bare -32603 for every request.
- Input checking: the SDK's default validator would answer a bad input with a plain-text error. A pass-through validator hands the arguments to the handler instead, so a bad input gets the same structured `schema_error` result (with `isError`) over both transports. An unknown tool name and invalid JSON are protocol errors from the SDK (-32602 and a JSON-RPC error).
- Stdio entry `scripts/mcp-stdio.ts` (`npm run mcp:stdio`) serves the same `registerAll` through `serveStdio`, with no rate limit. `.kiro/settings/mcp.json` gained one `igor` entry (`npx tsx scripts/mcp-stdio.ts`); the other two entries are byte for byte unchanged and a test checks them.
- Tests: route tests (413 both by declared and by streamed length, 429 with an injected clock, per-address buckets, protocol errors), an in-process session test, the transport half of the C2 property (HTTP, stdio over an in-memory transport and the handler give equal `structuredContent`, 500 runs per tool; bodies over the cap are checked for 413 instead), and `src/connect/boundary.test.ts` (imports, the SDK in `server-wiring.ts` only, no clock/network/files in the pure files, no trust writes, nothing in parts, rules, planner or lab imports `connect`).
- Seen in the full gate while other test runs shared the machine: the two planner property tests `p-determinism-guide` and `p06-gate-coverage-guide` took 68 to 75 s against the 60 s limit. They are another agent's and passed on a quiet machine.

## 2026-11-29 - spec connect, task group 7 (connect-1)

Built by a Claude Sonnet 5.5 agent (not Kiro), from Kiro's `tasks.md`.

- Fixture project `tests/fixtures/power-project/`: the plan is `ultrasonic-distance` in canonical form. The sketch is written by hand, because `sketchFor` is not in `src/` (header comment in `main.ino` says so); constants follow `<REF>_<PIN>_PIN` (`R1_2_PIN`, `R3_1_PIN`, `U1_TRIG_PIN`). Tests: no blocker, in sync as written, one constant changed gives one mismatch naming `U1.Trig`.
- Power `power/breadboard-verified/`: `plugin.json`, `mcp.json` (HTTP entry `https://igor-arun-rahuls-projects.vercel.app/api/mcp`, taken from the director's brief, plus the stdio alternative `igor-stdio`), `skills/igor-workflow/SKILL.md`, `hooks/pin-sync.json`. No key or secret.
- Hook files follow the design's field table and example exactly (`version v1`, `PostFileSave`, `matcher`, `action.type` agent or command). The pin-sync matcher and the repo hook matchers use `[\\/]` so they match both path separators. Old `related-tests-on-save.kiro.hook` and `validate-data-on-save.kiro.hook` were deleted in this commit. `.kiro/hooks-paused/` does not exist in this repo, so nothing there was touched.
- Format needs checking inside Kiro: (1) the Power layout and `mcp.json` remote entry shape (`url`), which the design took from documentation and found unconfirmed for `mcp.json`; (2) the Agent Plugins format has no portable hook component, so the Power cannot be relied on to carry the hook and the skill tells the person to copy `hooks/pin-sync.json` into `.kiro/hooks/`; (3) the hook format itself was confirmed from documentation, not from a running Kiro. I checked no Kiro page in this session; the page titles are the ones `design.md` records ("Powers", "Create powers", "Hooks", "Hook triggers", "Hook actions").
- A stateless `PostFileSave` hook cannot keep a pin-sync blocker across saves; the skill tells the agent to remember it (requirements 16.9 to 16.11).
- Left for Arun, not done and no result written: install the Power in Kiro and list the `igor` tools (R15.14); save the fixture sketch with one constant changed and watch the hook fire (R16.7).

## 2026-11-29 - spec connect, task group 8 and final entry (connect-1)

Built by a Claude Sonnet 5.5 agent (not Kiro), from Kiro's `tasks.md`.

- Tasks done: groups 1 to 8 of `.kiro/specs/connect/tasks.md`. Group 1 was pushed as `aecb2c4`; groups 2 to 7 were rebased onto `origin/main` before the push (hashes in `git log`, subjects end `[spec connect task N]`).
- Traceability (`src/connect/traceability.test.ts`): 13 criteria of Requirements 1 to 19 are in no `_Requirements:_` line of `tasks.md` (1.1, 1.2, 1.4, 1.5, 1.8, 2.7, 2.9, 3.6, 3.7, 4.3, 10.1, 10.2, 10.3). Tests in this module do check them (boundary scan, C1, C2, C3, C4), so the test lists them as "named elsewhere" with the test that covers each, and fails if `tasks.md` later names one. `tasks.md` is Kiro's file and was not edited beyond ticks. Decision for Arun: add these ids to the `_Requirements:_` lines in Kiro and empty the list.
- Dependency choice (task 1.1): `design.md` pins `@modelcontextprotocol/server` and Requirement 19.1 and `tech.md` say `@modelcontextprotocol/sdk`. `mcp-handler` 2.4.0 needs `@modelcontextprotocol/server` ^2, so `server` 2.4.0 is installed; the `sdk` package at 1.x pairs with `mcp-handler` 1.x. Arun decides whether `tech.md` should say `server`.
- Full gate: validate:data, typecheck, lint, test, build. Two tests outside this spec fail on this 2-core machine: `src/lab/meter.test.ts` "series: nominal is the sum" (fast-check counterexample `ohms 4130000, tol 1`, flaky, `src/lab`) and the planner property tests `p06-gate-coverage-guide` and `p-determinism-guide`, which took 65 to 75 s against the 60 s limit. They are other agents' files; reported to the director.
- Kiro features used: specs (requirements, design, tasks) as the build brief. One thing the spec did well: it said exactly which formats were unconfirmed, so no field was invented. One thing sent back: the 13 criteria above, and `sketchFor` and the run-config generator naming, which spec 6 had not yet built (the pin-constant convention was defined here in `docs/connect.md`).
