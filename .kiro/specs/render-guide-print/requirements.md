# Requirements Document

## Introduction

Spec 4, `render-guide-print`, covers `src/render`, `app/build`, `app/pack` and the front door `app/page.tsx`. It turns the planner's Build_Guide into the guided build a person follows: a breadboard drawing that fills the first viewport at 360 px, one sentence under it, and everything else behind a fold. It also produces the printable wiring pack.

This is a brownfield spec. Code already exists under `src/render` (breadboard geometry, scene, DevKit, resistor bands, an SVG view, a hand-made guide shape and one fixture guide), under `app/check` (paste, check, accept fixes, choose a variant) and under `app/build/preview` (a step player for the fixture). Each requirement carries a status line:

- **Status: met.** The behaviour exists. The task for it is "verify and document".
- **Status: partly met.** Some of it exists. The task names what is missing.
- **Status: new.** Nothing exists yet.

The spec reads the planner's public API (`src/planner/index.ts`) and its Build_Guide, which is generated from `data/schemas/build-guide.schema.json`. It never invents a shape. Anything the drawing needs that the planner does not export is listed under "Planner gaps" below, not worked around.

This spec owns the properties R1 to R8 and shares P12 with the planner. Each is tagged on one acceptance criterion as `[R1]` to `[R8]` or `[P12]`. The electrical rules in `.kiro/steering/electrical-safety.md` apply to every screen: "Unplug USB" before any instruction that moves a wire, no powered or self-test screen before the unpowered gates of its stage have passed, no way to skip a gate, and no instruction to measure current across a supply.

### Facts read from the code (state of the repository at spec time)

- `planBuild`, `replayGuide` and the fault enumeration are planner task groups 4 to 6 and are not yet exported from `src/planner/index.ts`. Exported today: `BuildGuide` and its nested types (`GuideStage`, `GuideStep`, `GuideGate`, `Wire`, `Placement`, `PlacementHole`, `Hole`, `MainHole`, `RailHole`, `Probe`, `BodyProbe`, `Suspect`, `FaultEntry`, `GuideSelfTest`), `assignPins`, and the breadboard model (`gridOf`, `holeId`, `parseHoleId`, `stripOf`, `stripOfId`, `holesOfStrip`, `allHoles`, `neighbourColumns`, `acrossGap`, `placeAll`, `buildWires` and related).
- The Build_Guide has `placements` (kind `board`, `footprint` or `lead-terminal`, each with `holes[]` of `{pin_id, hole, net}`), `wires`, `stages[].steps[]` (kinds `unplug`, `confirm-labels`, `place-part`, `place-wire`, `gate`, `plug-in`, `stage-done`), `gates`, `unverified_facts`, `notes` and `omitted_gates`.
- `src/render/guide.ts` is the hand-made shape: `Stage.items` of `Step | Gate`, string hole ids such as `B.e5` and `A.R-18`, `DevkitPlacement`, `ProbeAt`, `alive` and `judgeDemo`. `src/render/breadboard/geometry.ts` and `scene.ts` read it.
- `src/render/virtual-bench.ts` imports `src/lab`. `structure.md` allows this order (parts, rules, planner, lab, render) per the director decision of 2026-11-29, so the import is inside the diagram. The brief calls it outside the diagram; this spec records the discrepancy as Decision D1 below and does not edit steering.
- `data/parts/` holds 14 cards. `data/plans/examples/` holds nine plans, seven of them named in the brief. `weather-station` is blocked by `VARIANT_UNCONFIRMED` until a variant is chosen.

## Glossary

