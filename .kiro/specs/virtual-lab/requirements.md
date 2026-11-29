# Requirements Document

## Introduction

The Virtual Lab lets a person verify an IGOR build with no hardware. It reads the Planner's Build_Guide, builds the electrical circuit at a chosen step, solves it with a real DC solver, and shows what a multimeter would read. It can inject a fault, so that a meter check fails, the person follows the fix, and the build ends at "It's alive!".

This is spec 5 (`virtual-lab`, brief `docs/briefs/005-spec-5-virtual-lab.md`). It is brownfield. Part of it already exists and is marked **[Already met]** below. Those requirements are verified and documented, not rebuilt.

The Virtual Lab is pure TypeScript in `src/lab`. It imports only the public entries of `src/parts`, `src/rules` and `src/planner`. UI glue stays in `src/render/virtual-bench.ts`, and `app/lab` only wires module calls. The judge path (Plant alarm or Blink + button, Inject a fault, a failing check, the fix, "It's alive!") needs no login, no AI call, no network and no hardware, and works on a phone. Rules decide; simulated results never count as a hand check.

### Existing state (brownfield facts)

- `src/lab/breadboard.ts` holds the hole and strip topology and is shared with the drawing. It is due to move into `src/planner`.
- `src/lab/connectivity.ts` is a stand-in for the solver: union-find joins, one series chain of resistors, or OL. An LED reads open and parallel paths read `unknown`.
- `src/lab/faults.ts` is the lab's own single-fault model: a wire end or leg moved by one hole, a missing wire, a reversed polarised part. Its "row" is the Planner's "column".
- `src/lab/index.ts` re-exports the three files above.
- `src/render/virtual-bench.ts`, `app/build/preview/*`, `src/lab/connectivity.test.ts`, `src/lab/faults.test.ts`, `src/render/virtual-bench.test.ts` and `tests/component/judge-path.test.tsx` exist.
- **Planner gap (task 1):** `src/planner` does not export `enumerateFaults` or a `Fault` shape (a search found neither). The Build_Guide carries only fault ids and sentences. Task 1 SHALL add that export, additive only, without changing any existing Planner output.
- The board profile has no field for the board's internal paths.

### Assumptions (stricter option taken, no questions asked)

- A reading the solver cannot justify is `unknown`, and `unknown` never passes a Gate.
- A `null` electrical value on a card or board profile makes the model report the missing value. It never gets a default.
- The judge-demo fault is computed, never named in a fixture. The `judgeDemo` fixture field is retired for fault choice.
- A numeric tolerance for Kirchhoff checks is stated in the test file as a named constant, relative to the largest branch current, and is not widened to make a case pass.
- Property suites run at least 500 cases each, and 2 000 in CI for P6, as in `testing.md`.
- The import from `src/render` into `src/lab` sits outside the dependency diagram in `structure.md`. It is recorded in `design.md` for Arun to approve. Steering is not edited.

## Glossary

