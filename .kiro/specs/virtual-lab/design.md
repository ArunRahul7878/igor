# Design Document: virtual-lab

## Overview

The Virtual Lab (`src/lab`, spec 5) lets a person verify an IGOR build with no hardware. It takes the Planner's `BuildGuide`, builds the electrical circuit at a chosen step, solves it with a real DC solver, and reports what a multimeter would read. It can inject a fault so a meter check fails, then shows the fix and ends at "It's alive!".

This design is brownfield. Three things already exist and are kept:

- `src/lab/breadboard.ts`: hole and strip topology (due to move into `src/planner`).
- `src/lab/connectivity.ts`: a stand-in meter (union-find joins, one series chain of resistors, OL). It stays as the independent "same net" oracle.
- `src/lab/faults.ts`: the lab's own single-fault model (`wire-end-moved`, `leg-moved`, `wire-missing`, `part-reversed`).

New in this spec: `circuitAt`, `solveDC`, `measure` (new, four modes), `injectableFaults`, `applyFault` (circuit form), `simulateSelfTest`, `simulateRun`, the additive board-profile `internal_paths` field, a Planner export of `enumerateFaults` and `Fault`, and the `app/lab` route.

Rules decide; the AI only reads and talks. No AI call exists anywhere in `src/lab`. Every value the lab returns carries `simulated: true`, and the lab never writes `trust` or a hand check.

### Findings from reading the code

1. `src/planner/index.ts` exports the breadboard model (`gridOf`, `stripOf`, `holeId`, `neighbourColumns`, `acrossGap`, ...) but **not** `enumerateFaults` or `Fault`. Its header comment says the enumeration "joins it with task group 5" of the planner spec. This is the planner gap (task 1).
2. **Name collisions.** `src/lab/faults.ts` already exports `Fault`, `enumerateFaults` and `applyFault` (bench-level). `src/lab/index.ts` does `export *` of it. `src/render/virtual-bench.ts` already exports its own `injectableFaults(ctx, at, coverage)` and imports `applyFault`, `enumerateFaults`, `measure` from `../lab`. The new names in the brief (`applyFault`, `injectableFaults`, `measure`, `Fault`) therefore clash. Section "Name resolution" below fixes this without breaking existing tests.
3. `connectivity.ts` already exports a function named `measure(bench, red, black, ctx)`. The brief's new `measure(circuit, red, black, mode)` clashes with it. Same section.
4. The board profile has no field for internal paths. `power.rails[]` gives rail voltages and `pins[]` gives labels and `internal_pull` (boolean only), and nothing gives regulator, VIN diode or protection-diode paths as an unpowered meter sees them.

## Architecture

```mermaid
flowchart LR
  parts[src/parts] --> rules[src/rules]
  rules --> planner[src/planner]
  planner --> lab[src/lab]
  lab --> render[src/render/virtual-bench.ts]
  planner --> render
  render --> app[app/lab]
  lab -. same-net oracle .-> conn[connectivity.ts]
```

`src/lab` imports only the public entries of `src/parts`, `src/rules` and `src/planner`. It never imports `src/rules/gates/evaluate.ts` internals for the solver (requirement 4.7). The test for L1 imports `evaluateGate` from the public `src/rules` entry, in tests only.

### Data flow of one reading

```mermaid
flowchart TD
  G[BuildGuide + Library + Profile + stepIndex + Fault?] --> C[circuitAt]
  C -->|Circuit or reasons| S[solveDC]
  S -->|Solution or reason| M[measure red,black,mode]
  M --> R[Reading simulated:true]
  C --> D[simulateSelfTest / simulateRun]
  S --> D
```

### Name resolution (documented here, applied in task 1 and 2)

| Today | Becomes | Why |
|---|---|---|
| `lab/faults.ts` `Fault`, `enumerateFaults`, `applyFault`, `faultMatters`, `faultApplies`, `faultTarget`, `faultWords` | Unchanged in file. `lab/index.ts` re-exports them with a `Bench` prefix alias: `BenchFault`, `enumerateBenchFaults`, `applyBenchFault`. The old names stay exported from the file `./faults` for its own tests. | The new `Fault` is the Planner's. |
| `lab/connectivity.ts` `measure`, `meetsExpect` | Unchanged in file. Re-exported from `lab/index.ts` as `measureBench`, `meetsBenchExpect`. | The new `measure` is the solver's. |
| `render/virtual-bench.ts` `injectableFaults(ctx, at, coverage)` | Imports the renamed lab functions. Its own export keeps its name (it is a render-level function). The lab's `injectableFaults(guide, stepIndex)` is a different symbol in `src/lab`. | Keeps `virtual-bench.test.ts` and `judge-path.test.tsx` green. |

`faults.test.ts` and `connectivity.test.ts` import from the file paths, so they pass unchanged (requirement 6.2). `virtual-bench.ts` changes only its import names. This is an additive rename of the public barrel, not a behaviour change.

## Components and Interfaces

All signatures are TypeScript. Types named `IGORBoardProfile`, `Library`, `BuildGuide` come from the public entries of `src/parts` and `src/planner`.

### Circuit model (`src/lab/circuit.ts`)

```ts
export type NodeId = string; // strip id from the planner, or "gnd"

export type Element =
  | { kind: "wire"; id: string; a: NodeId; b: NodeId }
  | { kind: "resistor"; ref: string; a: NodeId; b: NodeId;
      ohms: number | null; tolerance_pct: number | null }
  | { kind: "switch"; ref: string; a: NodeId; b: NodeId; closed: boolean }
  | { kind: "diode"; ref: string; anode: NodeId; cathode: NodeId;
      vf_v: { min: number; typ: number; max: number } | null; led: boolean }
  | { kind: "vsource"; id: string; plus: NodeId; minus: NodeId; v: number | null }
  | { kind: "isource-pull"; id: string; node: NodeId; to: NodeId; ohms: number | null; v: number | null }; // internal pulls

export interface MissingValue { where: string; field: string }

export interface Circuit {
  readonly nodes: readonly NodeId[];       // sorted, deterministic
  readonly elements: readonly Element[];   // fixed order: wires, parts by ref, board sources, internal paths
  readonly missing: readonly MissingValue[];
  readonly step: number;
  readonly fault: Fault | null;            // the Planner Fault applied, for reporting only
}

export type CircuitResult = { ok: true; circuit: Circuit } | { ok: false; reasons: string[] };

export function circuitAt(
  guide: BuildGuide, library: Library, profile: IGORBoardProfile,
  stepIndex: number, fault: Fault | null,
): CircuitResult;
```