- **Render_Module**: The code under `src/render`, pure TypeScript with no React, no DOM, no `fetch`, no clock and no randomness. Its React files (`*.tsx`) only draw view models.
- **Guide_App**: The Next.js pages `app/page.tsx`, `app/build/[id]`, `app/pack/[id]` and `app/check`. They wire module calls together and hold no electrical logic.
- **Planner**: The module `src/planner` and its public function `planBuild`.
- **Build_Guide**: The planner's `BuildGuide`, validated by `build-guide.schema.json`. The only source of the drawing, the steps, the gates and the pack.
- **Rule_Check**: `checkPlan` of `src/rules`. `acceptFixes` of `src/rules` applies the fixes it offers.
- **Library**: The loaded parts library of `src/parts`.
- **Hole**: A planner `Hole`: a main hole (breadboard, column number, half `t` or `b`, row `a` to `j`) or a rail hole (breadboard, rail name, index).
- **Strip**: A planner Strip: the five holes of one column half, or all holes of one rail.
- **Geometry**: `src/render/breadboard/geometry.ts`: pitch, board boxes, camera frame and hole coordinates. It holds coordinates only.
- **Bench_View**: The view model `benchView(guide, library, profile, stepIndex)`: everything the drawing shows at one step (boards, DevKit, placed parts, wires, faded and highlighted sets, probe markers, callouts, suspect mark, camera).
- **Step_View**: The view model `stepView`: the one sentence, the step number and kind, and what Next and Back do.
- **Gate_View**: The view model `gateView`: probes, meter mode, expected reading text, fail branch and fault list of one gate.
- **Pack_View**: The view model `packView(guide, library, profile)`: stage pages, wire list rows and test-sheet rows.
- **Player_State**: The state of the step player: step index, gate results and bench mode.
- **Player_Reducer**: The pure function `playerReducer(state, event)`.
- **State_Codec**: The pure pair `encodeState` and `decodeState`.
- **Fresh_State**: Player_State at step 1 with no gate results and the default bench mode.
- **Gate_Result**: One of `pass`, `fail` or `skipped` for one gate id. `skipped` blocks "It's alive!" for any gate with `protects_against`.
- **Drawing_Family**: One of `two-lead-passive`, `polarised-two-lead`, `button`, `breakout-module`, `flying-lead-device`, `servo`, or the fallback `labelled-box`. Chosen from card fields only.
- **Front_Door**: `app/page.tsx`: paste box, **Copy the IGOR prompt** button and starter tiles.
- **Starter_Plans**: The seven plans `blink-button`, `plant-alarm`, `ultrasonic-distance`, `weather-station`, `servo-pot`, `loadcell-scale` and `dual-mpu6050` in `data/plans/examples/`.
- **Fixes_Line**: The sentence "IGOR fixed N things that would have damaged your board", where N is the number of accepted fixes whose problem is a blocker.
- **Changes_Fold**: The fold titled "What IGOR changed". It holds each accepted fix and every other finding of `/check`.
- **Print_Pack**: The page `app/pack/[id]`, styled with `@media print` and `@page` only.
- **Fold**: A collapsed section below the drawing. Nothing in a Fold is needed to complete a step.
- **First_Viewport**: The visible area at 360 px width on load of any screen, before scrolling.
- **Judge_Path**: The 30-second path Plant alarm, Inject Fault, a check fails, follow the fix, "It's alive!". Spec 5 owns it. This spec only redirects to it.
- **Mapping_Table**: The one-to-one table in `design.md` from each `src/render/guide.ts` field to its Build_Guide field.

## Planner gaps

These are things the drawing and the player need that the planner does not export or does not carry today. They are listed here and not worked around. Each is a requirement on spec 3, to be settled by the director before the matching task starts.

