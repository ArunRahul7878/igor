# Implementation Plan: planner

## Overview

Implementation language is TypeScript, as in the design. The plan builds `src/planner` in dependency order: the schema and additive card/board data first (nothing else can be tested without it), then the additive `src/rules` exports, then the pipeline stages in the order they run (pins → footprint/layout → wires → stages/order-before → gates/reading → faults/coverage → replay/assemble/words → `planBuild`), then fixtures and the print command. Each group ends with its own commit, so the repository stays green after every group.

Rules that apply to every task:

- Shell commands are limited to `npm`, `npx`, `node` and `git`, plus read-only PowerShell reads. Create, edit and delete files with the file tools, never `Remove-Item`.
- `src/planner` is pure: no file access, no Node-only API, no network, no clock, no randomness, no AI call. It imports only from `src/parts/index.ts`, `src/rules/index.ts`, and from inside `src/planner`.
- Every electrical limit, pin fact, footprint fact and breadboard fact comes from a part card, the board profile, or the `CheckResult` returned by `checkPlan`. Never write `if (card.id === ...)`, `if (ref === "...")` or compare any id with a string literal inside `src/planner`.
- Never set `trust.verified` to true, never write `verified_by`, never tick a hand check (`done: true`) or write a `result`. A footprint or breadboard-grid fact added to `data/` this spec is always `"origin": "ai-draft"`, paired with a new, open (`"done": false`) hand check.
- Changes to `part-card.schema.json`, `board-profile.schema.json` and `common.schema.json` are additive only: new optional properties and new `$defs`, nothing renamed, removed, or newly required.
- Changes to `src/rules/index.ts` only add exports; run `npx vitest run src/rules/index.test.ts` after every such change to confirm nothing existing broke.
- Property tests use fast-check through `tests/property/helpers/fc-config.ts` (500-run floor, seed from an env var) and the real library through `tests/property/helpers/real-library.ts`. Reuse `arbRulePlan` from `tests/property/arbitraries/rule-plan.ts` to generate valid plans; do not write a second plan generator. No test timeout above 60 000 ms. Tag each property test file with `// Feature: planner, Property N: <title>` and `// **Validates: Requirements ...**`.
- While developing, run one test file (`npx vitest run <file>`), not the whole suite. Run the full gate (`npm run validate:data`, `npm run typecheck`, `npm run lint`, `npm test`) once per group, just before its commit; whole `npm test` must stay under 300 s.
- The last sub-task of each group is: run the full gate; when it passes, commit `type(planner): what changed [spec planner task N]`; `git pull --rebase origin main`; `git push origin main`.
- A shrunk property counterexample goes to `tests/fixtures/counterexamples/` as a named example test, and is written up in `docs/kiro-log.md` (property, minimal input, what was wrong, the fix). Never weaken a property to make it pass.

## Tasks

