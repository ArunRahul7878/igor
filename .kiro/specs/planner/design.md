# Design Document

## Overview

The Planner is `src/planner`. It takes an `IGORPlan` that the rules (`src/rules`) have checked and a `Library`, and produces a `BuildGuide`: a deterministic JSON document that lets a person build the circuit on two breadboards, one wire at a time, with a meter gate placed at the earliest moment it can give an unambiguous reading.

The module is pure TypeScript. It calls `checkPlan` once (never trusting that the caller already called it), reads the `CheckResult` it gets back, and otherwise works only with facts already present in part cards, the board profile, and that `CheckResult`. It writes no file, keeps no global state, and emits no gate, layout decision, or fault entry that is not traceable to one of those three sources.

Everything the Planner needs that `src/rules` does not yet export publicly (the pin chooser, the pin legality test, the naive meter, the netlist node helpers, the fault builder) is added as new, additive exports of `src/rules/index.ts`. No second implementation of any of this is written inside `src/planner` (Requirement 2.6, 15.5, 15.8).

### What the Planner is not

- It does not draw anything. `src/render` (spec 4) turns the `BuildGuide` into SVG and print pages.
- It does not run a general circuit solver and does not simulate a meter beyond the `Naive_Meter` that `src/rules/gates/evaluate.ts` already has. A gate whose reading needs more than that naive model is omitted, not approximated (Requirement 9.5).
- It does not talk to firmware or a real board (spec 6), and calls no AI (spec 7).

## Research notes