- **G1. `planBuild` and `replayGuide` are not exported yet** (planner tasks 4 to 6 are open). Every Guide_App page depends on `planBuild`. Until it lands, the Render_Module tasks use planner arbitraries and hand-built Build_Guides that validate against the schema.
- **G2. No behaviour data.** `BuildGuide` has no `alive` block (blink time, button ref, LED ref) and no `judgeDemo`. The "It's alive!" screen needs the project's behaviour. Source to use: `plan.behavior`, read in the Render_Module. If the plan carries too little, the planner gap stands.
- **G3. No highlight set per step.** A `place-part` step names a `ref` and a `place-wire` step names a `wire_id`. A `confirm-labels` step names a `ref`. A `gate` step names a `gate_id`. No step carries callout holes. The Render_Module derives callouts from the step's placement or wire. If a gate step needs a "hold this button" marker, `GuideGate` has no field for it (the hand-made `Gate.hold`).
- **G4. `Suspect` is narrower.** Planner `Suspect` is `{wire}` or `{ref}`. The hand-made shape also marks a rail hole or a board pin. The Render_Module uses the planner shape and marks a wire end or a part only.
- **G5. No signal-palette index and no wire `via`.** `Wire.colour` is a string. The planner exports `SIGNAL_PALETTE`. The Render_Module maps colour string to hex through that palette and routes every wire with one rule, since no `via: "channel"` exists.
- **G6. No part-level trust note.** The hand-made guide has a `trustNote` line. The Build_Guide has `unverified_facts` and `notes`. The Render_Module builds the trust line from those and from card `trust.level`.
- **G7. No step-by-step "as built" circuit.** R2 needs the drawn occupancy at a step. The Render_Module computes it from `placements` and `wires` up to that step. If the planner exports a replay helper, the Render_Module uses it instead.
- **G8. Probe on the part's leg.** `GuideGate.red` and `black` are a hole, a `{body}` probe or null. The hand-made `ProbeAt` also had a pin and a leg form. A `{body}` probe is drawn as a marker on the named part. A null probe is drawn as a text-only probe and the expected reading still shows.
- **G9. No variant list in the Build_Guide.** A blocked plan (`weather-station`) shows the existing variant chooser from `src/render/variant-choice.ts`, which reads the Library and the Rule_Check. No planner field is needed. Recorded so nobody adds one.

## Decisions for Arun

- **D1. `src/render` imports `src/lab`.** `virtual-bench.ts` and its test import `src/lab`. `structure.md` already orders the modules parts, rules, planner, lab, render (director decision 2026-11-29), so this import is allowed by that line. The brief calls it outside the diagram. The spec keeps the import and asks Arun to confirm. No steering file is edited.
- **D2. Nine example plans, seven tiles.** `data/plans/examples/` also holds `servo-pot-vin` and `ultrasonic-no-divider`. The Front_Door shows tiles for the seven Starter_Plans only. `ultrasonic-no-divider` stays reachable by paste, as the 360 px acceptance test uses it.

## Requirements

### Requirement 1: Planner-derived guide in place of the hand-made shape

**User Story:** As a builder, I want every screen to come from the planner's Build_Guide, so that the drawing, the pack and the firmware pins can never disagree.

**Status: new** (the app reads `src/render/guide.ts` and the fixture today).

#### Acceptance Criteria

1. THE Render_Module SHALL derive every screen from `BuildGuide.stages[].steps` and the guide's `placements`, `wires` and `gates`, and SHALL read no other guide shape.
2. THE Render_Module SHALL read hole topology (`Hole`, `Strip`, `holeId`, `parseHoleId`, `stripOf`, `stripOfId`, `gridOf`, `neighbourColumns`, `acrossGap`) from `src/planner` and SHALL hold coordinates only in Geometry.
3. THE Render_Module SHALL address a hole by breadboard, column number, half and row for a main hole, and by breadboard, rail name and index for a rail hole, and SHALL parse no string id of the form `A.c20` or `B.R-18`.
4. WHEN `design.md` is written, THE design SHALL contain the Mapping_Table that lists every field of `src/render/guide.ts` with exactly one Build_Guide field that replaces it, or with the words "dropped" and a reason.
5. THE repository SHALL keep `src/render/guide.ts`, `src/render/fixtures/blink-button-guide.ts` and their tests indefinitely as a drawing-only regression check.
6. WHEN the Guide_App stops reading `src/render/guide.ts`, THE repository SHALL continue to keep the three items named in criterion 5.
6. THE Render_Module SHALL contain no comparison of a part id, card id or board id with a string literal.

### Requirement 2: Front door

**User Story:** As a beginner, I want to paste a plan or tap a starter and see the build at once, so that I never read a list of findings first.

**Status: new** (`app/page.tsx` and `app/start/*` exist as an earlier front door and `app/check/*` implements paste, check and accept; the pasted plan does not yet reach a drawing).