`circuitAt` rules:

- Nodes come from the Planner's strips (`stripOfId`, `holesOfStrip`). Wires and part legs map to strips; a part pin with several legs is one node.
- Resistor `ohms` is `parseValue(plan value)` (from `src/parts`), tolerance from the card (variant override first, as `connectivity.ts` does today). A non-resistor value is never invented.
- A switch is `closed` only while the gate's `user_action` holds it, determined by the card's `checks.meter[].user_action` with `state: "continuity"` (the same card data `heldJoins` reads). `circuitAt` takes the gate through the step; the gate's `user_action` is read from the guide.
- Diodes and LEDs use the card's `forward_voltage_v` (`min/typ/max`). `null` pushes a `MissingValue`.
- Board sources: each `power.rails[]` entry is a source on its header pin's strip, with `typ_v`; the GND rails are the reference node. GPIO levels and `internal_pull` come from `pins[]` and `gpio_electrical`. USB is **not** a source while the step is before the plug-in step; after it, the 5 V and 3V3 rails are sources.
- Internal paths come from the board profile (next section). Nothing is read from the lab's code.
- Never mutates its arguments. Same inputs give a deep-equal result (requirement 2.8, 2.9). Property tests deep-freeze the inputs.
- If `fault` is non-null, `circuitAt` applies it through `applyFault` after building, so the faulted and clean circuits share one construction path.

### Board internal paths: additive profile field

Add one optional property to `data/schemas/board-profile.schema.json` under `power`, not under `physical`, because it is electrical:

```json
"internal_paths": {
  "description": "How the board's own parts join its header pins as an unpowered meter sees them. Null until measured. Added by spec 5 (virtual-lab).",
  "oneOf": [
    { "type": "null" },
    {
      "type": "object",
      "required": ["origin", "same_net", "regulator_path", "vin_diode", "gpio_protection", "hand_checks"],
      "additionalProperties": false,
      "properties": {
        "origin": { "const": "ai-draft" },
        "same_net": {
          "description": "Header pins that are one metal net. Normally pins sharing `provides` (the GND pins). Listed explicitly, never inferred.",
          "type": "array",
          "items": { "type": "array", "minItems": 2, "items": { "type": "string" } }
        },
        "regulator_path": {
          "description": "The 3V3 regulator seen unpowered between VIN-side and 3V3 pin. Null if not known.",
          "type": ["object", "null"],
          "required": ["from_pin", "to_pin", "diode_mode_v", "resistance_ohm"],
          "additionalProperties": false,
          "properties": {
            "from_pin": { "type": "string" }, "to_pin": { "type": "string" },
            "diode_mode_v": { "type": ["number", "null"] },
            "resistance_ohm": { "type": ["number", "null"] }
          }
        },
        "vin_diode": {
          "description": "The diode between the USB supply and the VIN pin.",
          "type": ["object", "null"],
          "required": ["anode_pin", "cathode_pin", "vf_v"],
          "additionalProperties": false,
          "properties": {
            "anode_pin": { "type": "string" }, "cathode_pin": { "type": "string" },
            "vf_v": { "type": ["number", "null"] }
          }
        },
        "gpio_protection": {
          "description": "Protection diodes on GPIO pins as the meter sees them. Null if not known.",
          "type": ["object", "null"],
          "required": ["to_rail", "vf_v"],
          "additionalProperties": false,
          "properties": {
            "to_rail": { "enum": ["3V3", "GND"] }, "vf_v": { "type": ["number", "null"] }
          }
        },
        "hand_checks": {
          "type": "array", "minItems": 1,
          "items": { "$ref": "common.schema.json#/$defs/handCheck" }
        }
      }
    }
  ]
}
```

Notes:

- `origin` is `"ai-draft"` as a constant. A measured origin is a later human step, not this spec.
- The field is **optional**. Existing profiles (no field) and `null` both validate (requirement 3.2). `esp32-devkit-v1-30pin.json` gets `internal_paths: null` in task 2, with a note in `notes[]`. Adding a draft value is a separate, optional step; if drafted it carries at least one hand check, each `done: false`. This design does not draw numbers for it.
- The TypeScript type is generated from the schema into `src/parts/generated/`, never hand-written (requirement 3.6).
- **Fail-closed semantic.** If `internal_paths` is absent or `null`, `circuitAt` records `MissingValue{ where: "board:<id>", field: "power.internal_paths" }` and `measure` returns `unknown` for **every** probe whose result touches a board pin (requirement 3.3, the stricter reading of the brief). Probes between two breadboard holes with no board pin in any path remain decidable. A decided reading on such a board is therefore possible only for part-to-part probes.
- `validate:data` already loops over `data/boards/*.json` against the schema, so no new script is needed. A save-load-save round trip test (P11 style) covers the new field.
- A parts-library rule applies: editing the profile resets nothing, since `trust` is untouched, but the new field's `hand_checks` stay `done: false` until Arun records results.

### Solver (`src/lab/solve.ts`)

