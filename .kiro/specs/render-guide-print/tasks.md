# Implementation Plan: render-guide-print

## Overview

Language: TypeScript (strict), as in `design.md`. Spec 4 is brownfield. Code that already exists is labelled "exists: verify and document" and is not rebuilt. New work is the planner-shaped view models (`benchView`, `stepView`, `gateView`, `packView`, `playerReducer`, `encodeState` / `decodeState`), the drawing families, the front door, the routes and the print pack.

Eight task groups. Groups 1 to 7 build and test. Group 8 appends the `docs/kiro-log.md` entries. Each group ends with one commit. Message form: `type(module): what [spec render-guide-print task n]`, for example `feat(render): add player reducer and state codec [spec render-guide-print task 4]`. Before each commit run `npm run validate:data`, `npm run typecheck`, `npm run lint`, `npm test`, then `git pull --rebase origin main` and `git push origin main`.

Dependencies the implementer must check before starting:

- **G1.** `planBuild` and `replayGuide` are not exported from `src/planner/index.ts` yet (planner task groups 4 to 6). Groups 1 to 5 use planner arbitraries and schema-valid hand-built Build_Guides under `tests/fixtures/render/`. Tasks 6.1 to 6.5, 7.3, 7.4 and 7.5 need the real `planBuild`. If it has not landed, stop and say so. Do not stub it.
- **D1.** `src/render/virtual-bench.ts` imports `src/lab`. It stays as it is. No new file in this spec imports `src/lab`. Arun confirms D1 at the checkpoint. No steering file is edited.
- Do not weaken a property to make it pass. A counterexample goes to a bugfix spec and to `tests/fixtures/counterexamples/` (Requirements 13.4, 13.9, 13.10).

## Tasks

- [ ] 1. Foundations: planner-shaped scene, colour lookup and boundary checks
  - Commit: `feat(render): planner-shaped scene and boundary tests [spec render-guide-print task 1]`
  - [ ] 1.1 Exists: verify and document the current drawing code
    - Files read, not rebuilt: `src/render/breadboard/geometry.ts`, `scene.ts`, `devkit.ts`, `resistor-bands.ts`, `breadboard-view.tsx`, `src/render/guide.ts`, `src/render/guide-view.ts`, `src/render/fixtures/blink-button-guide.ts`, `src/render/check-view.ts`, `problem-text.ts`, `variant-choice.ts`, `virtual-bench.ts`.
    - Confirm `geometry.ts` takes hole topology from `src/planner` and keeps coordinates only. If any file still parses `A.c20` style ids outside the retired shape, list it in the task note and fix only `geometry.ts`.
    - Add a header comment to `guide.ts` and the fixture: "Drawing-only regression check. The app does not read this shape (spec render-guide-print, Requirement 1.5)."
    - Run the existing tests unchanged: `geometry.test.ts`, `blink-button-guide.test.ts`, `blink-button-engine.test.ts`, `check-view.test.ts`, `problem-text.test.ts`, `variant-choice.test.ts`. They must stay green.
    - _Requirements: 1.2, 1.3, 1.5, 1.6, 12.3_
  - [ ] 1.2 Add the planner-shaped scene and the signal colour lookup
    - New `src/render/breadboard/scene2.ts`:
      - `export function flattenBuildGuide(guide: BuildGuide): FlatGuide`
      - `export function sceneAtStep(guide: BuildGuide, stepIndex: number): SceneAtStep` (placements, wires and drawn hole occupancy up to and including the step; G7).
      - Reads `Hole`, `Strip`, `holeId`, `stripOf`, `gridOf` from `src/planner`. No string id parsing.
    - New `src/render/breadboard/signal-colour.ts`: `export function signalHex(colour: string): string` over `SIGNAL_PALETTE` from `src/planner` (G5). One routing rule for every wire.
    - Add stable fixtures `tests/fixtures/render/*.guide.json` that validate against `build-guide.schema.json` for use until `planBuild` lands.
    - _Requirements: 1.1, 1.2, 1.3, 8.1, 8.5_
  - [ ] 1.3 Write geometry fact tests for `scene2.ts`
    - `src/render/breadboard/scene2.test.ts`: wire ends land on the holes named by `from` and `to`; no wire crosses a part body; occupancy at step k contains only placements and wires up to step k; `signalHex` returns a stable value for every palette colour. No whole-SVG snapshot.
    - _Requirements: 8.1, 8.4, 8.5, 12.7_
  - [ ] 1.4 Write the module boundary test
    - `src/render/boundary.test.ts`: every `src/render/**/*.ts` (not `*.tsx`) imports no `react`, no DOM type and no Node-only API, and contains no `fetch`; imports only `src/parts`, `src/rules`, `src/planner` public entries (and `src/lab` only from `virtual-bench.ts` and its test); contains no comparison of a part, card or board id with a string literal; `package.json` dependencies equal the list at spec start (no new npm dependency).
    - _Requirements: 1.6, 12.2, 12.3, 12.5_