#### Acceptance Criteria

1. THE Front_Door SHALL show a paste box for an IGOR Plan, a **Copy the IGOR prompt** button and one tile for each Starter_Plan.
2. THE Front_Door SHALL take the prompt text for the **Copy the IGOR prompt** button from `docs/igor-prompt.md`, imported at build time, and SHALL make no network call to get it.
3. THE Front_Door SHALL show on each tile a thumbnail of the finished bench of that Starter_Plan, drawn from its Build_Guide.
4. WHEN a plan is pasted, THE Guide_App SHALL call `checkPlan`, then `acceptFixes` with the fixes the rules offer, then `planBuild`, in that order.
5. WHEN `planBuild` returns `ok: true`, THE Guide_App SHALL show the Fixes_Line above the drawing and the drawing of the build in the First_Viewport.
6. THE Guide_App SHALL compute N of the Fixes_Line as the number of accepted fixes whose problem has severity `blocker`.
7. WHEN N is 0, THE Guide_App SHALL omit the Fixes_Line.
8. THE Guide_App SHALL place each accepted fix and every other finding of `/check` inside the Changes_Fold.
9. IF the Rule_Check of the pasted plan still has a blocker after `acceptFixes` and a variant choice is open, THEN THE Guide_App SHALL show one sentence and the existing variant chooser, and SHALL NOT show the finding list as the main screen.
10. IF `planBuild` returns `ok: false`, THEN THE Guide_App SHALL show one sentence that names the first problem code, and SHALL place the full problem list inside a Fold.
11. IF the pasted text is not valid JSON or does not match the plan schema, THEN THE Guide_App SHALL show the short reading of the existing `readPastedPlan` and SHALL throw no error.
12. THE Guide_App SHALL make no AI call and no `fetch` on the paste path, the starter path or the print path.
13. IF the Rule_Check of the pasted plan still has a blocker after `acceptFixes` and no variant choice is open, THEN THE Guide_App SHALL show one sentence that names the code of the first problem.
14. IF the Rule_Check of the pasted plan still has a blocker after `acceptFixes` and no variant choice is open, THEN THE Guide_App SHALL place the full problem list inside a Fold, as for a `planBuild` result of `ok: false` in criterion 10.

### Requirement 3: Routes

**User Story:** As a builder, I want stable addresses for a build, its print pack and its detail view, so that I can bookmark and share them.

**Status: partly met** (`app/build/preview` and `app/check` exist; `app/build/[id]`, `app/pack/[id]` and the redirects do not).

#### Acceptance Criteria

1. THE Guide_App SHALL serve the guide and step player at `app/build/[id]`, where `[id]` is the id of a Starter_Plan or the word `local`.
2. THE Guide_App SHALL serve the Print_Pack at `app/pack/[id]` with the same `[id]` values.
3. WHEN `/build/preview` is requested, THE Guide_App SHALL redirect to `/build/blink-button`.
4. WHEN `/build/preview?demo=judge` is requested, THE Guide_App SHALL redirect to `/lab?build=blink-button&demo=judge`.
5. WHEN **Build it** is chosen on `/check`, THE Guide_App SHALL open `/build/local` with the plan in the URL fragment.
6. IF `[id]` is neither a Starter_Plan id nor `local`, THEN THE Guide_App SHALL show one sentence that says the build was not found, with a link to the Front_Door.
7. WHEN `[id]` is `local` and the URL has no readable plan, THEN THE Guide_App SHALL show one sentence that says no plan was found, with a link to the Front_Door.
8. THE Guide_App SHALL show a **Print wiring pack** link to `/pack/[id]` on every build screen.
9. THE `/check` route SHALL remain as the detail view of findings.

### Requirement 4: Drawing for every part type the examples use

**User Story:** As a builder, I want each part drawn like the part on my desk with its labels as printed, so that I can match the picture to my hands.

**Status: partly met** (`breadboard-view.tsx` draws resistors, LEDs and, for everything else, a button; board labels come from the profile).

#### Acceptance Criteria