- **Virtual_Lab**: The `src/lab` module, pure TypeScript, together with the `app/lab` route that wires it.
- **Solver**: The `solveDC` function of the Virtual_Lab, modified nodal analysis with Gaussian elimination and no new dependency.
- **Circuit**: The set of nodes and elements (wires, resistors, switches, diodes, LEDs, board sources, board internal paths) at one step of a Build_Guide, with an optional Fault applied.
- **Build_Guide**: The Planner output (`BuildGuide`) with Stages, Steps, Gates and Fault_Signatures.
- **Gate**: A Planner check with a probe pair, a mode, an `expect` value, a `fault_signature`, and optionally `user_action`.
- **Omitted_Gate**: A Gate the Planner left out with reason `NEEDS_SOLVER` because the Naive_Meter cannot decide it.
- **Naive_Meter**: `evaluateGate` of `src/rules`. It decides continuity, isolation, diode direction and direct-resistor resistance, and answers `undecided` otherwise.
- **Reading**: The result of `measure`: a value with unit, or a state (`open`, `short`, `OL`), or `unknown` with a reason, with `simulated: true`.
- **Meter_Mode**: One of `continuity`, `resistance`, `dc-voltage`, `diode`.
- **Fault**: One single mistake applied to a copy of a Circuit.
- **Planner_Fault**: A Fault from the Planner's enumeration (requirement 10.1 of the planner spec): wire removed, an end one column off, an end across the gap, swapped wire ends, a part rotated 180 degrees, the 3V3 and VIN feeders swapped.
- **Lab_Fault**: A Fault of `src/lab/faults.ts`: a leg moved by one hole. It extends the Planner_Fault kinds.
- **Damaging_Fault**: As defined in the planner spec: a Fault after which the faulted circuit joins two different rails, joins a power or ground pin to the wrong rail, joins a signal pin to a supply rail, reverses a polarised part, or leaves a resistor leg unconnected.
- **Internal_Paths**: The board's own conductive paths as an unpowered meter sees them: header pins that share `provides`, the 3V3 regulator, the VIN diode and the GPIO protection diodes.
- **Board_Profile**: A JSON file in `data/boards/`.
- **Self_Test_Result**: The simulated value or `if_fail` case returned by `simulateSelfTest`.
- **Run_State**: The result of `simulateRun`: LED lit or off, buzzer sounding or silent, soil AOUT value, and "alive" status.
- **Judge_Path**: The sequence on `/lab?build=<id>&demo=judge`: drawing with fault, failing meter reading, suspect marked, "Unplug USB.", fix, Gate passes, plug in, simulated self-test, "It's alive!".
- **Judge_Build**: Either `blink-button` or `plant-alarm`.
- **Lab_Route**: The Next.js route `app/lab`.
- **Virtual_Bench**: `src/render/virtual-bench.ts`, the UI glue module.
- **Stand_In**: `src/lab/connectivity.ts`.
- **Simulated_Label**: The visible word "Simulated" on a screen showing a lab-derived value.

## Requirements

### Requirement 1: Lab routes and URL state

**User Story:** As a judge, I want one link to open a working lab with no login, so that I can see the demo in seconds.

#### Acceptance Criteria

1. WHEN the Lab_Route receives `?build=<example id|local>&step=<n>&fault=<fault id>&demo=judge`, THE Lab_Route SHALL render the named build at step `n` with the named Fault applied.
2. WHEN the Lab_Route receives a URL fragment `#plan=<encoded plan>`, THE Lab_Route SHALL load the pasted plan through the same path as spec 4.
3. WHEN the path `/build/preview?demo=judge` is requested, THE Virtual_Lab SHALL redirect to `/lab?build=blink-button&demo=judge`.
4. WHEN the home page "Try Plant alarm" control is activated, THE Virtual_Lab SHALL open `/lab?build=plant-alarm&demo=judge`.
5. IF the `fault` value is not the id of an injectable Fault of the current step, THEN THE Lab_Route SHALL ignore it and render the build without a Fault.
6. IF the `step` value is not an integer inside the Build_Guide's step range, THEN THE Lab_Route SHALL render the nearest valid step and not throw.
   - IF the `step` value is a non-integer inside the step range, THEN THE Lab_Route SHALL round it down to the nearest lower valid step.
7. WHEN the person changes step, fault or demo state, THE Lab_Route SHALL write that state to the URL and keep no other state outside the URL and the build's `localStorage` entry.
8. THE Lab_Route SHALL render with no login, no `/api/ai` call and no network call after the first page load.
9. THE Lab_Route SHALL lead each screen with the breadboard drawing and show one sentence of instruction text.

### Requirement 2: Circuit at a step

**User Story:** As a builder using the lab, I want the virtual circuit to match what I would have built, so that the meter reads what a real one would.

#### Acceptance Criteria

1. THE Virtual_Lab SHALL export `circuitAt(guide, library, profile, stepIndex, fault)` that returns a Circuit or a list of reasons.
2. WHEN `circuitAt` is called, THE Virtual_Lab SHALL build nodes from the Planner's Strips and SHALL include ideal wires, resistors, switches, diodes and LEDs, board sources and Internal_Paths.
3. THE Virtual_Lab SHALL take each resistor's value from the plan and its tolerance from the part card.
4. WHILE a Gate's `user_action` holds a switch, THE Virtual_Lab SHALL treat that switch as closed in the Circuit for that Gate.
5. THE Virtual_Lab SHALL model each diode and LED piecewise-linearly with the forward voltage from the part card.
6. THE Virtual_Lab SHALL take rail voltages, GPIO levels and internal pulls from the Board_Profile.
7. IF a card or Board_Profile value needed for an element is `null`, THEN THE Virtual_Lab SHALL report that value as missing and SHALL read `unknown` for every probe that depends on it.
8. FOR ALL Build_Guides and step indexes, THE Virtual_Lab SHALL return the same Circuit for the same inputs (deep-equal, including order).
9. THE Virtual_Lab SHALL leave the Build_Guide, the card library and the Board_Profile unchanged by `circuitAt`, including during the call, with no temporary mutation that is later reverted.