- [ ] 2. Drawing families
  - Commit: `feat(render): drawing families for every card type [spec render-guide-print task 2]`
  - [ ] 2.1 Add family selection
    - New `src/render/drawing-family.ts`:
      - `export type DrawingFamily = "two-lead-passive" | "polarised-two-lead" | "button" | "breakout-module" | "flying-lead-device" | "servo" | "labelled-box"`
      - `export function chooseFamily(card: PartCard, placementKind: Placement["kind"], pinCount: number): DrawingFamily`
      - `export interface DrawnPart { ref: string; cardId: string; family: DrawingFamily; bodyMm: { w: number; h: number } | null; pins: { pinId: string; label: string; hole: Hole }[]; banner: string | null }`
    - Chosen from `interface`, `physical.mount`, `physical.connector`, pin count and placement kind only. Never from `card.id`. The family table in `design.md` is the spec.
    - `banner` is "Not yet checked on a real part" when `trust.level` is `imported`.
    - Unit test `src/render/drawing-family.test.ts`: all 14 cards in `data/parts/` get a family other than `labelled-box`; a card with `physical.body_mm` null gets `labelled-box`; a lead-terminal placement gets `flying-lead-device`.
    - _Requirements: 4.1, 4.2, 4.6, 4.7, 4.10, 9.2_
  - [ ] 2.2 Add one SVG component per family
    - New files in `src/render/breadboard/parts/`: `two-lead-passive.tsx` (uses `resistorBands`; exists: reuse), `polarised-two-lead.tsx` (exists as the LED drawing in `breadboard-view.tsx`: move, do not rewrite), `button.tsx` (exists: move), `breakout-module.tsx`, `flying-lead-device.tsx`, `servo.tsx`, `labelled-box.tsx`.
    - Each is `export function XDrawing(props: { part: DrawnPart; scale: number }): JSX.Element`. Body size from `bodyMm`. Pins at `pins[].hole` coordinates from Geometry. Labels written exactly as `pins[].label`. Lead terminals drawn as flying leads. `labelled-box` carries the part name and every pin label. A banner is drawn when `banner` is set.
    - Component test `tests/component/part-drawings.test.tsx`: each family renders every pin label text exactly once and the banner for an imported part. No snapshot.
    - Do not edit `breadboard-view.tsx` here. Task 7.1 wires it.
    - _Requirements: 4.2, 4.3, 4.4, 4.5, 4.6, 4.8, 4.10_