```ts
export const MAX_ITERATIONS = 50;      // named constant, comment: fixed limit for piecewise-linear convergence
export type DiodeState = "on" | "off";

export interface Solution {
  readonly voltages: ReadonlyMap<NodeId, number>;   // volts, gnd = 0
  readonly diodeState: ReadonlyMap<string, DiodeState>;
  readonly branchCurrentsMa: ReadonlyMap<string, number>; // resistors, diodes, switches, wires, sources
  readonly iterations: number;
}

export type SolveResult =
  | { ok: true; solution: Solution }
  | { ok: false; reason: "SINGULAR" | "NO_CONVERGENCE" | "MISSING_VALUE" | "NO_REFERENCE"; detail: string };

export function solveDC(circuit: Circuit): SolveResult;
```

Method:

1. **Merge ideal wires and closed switches** by union-find, so they become zero-ohm nodes (deterministic root: smallest id). Open switches are removed.
2. **Modified nodal analysis.** One unknown per merged node except the reference, one extra unknown per ideal voltage source. Stamps: resistor conductance `1/R`, source row `v+ - v- = V`.
3. **Piecewise-linear diode.** Each diode has a state. `on`: a voltage source of `vf_v.typ` in series with a small named conduction resistance `R_ON` (named constant with a comment, the one allowed non-card constant besides test current and iteration limit; see requirement 11.4). `off`: open. Start with every diode `off`. After each solve, set `on` where `v_anode - v_cathode > vf`, `off` where branch current `< 0`. Repeat until states do not change or `MAX_ITERATIONS`. If a state set repeats (cycle), return `NO_CONVERGENCE`. Iteration order over diodes is by ref, so the run is deterministic.
4. **Gaussian elimination with partial pivoting**, in `src/lab/linsolve.ts`, no dependency. A pivot with `|p| < PIVOT_EPS` (named constant) returns `SINGULAR`. It never throws and returns no partial solution.
5. **Missing values.** Any element whose needed value is `null` makes the solve return `MISSING_VALUE` with the field name (requirement 11.6) instead of guessing. A floating node (no path to the reference) is not an error by itself; it is resolved by a stated leak conductance `G_MIN`? **No.** To stay honest the design does not add a leak. Floating subnets are detected by graph search before elimination: nodes with no path to the reference are returned as `floating` in the solution and any probe on them is `unknown`.
6. No clock, no `Math.random`, no recursion over unbounded input, no network.

Float handling: node voltages are `number`. All comparisons in `measure` and in tests go through `src/rules/interval.ts` helpers or explicit tolerance constants, never `===` (requirement 5.6).

### Meter (`src/lab/meter.ts`)

```ts
export type MeterMode = "continuity" | "resistance" | "dc-voltage" | "diode";

export type Reading =
  | { kind: "continuity"; state: "beep" | "no-beep"; simulated: true }
  | { kind: "resistance"; nominal_ohm: number; min_ohm: number; max_ohm: number; state: "value" | "OL"; simulated: true }
  | { kind: "dc-voltage"; v: number; min_v: number; max_v: number; simulated: true }
  | { kind: "diode"; state: "drop" | "OL"; v: number | null; simulated: true }
  | { kind: "unknown"; reason: string; simulated: true };

/** Meter test current for diode mode, in mA. Named constant; the meter's own, not a card value. */
export const METER_TEST_CURRENT_MA = 1;

export function measure(
  circuit: Circuit, red: NodeId, black: NodeId, mode: MeterMode,
): Reading;
```

Per mode:

