# Design Document

## Overview

`render-guide-print` turns the planner's `BuildGuide` into the three things a builder actually sees: the guided build (`app/build/[id]`), the printable wiring pack (`app/pack/[id]`), and the front door that gets a pasted or starter plan to a drawing in the fewest possible screens (`app/page.tsx`). The module is pure view-model code in `src/render`; pages only call its functions and render the result.

The central move of this spec is a replacement, not an addition: `src/render/guide.ts` (`Stage.items` of hand-made `Step | Gate`, string hole ids, a `DevkitPlacement`) is retired as the thing the app reads, and every screen is derived directly from the planner's `BuildGuide` (`placements`, `wires`, `stages[].steps[]`, `gates`). The breadboard topology (`Hole`, `Strip`, `holeId`, `stripOf`, `gridOf`, …) already lives in `src/planner` per the 2026-11-29 director decision recorded in `structure.md`; `src/render/breadboard/geometry.ts` already imports it and keeps coordinates only. This spec finishes that reconciliation for the parts of `src/render` that still read the hand-made shape (`scene.ts`, `breadboard-view.tsx`, the app pages) and keeps `guide.ts`, the fixture and their tests as a permanent drawing-only regression check, per Requirement 1.5–1.6.

Where the planner does not yet export what the drawing needs (`planBuild`, behaviour data, per-step callouts, a wider `Suspect`, a signal-palette hex mapping, a replay/occupancy helper), the gap is named in requirements.md (G1–G9) and worked around inside `src/render` only as a stated, documented stopgap — never by inventing a planner shape.

## Architecture

```mermaid
flowchart LR
    subgraph planner [src/planner]
        BG[BuildGuide]
        TOPO["Hole / Strip / gridOf / stripOf / holeId"]
    end
    subgraph render [src/render — pure]
        GEO[breadboard/geometry.ts]
        SCENE[breadboard/scene2.ts]
        BENCH[benchView]
        STEP[stepView]
        GATE[gateView]
        PACK[packView]
        REDUCER[playerReducer]
        CODEC["encodeState / decodeState"]
    end
    subgraph views [React — breadboard-view.tsx etc.]
        SVG[BenchView SVG]
    end
    subgraph app [app/ — thin pages]
        FRONT[app/page.tsx]
        BUILD["app/build/[id]"]
        PACKPAGE["app/pack/[id]"]
        CHECK[app/check]
    end

    BG --> BENCH
    BG --> STEP
    BG --> GATE
    BG --> PACK
    TOPO --> GEO
    GEO --> SCENE
    SCENE --> BENCH
    BENCH --> SVG
    STEP --> BUILD
    GATE --> BUILD
    REDUCER --> BUILD
    CODEC --> BUILD
    PACK --> PACKPAGE
    FRONT -->|checkPlan, acceptFixes, planBuild| BG
```

`src/render` imports only the public entries of `src/parts`, `src/rules`, `src/planner`, and — per Decision D1 below — `src/lab`. `app/*` pages hold no electrical logic: they call `checkPlan` → `acceptFixes` → `planBuild`, then pass the result to the view-model functions and render what comes back.

## Components and Interfaces

### Mapping table: `src/render/guide.ts` → `BuildGuide`

Every field of the hand-made guide maps to exactly one field of the planner's `BuildGuide`, or is marked dropped with a reason. This table is the authority for Requirement 1.4; `src/render/guide.ts` itself is untouched and kept as the regression fixture's shape (Requirement 1.5–1.6).

