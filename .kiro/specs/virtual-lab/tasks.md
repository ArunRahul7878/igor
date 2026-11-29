# Implementation Plan: virtual-lab

## Overview

Spec 5 (`virtual-lab`, brief `docs/briefs/005-spec-5-virtual-lab.md`). Brownfield: `src/lab/breadboard.ts`, `connectivity.ts`, `faults.ts`, `index.ts`, `src/render/virtual-bench.ts`, `app/build/preview/*` and their tests already exist. Tasks marked "exists: verify and document" are checked and written up, not rebuilt.

Eight task groups, in this order: (1) Planner gap export, (2) existing code, board data and barrel, (3) circuit and solver with P7, (4) meter with P9-solver and L1, (5) faults and devices with P6-lab, L2, L3, (6) URL state, route and UI glue, (7) judge-path end-to-end test, (8) kiro-log and commits.

Rules that apply to every task:

- Pure modules: `src/lab` has no React, DOM, clock, `Math.random`, `fetch` or Node-only API, and imports only the public entries of `src/parts`, `src/rules`, `src/planner`. It never imports `src/render` (Req 10.1, 10.2, 10.7).
- No `part.id ===` in `src/`. No electrical constant in lab code except the named ones in the design (`MAX_ITERATIONS`, `METER_TEST_CURRENT_MA`, `R_ON`, `PIVOT_EPS`, `BEEP_OHM`, `MAX_CORNER_ELEMENTS`), each with a comment (Req 11.4).
- Never write `trust`, `verified`, `verified_by` or a hand check (Req 11.3).
- Float comparisons go through `src/rules/interval.ts` or a named tolerance constant, never `===`.
- All property tests use `fcParams()` from `tests/property/helpers/fc-config.ts`.
- When a property finds a counterexample: save the shrunk input under `tests/fixtures/counterexamples/`, open a bugfix spec, and do not weaken the property (Req 14.5, 20.7).
- Commit and push after each finished group, form `type(module): what [spec virtual-lab task n]`. The message for each group is given in its last sub-task. Before each commit run `npm run validate:data`, `npm run typecheck`, `npm run lint`, `npm test`.
- No AI call anywhere in `src/lab` or `app/lab`.
- Before using any library API from memory (fast-check, Vitest, Playwright, Ajv, Next.js), check current docs with Context7. Read `node_modules/next/dist/docs/` before writing the Next.js route.

## Tasks