- **dc-voltage:** `v = V(red) - V(black)` from the powered solution. Tolerance band by re-solving at source/resistor corners from the cards (see "Worst-case"). Unpowered circuit gives 0 V and reads `v ≈ 0`.
- **resistance:** the meter injects a small test current (a stated `METER_TEST_CURRENT_MA`, same constant as diode mode), solves the circuit with **all board sources removed** (USB unplugged semantic), and reads `V/I`. Parallel paths are real here. Tolerance interval: `min_ohm`/`max_ohm` come from solving with every resistor at `-tol` and `+tol`; with resistors in both series and parallel the monotone corner is all-low and all-high, since R_equivalent is monotone in each R. Result always carries the interval, even for a single resistor (requirement 5.3).
- **continuity:** `beep` when the resistance reading `max_ohm` is below a named constant `BEEP_OHM` (the meter's own, with a comment; most meters beep near 50 Ω). Fails closed: `unknown` if the resistance is unknown.
- **diode:** drives `METER_TEST_CURRENT_MA` from red to black; if a diode path conducts, the reading is its `vf_v.typ` (plus `R_ON·I`); if the open-circuit test voltage is not enough or no path exists, `OL`. The meter's open-circuit test voltage is a named constant with a comment. Reverse direction reads `OL`.
- Any `SolveResult.ok === false` becomes `{ kind: "unknown", reason }`. A probe on a floating or missing-value node is `unknown`. `unknown` never passes (see `meetsReading`).

```ts
/** A decided reading against a gate's expectation. unknown never passes. Uses src/rules/interval.ts. */
export function meetsReading(reading: Reading, expect: GateExpect): boolean;
```

`GateExpect` is the Planner's gate `expect` (`common.schema.json#/$defs/expectation`): a state (`continuity`, `no-continuity`, diode direction) or a `{min,max}` interval. The same names are used so the guide and the lab cannot disagree (requirement 5.7).

### Faults (`src/lab/faults-planner.ts`, new file)

```ts
// Imported from the Planner public entry (added in task 1):
//   export type Fault, export function enumerateFaults(guide|layout, library, profile): Fault[]

export interface InjectableFault {
  id: string;           // the Planner's fault id
  fault: Fault;
  words: string;        // the Planner's sentence
  damaging: boolean;
  rank: number;         // the Planner's rank order
}

export function injectableFaults(guide: BuildGuide, stepIndex: number): InjectableFault[];
export function applyFault(circuit: Circuit, fault: Fault): Circuit;
export function judgeFault(guide: BuildGuide, library: Library, profile: IGORBoardProfile):
  { ok: true; fault: InjectableFault } | { ok: false; error: "NO_CATCHING_GATE"; guide: string };
```

**The Planner gap, closed.** `BuildGuide` carries only fault ids and sentences (`FaultEntry`, `fault_signature`), but the planner already exports its enumeration and the guide-level classification (task 1 added nothing). The shape:

```ts
// Already exported by src/planner/index.ts (nothing added for the lab):
export type FaultKind = "missing-wire" | "one-column-off" | "across-gap" | "swapped-wires" | "wrong-rail" | "rotated-part";
export type FaultChange =
  | { type: "remove-wire"; wire: string }
  | { type: "move-end"; wire: string; end: "from" | "to"; to: Hole }
  | { type: "swap-ends"; a: { wire: string; end: "from" | "to" }; b: { wire: string; end: "from" | "to" } }
  | { type: "rotate"; ref: string; legs: { pin: string; hole: Hole }[] };
export interface Fault {
  id: string;            // missing:W03, off:W03.from>A.d17, gap:..., swap:W03.from~W05.to, feeder-swap:W01~W02, rotate:LED1
  klass: FaultKind;
  stage: string;         // stage of the wire or part
  needs: string[];       // wires that must be in for the fault to exist
  change: FaultChange;
  suspect: Suspect;
  should_be: Hole | null;
  moved_to: Hole | null;
  circuit: Circuit;      // the planner's naive-meter circuit; the lab does not use it
}
export interface GuideFault extends Fault { rank: number; damaging: string | null }
export function faultsOfGuide(guide, resolved: ResolvedPlan): GuideFault[];   // the lab's entry
```

The six kinds are those of planner requirement 10.1. The exact field names above are a proposal; the Planner already enumerates these internally to produce each gate's `fault_signature`, and task 1 must **export what it already builds**, so the shape follows the Planner's internal type and this block is corrected to match it. The only constraints from this spec: a stable `id` equal to the id used in `fault_signature` entries, a rank order, and a `damaging` classification (the Planner's own definition of Damaging_Fault). The task adds the export and a test that every existing Planner output stays deep-equal (requirement 7.1, 20.5). If the Planner's internal shape cannot carry `damaging` or `rank`, task 1 computes them from the same code the Planner already uses for gate coverage, and does not recompute them in the lab.

- `injectableFaults(guide, stepIndex)` returns the Planner faults whose stage is at or before `stepIndex`, in rank order, **minus** any whose target hole would fall outside the breadboard (requirement 7.6). The lab's own bench `leg-moved` faults are offered through a separate `injectableLegFaults(...)` built on `enumerateBenchFaults`, labelled as extra (requirement 7.5).
- `applyFault(circuit, fault)` returns a **copy**: it rewrites the affected elements' node ids (a wire end moved, a wire removed, a part's two nodes exchanged for rotated 180°, feeder swap) and never mutates the input. `circuit.fault` is set on the copy only.
- "Remove the fault" is `circuitAt(..., null)`: the lab never keeps an inverse patch, so L2 compares against a fresh build and cannot drift.
- **Judge fault.** `judgeFault` iterates `injectableFaults(guide, lastModuleStepIndex)` in rank order, builds the faulted circuit, and returns the first fault for which some unpowered gate of the last module stage reads outside its expectation (and that gate lists the fault in its `fault_signature`). If none does it returns the error `NO_CATCHING_GATE`, selects nothing, and the route shows a plain sentence and stops (requirement 7.8). No fixture names the fault. The `judgeDemo` fixture field is no longer read for fault choice.

### Simulated devices (`src/lab/devices.ts`)

```ts
export type SelfTestResult =
  | { ok: true; value: unknown; simulated: true }
  | { ok: false; if_fail: FailureHint; simulated: true }
  | { ok: "unknown"; reason: string; simulated: true };

export function simulateSelfTest(guide: BuildGuide, ref: string, circuit: Circuit): SelfTestResult;

export interface RunState {
  readonly simulated: true;
  readonly leds: ReadonlyMap<string, { lit: boolean; current_ma: number }>;
  readonly buzzers: ReadonlyMap<string, { sounding: boolean }>;
  readonly soil: ReadonlyMap<string, { aout_v: number }>;
  readonly alive: boolean;
}
export function simulateRun(guide: BuildGuide, circuit: Circuit, held?: ReadonlySet<string>): RunState;
```

- **Self-test.** The part's card `checks.self_test` gives `pass` and `if_fail`. The lab does not interpret method names with part-specific code; it asks one generic question: are the part's supply pins, ground pins and signal pins (by card `role`) each joined, through the solved circuit, to the net the plan assigns (rail or board pin)? If yes it returns a value taken from inside the card's `pass` bounds (the bound nearest the middle of the interval; the card supplies the bounds, the lab only chooses a point). If any pin is wrongly joined or a rail reading is wrong, it returns the `if_fail` whose symptom matches the first failing pin role (first case of the card list when none matches more specifically). A card without `checks.self_test` returns `unknown`. This keeps with "no `part.id ===` in `src/`".
- **Run state.** LED `lit` iff solved diode current through it exceeds the card's visible-current threshold; if the card has none the lab reports `lit` from `current_ma > 0` with the value, nothing hidden. Buzzer: `sounding` iff the trigger pin's net level equals the card's `active_level` by direct comparison of the **electrical level** (LOW = the trigger node's solved voltage under `vil_max_v` of the profile; HIGH = over `vih_min_v`). No inversion logic, so the plant alarm's active-low buzzer sounds when its trigger is LOW (requirement 8.7). Soil `aout_v` is the midpoint of the card's `interface.out_min_v..out_max_v`. A press (`held`) rebuilds the circuit with that switch closed and calls the solver again (requirement 8.9).
- `alive` is derived: every gate of the guide passed in the model walk and no `RunState` item contradicts the plan's behaviour. It replaces the fixture's hand-typed `alive`.
- Output flows to `src/render/virtual-bench.ts`, which labels every value with the word **Simulated** (requirement 8.11, 11.2).