- `checkPlan(plan, context)` already resolves the plan (`resolvePlan`), builds the netlist (`buildNetlist`), runs every generic rule and every recipe, and returns gates (`GateRequirement[]`), `netlist`, `supply`, and `runtime`. The Planner's job starts from that `CheckResult`, not from the raw plan.
- `GateRequirement.check` (`GateCheck`) carries probes as `pin:`, `board:`, `ref:`, or `body:` text (Requirement 8 of spec 2's common schema, `probePoint`). `probeNode` in `src/rules/gates/evaluate.ts` already turns one of these into a netlist node key (`part:<ref>.<pinId>`, `board:<label>`, `rail:<provides>`). The Planner reuses `probeNode` (made public) instead of re-parsing probe text.
- The naive meter (`evaluateGate`, `readProbes`, `Nets`, `readingMatches`, `readingDisjoint`) in `src/rules/gates/evaluate.ts` operates on a `Circuit` (`{ edges, resistors, diodes }`) built by `buildCircuit` in `src/rules/gates/coverage.ts`. The Planner needs the *same* circuit model, but built incrementally as holes and wires are placed (the `As_Built_Circuit`), so it reuses `Circuit`, `Nets`, `evaluateGate`/`readProbes`, `readingMatches`, `readingDisjoint`, `labelNode`, `probeNode` rather than writing new netlist-walking code.
- `buildFaults` in `src/rules/gates/coverage.ts` already enumerates damage faults (`wrong-rail`, `wrong-row`, `supply-short`, `reversed-supply`, `missing-component`, `wrong-value`, `reversed-polarity`) against the *whole-plan* circuit. The Planner's `Fault` enumeration (Requirement 10) is a different, per-stage, breadboard-aware enumeration (one hole off, across the gap, two wires swapped, part rotated, 3V3/VIN feeder swap) and is **not** the same list — `buildFaults` works in plan-connection space, the Planner's faults work in hole/Strip space built up stage by stage. The Planner therefore writes its own fault enumerator in `src/planner/faults/` but reuses `Circuit`/`Nets`/`evaluateGate` as the oracle for "does this fault change the reading", exactly as `gateClaims` in `coverage.ts` does. This mirrors, rather than duplicates, `coverage.ts`'s technique.
- The pin chooser (`chooseBoardPin` in `src/rules/fixes/chooser.ts`) and `pinLegalityFor` (in `src/rules/rules/pins.ts`) are already pure functions of `(board, candidate predicate functions)` and `(resolved, netlist, endpoint)`. Both need only additive exports from `src/rules/index.ts`; Requirement 2.6 is satisfied by calling them, never re-implementing pin preference order or legality.
- Part cards have no footprint (which hole each pin occupies) and the board profile's `physical.breadboard` only says `fits_single`/`breadboards_needed`, not columns or row spacing in hole units. Per Requirement 3.4–3.6 these are new, additive, optional fields with `origin: "ai-draft"` and a new hand check — never guessed, never marked verified.
- `serializeDocument` (`src/parts/canonical/serialize.ts`) is schema-shape-driven from a static key-order table (`src/parts/canonical/key-order.ts`). Supporting `BuildGuide` canonically means adding a `"build-guide"` entry to `DocKind`, `ROOT_SHAPES`, and `SHAPE_DEFS` — additive changes to `src/parts/canonical/key-order.ts` and to the `DocKind` union in `src/parts/schema/validator.ts` and `src/parts/canonical/serialize.ts`. `src/planner` does not re-implement canonical serialization; it calls `serializeDocument(guide, "build-guide")` for the determinism property and for the print script.
- `weather-station.igor.json` fails `checkPlan` today with `VARIANT_UNCONFIRMED` for DS1 (the `ssd1306-oled-i2c` card has no `variant` in that plan and its variants differ). Requirement 1.7 therefore expects `planBuild` on that file, as stored, to return `{ ok: false }` with `RULES_BLOCKED`. A second copy with DS1's variant set to the card's default is used for the buildable fixture (Requirement 17.4).

## Architecture

```mermaid
flowchart TD
    A[plan: IGORPlan, context: RuleContext] --> B[checkPlan - src/rules]
    B -->|blocker present| Z1[Planner_Result ok:false, RULES_BLOCKED]
    B -->|buildable| C[resolvePlan, buildNetlist - re-derived via src/rules exports]
    C --> D[assignPins]
    D --> E[buildLayout: Breadboards, Placements]
    E --> F[buildWires: Wire list with colour, length]
    F --> G[groupStages: Stage/Sub_Stage, Step order]
    G --> H[placeGates: Gate per GateRequirement, order_before resolution]
    H --> I[buildFaultSignatures]
    I --> J[checkCoverage: Damage faults vs Fault_Signatures]
    J -->|gap| Z2[Planner_Result ok:false, GUIDE_COVERAGE_GAP]
    J -->|ok| K[assembleGuide: BuildGuide]
    K --> L[replayGuide and compare netlist]
    L -->|mismatch| Z3[Planner_Result ok:false, REPLAY_MISMATCH]
    L -->|match| M[Planner_Result ok:true, guide]
```

Every box after `checkPlan` is a pure function from its inputs to its outputs; `planBuild` is the only place that sequences them and the only place that catches a thrown error into `PLANNER_FAILED` (Requirement 1.6).

## Module layout

```
src/planner/
  index.ts                 # public API: planBuild, replayGuide, re-exported types
  types.ts                 # Planner-only types not generated from the schema
  entry.ts                 # planBuild: calls checkPlan, sequences the pipeline, catches throws
  pins/
    assign.ts              # Requirement 2: Assignment[], re-assertion of pin legality
  footprint/
    read.ts                 # Requirement 3: Footprint lookup, unverified_facts collection
  layout/
    breadboard-model.ts      # Strip/Hole addressing, board-grid facts from the board profile
    place.ts                # Requirement 4: Placement, header placement, part placement
    wires.ts                # Requirement 5: Wire, colour table, length class
  stages/
    group.ts                # Requirement 6: Module grouping, Stage/Sub_Stage ordering
    order-before.ts          # Requirement 7: order_before resolution, Sub_Stage creation
    steps.ts                 # Step assembly in the fixed order of 6.4
  gates/
    place.ts                 # Requirement 8: Gate placement onto steps
    reading.ts                # Requirement 9: kind classification, NEEDS_SOLVER omission
  faults/
    enumerate.ts              # Requirement 10: per-stage Fault enumeration
    signature.ts               # Requirement 10.4-10.7: Fault_Signature per Gate
    coverage.ts                 # Requirement 11: Damage_Fault classification, GUIDE_COVERAGE_GAP
  replay.ts                   # Requirement 13: replayGuide
  assemble.ts                  # Requirement 14/15: BuildGuide assembly, canonical ordering inputs
  words.ts                     # Requirement 16: step/gate text templates
tests/property/
  p01-strip-single-net.property.test.ts
  p02-replay-netlist.property.test.ts
  p05-gate-order-power-after-continuity.property.test.ts
  p06-gate-coverage-guide.property.test.ts
  p08-pin-assignment-legality.property.test.ts
  p09-reading-determined.property.test.ts
  p12-gate-count-monotonic.property.test.ts
  p-determinism-guide.property.test.ts
tests/fixtures/guides/
  plant-alarm.guide.json
  ultrasonic-distance.guide.json
  ultrasonic-no-divider.guide.json          # after acceptFixes
  weather-station.blocked.json              # as stored: RULES_BLOCKED
  weather-station-variant-set.guide.json    # DS1.variant set to default, for the test
```

Every file under `src/planner/` imports only from `../parts`, `../rules` (both via their public `index.ts`), and other files under `src/planner/` (Requirement 15.5).

## Components and Interfaces

The pipeline components are the files listed under "Module layout" above. Their responsibilities and interfaces:

| Component | Responsibility | Key exported functions |
|---|---|---|
| `entry.ts` | Sequences the pipeline; the only place that builds a `PlannerResult`; catches throws into `PLANNER_FAILED` | `planBuild(plan, context): PlannerResult` |
| `pins/assign.ts` | Builds `Assignment[]` from resolved connections; re-asserts pin legality via `pinLegalityFor` | `assignPins(resolved, netlist): { assignments: Assignment[] } \| { blocker: PlannerProblem }` |
| `footprint/read.ts` | Reads `Footprint` facts from a card/variant; collects `unverified_facts` | `footprintOf`, `collectUnverifiedFacts` |
| `layout/breadboard-model.ts` | Hole/Strip addressing and board-grid facts | `gridOf`, `stripOf`, `neighbourColumns`, `acrossGap` |
| `layout/place.ts` | Places the board headers and every part's Footprint onto Breadboards | `placeAll(resolved, grid, footprints, moduleOrder): { placements: Placement[] } \| { blocker: PlannerProblem }` |
| `layout/wires.ts` | Allocates Wire/Feeder_Wire holes, colour, length class | `buildWires(resolved, placements, grid): { wires: Wire[] } \| { blocker: PlannerProblem }` |
| `stages/group.ts` | Computes Modules and Stage order | `groupModules(resolved): Module[]` |
| `stages/order-before.ts` | Resolves `order_before`, builds Sub_Stages | `applyOrderBefore(stages, gates, resolved): { stages: Stage[] } \| { blocker: PlannerProblem }` |
| `stages/steps.ts` | Assembles the fixed Step order per Stage | `buildSteps(stage, wires, gates): Step[]` |
| `gates/place.ts` | Places Gates onto steps; detects `GATE_NOT_DETERMINED` | `placeGates(stages, gateRequirements, resolved): { stages: Stage[]; gates: Gate[] } \| { blocker: PlannerProblem }` |
| `gates/reading.ts` | Classifies `kind`; detects `NEEDS_SOLVER`; asserts the Requirement 9.7 invariant | `classifyReading(gate, circuitAtStep): { kind: Gate["kind"]; omit?: true }` |
| `faults/enumerate.ts` | Enumerates per-stage Faults | `enumerateFaults(stage, placements, wires): Fault[]` |
| `faults/signature.ts` | Builds each Gate's `Fault_Signature` | `buildSignatures(gates, faults, circuitAtStep): Gate[]` |
| `faults/coverage.ts` | Classifies Damaging_Faults; adds `planner-isolation` Gates; raises `GUIDE_COVERAGE_GAP` | `checkGuideCoverage(stages, gates, faults): { gates: Gate[] } \| { blocker: PlannerProblem }` |
| `replay.ts` | Rebuilds the netlist implied by a guide | `replayGuide(guide, library): Netlist` |
| `assemble.ts` | Assembles the final `BuildGuide` object in schema order | `assembleGuide(parts...): BuildGuide` |
| `words.ts` | Step/Gate/Fault sentence templates (Requirement 16) | `stepText`, `gateText`, `faultSentence` |

Each pipeline stage returns either its contribution or a `{ blocker: PlannerProblem }` value; `entry.ts` short-circuits on the first blocker and never calls a later stage, which is how "no partial guide" (Requirement 1.4) is enforced structurally rather than by a final filter.

## Data Models

The data model is the generated `BuildGuide` type (from `data/schemas/build-guide.schema.json`, detailed in full below) plus the Planner-only, non-generated types in `src/planner/types.ts` that exist only inside the pipeline and never leave `planBuild` (they are not part of the public API):

```ts
// src/planner/types.ts (illustrative; not exhaustive)
export interface Module { leadRef: string; refs: string[]; }
export interface PipelineProblem { blocker: PlannerProblem; }
export type StageResult<T> = { value: T } | PipelineProblem;
```

These internal types are deliberately not generated from the schema: they describe intermediate pipeline state (e.g. which parts belong to one Module before Stages are built), not anything that appears in the `BuildGuide` JSON. Every type that *does* appear in the `BuildGuide` JSON is generated, per Requirement 15.3, into `src/parts/generated/build-guide.ts` and re-exported, never hand-duplicated.

## Public API

```ts
// src/planner/index.ts
import type { IGORPlan, Library } from "../parts";
import type { RuleContext, Problem } from "../rules";

export interface PlannerProblem extends Problem {
  rule: `planner:${string}`;
}

export type PlannerResult =
  | { ok: true; guide: BuildGuide }
  | { ok: false; problems: PlannerProblem[]; codes: string[] };

/** Requirement 1.1, 1.2: re-runs the Rule_Check; never trusts a caller-supplied "already checked". */
export function planBuild(plan: IGORPlan, context: RuleContext): PlannerResult;

/**
 * Requirement 13.1-13.2: rebuilds the netlist implied by a guide's place-part and
 * place-wire steps alone, on empty breadboards, folding header pins that share
 * one `provides` value into one net. Exported so property tests and the print
 * script can call it without re-running `planBuild`.
 */
export function replayGuide(guide: BuildGuide, library: Library): Netlist; // Netlist re-exported from ../rules
```

`BuildGuide` and its nested types (`Assignment`, `Placement`, `Wire`, `Stage`, `Step`, `Gate`, `FaultSignature`, …) are generated from `data/schemas/build-guide.schema.json` into `src/parts/generated/build-guide.ts` and re-exported from `src/planner/index.ts` (not redeclared).

## Additive exports from `src/rules/index.ts`

Per Requirement 15.8 these only add to the file; nothing existing changes signature or behaviour.

```ts
// re-exported, unchanged, from their current modules
export { resolvePlan } from "./resolve";
export type { ResolvedPlan, ResolvedPart, ResolvedConnection, ResolvedEndpoint, NodeKey } from "./resolve";
export { buildNetlist, netOf } from "./netlist";
export { chooseBoardPin } from "./fixes/chooser";
export type { ChooserInput } from "./fixes/chooser";
export { pinLegalityFor } from "./rules/pins";
export {
  Nets, evaluateGate, probeNode, labelNode, readingMatches, readingDisjoint, readProbes,
} from "./gates/evaluate";
export type { Circuit, CircuitResistor, CircuitDiode, Edge, Reading } from "./gates/evaluate";
export { buildCircuit, buildFaults, gateClaims } from "./gates/coverage";
export type { FaultCase } from "./gates/coverage";
```

`src/rules/index.test.ts` (existing) keeps passing unchanged because nothing already exported is touched; a new test in the same spec's suite (not this spec's responsibility to rewrite) is not required, but task 1 adds an example test that imports each new name and calls it once, to catch a signature typo.