### Requirement 3: Board internal paths data

**User Story:** As a builder, I want the lab to know how the board's own pins connect when it is unpowered, so that meter checks on the board read correctly.

#### Acceptance Criteria

1. THE Board_Profile schema SHALL accept an additive optional field for Internal_Paths, with `origin` set to `ai-draft` and a list of hand checks.
2. WHEN the Internal_Paths field is absent or `null`, THE Board_Profile schema SHALL still validate every existing Board_Profile.
3. WHILE the Internal_Paths field is `null`, THE Virtual_Lab SHALL read `unknown` for any probe on that board, whether or not the probe depends on a missing path, and SHALL NOT pass a Gate on that reading.
4. THE Virtual_Lab SHALL NOT set `trust.verified`, write `verified_by` or tick a hand check for Internal_Paths.
5. WHEN `npm run validate:data` runs, THE Board_Profile validator SHALL check the new field against the schema.
6. THE Virtual_Lab SHALL generate the TypeScript type of the new field from the schema and SHALL NOT hand-write a duplicate.

### Requirement 4: DC solver

**User Story:** As a builder, I want the lab's readings to come from real circuit equations, so that parallel paths, LEDs and sources read correctly.

#### Acceptance Criteria

1. THE Virtual_Lab SHALL export `solveDC(circuit)` that uses modified nodal analysis with Gaussian elimination and no new dependency.
2. WHEN a Circuit has piecewise-linear elements, THE Solver SHALL iterate to a consistent element state within a fixed iteration limit stated as a named constant.
3. IF the matrix is singular, THEN THE Solver SHALL return a reason and SHALL NOT throw and SHALL NOT return a Reading.
4. IF the iteration does not converge within the limit, THEN THE Solver SHALL return a reason and SHALL NOT throw and SHALL NOT return a Reading.
5. THE Solver SHALL handle parallel resistor paths and ideal voltage sources.
6. FOR ALL solved Circuits, THE Solver SHALL return identical output for identical input (deep-equal), with no clock, no `Math.random` and no network call.
7. THE Solver SHALL keep `src/lab` free of imports from `src/rules/gates/evaluate.ts` internals.

### Requirement 5: Meter

**User Story:** As a builder, I want a virtual meter with four modes, so that I can practise the same checks I will make on the bench.

#### Acceptance Criteria

1. THE Virtual_Lab SHALL export `measure(circuit, red, black, mode)` for the Meter_Modes `continuity`, `resistance`, `dc-voltage` and `diode`.
2. WHEN the mode is `diode`, THE Virtual_Lab SHALL return the forward drop from the meter's test current, or OL.
3. WHEN the mode is `resistance` across parallel paths, THE Virtual_Lab SHALL return the parallel resistance with the tolerance interval from the cards.
   - THE Virtual_Lab SHALL return every `resistance` Reading with a tolerance interval taken from the cards, for series, single and parallel paths alike.
4. THE Virtual_Lab SHALL set `simulated: true` on every Reading that `measure` returns.
5. IF the solver returns a reason, THEN THE Virtual_Lab SHALL return the Reading `unknown` with that reason.
6. WHEN a part value has a tolerance, THE Virtual_Lab SHALL return the Reading as an interval and SHALL compare it to limits through `src/rules/interval.ts` helpers and never with `===`.
7. THE Virtual_Lab SHALL use the same Meter_Mode names and Reading shapes as the Gate `expect` values of the Build_Guide.

### Requirement 6: Stand-in kept as same-net oracle [Already met]

**User Story:** As a maintainer, I want the existing connectivity code kept, so that the new solver has an independent oracle for "same net".

#### Acceptance Criteria

1. THE Virtual_Lab SHALL keep `src/lab/connectivity.ts` and its exports.
2. WHEN `npm test` runs, THE Virtual_Lab SHALL pass every test in `src/lab/connectivity.test.ts` unchanged.
3. THE Virtual_Lab SHALL use `connectivity.ts` as the oracle for "same net" in the L1 and P6 tests.