### Public API (`src/lab/index.ts`)

```ts
export * from "./breadboard";
export * from "./circuit";        // circuitAt, Circuit
export * from "./solve";          // solveDC
export * from "./meter";          // measure, MeterMode, Reading, meetsReading
export * from "./faults-planner"; // injectableFaults, applyFault, judgeFault
export * from "./devices";        // simulateSelfTest, simulateRun
// Kept, renamed in the barrel only (see "Name resolution"):
export { measure as measureBench, meetsExpect as meetsBenchExpect } from "./connectivity";
export * from "./connectivity-except-measure"; // see task 2: explicit named re-exports, not `export *`
export { enumerateFaults as enumerateBenchFaults, applyFault as applyBenchFault } from "./faults";
export type { Fault as BenchFault } from "./faults";
```

Task 2 writes the explicit re-export list (the file above is shown as intent; `export *` cannot omit `measure`).

### Routes and URL state (`app/lab`, `src/lab/url-state.ts`)

```ts
export interface LabState { build: string; step: number; fault: string | null; demo: "judge" | null }
export function parseLabState(search: string, hash: string): { state: LabState; plan?: string };
export function printLabState(state: LabState, plan?: string): string;
```

`url-state.ts` is pure (it sits in `src/lab` because it has no DOM use; it takes strings). It lives in `src/lab` so it can be property tested. Unknown keys are dropped; an unknown fault id is validated later against `injectableFaults(guide, step)` by the route; a bad `step` is clamped by `floor` into `[0, last]` (requirement 1.5, 1.6). `app/lab/page.tsx` calls module functions only and holds no electrical logic. `/build/preview?demo=judge` redirects to `/lab?build=blink-button&demo=judge`; the home "Try Plant alarm" link points at `/lab?build=plant-alarm&demo=judge`.

### UI glue (`src/render/virtual-bench.ts`)

Stays in `src/render`. It keeps `benchFromScene`, `applyFaultToScene`, `readGate`, `causeMatches`, `faultCoverage`, `judgeCoach`, `fixWithCause`, `meterDisplay`. Changes:

- `readGate` calls the new `circuitAt` + `measure` (solver) and keeps the old `measureBench` only for the same-net oracle in tests.
- Fault choice uses `judgeFault`, not the fixture's `judgeDemo`.
- It prints `Simulated` beside every lab value.

### Record of import outside `structure.md` (documentation only, for Arun to approve)

`src/render/virtual-bench.ts` imports from `../lab` (`applyFault`, `enumerateFaults`, `measure`, `meetsExpect`, types `Bench`, `Fault`, `MeterExpect`, `MeterReading`) and from `../planner` (`gridOf`) and `../rules` (`GateRequirement`). In `structure.md` the dependency diagram reads `parts <- rules <- planner <- render` with `lab` hanging off `planner`, and `render` shown above `planner` only. A later bullet in the same file says "`render` imports `parts`, `rules`, `planner`, `lab` (module order: parts → rules → planner → lab → render; director decision, 2026-11-29)". So the text already allows `render → lab`, but the **diagram** does not draw it. This design records:

1. The edge `src/render → src/lab` exists today, in `src/render/virtual-bench.ts` (and `src/render/breadboard/*`, which read the lab's `breadboard.ts` grid helpers).
2. It matches the 2026-11-29 director decision in `structure.md` prose but is absent from the diagram.
3. This spec adds **no new** `render → lab` edge beyond the same file's new use of `circuitAt`, `measure`, `judgeFault`, `simulateRun` (same module pair).
4. The reverse edge `src/lab → src/render` is forbidden, and any new lab code must not import `src/render` (requirement 10.7). Where `breadboard.ts` leaves `src/lab` for `src/planner`, the `render → lab` use of the grid shrinks.
5. **Decision for Arun:** approve (a) updating the diagram in `structure.md` to draw the edge, or (b) keep the prose as the authority. This spec does not edit steering.

## Data Models

| Model | Where | Notes |
|---|---|---|
| `Circuit`, `Element`, `MissingValue` | `src/lab/circuit.ts` | Plain data, deterministic order. No class instances. |
| `Solution`, `SolveResult` | `src/lab/solve.ts` | Maps are built in sorted key order; tests compare with a normalising helper. |
| `Reading` | `src/lab/meter.ts` | Every variant has `simulated: true`. Same names as gate `expect`. |
| `Fault` (Planner), `InjectableFault` | `src/planner/index.ts`, `src/lab/faults-planner.ts` | Planner owns the shape. |
| `BenchFault` | `src/lab/faults.ts` | The lab's own extra "leg moved" kinds. |
| `RunState`, `SelfTestResult` | `src/lab/devices.ts` | `simulated: true`. |
| `LabState` | `src/lab/url-state.ts` | Round-trips through `print`/`parse`. |
| `internal_paths` | board profile schema | Additive, optional, nullable, `origin: "ai-draft"`. |

### Mapping from the connectivity stand-in to the solver

| `connectivity.ts` today | Solver world | Disposition |
|---|---|---|
| `BreadboardGrid`, `stripOfHole` | planner `gridOf`, `stripOf` | Same strips. `breadboard.ts` stays until its planned move. |
| `Bench { pins, parts, wires }` | `Circuit { nodes, elements }` built by `circuitAt` from the guide | `circuitAt` is the new constructor. `benchFromScene` in render still builds a `Bench` for drawing and for the oracle. |
| `UnionFind` over strips; wires union | Ideal-wire merge step of `solveDC` | Same idea, kept separate so the oracle stays independent. |
| `pinNode(ref, pin)` joining all legs of one pin | One node per part pin in `circuitAt` | Same rule. |
| DevKit pins sharing a printed label are one net | `internal_paths.same_net` from the board profile | **Moves from code to data.** While `internal_paths` is `null`, the solver does not assume it; probes through the board read `unknown` (stricter than today, where the label join is hard-coded). The oracle keeps its label join. |
| `heldJoins(card)` for a pressed button | Switch element `closed` when `user_action` holds | Same card data. |
| `ResistorModel` single series chain; nominal/min/max sum | Resistor elements stamped in MNA; interval from corner solves | Series sum is a special case; parallel is now decided. |
| Path search that returns `unknown` for 2 paths | `solveDC` handles parallel paths | `unknown` stays only for solver reasons. |
| LED reads `open` | LED is a piecewise-linear diode | Diode mode reads the forward drop; resistance mode through an LED reads `OL` below its knee, matching the oracle's `open` for resistor-only checks. |
| `MeterReading { short \| ohms \| open \| unknown }` | `Reading { continuity \| resistance \| dc-voltage \| diode \| unknown }` | Mapping used by L1: `short ↔ continuity beep`, `ohms ↔ resistance value (nominal in interval)`, `open ↔ resistance OL / no-beep`. |
| `meetsExpect` fails closed on `unknown` | `meetsReading`, same rule | Same semantics. |
| `faults.ts` `Fault` kinds | `BenchFault`: kept for "leg moved"; Planner `Fault` kinds are the main set | Planner kinds map onto the bench kinds where they overlap: `wire-removed ↔ wire-missing`, `end-one-column-off ↔ wire-end-moved`, `part-rotated-180 ↔ part-reversed` (two-pin parts). `end-across-gap`, `wire-ends-swapped`, `feeders-swapped` have no bench equivalent. Planner "column" is the bench "row". |

`connectivity.ts` stays untouched and tested; it is the oracle of **joined or not** in L1 and P6-lab, because it shares no code path with the MNA solver after the union step.

### Worst-case readings

A resistance Reading is an interval from corner solves: all resistors at `-tol` and at `+tol` (monotone for resistance between two nodes). A voltage Reading is an interval over source `min_v/max_v` and resistor corners; the corner set is the product limited to sources and resistors present (at most 2^(n) with n small for starter builds; the lab caps n at a named constant `MAX_CORNER_ELEMENTS` and returns `unknown` above it, never a partial interval). Rounding goes toward safety: maximums up, minimums down. `null` tolerance means no interval can be claimed: the Reading is `unknown`.

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system-essentially, a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

Reflection on overlap: criteria for determinism of `circuitAt` (2.8, 2.9) and `solveDC` (4.6) are merged into one property (Property 8). The L3 criteria (11.1, 11.3, 17.1, 17.3) merge into Property 7 and the self-test half of 17.2 is Property 6. P6-lab's two clauses (14.1, 14.2) are one property. URL round trip (19.2) and profile round trip (19.3) stay separate because they test different serializers.

Each property below names its **oracle**: the independent computation the test compares against.

### Property 1: P7 Kirchhoff's current law

For any network from `arbResistorNetwork()` with one or more ideal sources, the solver's node voltages give branch currents whose sum into every non-reference node is zero within a named relative tolerance (`KCL_REL_TOL` of the largest branch current at that node, with a floor `KCL_ABS_FLOOR_MA`). If the solver returns a reason, the case passes only when the oracle finds the network truly singular.

**Oracle:** branch currents `I = (Va - Vb) / R` computed in the test from the solved voltages by Ohm's law, in code written apart from `src/lab/solve.ts`. Source currents come from the node balance, not from the solver's source variables. Singularity is judged by a second implementation: a graph check that some resistor-connected component has no path to a reference or source (written in the test helpers, not the solver).

**Validates: Requirements 4.1, 4.3, 4.5, 12.1, 12.2, 12.5**

File: `tests/property/p07-kirchhoff.property.test.ts`. At least 500 runs (`fcParams()`).

### Property 2: P9 gate readings, solver form

For any planner guide (starter and example plans, plus generated plans through the planner's own arbitraries) and any gate with an `expect`, the solver's reading on the correct as-built circuit at that gate's step is inside the expected interval or equals the expected state. An omitted gate (`NEEDS_SOLVER`) is reported as decided by the solver or as `unknown` with a reason. A gate that reads `unknown` because of a `null` value counts as not passed and is listed.

**Oracle:** the gate's own `expect` from the guide, a value the planner computed by its separate naive meter (`evaluateGate` in `src/rules`). The comparison uses `src/rules/interval.ts`, never `===`. This property extends the Planner's naive-meter P9 and does not replace it.

**Validates: Requirements 5.1, 5.3, 5.7, 13.1, 13.3, 13.4, 13.6**

File: `tests/property/p09-gate-readings-solver.property.test.ts`. At least 500 runs.

### Property 3: P6 fault coverage, lab half

For any Damaging_Fault in the Planner's enumeration, at least one unpowered gate of that fault's stage, or of an earlier stage, reads outside its expectation in the lab on the faulted circuit, and that gate lists the fault in its `fault_signature`.

**Oracle:** `connectivity.ts` as an independent same-net check. For each fault the test derives from the oracle whether the fault changes the joined pin sets (`terminalSignature` differs). A fault the oracle calls damaging must be caught by a solver-read gate; a fault the oracle calls harmless (same signature) must not make a clean gate fail. The `fault_signature` check compares fault ids from the guide against `Fault.id`.

**Validates: Requirements 7.1, 7.3, 14.1, 14.2, 14.3**

File: `tests/property/p06-fault-coverage-lab.property.test.ts`. At least 500 runs locally, 2 000 in CI. A counterexample is saved under `tests/fixtures/counterexamples/`, a bugfix spec is opened, and the property is not weakened.

### Property 4: L1 Agreement

For any circuit and gate where `evaluateGate` gives a decided reading, the solver's reading at that gate gives the same decided reading. Where `evaluateGate` answers `undecided`, no comparison is made.

**Oracle:** `evaluateGate` from the public `src/rules` entry (the naive meter), and `connectivity.ts` `measure` for the join/open/ohms class. The mapping of reading kinds is the table in "Mapping from the connectivity stand-in to the solver".

**Validates: Requirements 6.3, 15.1, 15.2**

File: `tests/property/l1-agreement.property.test.ts`. At least 500 runs.

### Property 5: L2 Fault and fix

For any guide, step and injectable fault, applying the fault and then removing it (rebuilding the circuit with no fault) returns every gate to its passing reading, and the circuit after removal is deep-equal to the original circuit.

**Oracle:** the original `circuitAt(..., null)` result, compared with deep equality, and the pre-fault gate readings.

**Validates: Requirements 7.4, 9.4, 16.1, 16.2**

File: `tests/property/l2-fault-and-fix.property.test.ts`. At least 500 runs.

### Property 6: L3a Self-test honesty

For any circuit with a fault on a part, `simulateSelfTest` for that part does not pass. For any fault-free circuit, it passes with a value inside the card's `checks.self_test.pass`, or returns `unknown` when the card has no self test.

**Oracle:** the fault list itself. The faulted part set is computed from the fault target (`faultTarget`-style) independent of the lab's wiring check, and the pass interval is read directly from the card.

**Validates: Requirements 8.2, 8.3, 8.4, 17.2**

File: `tests/property/l3-honest-simulation.property.test.ts`. At least 500 runs.

### Property 7: L3b Simulated flag and trust untouched

For any call to `measure`, `simulateSelfTest` or `simulateRun`, the result carries `simulated: true`, and the library cards and board profile are deep-equal before and after the call (trust, `verified_by`, hand checks unchanged).

**Oracle:** a deep clone of the inputs taken before the call, compared after the call; inputs are also deep-frozen so a write throws.

**Validates: Requirements 5.4, 8.5, 11.1, 11.3, 17.1, 17.3**

File: same file as Property 6.

### Property 8: Determinism and no mutation of circuit and solver

For any guide, step and fault, `circuitAt` called twice with equal inputs returns deep-equal circuits (including order), leaves its frozen inputs unchanged, and `solveDC` on equal circuits returns deep-equal results.

**Oracle:** a second call, and a structural deep-equal; inputs deep-frozen.

**Validates: Requirements 2.1, 2.8, 2.9, 4.6**

File: `src/lab/circuit.test.ts` (fast-check, at least 100 runs, not one of the named suites).

### Property 9: Missing values never pass

For any circuit built from a card or profile with a `null` electrical value that an element needs, every probe depending on it reads `unknown` and `meetsReading` is false. For a board with `internal_paths` absent or `null`, every probe that touches a board pin reads `unknown`.

**Oracle:** the set of `null` fields injected by the test generator; the expected-`unknown` probe set is computed from the circuit graph by a plain reachability check written in the test.

**Validates: Requirements 2.7, 3.3, 11.6**

File: `src/lab/missing.test.ts`. At least 100 runs.

### Property 10: Solver failures are values

For any singular or non-converging circuit generated by the test, `solveDC` returns `{ ok: false, reason }` and does not throw and returns no solution, and `measure` on it returns `unknown` with that reason.

**Oracle:** the generator builds the failure on purpose (a floating source loop, two ideal sources in parallel with different voltages, a diode ring that cycles); the expected reason code is known by construction.

**Validates: Requirements 4.3, 4.4, 5.5**

File: `src/lab/solve.test.ts`. At least 100 runs.

### Property 11: Parallel resistance and interval

For any set of resistors joined in parallel between two probes with known values and tolerances, a `resistance` reading's nominal equals `1 / Σ(1/Ri)` within a named relative tolerance, and its interval contains the nominal and equals the all-low and all-high corner values.

**Oracle:** the closed-form parallel and series formulas computed in the test from the card values.

**Validates: Requirements 4.5, 5.3, 5.6**

File: `src/lab/meter.test.ts`. At least 100 runs.

### Property 12: URL state round trip

For any valid lab state, `parse(print(state))` equals `state`. For any URL with unknown keys, parsing drops them, returns the rest, and never throws. For any step input, the parsed step is an integer inside the guide's range (non-integers round down).

**Oracle:** the original state object, and an independent `clamp(floor(x), 0, last)`.

**Validates: Requirements 1.1, 1.5, 1.6, 19.1, 19.2, 19.4**

File: `src/lab/url-state.test.ts`. At least 100 runs.

### Property 13: Board profile round trip with `internal_paths`

For any board profile that validates against the schema, including one with a generated `internal_paths` object or `null`, saving then loading then saving produces an equal file. A profile without the field still validates.

**Oracle:** Ajv schema validation of the original file, and a byte-compare of the two saves (P11 style).

**Validates: Requirements 3.1, 3.2, 3.5, 19.3**

File: a new case in `tests/property/p11-card-round-trip.property.test.ts` if it already loads board profiles, otherwise a new file `tests/property/lab-board-profile-round-trip.property.test.ts` (task 2 decides after reading the existing file; the existing test is extended, never replaced).

**Judge path example test (L4, not a property)**

L4 is an example-based model test, because it has two fixed builds rather than a varying input space.

**L4:** for `blink-button` and `plant-alarm`, walking the judge path in the model reaches "It's alive!" with every gate passed: (1) `judgeFault` returns a fault; (2) faulted circuit, a gate reads outside its expectation; (3) the suspect is in the gate's `fault_signature`; (4) after the fix every gate passes; (5) `simulateSelfTest` passes; (6) `simulateRun.alive` is true; (7) at no point before step 4 is "alive" true.

**Oracle:** the guide's gate list (each gate must be passed), plus fixed expected sentences from `judgeCoach`.

**Validates: Requirements 9.1-9.6, 18.1, 18.2**

Files: `tests/property/l4-judge-path.test.ts` (model), `tests/e2e/judge-path.spec.ts` (Playwright).

## Error Handling

| Situation | Behaviour | Requirement |
|---|---|---|
| `circuitAt` cannot build (unknown ref, step out of range after clamping, missing footprint) | returns `{ ok: false, reasons }`, no throw | 2.1 |
| Card or profile value `null` | `MissingValue`; probes depending on it read `unknown`; calculations that need it are refused with the field named | 2.7, 11.6 |
| `internal_paths` null | every probe touching a board pin reads `unknown` | 3.3 |
| Singular matrix, no convergence | `SolveResult.ok === false` with reason; `measure` gives `unknown` | 4.3, 4.4, 5.5 |
| Floating node | probes on it read `unknown`, no leak conductance invented | 4.x |
| Too many corner elements | `unknown`, never a partial interval | 5.6 |
| Fault id unknown for the step | ignored by the route, build shown with no fault | 1.5 |
| Step out of range or non-integer | clamped (floor, then bounds) | 1.6 |
| No catching gate for judge fault | error `NO_CATCHING_GATE`, no fault selected, judge demo halts with a plain sentence | 7.8 |
| Planner export missing | build breaks at type level; task 1 adds it first | 7.1 |
| Failed gate | "It's alive!" is never shown; the gate's `if_fail` text is | 9.6 |
| Network or AI unavailable | no effect; the lab makes no network call | 1.8, 9.7 |

User-facing text follows the product tone: one sentence, say what to do and what they should see, "Unplug USB." before any instruction to move a wire. A failed check is information, never blame.

## Testing Strategy

Property-based testing applies: the lab is pure TypeScript with large input spaces (networks, guides, faults, URL strings). The library is **fast-check** with **Vitest**. No property-based testing is implemented from scratch.

- **Configuration:** every property test uses `fcParams()` from the repository's test helpers. P6, P7 and P9 run at least 500 cases locally; P6 runs 2 000 in CI. The others run at least 100.
- **Tag format** in each test file header comment: `Feature: virtual-lab, Property <n>: <title>`. Each property is one property-based test.
- **Arbitraries:** `arbResistorNetwork()` in `tests/property/arbitraries/` (generates networks with at least one ideal source). Guides come from the planner's existing arbitraries and the starter plans.
- **Floats:** never compared with `===`. Intervals through `src/rules/interval.ts`, KCL through named tolerance constants stated in the test file, not widened to make a case pass.
- **Counterexamples:** a failing property keeps its shrunk input under `tests/fixtures/counterexamples/`, is logged in `docs/kiro-log.md` with its seed, and opens a bugfix spec. The property is not weakened.

Example and unit tests (not property-based):

- Existing: `connectivity.test.ts`, `faults.test.ts`, `virtual-bench.test.ts`, `tests/component/judge-path.test.tsx` stay green and unchanged except import names in `virtual-bench.ts`.
- Solver examples: voltage divider, LED + resistor from 3V3 (current within the card limits), two LEDs, open switch, diode reverse.
- Meter examples: LED resistor on plant alarm reads within the card tolerance of 220 Ω, with USB unplugged; diode mode on the LED shows its forward drop; both labelled Simulated (requirement 9.10). The band is computed from the card tolerance, not hard-coded.
- Active-low buzzer example (requirement 8.7).
- Schema examples: `internal_paths` absent, `null`, and a draft object each validate; a `measured` origin or missing `hand_checks` fails.
- Boundary check: a lint or grep test asserts no file in `src/lab` imports `src/render` or React, DOM, `fetch`, `Math.random`, `Date` (requirement 10.1, 10.7).
- Trust test: the lab's code path never assigns `trust`, `verified`, `verified_by` (covered by Property 7 and a grep test).

Integration:

- **Playwright** `tests/e2e/judge-path.spec.ts`: 390 px viewport, `/api/ai` blocked, no login, both builds, each under 30 s of test time, no horizontal scroll (requirement 9.8, 9.9, 18.3). `@playwright/test` is allowed for this; the task report gives the reason.
- **Smoke:** `npm run validate:data`, `typecheck`, `lint`, `test`, `test:property`, `build`.

UI rendering (drawing, layout) is covered by component and e2e tests, not property tests.

### Design decisions and rationale

1. **`internal_paths` under `power`, nullable, `ai-draft`.** Electrical, not physical. A `null` default keeps every existing profile valid and fails closed.
2. **Rebuild instead of invert.** Fault removal is `circuitAt(..., null)`. No inverse patch to get wrong; L2 then tests real reconstruction.
3. **Oracle independence.** P7 uses Ohm's-law currents and a separate singularity check; P6 and L1 use `connectivity.ts`; P9 uses the planner's `expect`. No test compares the solver to itself.
4. **Corner solves for intervals.** Series and parallel resistance are monotone, so two corner solves give exact bounds. Mixed source corners are bounded by `MAX_CORNER_ELEMENTS`, past which the lab refuses rather than approximates.
5. **Self-test is generic.** It reads card `role`s and `pass` bounds. No part ids appear in `src/lab`.
6. **Barrel renames, not file renames.** Keeps the two existing test files unchanged.

### Open items for Arun

1. Approve or reject the `src/render → src/lab` diagram record above.
2. Confirm the 220 Ω tolerance band comes from the resistor card (requirement 9.10).
3. Confirm drafting no `internal_paths` numbers in this spec (field present, board value `null`), which makes board-touching probes read `unknown` until a person measures them. The judge path therefore relies on part-to-part probes and on powered readings that do not need a board-internal path. If the plant alarm's gates need a board-internal path, the judge path would show `unknown`. **Check in task 3 whether any plant-alarm or blink-button gate touches a board pin on an unpowered probe;** if so the draft `internal_paths` (same-net GND pins only, with hand checks) must be added before the judge path can pass. This is the one risk to the judge path in this design.
4. Resolved: the Planner's real `Fault` shape is the block above (`GuideFault` adds `rank` and `damaging`). The lab reaches it through `faultsOfGuide(guide, resolved)`, so `injectableFaults`, `judgeFault` and `circuitAt` take the plan the guide was built from (a placement carries no card id, value or variant).