## Data model: `BuildGuide`

### Schema file `data/schemas/build-guide.schema.json`

JSON Schema 2020-12, `additionalProperties: false` throughout, `$ref`s to `common.schema.json` for shared shapes (`id`, `failureHint`). Top-level shape:

```jsonc
{
  "schema_version": "1.0",
  "plan_title": "string",                 // IGORPlan.title, for display
  "revision": "string | null",             // IGORPlan.revision.rev, or null
  "board": "id",                           // board profile id
  "breadboards": [ { "id": "A|B", "columns": "integer", "rails": [ ... ] } ],
  "placements": [ Placement ],
  "wires": [ Wire ],
  "stages": [ Stage ],
  "gates": [ Gate ],                       // flattened, also reachable per-step
  "omitted_gates": [ { "id": "string", "reason": "NEEDS_SOLVER" } ],
  "unverified_facts": [ { "source_id": "id", "hand_check_ids": ["id"] } ],
  "notes": [ "string" ]                    // copied warnings/infos (Requirement 1.5)
}
```

`Placement`:
```jsonc
{
  "ref": "string | null",         // null for the board itself
  "breadboard": "A|B",
  "rotation": "0|180",
  "holes": [ { "pin_id": "string", "hole": Hole } ]
}
```

`Hole` (a closed union, matching the Glossary):
```jsonc
{ "breadboard": "A|B", "column": "integer", "half": "t|b", "row": "a|b|c|d|e|f|g|h|i|j" }
// or, for a rail hole:
{ "breadboard": "A|B", "rail": "string", "index": "integer" }
```

`Wire`:
```jsonc
{
  "id": "W01",
  "from": Hole, "to": Hole,
  "colour": "string", "length_class": "short|medium|long",
  "connection_index": "integer | null",   // Requirement 5.4
  "stage_id": "string"
}
```

`Stage` / `Sub_Stage` (same shape, `kind` distinguishes them):
```jsonc
{
  "id": "string", "kind": "power|module|sub",
  "title": "string",
  "parent": "string | null",       // Sub_Stage's parent Stage id
  "steps": [ Step ]
}
```

`Step` (closed union on `kind`):
```jsonc
{ "kind": "unplug", "text": "string" }
{ "kind": "confirm-labels", "ref": "string", "text": "string", "gate_ids": ["string"] }
{ "kind": "place-part", "ref": "string", "text": "string" }
{ "kind": "place-wire", "wire_id": "string", "text": "string" }
{ "kind": "gate", "gate_id": "string" }
{ "kind": "plug-in", "text": "string" }
{ "kind": "stage-done", "text": "string" }
```