| `guide.ts` field | `BuildGuide` field | Notes |
|---|---|---|
| `HoleId` (string, e.g. `B.e5`) | `Hole` (`MainHole \| RailHole`, structured) | Addressed by breadboard, column, half, row, or breadboard, rail, index — never parsed from a string (Requirement 1.3). `holeId`/`parseHoleId` from `src/planner` convert for drawing and for stable React keys only. |
| `NetName` (string) | `placementHole.net`, `wire.net` | Unchanged in shape; now sourced from the guide instead of invented. |
| `DevkitPlacement` | `placements[]` where `kind === "board"` | The board placement's `holes[]` give every header pin's hole; `ref: null` identifies it. |
| `DevkitPlacement.headers[].firstHole` | derived from `placements[board].holes[]` grouped by header prefix in `pin_id` (`"header.label"`) | No separate "first hole" field exists; the Render_Module derives header grouping from the board profile's header order, not from a planner field (see G3). |
| `DevkitPlacement.usbEnd` | *(dropped — reason: not carried by the guide)* | Derived instead from the board profile's `physical.breadboard.mount` via `src/planner`'s `collectBoardFacts`, read once by the Render_Module. Not a `guide.ts`-shaped field. |
| `WirePlacement` | `Wire` (`wires[]`) | `id`, `from`, `to`, `colour`, `net` map directly. |
| `WirePlacement.colour` (named colour) | `Wire.colour` (string) | Same shape; the Render_Module's own `SIGNAL_PALETTE` hex lookup (imported from `src/planner`) replaces the old closed union (see G5). |
| `WirePlacement.signalIndex` | *(dropped — reason: superseded)* | `Wire.colour` already carries the specific colour string; no separate index is needed once the palette lookup is keyed by colour name. |
| `WirePlacement.via: "channel"` | *(dropped — reason: not modelled by the planner)* | `wirePath` keeps one routing rule (direct arc) per G5; a future planner `via` field would be additive, not a reinterpretation of this one. |
| `LegPlacement` | `placementHole` (`pin_id`, `hole`, `net`) | `pin` → `pin_id`. |
| `PartPlacement` | `placements[]` where `kind === "footprint" \| "lead-terminal"` | `ref`, `part` (card id, read via the plan) map through; `legs` → `holes[]`. |
| `StepAction.kind: "boards"` | implicit: the first `place-part` step whose placement `kind === "board"` has no predecessor | No separate "lay down the boards" step kind exists in the schema; the Render_Module synthesises this screen as a leading pseudo-step from the presence of board placements. |
| `StepAction.kind: "devkit"` | `step.kind === "place-part"` where the step's `ref` resolves to the board placement | Same step kind as any other part; the Render_Module distinguishes it by placement kind, not a separate action tag. |
| `StepAction.kind: "part"` | `step.kind === "place-part"` | `ref` maps directly; the placement is looked up by `ref`. |
| `StepAction.kind: "wire"` | `step.kind === "place-wire"` | `wire_id` maps directly. |
| `StepAction.kind: "plug-usb"` | `step.kind === "plug-in"` | Direct rename. |
| `StepAction.kind: "alive"` | *(dropped — reason: not a step kind)* | "It's alive!" is the Render_Module's own terminal screen, shown after the last `stage-done` step, not a `BuildGuide` step (see G2). |
| `Step.id` | `step.id` | Direct. |
| `Step.text` | `step.text` | Direct (steps that carry `text`); `gate` and some other kinds derive their sentence from `gateView`/`stepView` instead (see Gate below). |
| `Step.hint` | `step.hint` (`place-part`, `place-wire` only) | Direct where present; absent on other step kinds. |
| `Step.callouts` | *(dropped — reason: not carried; derived)* | The Render_Module derives callout holes from the step's own placement/wire holes (see G3) — there is nothing to additionally specify. |
| `Suspect` (`wire \| part \| rail \| pin`) | `Suspect` (`{wire} \| {ref}`) | Narrower (see G4). The Render_Module uses only the two planner-supported kinds; drawing code that marked a rail hole or a bare board pin is removed. |
| `FaultSignature` | `faultEntry` (`fault_signature[]`) | `id`→`id`, `reading`→derived text from `faulted_reading`, `text`/`fromCard`→`sentence`+`fix` (already resolved text, no card lookup needed in the Render_Module), `suspect`→`suspect`, `shouldBe`→`should_be`. |
| `ProbeAt` (`hole \| pin \| leg`) | `Probe` (`hole \| {body} \| null`) | Narrower (see G8). The Render_Module draws a `{body}` probe on the named part and a `null` probe as text-only, using `red_probe`/`black_probe` for the words. The `{pin}` and `{leg}` forms are retired; a board-header probe is now expressed as a `MainHole`/`RailHole` the board placement owns, and a part-leg probe as a `{body}` probe naming the ref. |
| `Gate.id`, `.title`, `.red`, `.black`, `.redText`, `.blackText`, `.why`, `.faults` | `gate.id`, `.title`, `.red`, `.black`, `.red_probe`, `.black_probe`, `.why`, `.fault_signature` | Direct. |
| `Gate.phase: "unpowered"` | `gate.phase` (`part-alone \| unpowered \| powered \| self-test`) | Superset; the Render_Module's gate-order check (R5) treats `part-alone` and `unpowered` alike as "must pass before power". |
| `Gate.mode: "continuity" \| "resistance"` | `gate.kind` (`continuity \| isolation \| resistance \| diode \| rail-voltage \| bound \| self-test \| label-confirm`) | Superset; `gateView` reads `kind` and picks the matching meter-icon mode, adding diode and rail-voltage modes the hand-made shape never drew. |
| `Gate.expectFrom` | `gate.expect` (resolved `Expectation`, already computed) | Simplified: the guide already carries the resolved reading: `gateView` reads it directly and computes nothing (Requirement 5.6). |
| `Gate.toleranceFrom` | *(dropped — reason: folded into `expect`)* | The resolved `expect` already reflects card tolerance; no separate lookup is needed. |
| `Gate.hold` | *(dropped — reason: not carried; planner gap)* | No field exists for "hold this button while reading" (see G3). Recorded as a planner gap, not invented; `gateView` falls back to the gate's `user_action` text, which may already say this in words. |
| `BuildGuide.id`, `.title` | `plan_title`, synthesised id from the starter/`local` route param | The planner guide has no separate `id`; the Render_Module uses the route's `[id]` for navigation and `plan_title` for display. |
| `BuildGuide.plan` | *(dropped — reason: not carried by the guide)* | The plan the page already has in hand (from `planBuild`'s input or the URL fragment) is threaded through separately; the Render_Module never re-derives it from the guide. |
| `BuildGuide.provenance` | *(dropped — reason: spec-local bookkeeping)* | No longer needed once the app stops reading the hand-made shape; every live guide is planner output. |
| `BuildGuide.trustNote` | derived from `unverified_facts`, `notes`, and each used card's `trust.level` | No single field; `benchView`/`packView` build the sentence from these per G6. |
| `BuildGuide.stages[].id`, `.name` | `stages[].id`, `.title` | Direct rename. |
| `BuildGuide.stages[].items` | `stages[].steps` plus `gates` (joined by `gate_id` on `step.kind === "gate"`) | The planner keeps gates in a flat top-level array referenced by id from a `gate` step; the Render_Module resolves the reference when it needs the full `Gate` object for a `gate` step. |
| `BuildGuide.alive` | `plan.behavior` (read by the Render_Module, not the guide) | See G2: no `alive` block on `BuildGuide`; the Render_Module reads the plan's own `behavior` block for the blink time, button ref and LED ref shown on the final screen. |
| `BuildGuide.judgeDemo` | *(dropped — reason: owned by spec 5)* | The judge path's start screen and injected fault are passed as query parameters by the `/lab` route (spec 5), not carried on the guide. |

### Module shape

All functions below are pure: no React import, no DOM type, no `fetch`, no clock, no randomness. Each takes the `BuildGuide`, the `Library` and/or `IGORBoardProfile` it needs, plus whatever index or state identifies "where we are", and returns a plain data object. React components (`breadboard-view.tsx` and new `*-view.tsx` files) only render these objects.

```ts
// src/render/bench-view.ts
export function benchView(
  guide: BuildGuide,
  library: Library,
  profile: IGORBoardProfile,
  stepIndex: number,
): BenchView;

export interface BenchView {
  boards: DrawnBoard[];              // breadboards placed up to stepIndex
  devkit: DrawnDevkit | null;
  parts: DrawnPart[];                // each with its chosen DrawingFamily and pin labels
  wires: DrawnWire[];
  highlighted: { kind: "part" | "wire"; id: string } | null;
  faded: ReadonlySet<string>;        // ids not highlighted
  probes: { red: DrawnProbe | null; black: DrawnProbe | null };
  callouts: Hole[];
  suspect: Suspect | null;           // marked fault target, when the screen is a failed gate
  camera: Box;                       // one frame containing every highlighted hole and callout
  trustBanners: { ref: string; text: string }[]; // Requirement 4.10 / P12
}

// src/render/step-view.ts
export function stepView(guide: BuildGuide, stepIndex: number): StepView;

export interface StepView {
  sentence: string;                  // one instruction, "Unplug USB." prefix where required
  hint: string | null;
  kind: "unplug" | "confirm-labels" | "place-part" | "place-wire" | "gate" | "plug-in" | "stage-done" | "alive";
  canGoNext: boolean;                // false when this is an unpassed gate
  canGoBack: boolean;
  unverifiedFacts: { sourceId: string; handCheckIds: string[] }[]; // Requirement 5.10 fold
}

// src/render/gate-view.ts
export function gateView(guide: BuildGuide, gateId: string, result: GateResult | null): GateView;

export interface GateView {
  title: string;
  mode: Gate["kind"];
  redText: string;
  blackText: string;
  expectedReadingText: string;       // from gate.expect, computed nowhere else
  requiresReading: boolean;
  faults: { rank: number; sentence: string; fix: string; suspect: Suspect }[]; // planner order, most likely first
  protectsAgainst: readonly string[] | null;
}

// src/render/pack-view.ts
export function packView(guide: BuildGuide, library: Library, profile: IGORBoardProfile): PackView;

export interface PackView {
  stagePages: {
    stageId: string;
    title: string;                   // "STEP n/N — part + part"
    bench: BenchView;                // benchView at the stage's last step
  }[];
  wireList: { wireId: string; pins: string; colour: string; lengthClass: Wire["length_class"] }[];
  testSheet: { gateId: string; title: string; probes: string; passRange: string; readingNeeded: boolean }[];
  trustBanners: { ref: string; text: string }[];
}

// src/render/player-reducer.ts
export interface PlayerState {
  stepIndex: number;
  gateResults: ReadonlyMap<string, "pass" | "fail" | "skipped">;
  benchMode: "drawing" | "lab";
}
export type PlayerEvent =
  | { type: "next" }
  | { type: "back" }
  | { type: "gate-result"; gateId: string; result: "pass" | "fail" | "skipped" }
  | { type: "goto"; stepIndex: number };

export function playerReducer(guide: BuildGuide, state: PlayerState, event: PlayerEvent): PlayerState;
export const FRESH_STATE: PlayerState; // step 0, empty results, default bench mode

// src/render/state-codec.ts
export function encodeState(state: PlayerState): { fragmentPlan: string; query: string };
export function decodeState(fragment: string | null, query: string | null, guide: BuildGuide | null): PlayerState;
```

`benchView`'s drawn occupancy (Requirement 8.1) is computed by a new `src/render/breadboard/scene2.ts` which replaces `scene.ts`'s guide-shaped `sceneAt`/`flattenGuide` with planner-shaped equivalents (`flattenBuildGuide`, `sceneAtStep`) built on `placements`, `wires` and the planner's `Hole`/`Strip` functions. `geometry.ts` is unchanged (it already reads planner topology); `breadboard-view.tsx` is updated to take a `BenchView`, `StepView` and `GateView` instead of the old guide types.

### Drawing families

`chooseFamily(card: PartCard): DrawingFamily` is a pure lookup over `card.interface.type`, `card.physical.mount`, `card.physical.connector` and pin count — never over `card.id`. One family per shape of part, each with its own small SVG builder:

| Family | Chosen when | Example cards |
|---|---|---|
| `two-lead-passive` | `interface.type === "passive"`, 2 pins, not polarised | resistor |
| `polarised-two-lead` | `interface.type === "load"` with `polarized: true`, or `passive_kind: "capacitor"`/`"diode"` | led-5mm, capacitor-electrolytic |
| `button` | `physical.mount === "breadboard"`, 4 legs, `interface.type === "digital"`, `active_level` present | push-button |
| `breakout-module` | `physical.connector === "male-header"`, pin count ≥ 3, `physical.mount === "breadboard"` | hc-sr04, bme280, ssd1306-oled-i2c, hx711, mpu6050-gy521, active-buzzer |
| `flying-lead-device` | any `placements[].kind === "lead-terminal"` | load-cell-4wire, soil-moisture-capacitive |
| `servo` | `interface.type === "pwm-in"` | sg90 |
| `labelled-box` (fallback) | `physical.body_mm` is `null`, or the card matches none of the above | — |

`potentiometer-10k` is a `breakout-module` shape (3-pin header) despite being a passive; family selection reads `physical.connector`/pin count first for board-mount devices, falling to `interface.type` only for 2-leg discretes. This gives all 14 cards in `data/parts/` a non-box family, satisfying Requirement 4.7 / R7.

## Data Models

The Render_Module introduces no new persisted data — no new JSON Schema, no new `data/` files. The only new *runtime* shapes are the view models above and two small internal types:

```ts
// src/render/breadboard/signal-colour.ts
export function signalHex(colour: string): string; // looks up src/planner's SIGNAL_PALETTE, falls back to a neutral grey with a console warning in dev only

// src/render/drawing-family.ts
export type DrawingFamily =
  | "two-lead-passive" | "polarised-two-lead" | "button"
  | "breakout-module" | "flying-lead-device" | "servo" | "labelled-box";
export function chooseFamily(card: PartCard): DrawingFamily;
```

`PlayerState`'s URL encoding (Requirement 7):

- Fragment: `#plan=<base64url(serializeDocument(plan))>` — present only for `local`.
- Query: `?step=<n>&g=<gateId>:<p|f|s>,<gateId>:<p|f|s>,...&m=<drawing|lab>` — `g` entries omitted for gates with no result yet; `m` omitted when it is the default.

`decodeState` validates the decoded plan against the plan schema (reusing `src/parts`' `validateDocument`) before trusting it; any failure (bad base64, bad JSON, schema failure, unknown gate id, out-of-range step) returns `FRESH_STATE` and never throws (Requirement 7.5). When the decoded step index sits beyond the first unpassed gate in the decoded results, `decodeState` clamps the index to that gate's step (Requirement 7.8).

## Decision for Arun

**D1. `src/render` imports `src/lab`.** `src/render/virtual-bench.ts` (and its test) imports `measure`, `applyFault`, `enumerateFaults`, `faultApplies`, `faultMatters`, `faultTarget`, `meetsExpect`, `Bench`, `Fault`, `MeterExpect`, `MeterReading` from `src/lab`. The brief's dependency diagram writes `render` importing `parts`, `rules`, `planner`, `lab` — so by that text the import is *inside* the stated direction. `structure.md`'s own diagram, under the director decision of 2026-11-29, orders the modules `parts → rules → planner → lab → render`, which likewise allows `render` to depend on `lab`. The brief for this spec separately calls the import "outside the dependency diagram in `structure.md`" and asks for the decision to be recorded rather than resolved here.

This spec takes no side and changes no code or steering file to settle it: `virtual-bench.ts` keeps its import, the Render_Module's new files (`bench-view.ts`, `step-view.ts`, `gate-view.ts`, `pack-view.ts`, `player-reducer.ts`, `state-codec.ts`, `scene2.ts`) do not import `src/lab` at all (they only read `BuildGuide`, not the Virtual Lab's simulated readings), and this decision is flagged for Arun to confirm in the checkpoint review. If Arun says the import should not exist, the fix is to move `virtual-bench.ts` itself into `src/lab` or behind an adapter in `app/lab` in a later spec — not a change this spec makes.

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system — essentially, a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

### Property 1: Full traversal visits every step exactly once (R1)

*For all* Build_Guides, driving `playerReducer` from `FRESH_STATE` by repeatedly sending `"next"` (and, at each gate step, a `"gate-result"` event of `"pass"`) until no further `"next"` advances the state, the sequence of `stepIndex` values visited SHALL equal the guide's own step list, each index visited exactly once, in the guide's order.

**Validates: Requirements 6.4**
**Oracle:** the flattened step list of the `BuildGuide` itself (`stages.flatMap(s => s.steps)`), compared against the trace of `stepIndex` the reducer produces.

### Property 2: No drawn strip mixes two nets (R2)

*For all* Build_Guides and *for all* steps of that guide, grouping the holes `benchView` draws at that step by planner `Strip` SHALL never place a hole carrying one net in the same strip as a hole carrying a different, non-null net.

**Validates: Requirements 8.2**
**Oracle:** the netlist produced independently by `checkPlan` for the guide's own plan (not `benchView` itself, per Requirement 13.3).

### Property 3: Every highlight exists in the guide and the drawing (R3)

*For all* Build_Guides and *for all* steps whose action is `place-part` or `place-wire`, the ref or wire id that step highlights SHALL appear in `guide.placements` or `guide.wires` respectively, and SHALL appear in `benchView(...).parts` or `.wires` at that step.

**Validates: Requirements 8.3**
**Oracle:** `guide.placements` / `guide.wires` membership.

### Property 4: Drawn pin labels match the card or the profile (R4)

*For all* placements the planner can produce from the library's cards and board profile, *for all* pins of that placement, the pin label `benchView` draws SHALL equal the matching card's `pins[].label` (for a part placement) or the board profile's header label (for the board placement), character for character.

**Validates: Requirements 4.9**
**Oracle:** the card's `pins[].label` / the board profile's `headers[].pins` text, read directly, never through `benchView`'s own rendering path.

### Property 5: No powered or self-test screen before its stage's checks pass (R5)

*For all* Build_Guides and *for all* sequences of player events (including sequences that attempt `"goto"` past a gate, or that send `"next"` without a passing `"gate-result"`), no state the reducer ever returns SHALL have `stepIndex` pointing at a `plug-in` step, a `powered`-phase gate, or a `self-test`-phase gate of a stage unless every `part-alone` and `unpowered` gate of that same stage already has a result of `pass` or `skipped` in that state.

**Validates: Requirements 6.5**
**Oracle:** the stage/phase structure of the guide itself — for each reached state, recompute which gates of its stage are `part-alone`/`unpowered` and check their recorded results.

### Property 6: State codec round-trips valid state and fails safe on garbage (R6)

*For all* valid `PlayerState` values `s`, `decodeState(encodeState(s).fragmentPlan, encodeState(s).query, guide)` SHALL equal `s` (up to the step-clamping rule of Requirement 7.8). *For all* strings that are empty, truncated, non-base64url, non-JSON, schema-invalid, or oversized, `decodeState` applied to that string SHALL return `FRESH_STATE` and SHALL throw no error.

**Validates: Requirements 7.4, 7.5**
**Oracle:** the input `PlayerState` itself, for the round-trip half; `FRESH_STATE`, for the fail-safe half.

### Property 7: Every Starter_Plan draws with a real family (R7)

*For each* of the seven Starter_Plans, after `acceptFixes` and (for `weather-station`) after its default variant is chosen, `planBuild` SHALL return a `Build_Guide`, and *for every* placement in that guide, `chooseFamily` applied to its card SHALL return a value other than `labelled-box` whenever that card's `physical.body_mm` is non-null.

**Validates: Requirements 9.1, 9.2**
**Oracle:** the 14 cards in `data/parts/`, each checked for `physical.body_mm` presence. Tested as a fixed example test over the seven named plans (finite input set, per requirements.md 13.2), not a generated property test.

### Property 8: Pack view counts match the guide (R8)

*For all* Build_Guides, `packView(guide, library, profile)` SHALL produce exactly one stage page per entry of `guide.stages`, exactly one wire-list row per entry of `guide.wires`, and exactly one test-sheet row per entry of `guide.gates`.

**Validates: Requirements 10.7**
**Oracle:** `guide.stages.length`, `guide.wires.length`, `guide.gates.length`.

### Property 9: An imported card never loses screens (P12)

*For all* plans and *for all* parts in those plans, comparing the `Build_Guide` built with that part's card at `trust.level: "imported"` against the `Build_Guide` built from the same plan with that one card's `trust.level` changed to `"verified"` (all else equal): the imported guide SHALL show a trust banner and a `confirm-labels` step for that part's ref before the first `place-wire` step naming a wire touching that part, and the count of gate steps whose gate's `ref` equals that part's ref SHALL be greater than or equal to the count in the verified guide.

**Validates: Requirements 4.10, 5.9, 10.9, 11.1, 11.2**
**Oracle:** the same plan rebuilt with the Library's one card forced to `trust.level: "verified"` — a metamorphic comparison, not a fixed expected count.

## Error Handling

- **Unreadable plan in the URL fragment** (Requirement 7.6): `decodeState` treats a fragment that does not decode to a schema-valid plan exactly like any other garbage input — returns `FRESH_STATE`; the page then shows the existing "no plan was found" sentence with a link to the Front_Door, the same message used for an unreadable paste (Requirement 3.7).
- **Unknown `[id]` route param** (Requirement 3.6): the build and pack pages check `[id]` against the Starter_Plan ids and the literal `local` before calling into the Render_Module; an unmatched id shows the "build was not found" sentence and never calls `benchView`/`packView` with undefined input.
- **`planBuild` returns `ok: false`** (Requirement 2.10): the Front_Door shows one sentence naming the first problem code (via `codeToTitle`/`problemText`, reused from `check-view.ts`/`problem-text.ts`) and places the full list inside a Fold; it never calls any Render_Module view function with a guide that does not exist.
- **Blocked plan with no variant to choose** (Requirement 2.13–2.14): same one-sentence-plus-fold pattern as a `planBuild` failure, reusing `buildCheckView`'s first blocker.
- **Card with missing `physical.body_mm`** (Requirement 4.6): `chooseFamily` returns `labelled-box`; `benchView` always has a drawable result for every placement, never a thrown error or an empty gap on the bench.
- **Planner gaps (G1–G9)**: each is handled as a stated, narrow fallback inside the Render_Module (documented inline where implemented) rather than a thrown error — for example G2's missing `alive` block falls back to reading `plan.behavior` directly, and an absent `behavior` block means the final screen shows "It's alive!" with no blink detail rather than failing to render.
- **`encodeState`/`decodeState` never throw** (Requirement 7.5): every decode path (base64, JSON.parse, schema validation, gate-id lookup, step-index range check) is wrapped so any failure produces `FRESH_STATE`, never an exception that would crash the page.

## Testing Strategy

**Unit and example tests** cover: the mapping table's concrete field translations (one example per row with a nontrivial transform — `DevkitPlacement.headers` derivation, `trustNote` construction, the `{body}`/`null` probe rendering); `chooseFamily` for each of the 14 cards in `data/parts/` (Requirement 4.7); the Front_Door paste path, fix line, blocked-plan sentence and `planBuild`-failure sentence (component tests, Requirement 13.5); the `/build/plant-alarm` full run-through by entering passing readings (Requirement 13.7); the 360 px `ultrasonic-no-divider` paste showing one fix line, the drawing, and the divider as its own step (Requirement 13.8); route redirects (`/build/preview` → `/build/blink-button`, `/build/preview?demo=judge` → `/lab?build=blink-button&demo=judge`); the existing `geometry.test.ts`, `blink-button-guide.test.ts`, `blink-button-engine.test.ts`, `check-view.test.ts`, `problem-text.test.ts`, `variant-choice.test.ts` kept passing as the drawing-only regression check (Requirement 1.5–1.6); the Playwright `judge-path.spec.ts` kept green with AI routes blocked (Requirement 13.6).

**Property tests** (fast-check, `fcParams()`, minimum 100 runs, one file per property under `tests/property/`, generators built from the planner's own arbitraries for `BuildGuide`, `Library`/card, and player-event sequences). R1–R8 are properties local to this spec (not rows of the project-wide P1–P14 table in `testing.md`), so their files follow the existing `tests/property/<slug>.property.test.ts` convention used by other spec-local suites (`rules-*`, `bridge-*`) rather than the `pNN-` prefix reserved for the fourteen project-wide properties:

- **Feature: render-guide-print, Property 1: Full traversal visits every step exactly once** — `tests/property/render-r1-reachability.property.test.ts`.
- **Feature: render-guide-print, Property 2: No drawn strip mixes two nets** — `tests/property/render-r2-drawn-strips.property.test.ts`, oracle from `checkPlan`.
- **Feature: render-guide-print, Property 3: Every highlight exists in the guide and the drawing** — `tests/property/render-r3-highlight-exists.property.test.ts`.
- **Feature: render-guide-print, Property 4: Drawn pin labels match the card or the profile** — `tests/property/render-r4-labels-as-printed.property.test.ts`.
- **Feature: render-guide-print, Property 5: No powered or self-test screen before its stage's checks pass** — `tests/property/render-r5-gate-order.property.test.ts`.
- **Feature: render-guide-print, Property 6: State codec round-trips valid state and fails safe on garbage** — `tests/property/render-r6-url-round-trip.property.test.ts`.
- **Feature: render-guide-print, Property 8: Pack view counts match the guide** — `tests/property/render-r8-pack-completeness.property.test.ts`.
- **Feature: render-guide-print, Property 9: An imported card never loses screens** — extends the existing `tests/property/p12-imported-gates.property.test.ts` (owned jointly with the rules/planner specs) with the Render_Module's banner/confirm-labels-screen clause, rather than adding a second P12 file.

Property 7 (R7) is implemented as the fixed example test described above, per Requirement 13.2, not a property test — listed here for completeness of the R1–R8/P12 index, not as an eighth fast-check suite.

No whole-SVG snapshot test is added anywhere in this spec, per the brief and Requirement 12.7; geometry facts (wire ends land on the correct hole, no wire crosses a part body) are asserted numerically against `benchView`'s drawn coordinates.