1. THE Render_Module SHALL choose a Drawing_Family for each placed part from card fields (`interface`, `physical.mount`, `physical.connector` and pin count) and SHALL NOT choose it from a part id.
2. THE Render_Module SHALL draw a body whose size comes from the card's `physical.body_mm`.
3. THE Render_Module SHALL draw each pin of a part at the hole of the matching `placements[].holes[]` entry.
4. THE Render_Module SHALL write each drawn pin label exactly as the card's `pins[].label`, character for character, and each drawn board label exactly as the board profile prints it.
5. WHEN a placement has kind `lead-terminal`, THE Render_Module SHALL draw each lead as a flying lead from the part body to its hole.
6. IF a card has no `physical.body_mm`, THEN THE Render_Module SHALL draw a labelled box that carries the part name and every pin label.
7. THE Render_Module SHALL give every one of the 14 cards in `data/parts/` (resistor, led-5mm, push-button, active-buzzer, soil-moisture-capacitive, hc-sr04, bme280, ssd1306-oled-i2c, hx711, load-cell-4wire, mpu6050-gy521, potentiometer-10k, sg90, capacitor-electrolytic) a Drawing_Family other than `labelled-box`.
8. THE Render_Module SHALL draw resistor bands from the planned value and card tolerance with the existing `resistorBands`, and SHALL draw no band for a value the bands cannot show.
9. FOR ALL Build_Guides built from the Starter_Plans, every drawn pin label SHALL equal the card's `pins[].label` of that pin or the board profile's label of that header pin. [R4]
10. WHEN a card has `trust.level` `imported`, THE Render_Module SHALL show a banner on the drawing of that part with the words "Not yet checked on a real part". [P12]

### Requirement 5: Step screens

**User Story:** As a beginner, I want each screen to show the one thing to do, drawn, with one sentence under it, so that I do not have to read.

**Status: partly met** (`app/build/preview` shows one step at a time for the fixture, with a camera that follows the step).

#### Acceptance Criteria

1. THE Guide_App SHALL fill the First_Viewport of every build screen at 360 px with the drawing, and SHALL place the sentence directly under it.
2. THE Guide_App SHALL place Next and Back directly under the sentence and SHALL place every other panel, list and finding inside a Fold.
3. WHEN a step places a part or a wire, THE Bench_View SHALL highlight that part or wire with a step number and a dash pattern as well as a colour, and SHALL fade every other part and wire.
4. WHEN a screen is a gate, THE Bench_View SHALL draw a red probe marker and a black probe marker on the holes of the gate's `red` and `black` probes, a meter icon set to the gate's mode, and the expected reading.
5. IF a gate probe is a `{body}` probe, THEN THE Bench_View SHALL draw its marker on the named part, and IF a gate probe is null, THEN THE Gate_View SHALL state the probe position in words from the gate's `red_probe` or `black_probe` text.
6. THE Gate_View SHALL take the expected reading from the gate's `expect` and SHALL NOT compute it.
7. WHEN a gate result is `fail`, THE Gate_View SHALL list the gate's `fault_signature` entries in the planner's order, most likely first, and THE Bench_View SHALL mark the first entry's suspect on the drawing.
8. THE Step_View SHALL begin every fix instruction, whether or not it moves a wire, with "Unplug USB."
9. WHEN a card has `trust.level` `imported`, THE Guide_App SHALL show that part's `confirm-labels` step as a screen of its own, and SHALL place the part's `unverified_facts` inside a Fold on it. [P12]
10. WHEN a Build_Guide has an `unverified_facts` entry, THE Guide_App SHALL show the entry's source id and open hand-check ids inside a Fold of the first screen.
11. THE Step_View SHALL write each sentence for a reader with no electronics background: one instruction, plain words, and what the person should see.
12. THE Guide_App SHALL provide a gate screen with an entry for the person's reading, and SHALL record a reading outside the expected interval as `fail`.
13. WHEN a person chooses Skip on a gate, THE Player_Reducer SHALL record `skipped` and THE Guide_App SHALL show that skipping a protecting gate blocks "It's alive!".
14. WHEN every step and gate result allows it, THE Guide_App SHALL show "It's alive!" on the last screen using the behaviour of the plan.