`Gate`:
```jsonc
{
  "id": "string", "ref": "string | null", "phase": "part-alone|unpowered|powered|self-test",
  "kind": "continuity|isolation|resistance|diode|rail-voltage|bound|self-test|label-confirm",
  "title": "string", "red": Hole_or_body, "black": Hole_or_body,
  "expect": Expectation | null,          // re-use common.schema.json#/$defs/expectation shape
  "user_action": "string | null", "why": "string",
  "requires_reading": "boolean",
  "protects_against": ["string"] | null,
  "if_fail": [ FailureHint ],
  "fault_signature": [ FaultEntry ],
  "self_test": { "command": "string", "params": {}, "pass": {}, "via_host": "boolean" } | null
}
```

`FaultEntry`:
```jsonc
{ "rank": "integer", "id": "string", "sentence": "string", "fix": "string" }
```

The schema is generated into `src/parts/generated/build-guide.ts` the same way as the other four (`npm run generate:types` already globs every `*.schema.json` in `data/schemas/`; adding the file is enough).

### Additive, optional card/board fields

`part-card.schema.json`, additive under `physical`:
```jsonc
"footprint": {
  "oneOf": [
    { "type": "null" },
    {
      "type": "object",
      "required": ["origin", "anchor_pin", "pins"],
      "additionalProperties": false,
      "properties": {
        "origin": { "enum": ["ai-draft", "measured"] },
        "anchor_pin": { "type": "string" },
        "pins": {
          "type": "array",
          "items": {
            "type": "object", "required": ["pin_id", "d_column", "d_half"],
            "additionalProperties": false,
            "properties": {
              "pin_id": { "type": "string" },
              "d_column": { "type": "integer" },
              "d_half": { "enum": ["t", "b", "same"] }
            }
          }
        }
      }
    }
  ]
}
```
Offsets are relative to the anchor pin's hole, so the Planner places by translation, never by a hand-written per-part layout. A matching entry is added to `variant`'s schema (optional `footprint` override), mirroring how `electrical`/`interface` already override per variant.

`board-profile.schema.json`, additive under `physical.breadboard`:
```jsonc
"grid": {
  "oneOf": [
    { "type": "null" },
    {
      "type": "object",
      "required": ["origin", "columns_per_breadboard", "header_first_column", "rail_rows"],
      "additionalProperties": false,
      "properties": {
        "origin": { "enum": ["ai-draft", "measured"] },
        "columns_per_breadboard": { "type": "integer" },
        "header_first_column": { "type": "integer" },
        "rail_rows": { "type": "array", "items": { "enum": ["+", "-"] } }
      }
    }
  ]
}
```

Both fields default to `null` until a hand check sets them to `"measured"`. The ten starter cards and the board profile get an `ai-draft` value today, each paired with one new `hand_checks[]` entry, e.g. for the board profile:

```jsonc
{ "id": "breadboard-grid", "what": "Breadboard column count and rail layout.", "how": "Count the columns of one half of a standard 830-point breadboard and note which rail row is + and which is -.", "expect": "63 columns per half-strip side (so 60 usable after the header offset); see note.", "affects": ["physical.breadboard.grid"], "safety": false, "done": false, "result": null }
```

This is data-only work (task 2); no code in `src/planner` ever sets `trust.verified`, writes `verified_by`, or flips a hand check's `done` (Requirement 3.7). A card or board with `footprint`/`grid` still `null` produces `FOOTPRINT_UNKNOWN` / `BOARD_GRID_UNKNOWN` per Requirement 3.2/3.5 — the Planner never guesses one.

## Pin chooser reuse (no second chooser)

`assignPins` (Requirement 2) does two things, both already implemented elsewhere:

1. For a plan connection whose board endpoint is already a concrete label (`board.D19`, `board.3V3`, …), it resolves that label to a `Header_Pin` directly from `board.pins`/`board.headers` — no "choosing" happens, because the plan, having passed the Rule_Check, already names a legal pin.
2. The re-assertion (Requirement 2.4) calls `pinLegalityFor(resolved, netlist, endpoint)` — exactly the function `src/rules/rules/pins.ts` exports — against the pin the connection already names. If that returns `false` (should not happen for a plan that passed `checkPlan`, but the requirement demands the check exists), the Planner calls `chooseBoardPin` with the same `ChooserInput` shape the rules module builds internally, to report *what the rules would have proposed*, in the `PIN_ASSIGNMENT_ILLEGAL` problem (Requirement 2.5). It never applies that proposal itself — the plan was supposed to be already fixed.

This means `src/planner/pins/assign.ts` contains zero preference-order logic and zero legality logic of its own: it is a thin adapter from `ResolvedConnection` to `Assignment`, plus the mandatory re-check call.

## Breadboard model

`Hole` and `Strip` addressing exactly matches the Glossary. `src/planner/layout/breadboard-model.ts` exposes:

```ts
export interface BreadboardGrid { columns: number; headerFirstColumn: number; railRows: readonly ("+" | "-")[]; }
export function gridOf(board: IGORBoardProfile): BreadboardGrid; // throws if physical.breadboard.grid is null -> caught by planBuild as BOARD_GRID_UNKNOWN
export function stripOf(hole: Hole): string; // stable strip key: main `${breadboard}:${column}:${half}`, rail `${breadboard}:${rail}`
export function neighbourColumns(hole: Hole): Hole[]; // one column left/right, same breadboard
export function acrossGap(hole: Hole): Hole | null; // same column, other half
```