- [ ] 3. View models: bench, step and gate
  - Commit: `feat(render): bench, step and gate view models [spec render-guide-print task 3]`
  - [ ] 3.1 Add `benchView`
    - New `src/render/bench-view.ts`:
      - `export function benchView(guide: BuildGuide, library: Library, profile: IGORBoardProfile, stepIndex: number): BenchView`
      - `BenchView` as in `design.md`: `boards`, `devkit`, `parts`, `wires`, `highlighted`, `faded`, `probes`, `callouts`, `suspect`, `camera`, `trustBanners`.
    - Uses `sceneAtStep`, `chooseFamily`, `signalHex`. Highlight carries a step number and a dash pattern as well as a colour. A `{body}` probe is a marker on the part. A null probe has no marker. Suspect uses the planner shape only (G4). One camera frame per step containing every highlighted hole and callout. Board labels come from the profile. Pure and deterministic.
    - _Requirements: 4.3, 4.4, 4.5, 4.10, 5.3, 5.4, 5.5, 5.7, 8.1, 8.4, 8.5, 8.6_
  - [ ] 3.2 Add `stepView` and `gateView`
    - New `src/render/step-view.ts`: `export function stepView(guide: BuildGuide, stepIndex: number): StepView`.
    - New `src/render/gate-view.ts`: `export function gateView(guide: BuildGuide, gateId: string, result: GateResult | null): GateView`.
    - Sentences are plain words with one instruction. Every fix starts "Unplug USB." The expected reading is read from `gate.expect` and is never computed. Faults keep the planner's order. A step past the last `stage-done` is kind `alive` and reads the behaviour from `plan.behavior` (G2). `unverifiedFacts` come from `guide.unverified_facts` (G6). `GateResult` is `"pass" | "fail" | "skipped"`.
    - _Requirements: 5.5, 5.6, 5.7, 5.8, 5.9, 5.10, 5.11, 5.14_
  - [ ] 3.3 Write property test R2, drawn strips
    - **Property 2: No drawn strip mixes two nets (R2)**
    - `tests/property/render-r2-drawn-strips.property.test.ts`. For all guides and all steps, group drawn holes by planner `Strip`; no strip holds two different non-null nets. Oracle: the netlist from `checkPlan` of the guide's plan. Never `benchView` as its own oracle. Uses planner arbitraries and `fcParams()`.
    - **Validates: Requirements 8.2, 13.1, 13.3**
  - [ ] 3.4 Write property test R3, highlight exists
    - **Property 3: Every highlight exists in the guide and the drawing (R3)**
    - `tests/property/render-r3-highlight-exists.property.test.ts`. For every `place-part` or `place-wire` step the highlighted ref or wire id is in `guide.placements` or `guide.wires` and in `benchView(...).parts` or `.wires`.
    - **Validates: Requirements 8.3, 13.1**
  - [ ] 3.5 Write property test R4, labels as printed
    - **Property 4: Drawn pin labels match the card or the profile (R4)**
    - `tests/property/render-r4-labels-as-printed.property.test.ts`. Every drawn pin label equals the card's `pins[].label` or the board profile's header label, character for character. Oracle reads the card and profile directly.
    - **Validates: Requirements 4.9, 13.1**
  - [ ] 3.6 Write example tests for the views
    - `src/render/bench-view.test.ts`, `step-view.test.ts`, `gate-view.test.ts`: highlight set and faded set; gate probes and expected text; `{body}` and null probes; fail branch order and suspect; "Unplug USB." prefix on every fix; same input gives deep-equal output (array order included).
    - _Requirements: 5.3, 5.4, 5.5, 5.6, 5.7, 5.8, 12.6_