- [ ] 1. Planner gap: export `enumerateFaults` and `Fault` (additive)
  - [ ] 1.1 Export the Planner's fault enumeration
    - Files: `src/planner/index.ts`, plus the Planner file that already builds the faults for each gate's `fault_signature` (found through the header comment in `src/planner/index.ts`).
    - Export, additive only: `type Fault`, `function enumerateFaults(layout: Layout, library: Library, profile: IGORBoardProfile): Fault[]`. Export what the Planner already builds. Do not write a second enumeration.
    - Each `Fault` carries: stable `id` equal to the id used in `fault_signature` entries, `kind` (the six kinds of Planner requirement 10.1: wire removed, end one column off, end across the gap, swapped wire ends, part rotated 180 degrees, 3V3 and VIN feeders swapped), the target, `stage`, `rank`, and `damaging` (the Planner's own Damaging_Fault definition). If the internal shape lacks `rank` or `damaging`, compute them from the same code the Planner uses for gate coverage.
    - Change no existing Planner output.
    - _Requirements: 7.1, 20.5_
  - [ ] 1.2 Write the Planner export test
    - File: `src/planner/enumerate-faults-export.test.ts`.
    - Tests: (a) `enumerateFaults` and `Fault` are exported from `src/planner/index.ts`; (b) for every starter and example plan in `data/plans/`, the `BuildGuide` and all other existing Planner outputs are deep-equal to the outputs captured before the change (compare against the pre-change values run on the same inputs); (c) every id in every gate `fault_signature` appears in `enumerateFaults` output; (d) output order is deterministic; (e) all six kinds appear for at least one plan.
    - Run the whole Planner suite and `tests/property` P1, P2, P5, P6 (Planner half), P9; all stay green.
    - _Requirements: 7.1, 20.5_
  - [ ] 1.3 Correct the `Fault` block in `design.md`
    - File: `.kiro/specs/virtual-lab/design.md`, section "Faults". Replace the proposed `Fault` union with the real exported shape. Update `design.md` open item 4 as resolved.
    - Call `validate_spec_format` on the file afterwards.
    - _Requirements: 7.1_
  - [ ] 1.4 Group commit
    - Commit: `feat(planner): export enumerateFaults and Fault [spec virtual-lab task 1]`

- [x] 2. Existing code verified, board `internal_paths` data, barrel names
  - [x] 2.1 Exists: verify and document the stand-in and bench code
    - Files (exist, not rebuilt): `src/lab/connectivity.ts`, `src/lab/connectivity.test.ts`, `src/lab/faults.ts`, `src/lab/faults.test.ts`, `src/lab/breadboard.ts`, `src/render/virtual-bench.ts`, `src/render/virtual-bench.test.ts`, `app/build/preview/*`, `tests/component/judge-path.test.tsx`.
    - Run each existing test file and confirm it passes unchanged. Write a short "exists: verified" table (file, exports, test file, result) into the group's log entry (task 8.1). Change no file in this sub-task.
    - Requirement 6 is met by this verification. Confirm no edit touches `connectivity.test.ts`.
    - _Requirements: 6.1, 6.2, 6.3_
  - [x] 2.2 Barrel renames in `src/lab/index.ts`
    - Files: `src/lab/index.ts`, `src/render/virtual-bench.ts` (import names only), `src/render/breadboard/*` if they import renamed names.
    - Replace `export *` of `connectivity` and `faults` with explicit named re-exports. Aliases: `measure` as `measureBench`, `meetsExpect` as `meetsBenchExpect`, `Fault` as `BenchFault`, `enumerateFaults` as `enumerateBenchFaults`, `applyFault` as `applyBenchFault`. Keep every other existing export under its current name. The new names `measure`, `applyFault`, `injectableFaults`, `Fault` are reserved for tasks 3 to 5.
    - Update only import names in `virtual-bench.ts`. `faults.test.ts` and `connectivity.test.ts` import from the file paths and stay unchanged.
    - Exported signatures unchanged: `measureBench(bench, red, black, ctx)`, `meetsBenchExpect(...)`, `enumerateBenchFaults(...)`, `applyBenchFault(...)`.
    - _Requirements: 6.1, 6.2, 7.5_
  - [x] 2.3 Add `power.internal_paths` to the board profile schema
    - Files: `data/schemas/board-profile.schema.json`, `data/boards/esp32-devkit-v1-30pin.json`, regenerated `src/parts/generated/*` (use the repo's type-generation script; never hand-edit generated files).
    - Add the optional, nullable `internal_paths` property under `power` exactly as in `design.md`: `origin` const `"ai-draft"`, `same_net`, `regulator_path`, `vin_diode`, `gpio_protection`, `hand_checks` (min 1, `$ref` to the common hand-check definition).
    - Set `internal_paths: null` on the ESP32 DevKit V1 profile and add one line to its `notes[]`. Draft no numbers. Tick no hand check. Do not touch `trust`.
    - _Requirements: 3.1, 3.2, 3.4, 3.5, 3.6_
  - [x] 2.4 Schema and round-trip tests for `internal_paths`
    - Files: `tests/property/p11-card-round-trip.property.test.ts` (extend if it already loads board profiles, never replace) or new `tests/property/lab-board-profile-round-trip.property.test.ts`; example tests in `src/parts/board-internal-paths.test.ts`.
    - **Property 13: Board profile round trip with `internal_paths`.** Save, load, save gives an equal file for generated profiles with the field absent, `null`, and a valid draft object. At least 500 runs with `fcParams()`.
    - Example tests: absent validates, `null` validates, a draft object validates, `origin: "measured"` fails, missing `hand_checks` fails, every existing profile in `data/boards/` still validates. Run `npm run validate:data`.
    - **Validates: Requirements 3.1, 3.2, 3.5, 19.3**
  - [x] 2.5 Boundary and trust guard tests
    - File: `src/lab/boundary.test.ts`.
    - Tests: no file in `src/lab` (excluding tests) imports `src/render`, `react`, or uses `document`, `window`, `fetch`, `Math.random`, `Date`, `performance.now`, `fs`, `process`; every import in `src/lab` resolves to a public entry of `src/parts`, `src/rules` or `src/planner`; no file in `src/lab` assigns to `trust`, `verified`, `verified_by`; no file in `src/lab` imports `src/rules/gates/evaluate` internals; no `part.id ===` appears in `src/lab`. Run `npm run lint` to confirm repository import-boundary checks pass.
    - _Requirements: 3.4, 4.7, 10.1, 10.2, 10.6, 10.7, 11.3, 11.5_
  - [x] 2.6 Group commit
    - Commit: `feat(lab): board internal_paths field, barrel renames, boundary tests [spec virtual-lab task 2]`

- [ ] 3. Circuit model and DC solver, with P7
  - [ ] 3.1 Build the circuit model
    - File: `src/lab/circuit.ts` (new), export from `src/lab/index.ts`.
    - Exports: `type NodeId`, `type Element`, `interface MissingValue`, `interface Circuit`, `type CircuitResult`, `function circuitAt(guide: BuildGuide, library: Library, profile: IGORBoardProfile, stepIndex: number, fault: Fault | null): CircuitResult`. `Fault` here is the Planner's type from task 1.
    - Nodes from Planner strips; wires, resistors (value via `parseValue`, tolerance from the card), switches (closed only while the gate's `user_action` holds), diodes and LEDs (card `forward_voltage_v`), board sources and GPIO levels from the profile, internal paths from `power.internal_paths`. A `null` needed value adds a `MissingValue` and is never defaulted. `internal_paths` absent or `null` adds `MissingValue{ field: "power.internal_paths" }`. USB sources only after the plug-in step. Deterministic order. Never mutates inputs, including temporarily. A non-null `fault` is applied through `applyFault` (task 5.1) on the copy; until then, accept only `null`.
    - Return `{ ok: false, reasons }` for an unknown ref or out-of-range step. Never throw.
    - _Requirements: 2.1, 2.2, 2.3, 2.4, 2.5, 2.6, 2.7, 2.8, 2.9, 3.3_
  - [ ] 3.2 Build the linear solver and `solveDC`
    - Files: `src/lab/linsolve.ts` (new: Gaussian elimination with partial pivoting, `PIVOT_EPS`), `src/lab/solve.ts` (new), export from `src/lab/index.ts`.
    - Exports: `const MAX_ITERATIONS`, `type DiodeState`, `interface Solution`, `type SolveResult`, `function solveDC(circuit: Circuit): SolveResult`. Union-find for ideal wires and closed switches, modified nodal analysis, piecewise-linear diodes with `R_ON`, state cycle detection returns `NO_CONVERGENCE`, floating nodes reported (no leak conductance), `MISSING_VALUE` named, `SINGULAR` and `NO_REFERENCE` as values. No new dependency. No throw.
    - _Requirements: 4.1, 4.2, 4.3, 4.4, 4.5, 4.6, 4.7, 11.4, 11.6_
  - [ ] 3.3 Write the `arbResistorNetwork()` arbitrary
    - File: `tests/property/arbitraries/arb-resistor-network.ts` (new).
    - Export `arbResistorNetwork(): fc.Arbitrary<ResistorNetwork>`: random nodes, resistors (positive ohms), at least one ideal source, optional parallel paths. Include a labelled generator variant for deliberately singular networks (floating source loop, two parallel sources of different voltage).
    - _Requirements: 12.4_
  - [ ] 3.4 Write property test P7 (Kirchhoff's current law)
    - File: `tests/property/p07-kirchhoff.property.test.ts`. Header: `Feature: virtual-lab, Property 1: P7 Kirchhoff's current law`.
    - **Property 1: P7 Kirchhoff's current law.** Branch currents computed in the test by Ohm's law from the solved voltages, in code apart from `src/lab/solve.ts`. KCL tolerance is the named constants `KCL_REL_TOL` and `KCL_ABS_FLOOR_MA`, declared in the test file, not widened. A solver reason passes only when a test-local graph check shows the network truly singular. At least 500 runs with `fcParams()`.
    - **Validates: Requirements 4.1, 4.3, 4.5, 12.1, 12.2, 12.3, 12.5**
  - [ ] 3.5 Write property tests for determinism and solver failures
    - Files: `src/lab/circuit.test.ts`, `src/lab/solve.test.ts`.
    - **Property 8: Determinism and no mutation.** `circuitAt` twice gives deep-equal circuits; inputs deep-frozen so a write throws; `solveDC` deep-equal on equal circuits. At least 100 runs.
    - **Property 10: Solver failures are values.** Generated singular, non-converging (diode ring that cycles) circuits give `{ ok: false, reason }`, no throw, no solution. At least 100 runs.
    - Example tests: voltage divider, LED plus resistor from 3V3 (current inside card limits), two LEDs, open switch, reverse diode, parallel resistors, `null` `vf_v` gives `MISSING_VALUE`.
    - **Validates: Requirements 2.1, 2.7, 2.8, 2.9, 4.2, 4.3, 4.4, 4.6**
  - [ ] 3.6 Checkpoint
    - Ensure all tests pass (`npm run typecheck`, `npm run lint`, `npm test`, `npm run test:property`), ask the user if questions arise.
  - [ ] 3.7 Group commit
    - Commit: `feat(lab): circuitAt, solveDC and P7 Kirchhoff property [spec virtual-lab task 3]`

- [ ] 4. Meter, missing values, P9-solver and L1
  - [ ] 4.1 Build the meter
    - File: `src/lab/meter.ts` (new), export from `src/lab/index.ts`.
    - Exports: `type MeterMode = "continuity" | "resistance" | "dc-voltage" | "diode"`, `type Reading` (every variant `simulated: true`; same mode names and shapes as gate `expect`), `const METER_TEST_CURRENT_MA`, `const BEEP_OHM`, `const MAX_CORNER_ELEMENTS`, `function measure(circuit: Circuit, red: NodeId, black: NodeId, mode: MeterMode): Reading`, `function meetsReading(reading: Reading, expect: GateExpect): boolean`.
    - Resistance is the interval from all-low and all-high corner solves, always with tolerance from the cards (series, single and parallel). Resistance mode removes board sources. Diode mode drives the test current and returns the forward drop or OL. `unknown` for solver reasons, floating nodes, missing values, `null` tolerance, a probe touching a board pin while `internal_paths` is absent or `null`, and corners above `MAX_CORNER_ELEMENTS`. `meetsReading` is false for `unknown`. Comparisons use `src/rules/interval.ts`.
    - _Requirements: 3.3, 5.1, 5.2, 5.3, 5.4, 5.5, 5.6, 5.7, 11.1, 11.6_
  - [ ] 4.2 Audit judge-build gates against `internal_paths: null`
    - File: `src/lab/judge-gates-audit.test.ts` (new example test).
    - For `blink-button` and `plant-alarm`, list every unpowered gate whose probe touches a board pin. Assert the list, and fail the test with the list if any such gate exists while the board profile has `internal_paths: null`. If any exist, stop and report to Arun (design open item 3). Do not draft `internal_paths` numbers and do not tick a hand check.
    - _Requirements: 3.3, 3.4, 9.1_
  - [ ] 4.3 Write property tests for meter and missing values
    - Files: `src/lab/meter.test.ts`, `src/lab/missing.test.ts`.
    - **Property 11: Parallel resistance and interval.** Nominal equals `1 / Σ(1/Ri)` within a named relative tolerance; interval equals all-low and all-high corner values. At least 100 runs.
    - **Property 9: Missing values never pass.** Generated `null` fields give `unknown` for exactly the probes found by a test-local reachability check; `meetsReading` false; board probes `unknown` while `internal_paths` is absent or `null`. At least 100 runs.
    - Example tests: LED resistor on `plant-alarm` reads inside the band derived from the resistor card tolerance around 220 Ω (band computed from the card, not hard-coded); diode mode on the LED shows the card forward drop; both carry `simulated: true`.
    - **Validates: Requirements 2.7, 3.3, 5.3, 5.6, 9.10, 11.6**
  - [ ] 4.4 Write property test P9-solver
    - File: `tests/property/p09-gate-readings-solver.property.test.ts`. Header: `Feature: virtual-lab, Property 2: P9 gate readings, solver form`.
    - **Property 2: P9 gate readings, solver form.** For starter and example plans plus the Planner's arbitraries, every gate with an `expect` reads inside it on the correct as-built circuit via `circuitAt` then `measure`. Omitted gates (`NEEDS_SOLVER`) are reported as decided or `unknown` with a reason. A `null`-caused `unknown` counts as not passed and is listed. Extends, does not replace, the Planner's P9. Floats through `src/rules/interval.ts`. At least 500 runs with `fcParams()`.
    - **Validates: Requirements 13.1, 13.2, 13.3, 13.4, 13.5, 13.6**
  - [ ] 4.5 Write property test L1 (agreement)
    - File: `tests/property/l1-agreement.property.test.ts`. Header: `Feature: virtual-lab, Property 4: L1 Agreement`.
    - **Property 4: L1 Agreement.** Where `evaluateGate` (public `src/rules` entry, test only) is decided, the solver gives the same decided reading, using the mapping table in `design.md` (short with beep, ohms with resistance value, open with OL or no-beep). `undecided` is skipped. `connectivity.ts` `measureBench` is the same-net oracle. At least 500 runs.
    - **Validates: Requirements 6.3, 15.1, 15.2, 15.3**
  - [ ] 4.6 Checkpoint
    - Ensure all tests pass, ask the user if questions arise.
  - [ ] 4.7 Group commit
    - Commit: `feat(lab): meter with four modes, P9-solver and L1 [spec virtual-lab task 4]`

- [ ] 5. Faults, simulated devices, P6-lab, L2, L3
  - [ ] 5.1 Build Planner-fault injection
    - File: `src/lab/faults-planner.ts` (new), export from `src/lab/index.ts`. Uses `src/lab/faults.ts` via `enumerateBenchFaults` (exists: kept, not rebuilt).
    - Exports: `interface InjectableFault { id; fault: Fault; words; damaging; rank }`, `function injectableFaults(guide: BuildGuide, stepIndex: number): InjectableFault[]` (Planner faults whose stage is at or before the step, rank order, holes outside the breadboard omitted), `function injectableLegFaults(...)` (the bench `leg-moved` extras, labelled extra), `function applyFault(circuit: Circuit, fault: Fault): Circuit` (returns a copy, input unchanged, sets `fault` on the copy only), `function judgeFault(guide, library, profile): { ok: true; fault: InjectableFault } | { ok: false; error: "NO_CATCHING_GATE"; guide: string }`.
    - `judgeFault` takes the first fault in rank order that an unpowered gate of the last module stage catches and that lists it in `fault_signature`. It reads no fixture; the `judgeDemo` fixture field is no longer read for fault choice. With no catching gate it selects nothing and returns the error.
    - Wire `circuitAt` to apply a non-null `fault` through this `applyFault`. Fault removal is `circuitAt(..., null)`; keep no inverse patch.
    - _Requirements: 2.1, 7.2, 7.3, 7.4, 7.5, 7.6, 7.7, 7.8_
  - [ ] 5.2 Build simulated devices
    - File: `src/lab/devices.ts` (new), export from `src/lab/index.ts`.
    - Exports: `type SelfTestResult`, `function simulateSelfTest(guide: BuildGuide, ref: string, circuit: Circuit): SelfTestResult`, `interface RunState`, `function simulateRun(guide: BuildGuide, circuit: Circuit, held?: ReadonlySet<string>): RunState`.
    - Self-test is generic: check supply, ground and signal pins by card `role` through the solved circuit; pass returns a value inside the card's `checks.self_test.pass`; a wrong pin returns the matching `if_fail`; no `self_test` returns `unknown`. Run state: LED lit from solved current; buzzer sounding when the trigger node is electrically LOW (`vil_max_v`), compared directly, no inversion; soil `aout_v` from the card's range; `held` rebuilds the circuit with the switch closed and solves again; `alive` is derived and replaces the fixture's hand-typed value. Every result has `simulated: true`. No `part.id ===`.
    - _Requirements: 8.1, 8.2, 8.3, 8.4, 8.5, 8.6, 8.7, 8.8, 8.9, 8.10, 11.1_
  - [ ] 5.3 Write unit tests for faults and devices
    - Files: `src/lab/faults-planner.test.ts`, `src/lab/devices.test.ts`.
    - Tests: each of the six Planner fault kinds can be injected and changes the circuit; a fault outside the breadboard is omitted; `applyFault` leaves the input deep-equal to a pre-call clone; `judgeFault` returns a fault for `blink-button` and `plant-alarm`; a guide with no catching gate returns `NO_CATCHING_GATE` and selects nothing; active-low buzzer sounds when LOW and is silent when HIGH; LED lit only with current; self-test pass value is inside the card `pass`; card without `self_test` gives `unknown`; a press re-solves.
    - _Requirements: 7.2, 7.3, 7.4, 7.6, 7.7, 7.8, 8.2, 8.3, 8.4, 8.6, 8.7, 8.9_
  - [ ] 5.4 Write property test P6-lab (fault coverage)
    - File: `tests/property/p06-fault-coverage-lab.property.test.ts`. Header: `Feature: virtual-lab, Property 3: P6 fault coverage, lab half`.
    - **Property 3: P6 fault coverage, lab half.** For every Damaging_Fault from `enumerateFaults`, at least one unpowered gate of its stage or an earlier stage reads outside its expectation on the faulted circuit, and that gate lists the fault id in `fault_signature`. `connectivity.ts` is the same-net oracle (`terminalSignature`); a fault the oracle calls harmless must not fail a clean gate. At least 500 runs locally, 2 000 in CI (select by env var as the other CI-sized properties do). Counterexample handling as in the rules above.
    - **Validates: Requirements 7.1, 7.3, 14.1, 14.2, 14.3, 14.4, 14.5**
  - [ ] 5.5 Write property tests L2 and L3
    - Files: `tests/property/l2-fault-and-fix.property.test.ts`, `tests/property/l3-honest-simulation.property.test.ts`. Headers: `Feature: virtual-lab, Property 5: L2 Fault and fix`; `Feature: virtual-lab, Property 6: L3a Self-test honesty` and `Property 7: L3b Simulated flag and trust untouched`.
    - **Property 5: L2 Fault and fix.** For any guide, step and injectable fault, remove the fault by `circuitAt(..., null)`: every gate returns to its passing reading and the circuit is deep-equal to the original.
    - **Property 6: L3a Self-test honesty.** A fault on a part makes that part's `simulateSelfTest` not pass (faulted part set from the fault target, computed apart from the lab's wiring check); a fault-free circuit passes inside the card `pass` or gives `unknown` without `self_test`.
    - **Property 7: L3b Simulated flag and trust untouched.** Every `measure`, `simulateSelfTest` and `simulateRun` result has `simulated: true`; deep-frozen cards and profile are deep-equal to a pre-call clone afterwards.
    - Each at least 500 runs with `fcParams()`.
    - **Validates: Requirements 5.4, 7.4, 8.2, 8.3, 8.4, 8.5, 9.4, 11.1, 11.3, 16.1, 16.2, 16.3, 17.1, 17.2, 17.3, 17.4**
  - [ ] 5.6 Checkpoint
    - Ensure all tests pass, including `npm run test:property`, ask the user if questions arise.
  - [ ] 5.7 Group commit
    - Commit: `feat(lab): Planner fault injection, simulated devices, P6-lab L2 L3 [spec virtual-lab task 5]`

- [ ] 6. URL state, lab route and UI glue
  - [ ] 6.1 Build lab URL state
    - File: `src/lab/url-state.ts` (new, pure, takes strings), export from `src/lab/index.ts`.
    - Exports: `interface LabState { build: string; step: number; fault: string | null; demo: "judge" | null }`, `function parseLabState(search: string, hash: string, stepCount: number): { state: LabState; plan?: string }`, `function printLabState(state: LabState, plan?: string): string`. Unknown keys dropped, no throw; step is `clamp(floor(x), 0, stepCount - 1)`.
    - _Requirements: 1.1, 1.2, 1.5, 1.6, 1.7, 19.1, 19.4_
  - [ ] 6.2 Write property test for URL state
    - File: `src/lab/url-state.test.ts`.
    - **Property 12: URL state round trip.** `parse(print(state))` equals `state`; unknown keys are dropped without throwing; the parsed step equals the independent `clamp(floor(x), 0, last)`. At least 100 runs.
    - **Validates: Requirements 1.1, 1.5, 1.6, 19.1, 19.2, 19.4**
  - [ ] 6.3 Build the lab route
    - Files: `app/lab/page.tsx`, `app/lab/lab-client.tsx` (new), redirect for `/build/preview?demo=judge` to `/lab?build=blink-button&demo=judge` (edit `app/build/preview/*`, exists: verify, then change only the redirect), "Try Plant alarm" link in `app/start/home-client.tsx` to `/lab?build=plant-alarm&demo=judge`.
    - The route calls module functions only (`circuitAt`, `measure`, `injectableFaults`, `judgeFault`, `simulateSelfTest`, `simulateRun`, `parseLabState`, `printLabState`). Unknown fault ids are ignored. State lives only in the URL and the build's `localStorage` entry. No login, no `/api/ai`, no network after first load. Each screen leads with the drawing and one sentence. "Unplug USB." precedes any wire move. "It's alive!" shows only when every gate passed. Loads `#plan=` through the spec 4 path.
    - _Requirements: 1.1, 1.2, 1.3, 1.4, 1.5, 1.6, 1.7, 1.8, 1.9, 9.5, 9.6, 10.4_
  - [ ] 6.4 Update `src/render/virtual-bench.ts` glue
    - File: `src/render/virtual-bench.ts` (exists: verify, then extend). Keep `benchFromScene`, `applyFaultToScene`, `causeMatches`, `faultCoverage`, `judgeCoach`, `fixWithCause`, `meterDisplay`.
    - Change: `readGate` calls `circuitAt` plus `measure`; fault choice uses `judgeFault`; every lab-derived value shows the word "Simulated". Add no `src/lab` import of `src/render`.
    - Tests: update `src/render/virtual-bench.test.ts` and `tests/component/judge-path.test.tsx` for the new calls; add a component test that every screen with a reading, self-test or run state shows "Simulated".
    - _Requirements: 8.10, 8.11, 9.2, 10.3, 11.2_
  - [ ] 6.5 Checkpoint
    - Ensure all tests pass, ask the user if questions arise.
  - [ ] 6.6 Group commit
    - Commit: `feat(lab): lab route, URL state and render glue [spec virtual-lab task 6]`

- [ ] 7. Judge-path end-to-end test (own group)
  - [ ] 7.1 Add Playwright for the judge-path test
    - Files: `package.json` (add `@playwright/test` as a devDependency with an exact pinned version; check the current docs with Context7), `playwright.config.ts`, script `test:e2e` if missing.
    - Config: Chromium, 390 px wide mobile viewport, `webServer` running the built app. In the task report, state the reason `@playwright/test` is added: the brief requires `tests/e2e/judge-path.spec.ts`.
    - _Requirements: 18.3, 18.4_
  - [ ] 7.2 Write the L4 model test
    - File: `tests/property/l4-judge-path.test.ts` (example test over two fixed builds; Playwright-free).
    - **L4 (example, not a property).** For `blink-button` and `plant-alarm`, walk in the model with no UI: (1) `judgeFault` returns a fault; (2) a gate reads outside its expectation on the faulted circuit; (3) the suspect is in that gate's `fault_signature`; (4) after the fix every gate passes; (5) `simulateSelfTest` passes; (6) `simulateRun().alive` is true; (7) "alive" is false at every point before the fix. Check each step of requirement 9.2 in order.
    - **Validates: Requirements 9.1, 9.2, 9.3, 9.4, 9.5, 9.6, 18.1, 18.2**
  - [ ] 7.3 Write the Playwright judge-path test
    - File: `tests/e2e/judge-path.spec.ts` (new).
    - For each Judge_Build (`blink-button`, `plant-alarm`): 390 px viewport; route-block `**/api/ai/**` and fail the test on any request to it; no login; open the home page, "Try Plant alarm" for the plant alarm and `/build/preview?demo=judge` for blink; Inject a fault; assert a failing reading and the suspect mark; assert "Unplug USB."; apply the fix; assert the gate passes; plug in; assert the "Simulated" label and the self-test; assert "It's alive!" and that it is absent while a gate has failed; assert no horizontal scroll (`scrollWidth <= clientWidth`); assert test time under 30 s per build. Also assert `/lab?build=plant-alarm` with USB unplugged shows the LED resistor reading and diode-mode forward drop, each with "Simulated".
    - If the test fails the gate fails and the commit is blocked; do not weaken the test.
    - _Requirements: 1.3, 1.4, 1.8, 9.1, 9.2, 9.3, 9.5, 9.6, 9.7, 9.8, 9.9, 9.10, 18.3, 18.5_
  - [ ] 7.4 Checkpoint
    - Ensure all tests pass, including `npm run test:e2e`, ask the user if questions arise.
  - [ ] 7.5 Group commit
    - Commit: `test(lab): judge-path end-to-end and L4 model test [spec virtual-lab task 7]`

- [ ] 8. Log entries, final checks and commit trail
  - [ ] 8.1 Write the kiro-log entries
    - File: `docs/kiro-log.md` (append only). Date, spec and tasks, Kiro features used, anything surprising.
    - Entries: one spec entry for `virtual-lab` (including the "exists: verified" table from task 2.1, the `src/render` to `src/lab` import record for Arun, and the open items 1 to 3 from `design.md`), then one entry for each of task groups 1 to 7. Record every property-test counterexample with its shrunk input, its seed (`IGOR_PBT_SEED`) and the fix. Write only what happened. Record no hand-check result; those are entered by Arun with his name and date.
    - _Requirements: 20.8_
  - [ ] 8.2 Final full check
    - Run `npm run validate:data`, `npm run typecheck`, `npm run lint`, `npm test`, `npm run test:property` (P6 at 2 000 runs through the CI setting, P7 and P9 at least 500 each, independently), `npm run test:e2e`, `npm run build`. Record the results in the spec log entry.
    - _Requirements: 20.1, 20.2, 20.3, 20.4, 20.5, 20.6_
  - [ ] 8.3 Verify the commit trail
    - Run `git log --oneline` and confirm one commit per group 1 to 7 in the form `type(module): what [spec virtual-lab task n]`, pushed to `origin main`. Create any missing commit with that form for the files of its group. Never commit `.env*`, keys or `node_modules`; never ignore `.kiro`.
    - Commit for this group: `docs(lab): kiro-log entries for virtual-lab [spec virtual-lab task 8]`
    - _Requirements: 20.8_

## Notes

- This list has 8 task groups (Req 20.1). The judge-path end-to-end test has its own group, 7 (Req 20.2).
- Group 1 adds the Planner export before any lab code uses it (Req 20.5).
- Test sub-tasks are not marked optional: a task is not done until its tests pass.
- Names `measure`, `applyFault`, `injectableFaults`, `Fault` in `src/lab` are the new ones; the old bench names are kept as `measureBench`, `applyBenchFault`, `enumerateBenchFaults`, `BenchFault` in the barrel only.
- Open items for Arun (from `design.md`): approve the `src/render` to `src/lab` diagram record; confirm the 220 Ω band comes from the card; confirm no `internal_paths` numbers are drafted here. Task 4.2 stops and reports if a judge-build gate needs a board-internal path.
- Requirement coverage: 1 (6.1, 6.3), 2 (3.1, 3.5), 3 (2.3, 2.4, 4.1), 4 (3.2), 5 (4.1), 6 (2.1), 7 (1.1, 5.1), 8 (5.2), 9 (6.3, 7.3), 10 (2.5, 6.3, 6.4), 11 (2.5, 4.1), 12 (3.4), 13 (4.4), 14 (5.4), 15 (4.5), 16 (5.5), 17 (5.5), 18 (7.2, 7.3), 19 (2.4, 6.2), 20 (8.1, 8.2).

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1"] },
    { "id": 1, "tasks": ["1.2", "1.3"] },
    { "id": 2, "tasks": ["1.4"] },
    { "id": 3, "tasks": ["2.1", "2.3"] },
    { "id": 4, "tasks": ["2.2", "2.4"] },
    { "id": 5, "tasks": ["2.5"] },
    { "id": 6, "tasks": ["2.6"] },
    { "id": 7, "tasks": ["3.1", "3.3"] },
    { "id": 8, "tasks": ["3.2"] },
    { "id": 9, "tasks": ["3.4", "3.5"] },
    { "id": 10, "tasks": ["3.6"] },
    { "id": 11, "tasks": ["3.7"] },
    { "id": 12, "tasks": ["4.1"] },
    { "id": 13, "tasks": ["4.2", "4.3", "4.4", "4.5"] },
    { "id": 14, "tasks": ["4.6"] },
    { "id": 15, "tasks": ["4.7"] },
    { "id": 16, "tasks": ["5.1", "5.2"] },
    { "id": 17, "tasks": ["5.3", "5.4", "5.5"] },
    { "id": 18, "tasks": ["5.6"] },
    { "id": 19, "tasks": ["5.7"] },
    { "id": 20, "tasks": ["6.1", "6.4"] },
    { "id": 21, "tasks": ["6.2", "6.3"] },
    { "id": 22, "tasks": ["6.5"] },
    { "id": 23, "tasks": ["6.6"] },
    { "id": 24, "tasks": ["7.1"] },
    { "id": 25, "tasks": ["7.2", "7.3"] },
    { "id": 26, "tasks": ["7.4"] },
    { "id": 27, "tasks": ["7.5"] },
    { "id": 28, "tasks": ["8.1"] },
    { "id": 29, "tasks": ["8.2"] },
    { "id": 30, "tasks": ["8.3"] }
  ]
}
```