### Requirement 6: Player order and reachability

**User Story:** As a builder, I want the player never to let me power up before the checks are done, so that a skipped check cannot burn a part.

**Status: partly met** (the preview player holds back at an unpassed gate for the fixture; no property test covers it).

#### Acceptance Criteria

1. THE Player_Reducer SHALL move to the next step only when the current step is not an unpassed gate.
2. WHEN a gate result is `fail`, THE Player_Reducer SHALL stay on that gate and SHALL show its fault list.
3. IF an event asks for a step beyond an unpassed gate, THEN THE Player_Reducer SHALL return the state unchanged.
4. FROM Fresh_State, passing every gate in order SHALL visit every step of the Build_Guide exactly once, in Build_Guide order. [R1]
5. FOR ALL Build_Guides and ALL event sequences, no `plug-in` step, no powered gate and no self-test gate SHALL be reachable before every part-alone and unpowered gate of the same stage has result `pass` or `skipped`. [R5]
6. WHEN a gate with `protects_against` has result `skipped`, THE Player_Reducer SHALL withhold "It's alive!".
7. FOR ALL Build_Guides, THE Player_Reducer SHALL give the same state for the same sequence of events (deterministic, no clock, no randomness).

### Requirement 7: State in the URL

**User Story:** As a builder, I want to bookmark or share my place in a build, so that reloading the page does not lose my progress.

**Status: new** (the preview keeps state in memory only).

#### Acceptance Criteria

1. THE Guide_App SHALL carry the plan for `local` in the URL fragment as `#plan=` followed by the base64url of the canonical JSON from `serializeDocument`.
2. THE Guide_App SHALL carry the step index, the gate results and the bench mode in the query, in the form `?step=7&g=…`.
3. THE State_Codec SHALL provide `encodeState(state)` and `decodeState(text)` as pure functions.
4. FOR ALL valid Player_States, `decodeState(encodeState(s))` SHALL equal `s`. [R6]
5. IF `decodeState` receives an empty, corrupt, truncated, foreign or oversized value, THEN THE State_Codec SHALL return Fresh_State and SHALL throw no error. [R6]
6. IF the fragment `plan=` value does not decode to a plan that validates against the plan schema, THEN THE Guide_App SHALL show the "no plan was found" sentence of Requirement 3.7.
7. THE Guide_App SHALL use no `localStorage`, no cookie and no server store for state.
8. IF a decoded step index is beyond the first unpassed gate in the decoded gate results, THEN THE State_Codec SHALL return the index of that gate.

### Requirement 8: Drawn strips and the highlight set

**User Story:** As a builder, I want the drawing to show exactly the circuit that was checked, so that what I copy is what IGOR approved.

**Status: partly met** (the fixture test checks strip occupancy for one guide; no property covers planner guides).

#### Acceptance Criteria

1. THE Bench_View SHALL compute drawn occupancy from the holes it draws and nothing else.
2. FOR ALL Build_Guides and ALL steps, no Strip of the drawn occupancy SHALL hold pins or wire ends of two different nets, where the oracle is the netlist of `checkPlan` for the guide's plan. [R2]
3. FOR ALL Build_Guides and ALL steps, the part or wire that the step highlights SHALL exist in `guide.placements` or `guide.wires` and in the Bench_View's drawn set. [R3]
4. THE Bench_View SHALL place every wire end on the hole named by the wire's `from` and `to`, and SHALL draw no wire across a part body.
5. THE Bench_View SHALL show at each step only the boards, parts and wires placed up to and including that step.
6. THE Bench_View SHALL use one camera frame per step that contains every highlighted hole and its callouts.

### Requirement 9: Every example draws

**User Story:** As a builder, I want every starter project to be drawn from its real card data, so that no starter falls back to a plain box.

**Status: new.**

#### Acceptance Criteria