- [x] 1. Schema, generated types, and additive `src/rules`/`src/parts` exports
  - [x] 1.1 Write `data/schemas/build-guide.schema.json`
    - JSON Schema 2020-12, `$id` `https://nozzleandvernier.com/igor/schemas/build-guide.schema.json`, `additionalProperties: false` on every object, `$ref`s into `common.schema.json` for `failureHint` and `expectation`.
    - Top level: `schema_version` (`const: "1.0"`), `plan_title` (string), `revision` (string or null), `board` (`$ref` to `common.schema.json#/$defs/id`), `breadboards` (array of `{ id: "A"|"B", columns: integer, rails: array of { name: string, holes: integer } }`), `placements` (array), `wires` (array), `stages` (array), `gates` (array), `omitted_gates` (array of `{ id: string, reason: const "NEEDS_SOLVER" }`), `unverified_facts` (array of `{ source_id: id, hand_check_ids: array of id }`), `notes` (array of string). All required except `revision` (nullable, required) and `notes` (optional, default empty when absent is allowed only if not required — make it required, default `[]` at construction time).
    - Define `$defs/hole` as a `oneOf` of the main-row shape (`breadboard` enum `["A","B"]`, `column` integer, `half` enum `["t","b"]`, `row` enum of `["a","b","c","d","e","f","g","h","i","j"]`) and the rail shape (`breadboard`, `rail` string, `index` integer).
    - Define `$defs/placement` (`ref` string-or-null, `breadboard` enum, `rotation` enum `[0,180]`, `holes` array of `{ pin_id: string, hole: $ref hole }`).
    - Define `$defs/wire` (`id` string, `from`/`to` `$ref hole`, `colour` string, `length_class` enum `["short","medium","long"]`, `connection_index` integer-or-null, `stage_id` string).
    - Define `$defs/step` as a `oneOf` over the seven `kind` values exactly as listed in the design's Data Models section (`unplug`, `confirm-labels`, `place-part`, `place-wire`, `gate`, `plug-in`, `stage-done`), each `additionalProperties: false` and tagged by a `const` on `kind`.
    - Define `$defs/stage` (`id`, `kind` enum `["power","module","sub"]`, `title`, `parent` string-or-null, `steps` array of `$ref step`).
    - Define `$defs/faultEntry` (`rank` integer, `id` string, `sentence` string, `fix` string).
    - Define `$defs/gate` (`id`, `ref` string-or-null, `phase` enum `["part-alone","unpowered","powered","self-test"]`, `kind` enum `["continuity","isolation","resistance","diode","rail-voltage","bound","self-test","label-confirm"]`, `title`, `red`/`black` `$ref hole` (or `{ body: string }` for `body:` probes — add a second `oneOf` branch), `expect` `$ref common.schema.json#/$defs/expectation` or null, `user_action` string-or-null, `why` string, `requires_reading` boolean, `protects_against` array-of-string-or-null, `if_fail` array of `$ref common.schema.json#/$defs/failureHint`, `fault_signature` array of `$ref faultEntry`, `self_test` object-or-null with `command`, `params`, `pass`, `via_host`).
    - _Requirements: 15.1, 15.2_

  - [x] 1.2 Add `build-guide` to the canonical serializer and schema validator plumbing
    - In `src/parts/canonical/key-order.ts`: add `"build-guide"` to `DocKind`, add every nested shape used by the schema (`build-guide/placement`, `build-guide/wire`, `build-guide/stage`, `build-guide/step`, `build-guide/gate`, `build-guide/faultEntry`) to `SHAPE_DEFS`, and add the root shape to `ROOT_SHAPES` in schema key order.
    - Add a sub-task: run `npm run generate:types` and confirm `src/parts/generated/build-guide.ts` is written; add its exports (the root type and every nested type the Planner needs) to `src/parts/index.ts` under a new `// Build guide` comment block, alongside the other generated-type exports — additive only, nothing existing removed or reordered.
    - Write one unit test `src/parts/canonical/build-guide-shape.test.ts`: serialize a small hand-built, schema-valid `BuildGuide`-shaped object with `serializeDocument(doc, "build-guide")`, assert `ok: true`, and assert the key order of the top level and of one nested `gate` object matches the schema's `properties` order (same technique as `canonical-form.property.test.ts`'s `schemaRootKeys`).
    - _Requirements: 15.1, 15.2, 15.3_

  - [x] 1.3 Add the additive `footprint` and `grid` fields to the part-card and board-profile schemas
    - In `data/schemas/part-card.schema.json`: add optional `physical.footprint` (oneOf null / object with `origin` enum `["ai-draft","measured"]`, `anchor_pin` string, `pins` array of `{ pin_id: string, d_column: integer, d_half: enum ["t","b","same"] }`), and the matching optional `footprint` override inside `$defs/variant`.
    - In `data/schemas/board-profile.schema.json`: add optional `physical.breadboard.grid` (oneOf null / object with `origin` enum `["ai-draft","measured"]`, `columns_per_breadboard` integer, `header_first_column` integer, `rail_rows` array of enum `["+","-"]`).
    - Re-run `npm run generate:types` so the generated types pick up both new optional fields.
    - _Requirements: 3.1, 3.3, 3.4, 3.5, 15.4_

  - [x] 1.4 Add `ai-draft` footprint/grid data and hand checks to the ten starter cards and the board profile
    - For each of the ten cards in `data/parts/*.json`: add `physical.footprint` with `origin: "ai-draft"`, an `anchor_pin` (the first pin in `pins[]`), and one `{ pin_id, d_column, d_half }` entry per remaining pin, read off the part's `pitch_mm` and printed pin order (one column per pin step for `legs`/`male-header`/`female-socket` parts on `pitch_mm` 2.54; for `wire-leads` parts with `mount: "flying-leads"` or `"off-board"`, add `footprint: null` instead — task 4 allocates their holes as `lead-terminal` placements, not from a Footprint). Add one new `hand_checks[]` entry per card: `{ "id": "footprint-holes", "what": "Which breadboard hole each pin lands in relative to the first pin.", "how": "Push the part into a breadboard and read off the column offset of each pin from the first pin, and whether it sits in the same half-row or across the centre gap.", "expect": "Matches physical.footprint.pins.", "affects": ["physical.footprint"], "safety": false, "done": false, "result": null }`.
    - In `data/boards/esp32-devkit-v1-30pin.json`: add `physical.breadboard.grid` with `origin: "ai-draft"`, `columns_per_breadboard: 63`, `header_first_column: 1`, `rail_rows: ["+","-"]`, and one new `hand_checks[]` entry `{ "id": "breadboard-grid", "what": "Breadboard column count and rail row order.", "how": "Count the columns of a standard 830-point breadboard and note which rail row is printed + and which is -.", "expect": "63 columns; see board note for rail order.", "affects": ["physical.breadboard.grid"], "safety": false, "done": false, "result": null }`.
    - Run `npm run validate:data` and fix any schema or integrity issue before moving on.
    - _Requirements: 3.1, 3.3, 3.4, 3.6, 3.7_

  - [x] 1.5 Add the additive `src/rules/index.ts` exports
    - Add, without changing any existing export: `resolvePlan` (from `./resolve`) with types `ResolvedPlan`, `ResolvedPart`, `ResolvedConnection`, `ResolvedEndpoint`, `NodeKey`; `buildNetlist`, `netOf` (from `./netlist`); `chooseBoardPin` with type `ChooserInput` (from `./fixes/chooser`); `pinLegalityFor` (from `./rules/pins`); `Nets`, `evaluateGate`, `probeNode`, `labelNode`, `readingMatches`, `readingDisjoint`, `readProbes` with types `Circuit`, `CircuitResistor`, `CircuitDiode`, `Edge`, `Reading` (from `./gates/evaluate`); `buildCircuit`, `buildFaults`, `gateClaims` with type `FaultCase` (from `./gates/coverage`); `roundOutward`, `REPORT_DECIMALS` (from `./interval`).
    - Write `src/rules/planner-exports.test.ts`: import every one of the names above and call each function once against the real library (`tests/property/helpers/real-library.ts`) or a tiny in-memory fixture, asserting it returns without throwing and gives a plausible shape (e.g. `buildNetlist` returns `{ nets: [...] }`). This guards against a signature typo in the additive exports.
    - Run `npx vitest run src/rules/index.test.ts` and confirm it still passes unchanged.
    - _Requirements: 15.5, 15.6, 15.8_

  - [x] 1.6 Checkpoint — gate, commit, push
    - Run `npm run validate:data`, `npm run typecheck`, `npm run lint`, `npm test`. Fix anything failing. Commit `feat(planner): add build-guide schema, generated types, and additive data and rules exports [spec planner task 1]`. `git pull --rebase origin main`. `git push origin main`.
    - _Requirements: 15.1 to 15.8_