*Status: exists. Task: verify and document.*

### Requirement 7: Faults from the Planner

**User Story:** As a builder, I want the injectable faults to be the same ones the guide warns about, so that the fix the lab shows matches the fix on paper.

#### Acceptance Criteria

1. THE Planner SHALL export `enumerateFaults` and the `Fault` shape from `src/planner/index.ts` as an additive change that leaves every existing Planner output deep-equal. *(Planner gap, task 1.)*
2. THE Virtual_Lab SHALL export `injectableFaults(guide, stepIndex)` that reads the Planner's enumeration for that step.
3. THE Virtual_Lab SHALL cover these Planner_Fault kinds: wire removed, an end one column off, an end across the gap, swapped wire ends, a part rotated 180 degrees, and 3V3 and VIN feeders swapped.
4. THE Virtual_Lab SHALL export `applyFault(circuit, fault)` that changes a copy of the Circuit and leaves the input Circuit unchanged.
5. THE Virtual_Lab SHALL keep `src/lab/faults.ts` and its tests, and SHALL offer its Lab_Fault kinds as extra injectable faults that the Planner lacks.
6. WHEN a Fault would put a hole outside the breadboard, THE Virtual_Lab SHALL omit that Fault from `injectableFaults`.
7. THE Virtual_Lab SHALL choose the judge-demo fault as the first Fault, in Planner rank order, that an unpowered Gate of the last module Stage catches, and SHALL NOT read the fault name from any fixture.
8. IF no Fault is caught by an unpowered Gate of the last module Stage, THEN THE Virtual_Lab SHALL return an error naming the Build_Guide, SHALL select and return no Fault, and SHALL halt the judge-demo selection.

### Requirement 8: Simulated devices

**User Story:** As a builder, I want the virtual board and parts to behave from card data, so that the self-test and "It's alive!" mean something.

#### Acceptance Criteria

1. THE Virtual_Lab SHALL export `simulateSelfTest(guide, ref, circuit)`.
2. WHEN the Solver shows the supply and signal pins of the part correctly wired, THE Virtual_Lab SHALL return a value inside the card's `checks.self_test.pass`.
3. IF the supply or a signal pin of the part is wired wrongly, THEN THE Virtual_Lab SHALL return the matching `if_fail` case of the card.
4. IF the part's card has no `checks.self_test`, THEN THE Virtual_Lab SHALL return `unknown` and SHALL NOT invent a value.
5. THE Virtual_Lab SHALL export `simulateRun(guide, circuit)` that returns the Run_State.
6. WHEN the Solver puts current through an LED, THE Virtual_Lab SHALL set that LED lit in the Run_State.
7. WHEN an active buzzer's trigger level is met, THE Virtual_Lab SHALL set that buzzer sounding, using the active-low trigger of the plant alarm's buzzer.
   - THE Virtual_Lab SHALL treat the buzzer trigger as met when the trigger pin is electrically LOW, SHALL check that LOW level directly, and SHALL NOT invert the level.
8. THE Virtual_Lab SHALL take the soil sensor's AOUT value from the card's range.
9. WHEN a button press changes the Circuit, THE Virtual_Lab SHALL solve the Circuit again and update the Run_State.
10. THE Virtual_Lab SHALL replace the fixture's hand-typed `alive` value with the Run_State.
11. THE Virtual_Lab SHALL show the Simulated_Label on every screen that shows a Self_Test_Result or Run_State.

### Requirement 9: Judge path for two builds

**User Story:** As a judge, I want the same short demo on two builds, so that I see the flow is general and not a script.

#### Acceptance Criteria