1. FOR EACH Starter_Plan, after `acceptFixes` and, for `weather-station`, after the default variant is chosen, THE Planner SHALL return a Build_Guide and THE Render_Module SHALL give every placement a Drawing_Family. [R7]
2. FOR EACH Starter_Plan, no placement of a part whose card has `physical.body_mm` SHALL use `labelled-box`. [R7]
3. WHEN `weather-station` is shown with no variant chosen, THE Guide_App SHALL show the variant chooser and no drawing, as in Requirement 2.9.
4. THE Guide_App SHALL show for each Starter_Plan tile the same drawing that the build page shows at its last step.

### Requirement 10: Printable wiring pack

**User Story:** As a builder, I want a printed pack with a drawing for each stage, a wire list and a test sheet, so that I can build at the bench with paper.

**Status: new.**

#### Acceptance Criteria

1. THE Print_Pack SHALL use print CSS (`@media print` and `@page`) and SHALL use no PDF library.
2. THE Print_Pack SHALL show one page per stage, each with the Bench_View at the end of that stage and the stage's steps numbered on the drawing.
3. THE Print_Pack SHALL write each stage title in the form "STEP n/N — part name + part name".
4. THE Print_Pack SHALL show on each step page three panels: **Wires in this step**, **Before you power** and **Check it works**.
5. THE Print_Pack SHALL show a wire list with one row per wire, holding a tick box, the wire id, the part pin labels as printed, the colour and the length class.
6. THE Print_Pack SHALL show a test sheet with one row per gate, holding the gate title, its probes, its pass range and an empty column for the reading.
7. FOR ALL Build_Guides, THE Pack_View SHALL have one stage page per stage of the guide, one wire-list row per wire of the guide and one test-sheet row per gate of the guide. [R8]
8. WHEN a gate has `requires_reading` true, THE Print_Pack SHALL show its reading cell with the words "reading needed".
9. WHEN a card has `trust.level` `imported`, THE Print_Pack SHALL show the same banner as Requirement 4.10 on the part's stage page. [P12]
10. THE Print_Pack SHALL use black and white safely: every highlight SHALL be distinguishable by number and dash pattern without colour.
11. THE Print_Pack SHALL include no interactive control in the printed output.

### Requirement 11: Shared property P12 for imported cards

**User Story:** As a builder using a draft card, I want to see its banner and confirm its labels before wiring, so that trusting a draft never lowers my safety.

**Status: new** (the planner owns the gate count; this spec owns what the screen shows).

#### Acceptance Criteria

1. FOR ALL Build_Guides built from a Library in which a card is `imported`, THE Guide_App SHALL show that part's banner on its drawing and on its pack page, and SHALL show its `confirm-labels` screen before the first wire of that part. [P12]
2. FOR ALL Build_Guides, THE Render_Module SHALL show at least as many gate screens for a part with an `imported` card as for the same part with a `verified` card. [P12]
3. THE Render_Module SHALL never set `trust.verified`, write `verified_by` or change a hand check.

### Requirement 12: Module shape and boundaries

**User Story:** As a maintainer, I want the view logic in pure functions and the pages thin, so that the properties can be tested without a browser.

**Status: partly met** (`check-view.ts`, `guide-view.ts`, `home-reel.ts` and `virtual-bench.ts` are pure; the new view models do not exist).

#### Acceptance Criteria

1. THE Render_Module SHALL provide the pure functions `benchView`, `stepView`, `gateView`, `packView`, `playerReducer`, `encodeState` and `decodeState`.
2. THE Render_Module's `*.ts` files SHALL import no React, no DOM type and no Node-only API, and SHALL call no `fetch`.
3. THE Render_Module SHALL import only the public entries of `src/parts`, `src/rules`, `src/planner` and (Decision D1) `src/lab`.
4. THE Guide_App SHALL contain no electrical limit as a numeric literal and no call to a rule function other than through the Render_Module, and SHALL call no `fetch` in `app/build` or `app/pack`.
5. THE repository SHALL add no new npm dependency for this spec.
6. FOR ALL view-model functions, the same input SHALL give a deep-equal output, including the order of every array.
7. THE repository SHALL test geometry facts (wire ends land on the right holes, no wire crosses a body) and SHALL store no whole-SVG snapshot.