- [ ] 4. Player reducer and URL state
  - Commit: `feat(render): player reducer and state codec [spec render-guide-print task 4]`
  - [ ] 4.1 Add `playerReducer`
    - New `src/render/player-reducer.ts`:
      - `export interface PlayerState { stepIndex: number; gateResults: ReadonlyMap<string, GateResult>; benchMode: "drawing" | "lab" }`
      - `export type PlayerEvent = { type: "next" } | { type: "back" } | { type: "gate-result"; gateId: string; result: GateResult } | { type: "goto"; stepIndex: number }`
      - `export const FRESH_STATE: PlayerState`
      - `export function playerReducer(guide: BuildGuide, state: PlayerState, event: PlayerEvent): PlayerState`
      - `export function canShowAlive(guide: BuildGuide, state: PlayerState): boolean`
    - Rules: never past an unpassed gate; `fail` stays on the gate; `goto` beyond an unpassed gate returns the state unchanged; no `plug-in`, powered or self-test screen until every `part-alone` and `unpowered` gate of that stage is `pass` or `skipped`; a `skipped` gate with `protects_against` makes `canShowAlive` false. No clock, no randomness.
    - _Requirements: 6.1, 6.2, 6.3, 6.5, 6.6, 6.7, 5.13_
  - [ ] 4.2 Add `encodeState` and `decodeState`
    - New `src/render/state-codec.ts`:
      - `export function encodeState(state: PlayerState): { fragmentPlan: string; query: string }`
      - `export function decodeState(fragment: string | null, query: string | null, guide: BuildGuide | null): PlayerState`
      - `export function encodePlan(plan: IGORPlan): string` and `export function decodePlan(fragment: string): IGORPlan | null` (base64url of `serializeDocument`; validates with the plan schema through `src/parts`).
    - Query form `?step=7&g=<gateId>:<p|f|s>,…&m=<drawing|lab>`. Any empty, corrupt, truncated, foreign or oversized value gives `FRESH_STATE` and never throws. A step beyond the first unpassed gate is clamped to that gate. No `localStorage`, cookie or server store.
    - _Requirements: 7.1, 7.2, 7.3, 7.5, 7.6, 7.7, 7.8_
  - [ ] 4.3 Write property test R1, reachability
    - **Property 1: Full traversal visits every step exactly once (R1)**
    - `tests/property/render-r1-reachability.property.test.ts`. From `FRESH_STATE`, send `next` and, at each gate, `gate-result` pass. The visited `stepIndex` trace equals `guide.stages.flatMap(s => s.steps)` order, each once.
    - **Validates: Requirements 6.4, 13.1**
  - [ ] 4.4 Write property test R5, gate order on screen
    - **Property 5: No powered or self-test screen before its stage's checks pass (R5)**
    - `tests/property/render-r5-gate-order.property.test.ts`. Random event sequences including `goto` past a gate and `next` without a result. No returned state sits on a `plug-in` step, a `powered` gate or a `self-test` gate while a `part-alone` or `unpowered` gate of that stage lacks `pass` or `skipped`. Oracle: stage and phase structure of the guide.
    - **Validates: Requirements 6.5, 13.1**
  - [ ] 4.5 Write property test R6, URL round trip
    - **Property 6: State codec round-trips valid state and fails safe on garbage (R6)**
    - `tests/property/render-r6-url-round-trip.property.test.ts`. `decodeState(encodeState(s))` equals `s` (up to the clamp of 7.8). Arbitrary strings, truncations and oversized values give `FRESH_STATE` and never throw.
    - **Validates: Requirements 7.4, 7.5, 13.1**
  - [ ] 4.6 Write example tests for the reducer and codec
    - `src/render/player-reducer.test.ts`, `src/render/state-codec.test.ts`: fail keeps the gate and keeps its fault list; Skip on a protecting gate blocks alive; same events give the same state; unknown gate id in the query gives `FRESH_STATE`; plan fragment that fails the schema gives null.
    - _Requirements: 5.13, 6.2, 6.6, 6.7, 7.5, 7.6, 7.8_