1. THE Virtual_Lab SHALL provide the Judge_Path for `blink-button` and for `plant-alarm`.
2. THE Judge_Path SHALL show, in this order: the drawing with the Fault drawn on it, a failing meter Reading, the suspect marked, the text "Unplug USB.", the fix, the Gate passing, plugging in, the simulated self-test, and "It's alive!".
3. WHEN the person selects Inject a fault with `demo=judge`, THE Virtual_Lab SHALL apply the Fault of requirement 7.7.
4. WHEN the person applies the fix, THE Virtual_Lab SHALL return the Circuit to the fault-free Circuit and re-run the failed Gate.
5. WHEN every Gate is passed, THE Virtual_Lab SHALL show "It's alive!".
6. WHILE a Gate has failed, THE Virtual_Lab SHALL NOT show "It's alive!".
7. WHEN `/api/ai` is blocked, THE Judge_Path SHALL still reach "It's alive!".
8. WHEN the viewport is 390 px wide, THE Judge_Path SHALL fit every control and message without horizontal scroll.
9. WHEN the Judge_Path runs in Playwright with no login, THE test SHALL finish within 30 s of test time for each Judge_Build.
10. WHERE `/lab?build=plant-alarm` is open with USB unplugged, THE Virtual_Lab SHALL read the LED resistor within the card's tolerance of 220 Ω and SHALL read the LED's forward drop in diode mode, each with the Simulated_Label.
    - THE Virtual_Lab SHALL derive the band around 220 Ω from the resistor card's tolerance and SHALL NOT hard-code the band in lab code. *(Point for Arun to confirm: the band is tight and its width comes from the card, no fixed number is set here.)*

*Partly met for `blink-button` (`app/build/preview/*`, `tests/component/judge-path.test.tsx`). Task: verify, then extend to `plant-alarm`.*

### Requirement 10: UI glue boundary

**User Story:** As a maintainer, I want the lab logic and the UI glue kept apart, so that the pure module stays testable.

#### Acceptance Criteria

1. THE Virtual_Lab SHALL keep `src/lab` free of React, DOM, clock, `Math.random`, `fetch` and Node-only APIs.
2. THE Virtual_Lab SHALL import in `src/lab` only the public entries of `src/parts`, `src/rules` and `src/planner`.
3. THE Virtual_Bench SHALL hold the UI glue: gate reading on the drawn circuit, fault drawing, matching a fault to its likely cause, and `judgeCoach`.
4. THE Lab_Route SHALL call module functions only and hold no electrical logic.
5. THE `design.md` SHALL record the import from `src/render` into `src/lab` as documentation only, for approval.
6. WHEN `npm run lint` runs, THE Virtual_Lab SHALL pass the import-boundary checks of the repository.
7. THE Virtual_Lab SHALL keep all new code in `src/lab` free of imports from `src/render`.

### Requirement 11: Honest simulation and trust

**User Story:** As a builder, I want the lab never to claim it checked real hardware, so that I can trust what a verified card means.

#### Acceptance Criteria

1. THE Virtual_Lab SHALL set `simulated: true` on every Reading, Self_Test_Result and Run_State it returns.
2. THE Virtual_Lab SHALL show the Simulated_Label next to every lab-derived value on screen.
3. THE Virtual_Lab SHALL NOT write `trust`, `verified`, `verified_by` or any hand check of any card or Board_Profile.
4. THE Virtual_Lab SHALL take every electrical value from a card or the Board_Profile and SHALL NOT hold an electrical constant in code, except the meter's test current and the iteration limit, each a named constant with a comment.
5. THE Virtual_Lab SHALL call no AI route and use no model output in any decision.
6. IF a card or Board_Profile lacks a value required for a calculation, THEN THE Virtual_Lab SHALL refuse that calculation and return an explicit incomplete or error state naming the missing value.

### Requirement 12: Property P7, Kirchhoff's current law

**User Story:** As a maintainer, I want the solver proven against Kirchhoff's current law on random networks, so that its numbers can be trusted.

#### Acceptance Criteria

1. **[P7]** FOR ALL networks from `arbResistorNetwork()` with one or more ideal sources, THE Solver SHALL return node voltages such that the branch currents into every node sum to zero within the named tolerance constant.
2. THE P7 test SHALL compute branch currents from the solved voltages by Ohm's law in code written apart from the Solver.
3. THE P7 test SHALL live in `tests/property/p07-kirchhoff.property.test.ts` and use `fcParams()` with at least 500 runs.
4. THE `arbResistorNetwork()` arbitrary SHALL live in `tests/property/arbitraries/` and generate only networks with at least one ideal source.
5. IF the Solver returns a reason for a generated network, THEN THE P7 test SHALL count the case as a pass only when the network is truly singular by the oracle, and otherwise fail.

### Requirement 13: Property P9, solver form