### Requirement 13: Tests for the properties

**User Story:** As a director, I want each property to be a runnable test, so that a checkpoint can prove it.

**Status: partly met** (`geometry.test.ts`, fixture tests, `check-view.test.ts`, `problem-text.test.ts`, `variant-choice.test.ts`, `tests/component/check-client.test.tsx` and `tests/component/judge-path.test.tsx` exist).

#### Acceptance Criteria

1. THE repository SHALL hold one property test for each of R1 to R8, using the planner's own arbitraries and `fcParams()`.
2. THE R7 test SHALL run over the seven Starter_Plans and SHALL be a fixed example test, since the input set is finite.
3. THE R2 test SHALL use the netlist of `checkPlan` as its oracle and SHALL NOT reuse `benchView` as its own oracle.
4. WHEN a property test finds a counterexample, THE team SHALL open a bugfix spec and SHALL keep the shrunk input under `tests/fixtures/counterexamples/`, without weakening the property.
5. THE component tests SHALL cover the Front_Door paste path, the fix line, the blocked-plan sentence and the `planBuild` failure sentence.
6. THE Playwright test `tests/e2e/judge-path.spec.ts` SHALL keep passing with network calls to the AI routes blocked.
7. THE `/build/plant-alarm` page SHALL run from step 1 to "It's alive!" by entering passing readings, covered by one example test.
8. WHEN `ultrasonic-no-divider` is pasted at 360 px, THE test SHALL find one Fixes_Line, the drawing, and the 2.2 kΩ and 3.3 kΩ divider in its own step.
9. THE team SHALL NOT weaken a property to make a test pass.
10. IF a property is weakened to make a test pass, THEN THE weakening SHALL count as a compliance failure, even when a bugfix spec and a counterexample fixture exist.

## Correctness property index

| Tag | Statement | Requirement | Oracle |
|---|---|---|---|
| R1 | Passing every gate from Fresh_State visits every step once, in order. | 6.4 | The step list of the Build_Guide. |
| R2 | No drawn Strip holds two nets. | 8.2 | `checkPlan` netlist. |
| R3 | Every highlighted part or wire exists in the guide and the drawing. | 8.3 | `guide.placements`, `guide.wires`. |
| R4 | Every drawn pin label equals the card or profile label. | 4.9 | Card `pins[].label`, profile labels. |
| R5 | No powered or self-test screen before the unpowered gates pass. | 6.5 | Stage step order in the guide. |
| R6 | `decodeState(encodeState(s))` equals `s`; garbage gives Fresh_State. | 7.4, 7.5 | The state itself. |
| R7 | Each Starter_Plan draws with a family, never the box when `body_mm` exists. | 9.1, 9.2 | The cards in `data/parts/`. |
| R8 | Pack has one page per stage, one row per wire, one row per gate. | 10.7 | Counts in the guide. |
| P12 | Imported card always shows its banner and label-confirm screen, and never fewer gates. | 4.10, 5.9, 10.9, 11.1, 11.2 | Same plan with all-`verified` Library. |

## Analysis record

| # | Question | Answer | Recorded in |
|---|---|---|---|
| 1 | Does the "Unplug USB." prefix apply only to fix instructions that move a wire, or to every fix instruction? | Every fix instruction, universally. | 5.8 |
| 2 | How long are `src/render/guide.ts`, the `blink-button-guide.ts` fixture and their tests kept? | Indefinitely, as a drawing-only regression check, even after the Guide_App stops using them. | 1.5, 1.6 |
| 3 | What does the Guide_App show when a blocker persists after `acceptFixes` and no variant choice is open? | One sentence naming the first problem code, with the full problem list inside a Fold, the same as the `planBuild` `ok: false` behaviour. | 2.13, 2.14 |
| 4 | Is weakening a property to make a test pass allowed when a bugfix spec and fixture exist? | No. It is a compliance failure even then. | 13.9, 13.10 |