- [x] 2. Planner entry point, pin assignment, footprint reading
  - [x] 2.1 Create `src/planner/types.ts` and the `PlannerResult` shape
    - Define `PlannerProblem` (`Problem` from `src/rules` with `rule` narrowed to the template literal `` `planner:${string}` ``), `PlannerResult` (`{ ok: true; guide: BuildGuide } | { ok: false; problems: PlannerProblem[]; codes: string[] }`), and the internal-only `Module`, `StageResult<T>` types from the design's Data Models section. `BuildGuide` and its nested types are imported from `src/parts` (task 1.2), not redeclared.
    - _Requirements: 1.1_

  - [x] 2.2 Implement `src/planner/pins/assign.ts`
    - `export interface Assignment { endpoint: string; label: string; }` and `export function assignPins(resolved: ResolvedPlan, netlist: Netlist): { assignments: Assignment[] } | { blocker: PlannerProblem }`.
    - For every resolved connection endpoint of kind `"board"` or `"rail"`, record an `Assignment` from the endpoint text to the already-resolved `label` (Requirement 2.1 for GPIO; 2.2/2.3 tie-break for a rail with headers on both sides — same Breadboard as the part wins, left header when the part is on neither; this tie-break needs the part's eventual Breadboard, which is not yet known at this stage, so defer the final rail-header choice: record both candidate labels and resolve the tie in `layout/place.ts` once placement is known; store the unresolved choice as `label: string[]` internally, narrowed to one `label: string` by the time `assemble.ts` runs).
    - For every GPIO `Assignment`, call `pinLegalityFor(resolved, netlist, endpoint)` on the assigned board pin (Requirement 2.4); on failure, call `chooseBoardPin` with the same board, free/legal predicates used by `src/rules/rules/pins.ts`, and return `{ blocker }` with code `PIN_ASSIGNMENT_ILLEGAL`, naming the endpoint, the pin, and the chooser's proposal (or `null`).
    - _Requirements: 2.1, 2.2, 2.3, 2.4, 2.5, 2.6, 2.7_

  - [x] 2.3 Implement `src/planner/footprint/read.ts`
    - `export function footprintOf(card: IGORPartCard, variantId: string | null): Footprint | null` reading `variant.footprint ?? card.physical.footprint`, returning `null` when absent.
    - `export function collectUnverifiedFacts(card: IGORPartCard, footprint: Footprint | null, boardGrid: { origin: "ai-draft" | "measured" } | null): UnverifiedFact[]` collecting the card id (or board id) and the `hand_checks[].id` entries whose `affects` includes `"physical.footprint"` (or `"physical.breadboard.grid"` for the board) into the shape the schema's `unverified_facts` expects.
    - For a part with `physical.mount` `"breadboard"` and `footprintOf(...) === null`, the caller (`entry.ts`, wired in task 7) must raise `FOOTPRINT_UNKNOWN` — implement that check here as `export function requireFootprint(part, card, variantId): { footprint: Footprint } | { blocker: PlannerProblem }` so the blocker-naming logic lives next to the lookup.
    - _Requirements: 3.1, 3.2, 3.6, 3.7_

  - [x] 2.4 Write unit tests for pin assignment and footprint reading
    - `src/planner/pins/assign.test.ts`: using `plant-alarm.igor.json` and the real library, assert every connection's board/rail endpoint gets an `Assignment` with the correct label; assert the rail tie-break by constructing a small synthetic resolved plan with a part reachable from both headers.
    - `src/planner/footprint/read.test.ts`: a card with `footprint: null` and `mount: "breadboard"` gives `FOOTPRINT_UNKNOWN` from `requireFootprint`; a card with an `ai-draft` footprint has its hand-check ids collected by `collectUnverifiedFacts`; a `flying-leads` part is not required to have a footprint.
    - _Requirements: 2.1 to 2.7, 3.1, 3.2, 3.6, 3.7_

  - [x] 2.5 Write property test P8 (pin assignment legality, re-asserted on the final guide)
    - File `tests/property/p08-pin-assignment-legality.property.test.ts`. Generate plans with `arbRulePlan(library)`, run `planBuild`, and for every GPIO `Assignment` in a returned guide independently re-check against the board profile's own `pins[]` entries (`class`, `roles`, `input_only`, `adc`, `strapping`) that it is never TX0/RX0/EN/`flash_gpio`, never input-only used as output, never ADC2-for-analog with `wifi: true`, never a strapping pin given to a part that can drive/pull it — written as independent boolean checks against raw board-profile data, not by calling `pinLegalityFor`.
    - **Property 8: Pin assignment is always legal (re-asserted on the final guide)**
    - **Validates: Requirements 2.4, 2.5, 2.7**

  - [x] 2.6 Checkpoint — gate, commit, push
    - Run the full gate. Commit `feat(planner): add pin assignment, footprint reading, and property 8 [spec planner task 2]`. `git pull --rebase origin main`. `git push origin main`.
    - _Requirements: 2.1 to 2.7, 3.1, 3.2, 3.6, 3.7_

- [ ] 3. Breadboard model and layout
  - [ ] 3.1 Implement `src/planner/layout/breadboard-model.ts`
    - `export interface BreadboardGrid { columns: number; headerFirstColumn: number; railRows: readonly ("+" | "-")[]; }`, `export function gridOf(board: IGORBoardProfile): BreadboardGrid` (throws a named error when `physical.breadboard.grid` is `null`, caught by the caller as `BOARD_GRID_UNKNOWN`), `export function stripOf(hole: Hole): string`, `export function neighbourColumns(hole: Hole): Hole[]`, `export function acrossGap(hole: Hole): Hole | null`.
    - _Requirements: 3.4, 3.5_

  - [ ] 3.2 Implement `src/planner/layout/place.ts`
    - `export function placeAll(resolved: ResolvedPlan, grid: BreadboardGrid, footprints: ReadonlyMap<string, Footprint>, moduleOrder: readonly Module[]): { placements: Placement[] } | { blocker: PlannerProblem }`.
    - Place the left header's pins in reading order at columns `1..N` of Breadboard A, row `e`, half `t`; the right header's pins the same way on Breadboard B (Requirement 4.1).
    - Place every other part in Module order (from task 4's `groupModules`, passed in as `moduleOrder`) at the lowest free column outside the header block, on the Breadboard holding the most Header_Pins the part connects to (Breadboard A breaking a tie), translating the part's `Footprint` from its anchor hole (Requirement 4.2).
    - On a Hole collision or a pin landing outside the Breadboard, move to the next free column on the same Breadboard, then the other Breadboard (Requirement 4.3); when no column fits anywhere, return `{ blocker }` with `LAYOUT_DOES_NOT_FIT` naming the part (Requirement 4.4).
    - For a `flying-leads`/`off-board` part, allocate one free Hole per lead as a `lead-terminal` Placement with no footprint translation (Requirement 3.3).
    - _Requirements: 3.3, 4.1, 4.2, 4.3, 4.4_

  - [ ] 3.3 Implement `src/planner/layout/wires.ts`
    - `export function buildWires(resolved: ResolvedPlan, placements: readonly Placement[], grid: BreadboardGrid): { wires: Wire[] } | { blocker: PlannerProblem }`.
    - For each plan connection, find a free Hole in each endpoint's Strip (main-row holes before rail holes, ascending row letter) and record one `Wire`; for a rail endpoint, add one `Feeder_Wire` per Breadboard that uses that rail (Requirement 4.5, 4.6). When a Strip has no free Hole, return `{ blocker }` with `LAYOUT_NO_FREE_HOLE` naming the Strip (Requirement 4.7).
    - Implement the colour table and length-class rule exactly as the design's "Wire colours and length classes" section states (fixed table by net role; palette by first use; `long` for any cross-breadboard wire, else a column-distance threshold table) (Requirement 5.2, 5.3). Carry the originating connection index or `null` for a Feeder_Wire (Requirement 5.4), and print pin labels exactly as the card prints them (Requirement 5.5, used later in `words.ts`).
    - _Requirements: 4.5, 4.6, 4.7, 5.1, 5.2, 5.3, 5.4, 5.5_

  - [ ] 3.4 Write unit tests for layout and wires
    - `src/planner/layout/place.test.ts`: header placement for `plant-alarm.igor.json` on both Breadboards; a synthetic many-part plan forcing a collision fallback to the next column; a synthetic plan with more parts than columns forcing `LAYOUT_DOES_NOT_FIT`.
    - `src/planner/layout/wires.test.ts`: colour assignment for a plan with a 5 V rail, a 3V3 rail, ground, I2C SDA/SCL and one other signal (use `weather-station.igor.json` with DS1's variant set, from task 1's data); length class for a same-Breadboard short wire versus a cross-Breadboard wire; `LAYOUT_NO_FREE_HOLE` forced by a tiny synthetic grid.
    - _Requirements: 4.1 to 4.7, 5.1 to 5.5_

  - [ ] 3.5 Write property test P1 (no Strip holds two nets)
    - File `tests/property/p01-strip-single-net.property.test.ts`. Generate plans with `arbRulePlan(library)`, run `planBuild`, and for every returned guide build a naive `(hole -> strip key) -> net` grouping directly from `guide.placements`/`guide.wires` (not from `src/planner`'s internal layout code), then check each Strip's pins/wire-ends map to exactly one net of `checkPlan(plan, context).netlist`.
    - **Property 1: No Strip holds two nets**
    - **Validates: Requirements 4.8**

  - [ ] 3.6 Checkpoint — gate, commit, push
    - Run the full gate. Commit `feat(planner): add breadboard layout, wires, and property 1 [spec planner task 3]`. `git pull --rebase origin main`. `git push origin main`.
    - _Requirements: 3.3, 3.4, 3.5, 4.1 to 4.8, 5.1 to 5.5_

- [ ] 4. Modules, stage ordering, and `order_before`
  - [ ] 4.1 Implement `src/planner/stages/group.ts`
    - `export interface Module { leadRef: string; refs: string[]; }`, `export function groupModules(resolved: ResolvedPlan): Module[]`.
    - Union-find over `resolved.parts` keyed on "touches only this non-passive part, a rail, or a board pin" (a passive touching several non-passives joins the lowest-ref Module), implemented locally (not shared with `src/rules`'s `UnionFind`, which unions netlist nodes, not parts).
    - Order Modules so a host's Module (via the plan's `hosts` relationships, re-derived locally from `resolved.parts`/`resolved.connections` exactly as `findHosts` in `src/rules/gates/generate.ts` derives it from public data) comes before its guest's, then ascending by lead ref in code-unit order (Requirement 6.3).
    - _Requirements: 6.2, 6.3_

  - [ ] 4.2 Implement `src/planner/stages/steps.ts`
    - `export function buildSteps(stage: { id: string; refs: readonly string[] }, wires: readonly Wire[], gateSlots: { partAlone: Gate[]; unpowered: Gate[]; powered: Gate[]; selfTest: Gate[] }): Step[]`.
    - Emit, in order: one `unplug` step whose text begins "Unplug USB" (Requirement 6.6); one `confirm-labels` step plus part-alone Gates per part that has them; one `place-part` step per part of the Module; one `place-wire` step per Wire of the Module; the unpowered Gates; one `plug-in` step whose text states every unpowered Gate of the Stage must have a recorded reading first (Requirement 6.7); the powered Gates; the self-test Gates; one `stage-done` step. Emit `plug-in` and `stage-done` even when a Stage has neither a powered nor a self-test Gate (Requirement 6.8).
    - `S0` (the power Stage) holds only Feeder_Wires and no part steps; build it with the same function, passing an empty part list (Requirement 6.1).
    - _Requirements: 6.1, 6.4, 6.5, 6.6, 6.7, 6.8_

  - [ ] 4.3 Implement `src/planner/stages/order-before.ts`
    - `export function applyOrderBefore(stages: Stage[], gateRequirements: readonly GateRequirement[], resolved: ResolvedPlan, wires: readonly Wire[]): { stages: Stage[] } | { blocker: PlannerProblem }`.
    - For each `GateRequirement` with `order_before`, find the target Gate among `gateRequirements` (Requirement 7.7: missing target → `{ blocker }` `ORDER_TARGET_MISSING` naming both Gate ids); find the target's Wire by matching the target Gate's two probe nodes (via the additively exported `probeNode`) against each connection's resolved endpoints (Requirement 7.2; 7.8: no match → `{ blocker }` `ORDER_TARGET_NOT_A_WIRE` naming both Gate ids).
    - `part-alone`/`unpowered` target phase: insert the source Gate's step directly before the target Wire's `place-wire` step in the same Stage (Requirement 7.3).
    - `powered`/`self-test` target phase: create a Sub_Stage following the parent Stage holding only the target Wire's `place-wire` step (plus the fixed step order of Requirement 6.4 applied to the Sub_Stage per 7.5); place the source Gate among the parent Stage's powered Gates (Requirement 7.4); move into the Sub_Stage every unpowered Gate whose `evaluateGate` reading differs (decided vs. undecided, or a different decided value) between the As_Built_Circuit with and without the held-back Wire (Requirement 7.6).
    - Assert, as a final structural check before returning, that every powered/self-test Gate of each Stage/Sub_Stage comes after its `plug-in` step and every part-alone/unpowered Gate comes before it (Requirement 7.9) — if this ever fails it is a Planner defect, so throw (caught by `entry.ts` as `PLANNER_FAILED`), not a user-facing blocker.
    - _Requirements: 7.1, 7.2, 7.3, 7.4, 7.5, 7.6, 7.7, 7.8, 7.9_

  - [ ] 4.4 Write unit tests for modules, steps, and `order_before`
    - `src/planner/stages/group.test.ts`: Module grouping and host-before-guest ordering using a synthetic HX711-plus-load-cell fixture (`data/parts/hx711.json`, `data/parts/load-cell-4wire.json`) built from the real library.
    - `src/planner/stages/order-before.test.ts`: the divider-tap `order_before` case from `ultrasonic-distance.igor.json` (2.2 kΩ / 3.3 kΩ divider; arithmetic worked in a comment: top 2.2 kΩ from Echo, bottom 3.3 kΩ to GND, tap at `5 V_echo × 3.3k/(2.2k+3.3k) ≈ 3.0 V`, matching `electrical-safety.md`'s worked-example convention) exercised directly against `applyOrderBefore`; `ORDER_TARGET_MISSING` and `ORDER_TARGET_NOT_A_WIRE` forced by synthetic malformed `GateRequirement`s.
    - _Requirements: 6.1 to 6.8, 7.1 to 7.9_

  - [ ] 4.5 Write property test P5 (no powered/self-test gate precedes its stage's continuity gates)
    - File `tests/property/p05-gate-order-power-after-continuity.property.test.ts`. Generate plans with `arbRulePlan(library)`, run `planBuild`, and for every Stage/Sub_Stage of a returned guide assert every `powered`/`self-test` Gate's step index exceeds every `part-alone`/`unpowered` Gate's step index, with the `plug-in` step strictly between them, by a plain linear scan of `stage.steps` against `guide.gates`.
    - **Property 5: No powered/self-test gate precedes its stage's continuity gates**
    - **Validates: Requirements 7.9, 6.4, 6.7**

  - [ ] 4.6 Checkpoint — gate, commit, push
    - Run the full gate. Commit `feat(planner): add module grouping, stage/step assembly, order_before, and property 5 [spec planner task 4]`. `git pull --rebase origin main`. `git push origin main`.
    - _Requirements: 6.1 to 6.8, 7.1 to 7.9_

- [ ] 5. Gate placement, reading classification, fault enumeration and coverage
  - [ ] 5.1 Implement `src/planner/gates/place.ts`
    - `export function placeGates(stages: readonly Stage[], gateRequirements: readonly GateRequirement[], resolved: ResolvedPlan): { stages: Stage[]; gates: Gate[] } | { blocker: PlannerProblem }`.
    - Place each part-alone `GateRequirement` before its part's `place-part` step (Requirement 8.3); place each unpowered `GateRequirement` with no `order_before` directly after the earliest `place-wire` step of its Stage whose As_Built_Circuit gives `evaluateGate` a reading `readingMatches` the expected interval, scanning in step order (Requirement 8.4); when none matches anywhere in the Stage, return `{ blocker }` with `GATE_NOT_DETERMINED` naming the Gate id and Stage (Requirement 8.6); repeat the generic `board-short:<rail>` Gate into every later Stage's unpowered Gates with id `` `${id}@${stageId}` `` (Requirement 8.5); place `powered` Gates after `plug-in` and `self-test` Gates after every powered Gate (Requirement 8.7). Carry `requires_reading`, `if_fail`, `why`, `user_action` unchanged (Requirement 8.8, 8.9), prefixing any wire-moving `user_action` with "Unplug USB" if not already present.
    - _Requirements: 8.1, 8.2, 8.3, 8.4, 8.5, 8.6, 8.7, 8.8, 8.9_

  - [ ] 5.2 Implement `src/planner/gates/reading.ts`
    - `export function classifyReading(check: GateCheck, circuitAtStep: Circuit, circuitWithoutLaterSteps: Circuit, board: IGORBoardProfile): { kind: Gate["kind"] } | { omit: true }`.
    - `continuity`/`isolation`/`resistance`/`diode` from `check.mode`/`expect.state` (Requirement 9.1, 9.2); `rail-voltage` when `mode === "dc-voltage"` and both probes' As-Built nodes carry a rail/ground, interval = the board profile's own rail intervals' difference rounded outward with `roundOutward`/`REPORT_DECIMALS` (Requirement 9.3); `bound` when the rules' expectation is already a safety limit or card-declared output range (Requirement 9.4); `self-test`/`label-confirm` pass through.
    - When a `continuity`/`isolation`/`resistance`/`diode` Gate's reading is `undecided` at every candidate step, return `{ omit: true }` (consumed by `place.ts`/`assemble.ts` to move it to `omitted_gates` with reason `NEEDS_SOLVER`, Requirement 9.5).
    - Assert (throw on failure, a Planner defect) that the reading on `circuitAtStep` equals the reading on `circuitWithoutLaterSteps` for `resistance` Gates (Requirement 9.7).
    - _Requirements: 9.1, 9.2, 9.3, 9.4, 9.5, 9.6, 9.7_

  - [ ] 5.3 Implement `src/planner/faults/enumerate.ts`
    - `export interface Fault { id: string; klass: "missing-wire" | "one-column-off" | "across-gap" | "swapped-wires" | "wrong-rail" | "rotated-part"; circuit: Circuit; }`, `export function enumerateFaults(stage: Stage, placements: readonly Placement[], wires: readonly Wire[], grid: BreadboardGrid): Fault[]`.
    - Enumerate, per Stage/Sub_Stage, exactly the six kinds of Requirement 10.1 (wire removed; each end one column left/right via `neighbourColumns`; each end across the gap via `acrossGap`; each pair of the Stage's Wires with one end exchanged; each part of the Stage rotated 180°; in `S0` only, the 3V3 and VIN Feeder_Wires exchanged), skipping any Fault that would place a Hole outside the Breadboard (Requirement 10.2), and building each faulted circuit as a shallow copy of the As_Built_Circuit without mutating it (Requirement 10.3).
    - _Requirements: 10.1, 10.2, 10.3_

  - [ ] 5.4 Implement `src/planner/faults/signature.ts` and `src/planner/faults/coverage.ts`
    - `signature.ts`: `export function buildSignatures(gates: readonly Gate[], faultsByStage: ReadonlyMap<string, readonly Fault[]>, circuitAtGateStep: (gateId: string) => Circuit): Gate[]`. For each Gate, collect every Fault of its Stage or an earlier Stage for which `evaluateGate` on the faulted circuit gives a reading `readingDisjoint` from the Gate's expected interval (Requirement 10.4), order by the fixed rank table then Fault id (Requirement 10.5), render each as a plain sentence via `words.ts` (task 6.1) with the repair instruction starting "Unplug USB" (Requirement 10.6), and give Gates of kind `self-test`/`label-confirm`/`bound`/`rail-voltage` an empty signature (Requirement 10.7).
    - `coverage.ts`: `export function checkGuideCoverage(stages: readonly Stage[], gates: readonly Gate[], faultsByStage: ReadonlyMap<string, readonly Fault[]>): { gates: Gate[] } | { blocker: PlannerProblem }`. Classify each Fault as damaging using only As-Built node-key comparisons (Requirement 11.1); for each Damaging_Fault of a Stage/Sub_Stage, require at least one part-alone/unpowered Gate of that Stage or an earlier Stage's repeated gate to hold it in its `fault_signature` (Requirement 11.2); when none does, add one `planner-isolation`-sourced unpowered isolation Gate per Requirement 11.3 (only when the normal/faulted readings differ); when a gap still remains, return `{ blocker }` with `GUIDE_COVERAGE_GAP` naming the Fault and Stage, and no guide (Requirement 11.4). Never consult a `powered`/`self-test`/`label-confirm` Gate as protection (Requirement 11.6). Mark every Requirement-11.3 Gate's `source` field... (Gate has no `source` field in the schema — tag it instead via its id prefix `planner-isolation:` so it is identifiable, consistent with how `board-short:<rail>@<stage>` ids are built) (Requirement 11.5).
    - _Requirements: 10.4, 10.5, 10.6, 10.7, 11.1, 11.2, 11.3, 11.4, 11.5, 11.6_

  - [ ] 5.5 Write unit tests for gate placement, reading, faults and coverage
    - `src/planner/gates/place.test.ts`: `GATE_NOT_DETERMINED` forced by a synthetic plan with an isolated passive whose reading never becomes decided; `board-short` repetition across two Stages using `plant-alarm.igor.json`.
    - `src/planner/gates/reading.test.ts`: `NEEDS_SOLVER` omission forced by a synthetic two-resistor bridge network with no direct pair between the probed nodes (so `resistanceReading` returns `undecided`); `rail-voltage` classification on `ultrasonic-distance.igor.json`'s VIN-powered sensor.
    - `src/planner/faults/enumerate.test.ts`: the six fault kinds enumerated against a two-wire synthetic Stage, asserted by hand-checked expected ids.
    - `src/planner/faults/coverage.test.ts`: `GUIDE_COVERAGE_GAP` forced by a synthetic Stage with a Damaging_Fault and no gate; the `planner-isolation` Gate added and accepted when the readings do differ.
    - _Requirements: 8.1 to 8.9, 9.1 to 9.7, 10.1 to 10.7, 11.1 to 11.6_

  - [ ] 5.6 Write property tests P6 and P9
    - File `tests/property/p06-gate-coverage-guide.property.test.ts`: generate plans with `arbRulePlan(library)`, run `planBuild`, and for every returned guide independently re-classify Damaging_Faults from the guide's own `placements`/`wires` (a from-scratch classifier, not calling `src/planner/faults/*`), asserting every independently-found Damaging_Fault id appears in some Gate's `fault_signature`; for a `{ ok: false, codes: ["GUIDE_COVERAGE_GAP"] }` result, assert the problem names a specific Fault and Stage.
      - **Property 6: Every damaging fault is caught before its stage is powered**
      - **Validates: Requirements 11.2, 11.3, 11.4**
    - File `tests/property/p09-reading-determined.property.test.ts`: for every Gate of kind `continuity`/`isolation`/`resistance`/`diode` in a returned guide, call `evaluateGate`/`readingMatches` on the circuit rebuilt from the guide's steps up to the Gate's step, and again with every later step's Wires/parts removed, asserting both are decided, inside the expected interval, and equal.
      - **Property 9: A decided gate's reading never depends on what comes after it**
      - **Validates: Requirements 9.2, 9.6, 9.7**

  - [ ] 5.7 Checkpoint — gate, commit, push
    - Run the full gate. Commit `feat(planner): add gate placement, reading classification, fault coverage, and properties 6 and 9 [spec planner task 5]`. `git pull --rebase origin main`. `git push origin main`.
    - _Requirements: 8.1 to 8.9, 9.1 to 9.7, 10.1 to 10.7, 11.1 to 11.6_

- [ ] 6. Words, assembly, replay, and `planBuild`
  - [ ] 6.1 Implement `src/planner/words.ts`
    - `export function stepText(step, context): string`, `export function gateText(gate, context): string`, `export function faultSentence(fault, context): { sentence: string; fix: string }`.
    - Step titles: `` `STEP ${n}/${N} — ${partName} + ${partName}` `` for module Stages (Requirement 16.1). `place-wire` instructions: `` `Connect ${partOrBoard} ${pinLabel} to ${partOrBoard} ${pinLabel} with a ${colour} wire.` `` (Requirement 16.2). Gate text states meter mode, probe positions, expected reading, and the "if different" action (Requirement 16.3). Never emit an instruction to measure current across a supply, and never emit an instruction to skip a Gate (Requirement 16.4). When a Gate carries `protects_against`, record a skip as `skipped` and state in the guide text that a skipped protecting Gate blocks "It's alive!" (Requirement 16.5).
    - _Requirements: 16.1, 16.2, 16.3, 16.4, 16.5_

  - [ ] 6.2 Implement `src/planner/assemble.ts`
    - `export function assembleGuide(plan: IGORPlan, checkResult: CheckResult, stages: readonly Stage[], gates: readonly Gate[], omittedGates: readonly { id: string; reason: "NEEDS_SOLVER" }[], placements: readonly Placement[], wires: readonly Wire[], unverifiedFacts: readonly UnverifiedFact[], breadboards: readonly BreadboardSummary[]): BuildGuide`.
    - Build the object in exactly the schema's top-level key order (task 1.1); copy `checkResult.problems` of severity `warning`/`info` into `notes` as plain text (Requirement 1.5); never read or write anything beyond what was passed in.
    - _Requirements: 1.5, 14.1, 14.2, 14.3_

  - [ ] 6.3 Implement `src/planner/replay.ts`
    - `export function replayGuide(guide: BuildGuide, library: Library): Netlist`.
    - Rebuild the netlist implied by `guide.placements` and `guide.wires` alone, on empty Breadboards, in Step order (Requirement 13.1); fold every Header_Pin with the same `provides` value into one net, by reading the board profile from `library` (Requirement 13.2). This is a from-scratch union-find over Holes/Strips (mirroring, not calling, `src/rules/netlist.ts`'s `UnionFind`, since here the nodes are Holes, not plan endpoints).
    - _Requirements: 13.1, 13.2_

  - [ ] 6.4 Implement `src/planner/entry.ts` and finish `src/planner/index.ts`
    - `planBuild(plan, context)`: call `checkPlan(plan, context)` first (Requirement 1.2); on any blocker, return `{ ok: false, problems: [one PlannerProblem "RULES_BLOCKED" listing every blocker], codes: ["RULES_BLOCKED"] }` with no guide (Requirement 1.3); for `weather-station.igor.json` as stored this is exactly what happens, because the Rule_Check itself reports `VARIANT_UNCONFIRMED` (Requirement 1.7) — no special-case code path is needed, only a fixture test (task 7) that this is what occurs.
    - Sequence `assignPins` → `requireFootprint`/`gridOf` → `groupModules` → `placeAll` → `buildWires` → `buildSteps` (per Stage) → `applyOrderBefore` → `placeGates` → `classifyReading` (per Gate, producing `omitted_gates`) → `enumerateFaults`/`buildSignatures` → `checkGuideCoverage` → `assembleGuide` → `replayGuide` + netlist comparison against `checkResult.netlist`; stop at the first stage that returns a `{ blocker }` and return `{ ok: false, problems: [blocker], codes: [blocker.code] }` with no guide (Requirement 1.4).
    - After `assembleGuide`, call `replayGuide` and compare against `checkResult.netlist`'s nets (by sorted member sets); on a mismatch, return `{ ok: false }` with `REPLAY_MISMATCH` listing the differing nets and no guide (Requirement 13.3, 13.4, 13.5).
    - Wrap the whole sequence in one `try/catch`; each pipeline-stage call is wrapped so a thrown error is re-thrown tagged with the stage name (`class PlannerStageError extends Error { stage: string }`), and the outer catch turns any error into `{ ok: false, problems: [one PlannerProblem "PLANNER_FAILED" naming the stage], codes: ["PLANNER_FAILED"] }` with no guide (Requirement 1.6).
    - Finish `src/planner/index.ts`: export `planBuild`, `replayGuide`, `PlannerResult`, `PlannerProblem`, and re-export every `BuildGuide`-nested type from `src/parts/generated/build-guide.ts` via `src/parts`.
    - _Requirements: 1.1, 1.2, 1.3, 1.4, 1.6, 1.7, 13.3, 13.4, 13.5_

  - [ ] 6.5 Write unit tests for words, assembly, replay, and `planBuild`
    - `src/planner/words.test.ts`: the four fixed sentence templates against hand-picked inputs from `plant-alarm.igor.json`; the "never measure current across a supply" and "never skip a gate" invariants asserted by scanning every generated sentence in the plant-alarm guide (once `planBuild` exists) for forbidden phrases.
    - `src/planner/replay.test.ts`: a synthetic two-pin-same-`provides` board fragment folds into one net.
    - `src/planner/entry.test.ts`: `planBuild` on `plant-alarm.igor.json` returns `{ ok: true }`; on `weather-station.igor.json` as stored returns `{ ok: false, codes: ["RULES_BLOCKED"] }` with the `VARIANT_UNCONFIRMED` problem visible (Requirement 1.7); `PLANNER_FAILED` forced by monkey-patching one pipeline stage in a test-only build of the pipeline to throw.
    - _Requirements: 1.1 to 1.7, 13.1 to 13.5, 14.1 to 14.5, 16.1 to 16.5_

  - [ ] 6.6 Write property tests P2, P12, and determinism
    - File `tests/property/p02-replay-netlist.property.test.ts`: for plans with no Blocker from `arbRulePlan(library)` (including a plan run through `acceptFixes` first), assert `replayGuide(planBuild(plan, context).guide, library)`'s nets have the same sorted members as `checkPlan(plan, context).netlist`'s nets.
      - **Property 2: Replay reproduces the checked netlist**
      - **Validates: Requirements 13.3, 13.4, 13.5**
    - File `tests/property/p12-gate-count-monotonic.property.test.ts`: for plans from `arbRulePlan(library)` referencing a real card, build the guide once with that card's `trust.level` set to `"imported"` and once to `"verified"` (in-memory copies only, same technique as `tests/property/p12-imported-gates.property.test.ts`), asserting the imported guide's `gates[].id` set is a superset of the verified guide's.
      - **Property 12: An imported card's guide never has fewer gates than a verified one (gate level)**
      - **Validates: Requirements 12.1, 12.2, 12.3**
    - File `tests/property/p-determinism-guide.property.test.ts`: for plans from `arbRulePlan(library)`, call `planBuild` twice and assert deep-equal results including array order; serialize a returned guide twice with `serializeDocument(guide, "build-guide")` and assert byte-identical text; reorder a plan's `parts`/`connections` arrays (same content) and assert the serialized guide is byte-identical to the unreordered plan's.
      - **Property 15: Determinism**
      - **Validates: Requirements 14.1, 14.2, 14.3, 14.5**

  - [ ] 6.7 Checkpoint — gate, commit, push
    - Run the full gate. Commit `feat(planner): add words, assembly, replay, planBuild, and properties 2, 12, 15 [spec planner task 6]`. `git pull --rebase origin main`. `git push origin main`.
    - _Requirements: 1.1 to 1.7, 12.1 to 12.3, 13.1 to 13.5, 14.1 to 14.5, 16.1 to 16.5_

- [ ] 7. Fixtures and the print command
  - [ ] 7.1 Generate and store the guide fixtures
    - Write a one-off Vitest test `tests/fixtures/guides/generate.fixtures.test.ts` (or reuse an existing fixture-writing pattern from spec 2 if one exists) that, for `plant-alarm.igor.json` and `ultrasonic-distance.igor.json`, calls `planBuild`, serializes the guide with `serializeDocument(guide, "build-guide")`, and writes it to `tests/fixtures/guides/plant-alarm.guide.json` / `ultrasonic-distance.guide.json` only if the file does not already match (first run creates it; the test then asserts byte-equality against the stored file on every subsequent run, per Requirement 17.5).
    - For `ultrasonic-no-divider.igor.json`: call `acceptFixes` first, then `planBuild` on the fixed plan; store the guide as `tests/fixtures/guides/ultrasonic-no-divider.guide.json`.
    - For `weather-station.igor.json` as stored: call `planBuild`, store the blocked result's `{ codes, problems: problems.map(p => p.code) }` (or the full problem objects, whichever the test needs to compare byte-for-byte) as `tests/fixtures/guides/weather-station.blocked.json`.
    - For a copy of `weather-station.igor.json` with DS1's `variant` set to the card's default variant id (built in the test, not written to `data/`): call `planBuild`, store the guide as `tests/fixtures/guides/weather-station-variant-set.guide.json`, with the variant-set fact noted in the file name as the requirement asks.
    - _Requirements: 17.1, 17.2, 17.3, 17.4, 17.5_

  - [ ] 7.2 Implement `npm run guide:print`
    - Add `"guide:print": "tsx scripts/guide-print.ts"` to `package.json`.
    - Write `scripts/guide-print.ts`: load the library the same way `scripts/validate-data.ts` does, read the plan file from `process.argv[2]`, call `planBuild`; on `{ ok: true }` print every Stage's title, each Step's text, and each Gate's phase/probe text/expected reading/fault signature, plus the wire list with colours and length classes (Requirement 17.8); on `{ ok: false }` print every problem's code and message and `process.exit(1)` (Requirement 17.7).
    - _Requirements: 17.6, 17.7, 17.8_

  - [ ] 7.3 Write a unit test for the print command
    - `scripts/guide-print.test.ts`: run the script (via `child_process.execFileSync` with `tsx`, or by importing and calling an exported `main(argv)` function directly — prefer the latter to keep the test fast) against `plant-alarm.igor.json` and assert the output contains every Stage title and at least one Gate's expected-reading text; against `weather-station.igor.json` and assert a non-zero exit code and the `VARIANT_UNCONFIRMED` code in the output.
    - _Requirements: 17.6, 17.7, 17.8_

  - [ ] 7.4 Checkpoint — gate, commit, push
    - Run the full gate, including the new fixture test and `npm run guide:print -- data/plans/examples/plant-alarm.igor.json` printed once manually to confirm readable output. Commit `feat(planner): add guide fixtures and the guide:print command [spec planner task 7]`. `git pull --rebase origin main`. `git push origin main`.
    - _Requirements: 17.1 to 17.8_

## Notes

- Tasks marked with `*` are optional property-test tasks and are still required to be implemented (per this spec's workflow, no property test task is skipped), but they test universal properties rather than fixed examples.
- Each task references the exact requirement clauses it implements, for traceability back to `requirements.md`.
- Checkpoints (the last sub-task of every group) gate every commit on the full `validate:data`/`typecheck`/`lint`/`test` run, so the repository is always green on `main`.
- A property counterexample found while implementing any task goes to `tests/fixtures/counterexamples/` and `docs/kiro-log.md`, with the property and the shrunk input, before the task is considered done.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1"] },
    { "id": 1, "tasks": ["1.2", "1.3"] },
    { "id": 2, "tasks": ["1.4", "1.5"] },
    { "id": 3, "tasks": ["1.6"] },
    { "id": 4, "tasks": ["2.1"] },
    { "id": 5, "tasks": ["2.2", "2.3"] },
    { "id": 6, "tasks": ["2.4", "2.5"] },
    { "id": 7, "tasks": ["2.6"] },
    { "id": 8, "tasks": ["3.1"] },
    { "id": 9, "tasks": ["3.2"] },
    { "id": 10, "tasks": ["3.3"] },
    { "id": 11, "tasks": ["3.4", "3.5"] },
    { "id": 12, "tasks": ["3.6"] },
    { "id": 13, "tasks": ["4.1"] },
    { "id": 14, "tasks": ["4.2"] },
    { "id": 15, "tasks": ["4.3"] },
    { "id": 16, "tasks": ["4.4", "4.5"] },
    { "id": 17, "tasks": ["4.6"] },
    { "id": 18, "tasks": ["5.1"] },
    { "id": 19, "tasks": ["5.2", "5.3"] },
    { "id": 20, "tasks": ["5.4"] },
    { "id": 21, "tasks": ["5.5", "5.6"] },
    { "id": 22, "tasks": ["5.7"] },
    { "id": 23, "tasks": ["6.1"] },
    { "id": 24, "tasks": ["6.2", "6.3"] },
    { "id": 25, "tasks": ["6.4"] },
    { "id": 26, "tasks": ["6.5", "6.6"] },
    { "id": 27, "tasks": ["6.7"] },
    { "id": 28, "tasks": ["7.1"] },
    { "id": 29, "tasks": ["7.2"] },
    { "id": 30, "tasks": ["7.3"] },
    { "id": 31, "tasks": ["7.4"] }
  ]
}
```