**User Story:** As a maintainer, I want every gate's expected reading confirmed by the solver, so that guide and lab never disagree.

#### Acceptance Criteria

1. **[P9-solver]** FOR ALL Build_Guides and every Gate with an `expect`, THE Solver's Reading on the correct as-built Circuit at that Gate's step SHALL lie inside the expected interval or equal the expected state.
2. THE P9-solver test SHALL extend the Planner's Naive_Meter P9 and SHALL NOT replace it.
3. THE P9-solver test SHALL cover Omitted_Gates with reason `NEEDS_SOLVER` and SHALL report each one as decided by the Solver, or as `unknown` with a reason.
4. IF a Gate reading is `unknown` because of a `null` card value, THEN THE P9-solver test SHALL count that Gate as not passed and list it.
5. THE P9-solver test SHALL live in `tests/property/p09-gate-readings-solver.property.test.ts` and use `fcParams()` with at least 500 runs.
6. THE P9-solver test SHALL compare floats against intervals and never with `===`.

### Requirement 14: Property P6, lab half

**User Story:** As a builder, I want every damaging fault caught before power-on in the lab as well as on paper, so that a wiring error never costs me a board.

#### Acceptance Criteria

1. **[P6-lab]** FOR ALL Damaging_Faults in the Planner's enumeration, THE Virtual_Lab SHALL read at least one unpowered Gate of the fault's Stage, or of an earlier Stage, outside its expectation.
2. **[P6-lab]** FOR ALL Damaging_Faults, THE Gate that reads outside its expectation SHALL list that Fault in its `fault_signature`.
3. THE P6-lab test SHALL use `connectivity.ts` as the independent same-net oracle.
4. THE P6-lab test SHALL live in `tests/property/p06-fault-coverage-lab.property.test.ts` and use `fcParams()` with at least 500 runs locally and 2 000 in CI.
5. IF a Damaging_Fault is caught by no Gate, THEN THE P6-lab test SHALL fail and keep the shrunk counterexample under `tests/fixtures/counterexamples/`, and a bugfix spec SHALL be opened and the property SHALL NOT be weakened.

### Requirement 15: Property L1, agreement

**User Story:** As a maintainer, I want the solver and the rules' meter to agree, so that there is one truth.

#### Acceptance Criteria

1. **[L1]** FOR ALL Circuits and Gates where `evaluateGate` gives a decided reading, THE Solver's reading SHALL be the same decided reading.
2. WHEN `evaluateGate` answers `undecided`, THE L1 test SHALL not compare the readings.
3. THE L1 test SHALL use fast-check with `fcParams()` and at least 500 runs.

### Requirement 16: Property L2, fault and fix

**User Story:** As a builder, I want removing a fault to bring every check back to green, so that the fix I am told to make works.

#### Acceptance Criteria

1. **[L2]** FOR ALL Build_Guides, steps and injectable Faults, applying a Fault and then removing it SHALL return every Gate to its passing reading.
2. **[L2]** FOR ALL Faults, THE Circuit after applying and removing the Fault SHALL be deep-equal to the original Circuit.
3. THE L2 test SHALL use fast-check with `fcParams()` and at least 500 runs.

### Requirement 17: Property L3, honest simulation

**User Story:** As a maintainer, I want the lab never to overclaim, so that a simulated pass is never confused with a real one.

#### Acceptance Criteria

1. **[L3]** FOR ALL lab Readings, Self_Test_Results and Run_States, THE Virtual_Lab SHALL set `simulated` to `true`.
2. **[L3]** FOR ALL Circuits with a Fault on a part, THE simulated self-test of that part SHALL NOT pass.
3. **[L3]** FOR ALL Virtual_Lab calls, THE Virtual_Lab SHALL leave `trust` and every hand check of every card and Board_Profile unchanged (deep-equal before and after).
4. THE L3 test SHALL use fast-check with `fcParams()` and at least 500 runs.

### Requirement 18: Property L4, judge path

**User Story:** As a judge, I want the demo to work every time, so that the product is never shown broken.

#### Acceptance Criteria