- [ ] 5. Wiring pack
  - Commit: `feat(render): print pack view and page [spec render-guide-print task 5]`
  - [ ] 5.1 Add `packView`
    - New `src/render/pack-view.ts`: `export function packView(guide: BuildGuide, library: Library, profile: IGORBoardProfile): PackView`.
    - `stagePages` (title "STEP n/N — part + part", `bench` from `benchView` at the stage's last step, numbered steps, the three panels **Wires in this step**, **Before you power**, **Check it works**), `wireList` (id, pin labels as printed, colour, length class), `testSheet` (gate title, probes, pass range, `readingNeeded`), `trustBanners`. Every highlight has a number and a dash pattern so it reads in black and white.
    - _Requirements: 10.2, 10.3, 10.4, 10.5, 10.6, 10.8, 10.9, 10.10_
  - [ ] 5.2 Write property test R8, pack completeness
    - **Property 8: Pack view counts match the guide (R8)**
    - `tests/property/render-r8-pack-completeness.property.test.ts`. One stage page per `guide.stages`, one wire-list row per `guide.wires`, one test-sheet row per `guide.gates`.
    - **Validates: Requirements 10.7, 13.1**
  - [ ] 5.3 Add the print page
    - New `app/pack/[id]/page.tsx`, `app/pack/[id]/pack-client.tsx`, `app/pack/[id]/pack.css`. `[id]` is a Starter_Plan id or `local`. Print CSS only (`@media print`, `@page`). No PDF library. Tick boxes in the wire list, empty reading column on the test sheet, no interactive control in print output. Not found and no-plan sentences as in 3.6 and 3.7. No `fetch`. The page calls `checkPlan`, `acceptFixes`, `planBuild` through `src/render/front-door.ts` (task 6.1); until 6.1 lands it uses the `tests/fixtures/render` guide in its test only.
    - _Requirements: 3.2, 3.6, 3.7, 10.1, 10.11, 12.4_
  - [ ] 5.4 Write example tests for the pack
    - `src/render/pack-view.test.ts` (titles, row contents, "reading needed", imported banner) and `tests/component/pack-page.test.tsx` (`@page` and `@media print` present in the stylesheet, no `<button>` inside the printable region, three panels per step page).
    - _Requirements: 10.1, 10.3, 10.4, 10.8, 10.9, 10.11_

- [ ] 6. Front door and routes
  - Commit: `feat(app): front door, build and pack routes [spec render-guide-print task 6]`
  - [ ] 6.1 Add the paste-to-guide pipeline
    - New `src/render/front-door.ts`:
      - `export type PasteResult = { kind: "unreadable"; sentence: string } | { kind: "blocked-variant"; sentence: string; chooser: VariantChoice } | { kind: "blocked"; sentence: string; code: string; problems: ProblemView[] } | { kind: "plan-failed"; sentence: string; code: string; problems: ProblemView[] } | { kind: "ok"; guide: BuildGuide; plan: IGORPlan; fixesLine: string | null; changes: ChangeView[] }`
      - `export function buildFromText(text: string, library: Library, variant?: VariantPick): PasteResult` and `export function buildFromPlan(plan: IGORPlan, library: Library): PasteResult`
    - Order: `readPastedPlan` (exists: `check-view.ts`) → `checkPlan` → `acceptFixes` → `planBuild`. N of "IGOR fixed N things that would have damaged your board" counts accepted fixes whose problem severity is `blocker`; N = 0 gives `fixesLine: null`. Every fix and every other finding go in `changes`. Reuses `buildCheckView`, `problemText`, `variant-choice.ts` (exist: reuse). No `fetch`, no AI call.
    - Unit test `src/render/front-door.test.ts`: unreadable text; `weather-station` before a variant choice gives `blocked-variant`; a plan with a persistent blocker and no variant gives `blocked` with the first code; a `planBuild` failure gives `plan-failed`; `ultrasonic-no-divider` gives `fixesLine` with N ≥ 1.
    - _Requirements: 2.4, 2.5, 2.6, 2.7, 2.8, 2.9, 2.10, 2.11, 2.12, 2.13, 2.14, 12.4_
  - [ ] 6.2 Add the starter list and thumbnails
    - New `src/render/starters.ts`: `export const STARTER_IDS: readonly ["blink-button","plant-alarm","ultrasonic-distance","weather-station","servo-pot","loadcell-scale","dual-mpu6050"]`; `export function starterGuide(id: StarterId, library: Library): BuildGuide` (default variant for `weather-station`); `export function thumbnailBench(guide: BuildGuide, library: Library, profile: IGORBoardProfile): BenchView` (the same `benchView` as the last step, so the tile and the final screen match).
    - `servo-pot-vin` and `ultrasonic-no-divider` are not tiles (D2).
    - _Requirements: 2.1, 2.3, 9.4_
  - [ ] 6.3 Rebuild the front door page
    - Exists: `app/page.tsx`, `app/start/home-client.tsx`, `app/start/prompt-source.ts`. Verify, then change `home-client.tsx`: large paste box, **Copy the IGOR prompt** button (text imported at build time from `docs/igor-prompt.md` through `prompt-source.ts`; verify it makes no network call), seven starter tiles each with a thumbnail from `thumbnailBench`.
    - On a paste, call `buildFromText`. `ok`: fixes line, then the drawing in the first viewport, with the Changes fold "What IGOR changed". `blocked-variant`: one sentence and the existing variant chooser, never the finding list. `blocked` and `plan-failed`: one sentence naming the code with the list in a fold. `unreadable`: the short reading, no throw.
    - Starter tiles link to `/build/<id>`. A paste opens `/build/local#plan=…` through `encodePlan`.
    - _Requirements: 2.1, 2.2, 2.3, 2.5, 2.8, 2.9, 2.10, 2.11, 2.12, 5.1_
  - [ ] 6.4 Add the build route shell and redirects
    - New `app/build/[id]/page.tsx` (server shell: validates `[id]` against `STARTER_IDS` and `local`, not-found sentence with a link to the front door, no-plan sentence for `local` with no readable fragment). Renders `build-client.tsx` (task 7.1).
    - Replace `app/build/preview/page.tsx` with redirects: `/build/preview` → `/build/blink-button`; `/build/preview?demo=judge` → `/lab?build=blink-button&demo=judge`. Remove the other `app/build/preview/*` files that read `src/render/guide.ts` (the fixture and its tests stay).
    - In `app/check/check-client.tsx`, **Build it** opens `/build/local#plan=…`. `/check` stays as the detail view.
    - _Requirements: 3.1, 3.3, 3.4, 3.5, 3.6, 3.7, 3.9, 1.1_
  - [ ] 6.5 Write component and route tests
    - `tests/component/front-door.test.tsx`: paste path, fixes line, blocked-plan sentence with chooser, `planBuild` failure sentence, tile thumbnails, prompt button copies text from `docs/igor-prompt.md`.
    - `tests/component/routes.test.tsx`: both redirects, unknown id sentence, `local` with no plan sentence, **Build it** target.
    - Extend `tests/component/check-client.test.tsx` only where Build it changed.
    - _Requirements: 2.2, 2.5, 2.9, 2.10, 3.3, 3.4, 3.5, 3.6, 3.7, 13.5_

- [ ] 7. Step screens, properties that need the app, and end-to-end
  - Commit: `feat(app): step player screens and checks [spec render-guide-print task 7]`
  - [ ] 7.1 Build the step player UI
    - New `app/build/[id]/build-client.tsx`. Update `src/render/breadboard/breadboard-view.tsx` (exists) to render a `BenchView` with the family components from task 2.2; remove its direct use of `guide.ts` types.
    - Layout at 360 px: drawing fills the first viewport, one sentence directly under it, Next and Back directly under that. Everything else (what IGOR changed, unverified facts, fault list detail, `why`) in folds. Gate screen: probe markers, meter icon in the gate's mode, expected reading, a reading entry (a value outside the expected interval is recorded as `fail` through the view model, never compared in the component), Skip with the warning that a protecting gate blocks "It's alive!". Fail shows the fault list, suspect marked on the drawing, each fix starting "Unplug USB.". `confirm-labels` for an imported card is a screen of its own. Last screen "It's alive!" only when `canShowAlive`. **Print wiring pack** link to `/pack/[id]` on every screen. State in the URL through `encodeState` and `decodeState` (`history.replaceState`, no `localStorage`).
    - No electrical literal, no rule call and no `fetch` in the page or component.
    - _Requirements: 3.8, 5.1, 5.2, 5.3, 5.4, 5.7, 5.8, 5.9, 5.10, 5.12, 5.13, 5.14, 7.1, 7.2, 7.7, 12.4_
  - [ ] 7.2 Write the P12 property test
    - **Property 9: An imported card never loses screens (P12)**
    - Extend `tests/property/p12-imported-gates.property.test.ts` (exists, owned jointly with specs 2 and 3; add a render clause, do not add a second file). Oracle: the same plan with that one card forced to `verified`. The imported build shows the banner in `benchView` and `packView`, shows `confirm-labels` for the ref before the first `place-wire` step that touches it, and has at least as many gate screens for that ref.
    - **Validates: Requirements 4.10, 5.9, 10.9, 11.1, 11.2, 11.3, 13.1**
  - [ ] 7.3 Write the plant-alarm run-through test
    - `tests/component/plant-alarm-run.test.tsx`: `/build/plant-alarm` from step 1 to "It's alive!" by entering passing readings, reading each expected value from the gate view.
    - _Requirements: 13.7_
  - [ ] 7.4 Write the 360 px `ultrasonic-no-divider` test
    - `tests/component/front-door-360.test.tsx`: viewport 360 px, paste `data/plans/examples/ultrasonic-no-divider.igor.json`; one fixes line, the drawing first, and the 2.2 kΩ and 3.3 kΩ divider in its own step.
    - _Requirements: 2.5, 5.1, 13.8_
  - [ ] 7.5 Write the R7 example test
    - **Property 7: Every Starter_Plan draws with a real family (R7)**
    - `src/render/starters.test.ts`: fixed example test over the seven Starter_Plans (finite set, not fast-check). After `acceptFixes` and the default variant for `weather-station`, `planBuild` returns a guide and no placement whose card has `physical.body_mm` gets `labelled-box`.
    - **Validates: Requirements 9.1, 9.2, 13.2**
  - [ ] 7.6 Write the retired-shape test
    - `tests/component/no-handmade-guide.test.ts`: no file under `app/` imports `src/render/guide.ts` or `src/render/fixtures/*`; `guide.ts`, the fixture and their tests still exist and pass.
    - _Requirements: 1.1, 1.5, 1.6_
  - [ ] 7.7 Keep the end-to-end tests green
    - Exists: `tests/e2e/judge-path.spec.ts`, `tests/component/judge-path.test.tsx`. Verify they pass with network calls to the AI routes blocked after the route changes. Add `tests/e2e/print-pack.spec.ts`: `/pack/plant-alarm` in print media shows stage pages, the wire list and the test sheet. Add `tests/e2e/paste-build.spec.ts`: the paste happy path with no AI call.
    - _Requirements: 10.2, 10.5, 10.6, 13.6_

- [ ] 8. Kiro log entries
  - Commit: `docs(render): kiro log entries for spec render-guide-print [spec render-guide-print task 8]`
  - [ ] 8.1 Append one entry per task group to `docs/kiro-log.md`
    - Use `fs_append`. One entry for each of groups 1 to 7 with: date, spec and task numbers, Kiro features used, anything surprising, each property-test counterexample with its shrunk input and fix, and the commit hashes. Write only what happened.
    - Also record: the Analyze Requirements questions and answers (the four rows of the Analysis record in `requirements.md`), the planner gaps G1 to G9 as met or still open, Decision D1 awaiting Arun, and D2.
    - Record a hand check or a real-board result only if Arun reported it, with his name and the date.
    - _Requirements: 13.4_
  - [ ] 8.2 Run the full checkpoint gate
    - Run `npm ci`, `npm run validate:data`, `npm run typecheck`, `npm run lint`, `npm test`, `npm run test:property`, `npm run build`, `npm run test:e2e`. Fix every failure in the task that owns it. Do not weaken a property. Ensure all tests pass, ask the user if questions arise.
    - _Requirements: 13.1, 13.6, 13.9_

## Notes

- Test sub-tasks are not marked optional. The brief and `workflow` require tests in the same task and a task is not done until its tests pass.
- Property tests use the planner's own arbitraries and `fcParams()`. Files follow `tests/property/render-r<N>-<slug>.property.test.ts`, as in `design.md`. P12 extends the existing `p12-imported-gates.property.test.ts`.
- No whole-SVG snapshot anywhere. Test geometry facts and view-model fields.
- "exists: verify and document" tasks (1.1, the reuse lines in 2.2, 6.3, 7.7) change code only where the task says so.
- No new npm dependency. No `fetch` in `src/render`, `app/build` or `app/pack`. No electrical logic in components or pages.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1"] },
    { "id": 1, "tasks": ["1.2"] },
    { "id": 2, "tasks": ["1.3", "1.4"] },
    { "id": 3, "tasks": ["2.1"] },
    { "id": 4, "tasks": ["2.2"] },
    { "id": 5, "tasks": ["3.1"] },
    { "id": 6, "tasks": ["3.2"] },
    { "id": 7, "tasks": ["3.3", "3.4", "3.5", "3.6"] },
    { "id": 8, "tasks": ["4.1"] },
    { "id": 9, "tasks": ["4.2"] },
    { "id": 10, "tasks": ["4.3", "4.4", "4.5", "4.6"] },
    { "id": 11, "tasks": ["5.1"] },
    { "id": 12, "tasks": ["5.2", "5.3"] },
    { "id": 13, "tasks": ["5.4"] },
    { "id": 14, "tasks": ["6.1", "6.2"] },
    { "id": 15, "tasks": ["6.3", "6.4"] },
    { "id": 16, "tasks": ["6.5"] },
    { "id": 17, "tasks": ["7.1"] },
    { "id": 18, "tasks": ["7.2", "7.3", "7.4", "7.5", "7.6", "7.7"] },
    { "id": 19, "tasks": ["8.1"] },
    { "id": 20, "tasks": ["8.2"] }
  ]
}
```