Header placement (Requirement 4.1) assigns column `i+1` (1-indexed) to the pin at reading-order index `i` of each header, row `e`, half `t`, on Breadboard A for the left header and Breadboard B for the right header. Part placement (Requirement 4.2–4.4) walks parts in Stage order (computed by `stages/group.ts` first — Requirement 6 happens logically before 4.2's "in Stage order" wording, so `assemble.ts` computes Module grouping before calling `layout/place.ts`), translating each part's `Footprint` (origin at the first free column outside the header block) and falling back to the next column / other breadboard on collision, exactly as 4.3 states. `lead-terminal` placements (Requirement 3.3) use the same free-column search but allocate one hole per lead with no fixed relative offset between leads (they are independent terminals, matching a flying-lead part's physical reality).

Wire endpoint allocation (Requirement 4.5–4.7) picks, for each connection, the first free hole in the Strip of each resolved endpoint (main-row holes before rail holes within a Strip, by ascending row letter, to keep the pick deterministic and independent of input order) and records the per-connection `Wire`; rail endpoints additionally get one `Feeder_Wire` per breadboard that uses the rail (built once, in `stages/group.ts`'s `S0`).

## Footprint facts

`src/planner/footprint/read.ts`:

```ts
export function footprintOf(card: IGORPartCard, variantId: string | null): Footprint | null;
export function collectUnverifiedFacts(card: IGORPartCard, footprint: Footprint | null, grid: { boardOrigin: "ai-draft" | "measured" | null }): UnverifiedFact[];
```

`footprintOf` reads `variant.footprint ?? card.physical.footprint`, returning `null` when absent (triggering `FOOTPRINT_UNKNOWN` for mount `breadboard` parts, per Requirement 3.2). `collectUnverifiedFacts` copies the card/board id and the hand-check ids that the schema's new `affects` array lists for that field into `BuildGuide.unverified_facts`, per Requirement 3.6; it reads `affects`, never writes to `trust`.

## Wire colours and length classes

`src/planner/layout/wires.ts` implements the fixed table of Requirement 5.2 as a pure function of net role (read from the `Netlist`'s `klass`, resolved the same way `src/rules/netlist.ts` already classifies nets — ground/supply-3v3/supply-5v/signal — plus role detection for I2C SDA/SCL via the card pin `role` fields `i2c-sda`/`i2c-scl`):

```ts
const FIXED_COLOUR: Record<"ground" | "supply-3v3" | "supply-5v" | "i2c-sda" | "i2c-scl", string> = {
  "supply-5v": "red", "supply-3v3": "orange", ground: "black", "i2c-sda": "blue", "i2c-scl": "yellow",
};
const SIGNAL_PALETTE = ["green", "white", "purple", "grey", "brown", "pink"] as const;
```

Other signal nets are assigned the next unused palette colour in order of first use (Requirement 5.2's "in order of the first use of the net" — tracked by a `Map<net name, colour>` populated as wires are built in Wire-id order, which is itself Step order per Requirement 5.1, so the result does not depend on array input order). Length class (Requirement 5.3) is `long` for any cross-breadboard wire, else `short`/`medium`/`long` by a column-distance threshold table derived from `board.physical.pitch_mm`/`row_spacing_mm` (no numeric literal electrical limit is involved here — Requirement 15.7 is about electrical limits, not physical distance buckets, so a fixed small table of hole-count thresholds, e.g. ≤4 columns short, ≤12 medium, else long, is acceptable structural data, documented once in this file and in code comments, not an electrical limit).

## Stage and step ordering

`src/planner/stages/group.ts` computes `Module`s (Glossary definition: one non-passive part plus passives that touch only it, board pins, or rails; a shared passive joins the lowest-ref Module) by a union-find over parts keyed on "touches only this non-passive, or a rail/board pin" — same union-find technique as `src/rules/netlist.ts`'s `UnionFind`, a new small instance local to this file (not reusing the rules one, since it unions parts, not netlist nodes; still mirrors the pattern per the "simpler than the code" principle, not duplicated production logic).

Stage order (Requirement 6.3): topological by `hosts` (a host Module's Stage comes before its guest's, exactly mirroring `findHosts` in `src/rules/gates/generate.ts`, called here via the newly exported `buildCircuit`'s sibling data — the Planner recomputes `hostOf` locally from `resolved.parts`/`resolved.connections` using the same rule the generator uses, stated in Requirement 6.3, because `hostOf` itself is private to `generate.ts` and not required to be exported: re-deriving a two-line lookup from public `ResolvedPlan` data is not "a second pin chooser", it is reading the same public facts), then ascending ref.

Step assembly (`stages/steps.ts`) emits the fixed order of Requirement 6.4 for every Stage and Sub_Stage (Requirement 7.5): `unplug`, then each part's `confirm-labels` + part-alone gates, then `place-part` per part, then `place-wire` per Wire of the Module, then unpowered Gates (placed per Requirement 8.4), then `plug-in`, then powered Gates, then self-test Gates, then `stage-done`. `S0` (Requirement 6.1) holds only Feeder_Wires and the board-level `board-short:<rail>` gates (repeated per later Stage per Requirement 8.5) and has no parts to place.

## `order_before` across phases (Requirement 7)

`stages/order-before.ts` reads each `GateRequirement.order_before` as "this Gate comes before the step that places the Wire of the target Gate" (7.1), finds that Wire by matching the target Gate's two probe nodes (via `probeNode`) against each connection's two resolved endpoint node keys (7.2), and:

- phase `part-alone`/`unpowered` (7.3): inserts the source Gate's step directly before the target Wire's `place-wire` step, in the same Stage;
- phase `powered`/`self-test` (7.4): moves the target Wire into a new Sub_Stage following the Stage, places the source Gate among the parent Stage's powered Gates, and (7.6) moves into the Sub_Stage every unpowered Gate whose reading (per `evaluateGate` on the As_Built_Circuit) only becomes decided once that Wire is placed — tested by literally evaluating the gate's reading on the circuit with and without that Wire and checking `readingMatches`/`undecided` differs, using the already-public naive meter, not a new decision procedure.

Missing target (7.7) raises `ORDER_TARGET_MISSING`; an unmatched Wire (7.8) raises `ORDER_TARGET_NOT_A_WIRE`. Both stop the pipeline (return from `entry.ts` before further stages run), consistent with Requirement 1.4's "no partial guide".

## Gate placement (Requirement 8) and the Naive_Meter (Requirement 9)

`gates/place.ts` walks each `GateRequirement` once (Requirement 8.1) and:

- `part-alone` → placed before the owning part's `place-part` step (8.3);
- `unpowered` with no `order_before` → placed directly after the earliest `place-wire` step whose resulting As_Built_Circuit gives `evaluateGate(check, ref, circuit, board)` a reading that `readingMatches(reading, expect)` (8.4), scanning steps in the Stage in step order and stopping at the first match; no match anywhere in the Stage → `GATE_NOT_DETERMINED` (8.6);
- the generic `board-short:<rail>` gate → repeated with id `${id}@${stageId}` into every later Stage's unpowered Gates (8.5);
- `powered` → after `plug-in` (8.7); `self-test` → after every powered Gate of the Stage (8.7).

`gates/reading.ts` classifies `kind` (Requirement 9.1): `continuity`/`isolation`/`resistance`/`diode` straight from `check.mode`/`expect.state` (an `isolation` kind is a `continuity` mode whose `expect.state` is `no-continuity` — distinguished for the words layer, Requirement 16, not for the meter, which only knows continuity-or-not); `rail-voltage` when `check.mode === "dc-voltage"` and both probes' As_Built nodes carry a rail/ground in their current net (9.3, interval = difference of the board profile's own rail intervals, rounded outward with the existing `roundOutward`/`REPORT_DECIMALS` helpers from `src/rules/interval.ts`, re-exported additively); `bound` when the expectation is a safety limit or a card-declared output range already supplied by the rules (9.4); `self-test`/`label-confirm` pass through unchanged. 9.2's decidedness check reuses `evaluateGate`+`readingMatches` directly — no new electrical model. 9.5/9.6: a gate of kind `continuity`/`isolation`/`resistance`/`diode` whose reading `evaluateGate` returns as `undecided` at every stage position is moved to `omitted_gates` with reason `NEEDS_SOLVER`, never guessed. 9.7 (resistance gate's reading must be the same with or without later steps) is asserted, not computed differently: `gates/reading.ts` builds the As_Built_Circuit at the gate's placed step both with and without edges/parts of later steps and asserts `evaluateGate` gives the identical `{min,max}` — a disagreement there is a planner defect caught by the P9 property test, not a user-facing code path (it cannot happen given 8.4's placement rule, because `resistanceReading`'s "direct resistors only" rule in `evaluate.ts` is already insensitive to unrelated later edges; the property test exists to guard that invariant going forward).

## Fault enumeration and ranking (Requirement 10)

`faults/enumerate.ts` enumerates, per Stage/Sub_Stage, exactly the six Fault kinds of Requirement 10.1 against that Stage's own Wires/parts (and the `S0` 3V3/VIN feeder swap): wire removed, each end one column left/right, each end across the gap, each pair of the Stage's Wires with one end exchanged, each part rotated 180°, and (only in `S0`) the two named Feeder_Wires swapped. A Fault that would place a Hole off the Breadboard is skipped (10.2). Each Fault is built by shallow-copying the As_Built_Circuit (same copy-on-write style as `buildFaults` in `coverage.ts`) and is never applied to the shared As_Built_Circuit object (10.3).

`faults/signature.ts` computes, per Gate, its `Fault_Signature`: every Fault of that Gate's Stage or an earlier Stage for which `evaluateGate` on the faulted circuit gives a reading `readingDisjoint` from the Gate's expected interval (10.4) — this is literally `gateClaims`'s test, re-used via the additive `evaluateGate`/`readingDisjoint` exports, applied against the Planner's own per-stage Fault list rather than `coverage.ts`'s plan-wide list. Ordering (10.5) is by a fixed rank table (`missing-wire` 0, `one-column-off` 1, `across-gap` 2, `swapped-wires` 3, `wrong-rail` 4, `rotated-part` 5), then Fault id ascending. Sentences (10.6) are built in `words.ts` (Requirement 16), always starting the repair instruction with "Unplug USB". Gates of kind `self-test`, `label-confirm`, `bound`, `rail-voltage` get an empty signature (10.7).

## Coverage (Requirement 11) and the Blocker

`faults/coverage.ts` classifies each Fault as a `Damaging_Fault` using only As_Built node keys before/after the fault (11.1, same definition as the Glossary — two different rails joined, a power/ground pin joined to the wrong rail, a GPIO/signal pin joined to a rail it should not touch, a polarised part reversed, or a resistor leg no longer reaching its net — each a direct comparison of `Nets.supplyRailsAt`/`root` results, reusing the additive `Nets` export). For every Damaging_Fault of a Stage/Sub_Stage, at least one part-alone/unpowered Gate of that Stage (or an earlier Stage's repeated `board-short` Gate) must hold it in its `Fault_Signature` (11.2); when none does, the Planner tries adding one `planner-isolation` unpowered isolation Gate per 11.3 (probe between the node that changed net and the rail it joins in the faulted circuit, only when the normal/faulted readings differ — tested with `evaluateGate`/`readingDisjoint` again); if that still leaves a gap, `planBuild` returns `{ ok: false }` with `GUIDE_COVERAGE_GAP` naming the Fault and Stage (11.4), and no guide is returned anywhere in the pipeline from that point on. Powered, self-test, and `label-confirm` Gates are never consulted here (11.6), matching `countsAsProtection` in `coverage.ts`.

## Unverified-card handling (Requirement 12)

The Planner adds no gate-count logic of its own: `generateGates` inside `checkPlan` already emits every gate an imported card needs (label-confirm, extra supply/ground checks, powered output-voltage checks) per `src/rules/gates/generate.ts`'s `unverifiedGates`. The Planner's only obligations are not to drop a `GateRequirement` for any reason tied to trust level (12.1 — the placement code in `gates/place.ts` has no branch on `card.trust` at all) and to place every `label-confirm` Gate in a `confirm-labels` step before the part's first `place-wire` step (12.4, already covered by the general part-alone placement rule of 8.3, since `confirm-labels` steps are exactly where part-alone Gates live per Requirement 6.4). P12 at the gate level (12.2–12.3) is therefore a consequence of correctly implementing 8.1 (one Gate per `GateRequirement`, no dropping) plus the rules module's own P12 guarantee — the property test (below) asserts the composition holds end to end through `planBuild`, which is the user-visible contract.

## Determinism (Requirement 14) and error handling

`planBuild` uses no clock, randomness, network, file, or Node-only API (14.4) — every ordering decision in the pipeline above is by a stated total order (Stage → Step → ref → connection-endpoint text → Fault id), never by object insertion order or `Map`/`Set` iteration order leaking through (every place a `Map`/`Set` is consulted, the result is sorted before being placed into the `BuildGuide`, mirroring `buildResult` in `src/rules/runner.ts`). Reordering a plan's `parts`/`connections` arrays therefore gives the identical `BuildGuide` except for... nothing observable: Wire ids and Step order are derived from sorted endpoint text (14.3), not array position, so a reordered plan gives a byte-identical guide, not merely an equivalent one; 14.3's exception clause is satisfied vacuously by this derivation rule. `entry.ts` wraps the whole pipeline in one `try { ... } catch (error) { return { ok: false, problems: [...], codes: ["PLANNER_FAILED"] } }`, where the problem names the throwing function via `error instanceof Error ? error.stack?.split("\n")[1] : ...` reduced to a plain function-name string captured by each pipeline stage, wrapping its own body in a named `try/catch` that re-throws a tagged error (`class PlannerStageError extends Error { constructor(stage: string, cause: unknown) }`) so `entry.ts` can read `error.stage` directly instead of parsing a stack trace (more robust across JS engines) — Requirement 1.6 is satisfied by this tag, not by stack-trace parsing in the shipped behaviour (the "names the function" wording is satisfied by naming the pipeline stage function, e.g. `"buildLayout"`).

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system — essentially, a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

### Property 1: No Strip holds two nets

*For all* `Plan`s that `planBuild` returns a guide for, and *for all* `Strip`s reachable from that guide's `placements` and `wires`, every pin and wire end recorded in that Strip belongs to exactly one net of the Rule_Check's netlist.

**Validates: Requirements 4.8**
**Covers testing.md: P1**
**Test file:** `tests/property/p01-strip-single-net.property.test.ts`
**Oracle:** a naive union-find over `(hole → strip key)` built directly from `guide.placements` and `guide.wires` (not from the Planner's own internal `Nets`/layout code) that groups every pin/wire-end sharing a Strip, then checks each group maps into exactly one net of `checkPlan(plan, context).netlist` (looked up by node key, independent of the Planner's implementation).

### Property 2: Replay reproduces the checked netlist

*For all* `Plan`s with no Blocker (including a plan after `acceptFixes` adds components), replaying a `BuildGuide`'s `place-part` and `place-wire` steps on empty breadboards with `replayGuide` gives a netlist whose nets have the same members as the netlist of the Rule_Check of the same (possibly fixed) plan.

**Validates: Requirements 13.3, 13.4, 13.5**
**Covers testing.md: P2**
**Test file:** `tests/property/p02-replay-netlist.property.test.ts`
**Oracle:** `checkPlan(...).netlist`, already produced by `src/rules` independently of the Planner — comparing two independently-built netlists by sorted member sets, not re-deriving either from the other.

### Property 5: No powered/self-test gate precedes its stage's continuity gates

*For all* `BuildGuide`s `planBuild` returns, and *for all* Stages and Sub_Stages, every `powered` or `self-test` Gate's step index is greater than the step index of every `part-alone` and `unpowered` Gate of the same Stage/Sub_Stage, and the `plug-in` step's index sits strictly between them.

**Validates: Requirements 7.9, 6.4, 6.7**
**Covers testing.md: P5**
**Test file:** `tests/property/p05-gate-order-power-after-continuity.property.test.ts`
**Oracle:** a plain linear scan of `stage.steps` recording the index of the `plug-in` step and the max/min indices of each gate phase by looking up `gate.phase` from the flat `guide.gates` list — three comparisons, no re-implementation of the placement algorithm.

### Property 6: Every damaging fault is caught before its stage is powered

*For all* `Plan`s with no Blocker, and *for all* `Damaging_Fault`s enumerable from a returned `BuildGuide`'s own `placements`/`wires` by the fixed six fault kinds of Requirement 10.1, at least one `part-alone` or `unpowered` Gate of that Fault's Stage or an earlier Stage has that Fault's id in its `fault_signature`; when `planBuild` instead returns `{ ok: false, codes: ["GUIDE_COVERAGE_GAP"] }`, no Damaging_Fault is left silently unguided (the problem names one).

**Validates: Requirements 11.2, 11.3, 11.4**
**Covers testing.md: P6**
**Test file:** `tests/property/p06-gate-coverage-guide.property.test.ts`
**Oracle:** an independent, brute-force fault classifier (same "damaging" definition, re-implemented directly against `As_Built_Circuit`-equivalent node sets derived straight from the guide's `placements`/`wires`, not by calling `src/planner/faults/*`) paired with a brute-force scan of every gate's `fault_signature` array — the test asserts the independent classifier's faults are a subset of the ids appearing in some gate's `fault_signature`, deliberately not sharing code with `faults/coverage.ts`.

### Property 8: Pin assignment is always legal (re-asserted on the final guide)

*For all* `BuildGuide`s `planBuild` returns, and *for all* GPIO `Assignment`s recorded in the guide, the assigned Header_Pin never is TX0/RX0/EN/a `flash_gpio` pin, is never an input-only pin used as an output, is never an ADC2 pin used for analog with `plan.wifi` true, and is never a strapping pin given to a part that can drive or pull it.

**Validates: Requirements 2.4, 2.5, 2.7**
**Covers testing.md: P8 (re-asserted at the final assignment)**
**Test file:** `tests/property/p08-pin-assignment-legality.property.test.ts`
**Oracle:** a direct re-check against the board profile's own `pins[]` entries (`class`, `roles`, `input_only`, `adc`, `strapping`) for each assignment found in the guide — the same four clauses of Requirement 2.7, written as independent boolean checks against raw board-profile data, not by calling `pinLegalityFor` (which is the code under test, reused by the Planner itself, so the test needs an independent re-statement to be a real check and not a tautology).

### Property 9: A decided gate's reading never depends on what comes after it

*For all* `BuildGuide`s `planBuild` returns, and *for all* Gates of kind `continuity`, `isolation`, `resistance`, or `diode`, the `Naive_Meter` reading of that Gate on the As_Built_Circuit at the Gate's own step is decided, lies inside the Gate's expected interval, and is unchanged when every Wire and Placement from later steps is removed from that circuit.

**Validates: Requirements 9.2, 9.6, 9.7**
**Covers testing.md: P9**
**Test file:** `tests/property/p09-reading-determined.property.test.ts`
**Oracle:** `evaluateGate`/`readingMatches` from `src/rules` (already independent of `src/planner`), called twice — once on the circuit rebuilt from every `place-part`/`place-wire` step up to and including the gate's step, once with every later step's edges/parts additionally stripped — and compared for equality; this is the same oracle the Planner itself must satisfy, which is appropriate here because the property is specifically about an invariant of that externally-defined meter model, not about the Planner's internal algorithm.

### Property 12: An imported card's guide never has fewer gates than a verified one (gate level)

*For all* `Plan`s with no Blocker that reference a real card, building the guide once with that card at `trust.level: "imported"` and once at `trust.level: "verified"` (in-memory copies only) gives a guide whose gate id set in the imported run is a superset of the gate id set in the verified run.

**Validates: Requirements 12.1, 12.2, 12.3**
**Covers testing.md: P12 (gate level, spec 3 side)**
**Test file:** `tests/property/p12-gate-count-monotonic.property.test.ts`
**Oracle:** direct set-subset comparison of the two guides' `gates[].id` lists — no electrical model is needed, since this is purely a cardinality/membership property already proven at the `checkPlan` level by spec 2's own P12 test; this test's purpose is to catch the Planner silently dropping a `GateRequirement` (e.g. by `GATE_NOT_DETERMINED` or a placement bug) that the rules did provide, which spec 2's test cannot see.

### Property 15: Determinism

*For all* `Plan`s and `Library`s, calling `planBuild` twice gives deep-equal `PlannerResult`s including array order, and serializing a returned guide with `serializeDocument(guide, "build-guide")` twice gives byte-identical text; reordering a plan's `parts` and `connections` arrays (keeping the same content) gives a byte-identical serialized guide except that `Wire` ids/`Step` order, which are derived from sorted endpoint text rather than array position, are unaffected by the reordering in the first place.

**Validates: Requirements 14.1, 14.2, 14.3, 14.5**
**Covers testing.md: Determinism (general requirement underlying every property)**
**Test file:** `tests/property/p-determinism-guide.property.test.ts`
**Oracle:** direct `deepEqual`/string-equality checks between two independently obtained results — no separate model is needed for a determinism property; the "oracle" is the definition of determinism itself (same input, same output), checked by calling the function twice and by permuting input arrays before a third call.

## Error Handling

| Failure | Problem code | Where raised | Guide returned? |
|---|---|---|---|
| Rule_Check reports a blocker | `RULES_BLOCKED` | `entry.ts`, before any pipeline stage runs | no |
| GPIO re-assertion fails pin legality | `PIN_ASSIGNMENT_ILLEGAL` | `pins/assign.ts` | no |
| Breadboard part has no Footprint | `FOOTPRINT_UNKNOWN` | `footprint/read.ts` | no |
| Board profile has no breadboard grid | `BOARD_GRID_UNKNOWN` | `layout/breadboard-model.ts` | no |
| No free column fits a part | `LAYOUT_DOES_NOT_FIT` | `layout/place.ts` | no |
| No free Hole for a Wire's Strip | `LAYOUT_NO_FREE_HOLE` | `layout/wires.ts` | no |
| `order_before` target Gate missing | `ORDER_TARGET_MISSING` | `stages/order-before.ts` | no |
| `order_before` target has no matching Wire | `ORDER_TARGET_NOT_A_WIRE` | `stages/order-before.ts` | no |
| No `place-wire` step decides an unpowered gate | `GATE_NOT_DETERMINED` | `gates/place.ts` | no |
| A Damaging_Fault has no claiming Gate after 11.3 | `GUIDE_COVERAGE_GAP` | `faults/coverage.ts` | no |
| Replayed netlist differs from the Rule_Check netlist | `REPLAY_MISMATCH` | `entry.ts`, after `assemble.ts` | no |
| Any pipeline stage throws | `PLANNER_FAILED` (names the stage) | `entry.ts` catch block | no |

Every row returns `{ ok: false }` with no guide, matching Requirement 1.4's "no partial guide". `entry.ts` is the single place that decides the final shape of `PlannerResult`; no other file returns a `PlannerResult` directly, which keeps the "no partial guide" guarantee enforceable by inspection of one function.

## Testing Strategy

**Unit tests** (one file beside its module, `*.test.ts`), covering specific examples and edge cases that a property test would only reach by chance:

- `pins/assign.ts`: a rail endpoint resolved to the correct header per 2.2/2.3 tie-break; the `PIN_ASSIGNMENT_ILLEGAL` problem's shape when forced by an injected illegal plan.
- `footprint/read.ts`: a card with `footprint: null` gives `FOOTPRINT_UNKNOWN`; an `ai-draft` footprint's hand-check ids land in `unverified_facts`.
- `layout/place.ts` and `layout/wires.ts`: header placement for both breadboards (plant-alarm); collision fallback to the next column (a synthetic plan with many parts); `LAYOUT_DOES_NOT_FIT` when forced.
- `stages/group.ts` / `order-before.ts`: HX711 + bridge Module grouping and host-before-guest ordering (ultrasonic-distance has no host/guest pair, so a synthetic two-part fixture is used); the divider-tap `order_before` case from `ultrasonic-distance.igor.json` is used as a worked example (2.2k/3.3k divider, arithmetic in a comment, matching `electrical-safety.md`'s worked-example convention) to exercise 7.3's "comes before the target wire's place-wire step" directly.
- `gates/place.ts` / `gates/reading.ts`: `GATE_NOT_DETERMINED` forced by a synthetic plan with an isolated passive; `NEEDS_SOLVER` omission for a gate needing a bridge network (two resistors in parallel to the same two nodes with no direct pair — forces `undecided` in `resistanceReading`).
- `faults/*`: the fixed fault kinds enumerated against a two-wire synthetic Stage, by hand-checked expected ids.
- `replay.ts`: header tie (`provides` folding) with a synthetic two-pin-same-provides board fragment.
- Each of the three buildable example plans and `weather-station.igor.json` (as stored, and with DS1's variant set) gets one example test asserting `planBuild(...).ok` and comparing the guide (or the blocked result's codes) byte-for-byte against its stored fixture under `tests/fixtures/guides/` — this is also how Requirement 17.5 ("compare byte for byte, fail on any difference") is implemented, as a Vitest `toBe` against the fixture file's text run through `serializeDocument`.

**Property tests**: fast-check, Vitest, minimum 100 iterations configured (this repo's `fcParams()` helper already floors every property test at 500 local / raised in CI per `testing.md`; the Planner's property tests reuse `fcParams()` and `loadRealLibrary()` exactly as spec 2's property tests do, and reuse `arbRulePlan` from `tests/property/arbitraries/rule-plan.ts` — generating a valid `IGORPlan` from real library cards is already solved there and must not be re-implemented). Each test file is tagged in its header comment:

```
// Feature: planner, Property N: <title>
// **Validates: Requirements X.Y, ...**
```

Both approaches are necessary: unit tests pin down the handful of fixed example plans and forced-error branches that `testing.md` and the requirements call out by name; property tests cover the breadth of plans, footprints, and faults no fixed example set can enumerate.