1. **[L4]** FOR each Judge_Build, THE Judge_Path SHALL reach "It's alive!" with every Gate passed.
2. THE L4 test SHALL run the Judge_Path in the model with no UI and check each step of requirement 9.2.
3. THE end-to-end test `tests/e2e/judge-path.spec.ts` SHALL run in Playwright at 390 px width with `/api/ai` blocked and no login, for both Judge_Builds, in under 30 s of test time per build.
4. WHERE `@playwright/test` is added for this test, THE report SHALL give the reason.
5. IF the judge path fails in the model or in Playwright, THEN THE gate SHALL fail and block the commit.

### Requirement 19: Parser and serializer round trips

**User Story:** As a maintainer, I want URL state and board data to round-trip, so that shared links and data files never drift.

#### Acceptance Criteria

1. THE Lab_Route SHALL provide a function that parses lab URL state into a state object and a function that prints a state object into a URL.
2. FOR ALL valid lab state objects, parsing then printing then parsing SHALL produce an equal state object.
3. FOR ALL Board_Profiles with the Internal_Paths field, saving then loading then saving SHALL produce an equal file (P11-style round trip).
4. IF a URL has an unknown key or value, THEN THE parser SHALL drop that key and return the rest and SHALL NOT throw.

### Requirement 20: Task structure and process

**User Story:** As the director, I want the work in few, testable groups, so that each checkpoint can be reviewed.

#### Acceptance Criteria

1. THE spec's `tasks.md` SHALL have 8 task groups or fewer.
2. THE spec's `tasks.md` SHALL give the judge-path end-to-end test its own task group.
3. THE spec's `tasks.md` SHALL name, for each task, its files, exported signatures, tests and requirement ids.
4. WHERE a task covers something that already exists, THE `tasks.md` SHALL word it "exists: verify and document" and not "build".
5. THE first task group SHALL add the Planner export of requirement 7.1 and leave every Planner test green.
6. THE spec's tasks SHALL leave P6, P7 and P9 green, each property running at least 500 cases independently of the others.
7. WHEN a property test finds a counterexample, THE implementer SHALL open a bugfix spec and SHALL NOT weaken the property.
8. THE `docs/kiro-log.md` SHALL hold the spec entry, one entry per task group, and every counterexample with its seed.

## Traceability

| Property | Requirement | Test file |
|---|---|---|
| P7 | 12 | `tests/property/p07-kirchhoff.property.test.ts` |
| P9 (solver) | 13 | `tests/property/p09-gate-readings-solver.property.test.ts` |
| P6 (lab half) | 14 | `tests/property/p06-fault-coverage-lab.property.test.ts` |
| L1 Agreement | 15 | `tests/property/l1-agreement.property.test.ts` |
| L2 Fault and fix | 16 | `tests/property/l2-fault-and-fix.property.test.ts` |
| L3 Honest simulation | 17 | `tests/property/l3-honest-simulation.property.test.ts` |
| L4 Judge path | 18 | `tests/e2e/judge-path.spec.ts` and `tests/property/l4-judge-path.test.ts` |

## Requirements analysis

Questions raised by Analyze Requirements and the answers applied. Each answer is written into the requirement named.

| # | Req | Question | Answer |
|---|---|---|---|
| 1 | 2.9 | May `circuitAt` change inputs temporarily? | No. It never mutates the guide, library or profile, not even temporarily. |
| 2 | 3.3 | Which probes read `unknown` when Internal_Paths is `null`? | Any probe on that board. None can pass a Gate. |
| 3 | 1.6 | How is a non-integer step handled? | It rounds down to the nearest lower valid step. |
| 4 | 8.7 | What does "trigger met" mean for the buzzer? | The pin is electrically LOW (active-low). LOW is checked directly, with no inversion. |
| 5 | 5.3 | When do resistance Readings carry a tolerance? | Always, from the cards, including parallel paths. |
| 6 | 7.8 | What happens when no Fault is caught? | Return an error, select and return no Fault, and halt. |
| 7 | 11.4 | What if a card or profile lacks a required value? | Refuse and return an explicit incomplete or error state (11.6). |
| 8 | 10.5 | Is the `src/render` import into `src/lab` allowed to grow? | No. The `design.md` record is documentation only. New code in `src/lab` must not import `src/render` (10.7). |
| 9 | 9.10 | What is the band around 220 Ω? | A tight band derived from the card tolerance, never hard-coded in lab code, no fixed number invented. **Arun to confirm.** |
| 10 | 20.6 | How many cases do P6, P7 and P9 run? | At least 500 each, independently. |
