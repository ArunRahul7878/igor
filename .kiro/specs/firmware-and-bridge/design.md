# Design Document

## Overview

Spec 6 (`firmware-and-bridge`) is **brownfield**. The firmware, the bridge transport, the simulator, pin sync, flashing and the Connect page exist. This design does two things:

1. It records what exists and which test proves it. Those components are marked **exists: verify and document**.
2. It adds the missing path from a plan to a board check: `runConfigFor`, `planHashOf`, `stageCheckSteps`, `runStageCheck`, `sketchFor`, `parsePinConstants`, the run-mode view reducer, and the first-contact list. These are marked **new**.

The board measures and the host judges. Nothing is ticked for the person. Pass or fail comes from a card's `self_test.pass` or a gate's `expect`. No pass or fail number lives in `src/bridge` or `firmware/`.

This design writes no application code. The signatures below are the shape that `tasks.md` will pin down.

### Research summary

- **Contract.** `docs/contracts/firmware-serial-protocol.md` sections 10 (run config, pin sync), 11 (method to command table) and 16 (C-01 to C-16) fix every wire detail used here. The design adds no command and no field, so `proto` and `proto_minor` do not change (requirement 5).
- **Card self-tests in `data/parts/`** (read for this design). The `pass` objects use a small key vocabulary: `found_one_of`, `id_one_of`, `echo_us_min`, `echo_us_max`, `min_valid_of_repeats`, `noise_pp_max_counts`, `press_delta_min_counts`, `not_saturated`, `not_stuck`, `ready`, `air_mv_min`, `air_mv_max`, `wet_drop_min_mv`, `phases`, `edge_seen`, `idle_level`, `no_brownout`, `user_confirms`. The evaluator reads those keys and holds none of their numbers (Planner gap 2, below).
- **Planner types.** `src/planner/index.ts` re-exports `BuildGuide` (alias of `IGORBuildGuide`), `GuideStage`, `GuideStep`, `GuideGate`, `GuideSelfTest`, `FaultEntry` and `Suspect` from `src/parts`. `planBuild` is not exported yet. A `GuideGate` carries `phase`, `kind`, `red_node`, `black_node`, `expect`, `requires_reading`, `protects_against`, `if_fail`, `fault_signature` and `self_test`. A `GuideSelfTest` carries only `command`, `params`, `pass` and `via_host`.
- **Simulator.** `SimFirmware` takes `{ world?: Partial<SimWorld>, timers, profile, seed, storedConfig }` and exposes `unsafePins`, `drivenLevel`, `observed` and `observe()`. F2 reads `unsafePins`.
- **Pure helpers.** `serializeDocument(doc, kind)` in `src/parts` never throws and returns `{ ok, text }` or `{ ok: false, path, reason }`. `src/rules/interval.ts` holds the interval helpers. `tests/property/helpers/fc-config.ts` exports `fcParams()`.

## Architecture

### Module shape and dependency direction

```mermaid
flowchart LR
  parts --> rules --> planner --> lab
  planner --> render
  lab --> render
  parts --> bridge
  rules --> bridge
  planner --> bridge
  parts --> connect
  app --> bridge
  app --> connect
  app --> lab
  app --> render
  tests[tests/ only] -.-> bridge
  tests -.-> lab
  tests -.-> connect
```

Edges that this spec relies on, all from `structure.md`:

- `src/bridge` imports only the public entries of `src/parts`, `src/rules` and `src/planner`.
- Only `app/` and `tests/` import `src/bridge`. `src/connect` does not import `src/bridge`, and `src/bridge` does not import `src/connect` (requirement 14.6).
- `src/lab` imports `parts`, `rules`, `planner`. It imports nothing from `src/bridge`.
- `src/bridge` imports nothing from `src/lab`. Decision 1 keeps that true.
- `app/lab` is the only place that holds both a `SimFirmware` and a lab circuit. It calls `simWorldFor(circuit)` and hands the result to `new SimFirmware({ world })`. That is wiring, not electrical logic.

### Pure and impure parts

| Pure (no DOM, clock, randomness, fetch) | Impure (I/O) |
|---|---|
| `runConfigFor`, `planHashOf`, `pinMapOf`, `stageCheckSteps`, `sketchFor`, `parsePinConstants`, `judgeStep`, `reduceRunEvents`, `comparePinSync`, `diffPinEcho`, `simWorldFor` | `BridgeClient`, `WebSerialTransport`, `installIgor`, `runStageCheck` (it awaits a `CommandApi`), `deployAndRun`, `verifyStoredConfig`, `app/*` |

`runStageCheck` is not pure because it awaits board replies, but it holds no clock and no randomness of its own. It takes its timers from the client, as `BridgeClient` does today.

### Decisions recorded

**Decision 1: where `simWorldFor` lives (requirement 16.3, 16.7).** Chosen: **`src/lab/world.ts`**, exported from `src/lab/index.ts`.

- `src/bridge/sim-world.ts` owns the type `SimWorld`. `src/lab` may not import `src/bridge`. So `src/lab/world.ts` declares its own structural type `BoardWorld`, with the same fields as `SimWorld` (ties, shorts, i2c, hx711, echo, brownoutOnServo, silentDevices, adcNoiseMv). It is a hand-written twin of a runtime shape, not a schema type, so the "no hand-written duplicate type" rule for schemas does not apply.
- `tests/contract/sim-world-shape.test.ts` (outside both modules) asserts at compile time that `BoardWorld` and `SimWorld` are mutually assignable. A field added to one and not the other fails `npm run typecheck`.
- `app/lab` passes `simWorldFor(circuit)` to `SimFirmware`. No steering file changes. No `bridge -> lab` edge exists.
- Rejected alternative, kept for Arun: **keep `simWorldFor` in `src/bridge` and add a `bridge -> lab` import.** It avoids the twin type, but it adds an edge that `structure.md` does not draw and makes `bridge` depend on the solver. If Arun prefers it, the change is one line in `structure.md` (his edit, not Kiro's) and `world.ts` moves to `src/bridge/sim-world-for.ts`.
- Cross-spec note: `src/lab/world.ts` is an additive file under spec 5's module. Spec 5 task 5.2 (`src/lab/devices.ts`) must land first, because `simWorldFor` reads the device model that file builds.

**Decision 2: how `runStageCheck` relates to `simulateSelfTest` (requirement 10).** See the next section.

**Decision 3: no `pin_map` field is invented in the guide.** `pinMapOf` derives the Pin_Map in `src/bridge` (Planner gap 4).

### One source of truth: `runStageCheck` and `simulateSelfTest`

Spec 5 (not implemented yet) will export `simulateSelfTest(guide, ref, circuit): SelfTestResult` from `src/lab/devices.ts`. It gives a per-part verdict (`ok: true`, `false` or `"unknown"`, always `simulated: true`) straight from the solved circuit and the card's `pass`, with no protocol in between.

The rule is:

1. **One command path.** `runStageCheck` is the only code that issues commands and judges answers. The lab never judges a protocol answer itself.
2. **One device model.** `src/lab/devices.ts` is the only place that decides what a simulated part would do (what it answers on I2C, what voltage its output sits at, whether an echo comes back). `simulateSelfTest` reads that model to return a verdict. `simWorldFor` reads the same model to fill a `BoardWorld` (a `voltage` tie, an I2C device with registers, an `echo` block, an `hx711` block).
3. **One verdict.** For one guide, stage and circuit, the pass or fail of each `card_self_test` step from `runStageCheck` on `SimFirmware` must equal `simulateSelfTest(...).ok` for that ref. A person's confirmation is taken as "yes" in this comparison. `unknown` from the lab must appear as a `manual_only` step or a `needs_user` step, never as a pass.
4. **Disagreement fails the suite.** That comparison is clause b of Property 5 (F4). It sits in `tests/` because tests may import both modules.

So the lab contributes the world, `runStageCheck` contributes the commands and the judging, and `simulateSelfTest` is the lab's own cross-check on the world.

Until spec 5 task 5.2 lands, tests that need a circuit use hand-built `SimWorld` values. The F4 clause b test is skipped with a recorded reason and is switched on by the task that depends on spec 5.

## Components and Interfaces

Types come from `src/planner` (`BuildGuide`, `GuideStage`, `GuideStep`, `GuideGate`, `GuideSelfTest`, `FaultEntry`, `Suspect`), `src/parts` (`IGORPlan`, `IGORPartCard`, `IGORBoardProfile`, `serializeDocument`) and `src/bridge/protocol.ts` (`RunConfig`, `PinEcho`, `CommandApi`). This design defines no second shape for any of them.

### Existing components (exists: verify and document)

| Component | File | What it does | Proof |
|---|---|---|---|
| Firmware core: framing, dispatch, pin policy, safe state, holds, silence release, both modes, 26 commands, `config_set` with `pins_echo`, A/B NVS records with CRC, run engine | `firmware/lib/igor_core/*`, `firmware/src/*` | The board half of the contract | `npm run firmware:test`; `firmware/test/test_native/` |
| Generated pin policy | `scripts/gen-firmware-pins.ts` → `pins_generated.h` | Forbidden, input-only, strapping lists and ADC attenuation table from the profile | `tests/contract/firmware-pins-sync.test.ts` |
| Protocol types and codec | `src/bridge/protocol.ts`, `codec.ts`, `line-splitter.ts` | Frames, 4 096 and 12 000 byte limits | `codec.test.ts`, `line-splitter.test.ts`, `bridge-codec.property.test.ts` |
| Client and typed command API | `src/bridge/client.ts` (`BridgeClient`, `commandApi`, `servoBrownout`) | One response per `id`, timeouts at maximum + 1 000 ms, cancel, `proto` gate | CT-01 to CT-06, CT-18, CT-19 |
| Web Serial transport | `src/bridge/web-serial-transport.ts` | DTR/RTS false, port filter, boot wait | `web-serial-transport.test.ts`, `connect-client.test.tsx` |
| Simulator | `src/bridge/sim-firmware.ts`, `sim-world.ts`, `sim-config.ts` | Port of the firmware; `RUN_MODE_NOTE` names the drivers that read `null` | `firmware-sim-agreement.test.ts`, `firmware-transcript.test.ts` |
| Pin sync | `src/bridge/pin-sync.ts` (`diffPinEcho`, `comparePinSync`, `deployAndRun`, `verifyStoredConfig`) | P14 comparison and run entry | CT-16, CT-17, `bridge-pin-sync.property.test.ts` |
| Card runtime for `i2c-generic` | `src/bridge/card-runtime.ts` (`i2cGenericOpts`) | `opts` from `runtime.i2c` and `interface.id_register` | C-01 tests |
| Blink pins | `src/bridge/plan-pins.ts` (`blinkPins`) | Blink and button only. Stays with its tests. `/connect` stops calling it | `plan-pins.test.ts` |
| Flashing and manifest | `src/bridge/flash.ts`, `firmware-manifest.ts`, `scripts/firmware-build.ts` | esptool-js 0.7.1 install, SHA-256 per image | `flash.test.ts`, `firmware-manifest.test.ts`, `install-panel.test.tsx` |
| User text | `src/bridge/messages.ts` | Text from `err.code` | `messages.test.ts` |
| Connect page | `app/connect/*` | Live link, simulator, install | `connect-client.test.tsx` |

Two of these are extended, not rebuilt:

- `deployAndRun` gains a gate ledger and the second P14 comparison (Property 7).
- `app/connect` swaps `blinkPins` for `runConfigFor` and gains the first-contact list.

### New components

All new files are in `src/bridge` unless a path says otherwise.

#### `pin-map.ts`: `pinMapOf`

```ts
export interface PinMapEntry { ref: string; pin_id: string; role: string; label: string; gpio: number; header: string }
export type PinMapResult =
  | { ok: true; entries: PinMapEntry[] }
  | { ok: false; problems: BridgeProblem[] };
export function pinMapOf(guide: BuildGuide, plan: IGORPlan, library: PartLibrary, profile: IGORBoardProfile): PinMapResult;
```

The guide has no pin map field (Planner gap 4). `pinMapOf` walks the guide's `placements` and `wires` with the planner's breadboard model (`holesOfStrip`, `stripOf`, `sameHole`, which `src/planner` exports). From each part pin it follows the strip and wire connections to a board header placement, passing through two-terminal passives (series resistors, dividers) because the GPIO that reads an echo sits behind its divider. It then maps the header label to a GPIO through the board profile.

- No board GPIO reached: `PIN_MAP_MISSING`, naming the ref and pin.
- More than one board GPIO reached: `PIN_MAP_AMBIGUOUS`, naming both.
- A GPIO that the profile marks `never` is returned as is; `runConfigFor` raises the blocker (requirement 6.8).

#### `value-keys.ts`: `runtimePinKeys`

The contract names the run-mode pin keys (`signal`, `trig`, `echo`, `dout`, `sck`, `sda`, `scl`). The card holds `runtime.driver` and the pin roles, but no field that names which card pin plays which key (Planner gap 6). `runtimePinKeys(card)` derives the key from the pin `role` and `direction` through one table keyed by **driver**, never by part id (for example `pulse-echo`: the `in` pin is `trig`, the `pulse-out` pin is `echo`). A pin that cannot be assigned one key gives `RUNTIME_PIN_KEY_AMBIGUOUS`, a problem that names the card. It never guesses. A card-level `runtime.pins` field would be cleaner; that is a spec 1 schema change and is only recommended here.

#### `run-config.ts`: `runConfigFor`

```ts
export interface ExpectedBuild { plan_hash: string; pins: PinEcho[] }   // exists, pin-sync.ts
export type RunConfigResult =
  | { ok: true; config: RunConfig; expected: ExpectedBuild }
  | { ok: false; problems: BridgeProblem[] };
export function runConfigFor(plan: IGORPlan, guide: BuildGuide, library: PartLibrary, profile: IGORBoardProfile): RunConfigResult;
```

Steps, all pure:

1. `pinMapOf` for the pins. Its problems are returned.
2. For each plan part with a driver other than `none`: `driver`, `readings` and `opts` from the card's `runtime`. `i2c-generic` uses `i2cGenericOpts(card, address)` with the build's address. `pwm-servo` needs `min_us` and `max_us` from the card, and a `pulse-echo` reading not ending in `_us` needs `us_per_unit` (C-14). A missing value is `RUNTIME_OPT_MISSING` naming card and field.
3. `rules` and `display` are copied from `behavior` in the shape of contract section 10 and C-13.
4. `expected.pins` is built from the same `PinEcho[]` as `config.devices[].pins`, in the same order.
5. Limits are all checked, never short-circuited: more than 12 devices, 8 rules, 2 displays, a request line over 12 000 bytes, a stored record over 6 000 bytes (C-12). Each violated limit is its own problem and each points to the sketch export. No config is returned.
6. A device pin that is a strapping GPIO, a forbidden GPIO, or an input-only GPIO used as an output is a blocker, because the firmware refuses it.

`plan_hash` is `planHashOf(plan)`. If that fails, the problem is returned and there is no config.

#### `plan-hash.ts` and `sha256.ts`: `planHashOf`

```ts
export type PlanHashResult = { ok: true; hash: string } | { ok: false; problem: BridgeProblem };
export function planHashOf(plan: IGORPlan): PlanHashResult;   // "sha256:" + 64 lower-case hex
export function sha256Hex(bytes: Uint8Array): string;          // written in src/bridge
```

`planHashOf` serializes with `serializeDocument(plan, "plan")` and hashes the UTF-8 bytes. The SHA-256 is written in `src/bridge` (no `crypto.subtle`, no Node API). `firmware-manifest.ts` already exports a `sha256Hex`; the task checks whether it is pure and reuses it if so, to avoid two implementations.

#### `stage-steps.ts`: `stageCheckSteps`

```ts
export type StageCheckStep =
  | { kind: "hello" }
  | { kind: "config"; config: RunConfig; expected: ExpectedBuild; autostart: false }
  | { kind: "short_scan"; pins: number[] }                         // 2..16 each
  | { kind: "line_probe"; pin: number; ref: string }
  | { kind: "card_self_test"; gateId: string; ref: string; method: string; command: string;
      params: JsonObject; pass: JsonObject; needsUser: boolean; ifFail: FailureHint[]; faults: FaultEntry[] }
  | { kind: "powered_gate"; gateId: string; ref: string | null; read: BoardRead | PersonRead;
      expect: Expectation | null; protectsAgainst: string[] | null; ifFail: FailureHint[]; faults: FaultEntry[] }
  | { kind: "manual_only"; ref: string };
export type StageStepsResult = { ok: true; steps: StageCheckStep[] } | { ok: false; problems: BridgeProblem[] };
export function stageCheckSteps(guide: BuildGuide, stageIndex: number, plan: IGORPlan, library: PartLibrary, profile: IGORBoardProfile): StageStepsResult;
```

The brief's signature is `stageCheckSteps(guide, stageIndex, library)`. The step list needs the plan (to find which card a gate's `ref` is) and the profile (GPIO numbers, ADC capability), so the design adds `plan` and `profile` to the signature. `tasks.md` records this as a signature change from the brief. Every step carries the data the runner needs (the gate's `expect`, the card's `pass`, the hints). So `runStageCheck(api, steps)` needs nothing else to judge, and F4 can compare step lists directly.

Order: `hello`, `config`, `short_scan`, `line_probe`, `card_self_test` (and `manual_only`), `powered_gate`. Fewer than two signal pins: no `short_scan`. More than 16: steps of at most 16 pins, each of at least 2 (a remainder of one pin joins the previous chunk, so a chunk may hold 16 at most and never fewer than 2). `line_probe` appears only for a pin where the guide plans an external pull-up. A card with `self_test: null` gives `manual_only`, and the part's own gates still decide the stage.

Two reads, derived rather than invented:

- **Planner gap 5.** `GuideSelfTest` has no `method`, `needs_user` or `prompt`. They come from the card, found through the gate's `ref` and the plan. `GuideSelfTest.command`, `params`, `pass` are taken from the guide (the planner's copy), and a test checks that the guide's copy equals the card's.
- **Planner gap 3.** A powered gate is `BoardRead` only when all of these hold, all derived from the guide and the Pin_Map: its `kind` is `rail-voltage` or `bound`; its `black_node` is a ground node; its `red_node` is a net that the Pin_Map puts on a GPIO whose profile entry has an ADC1 channel and the role `analog-in`. Then the step is `adc_read` on that GPIO and the gate's `expect` decides. A 5 V rail is never read by a board pin. Anything else is `PersonRead`: the person types the meter value. If a gate's net cannot be derived, it is `PersonRead`. That is the fail-closed side and needs no new field.

An unknown `self_test.command` (not in contract section 8 / `caps`) returns `STAGE_STEP_UNKNOWN_COMMAND`, naming the card (CT-22 holds the same line at the library level).

#### `judge.ts`: `judgeStep`

```ts
export type Verdict = { status: "passed" } | { status: "failed"; code: string; detail?: JsonObject } | { status: "unknown" };
export function judgeStep(step: StageCheckStep, answers: StepAnswers): Verdict;
```

Pure. It reads the card's `pass` keys by a table of **key shapes**, not of numbers. For each method, the table says which result field a key compares with and how:

| Method | Command | Pass keys read (from the cards) | Compared with |
|---|---|---|---|
| `i2c-id` | `i2c_id` | `found_one_of`, `id_one_of` | `res.address` ∈ list; `res.data[0]` ∈ list |
| `i2c-ack-then-observe` | `oled_pattern` | `found_one_of`, `user_confirms` | `res.address` ∈ list; the person's answer |
| `hx711-read` | `hx711_read` twice (rest, pressed) | `ready`, `not_saturated`, `not_stuck`, `noise_pp_max_counts`, `press_delta_min_counts` | `res.ready`, `!res.saturated`, `!res.stuck`, `res.noise_pp`, `abs(mean_pressed − mean_rest)` |
| `pulse-echo` | `pulse_echo` | `echo_us_min`, `echo_us_max`, `min_valid_of_repeats` | each non-null `echoes_us`; count of valid ones |
| `count-pulses` | `count_pulses` | `min_count` (contract section 9) | `res.count` |
| `adc-range` | `adc_read` per phase | `phases`, `<phase>_mv_min`, `<phase>_mv_max`, `wet_drop_min_mv`, `user_confirms` | `res.mv` of each phase; the drop between phases |
| `digital-edge-prompt` | `wait_edge` | `edge_seen`, `idle_level` | `res.edge_seen`, `res.idle_level` |
| `output-observe` | `gpio_pulse` | `user_confirms` | the person's answer |
| `servo-sweep-observe` | `servo_sweep` | `no_brownout`, `user_confirms` | no `boot` with `brownout`; the person's answer |

A `pass` key the table does not know is `PASS_KEY_UNKNOWN`, an internal gap that names the card and the key, and the step does not pass (fail closed). This table is the "keys per method" record for Planner gap 2. The numbers in these keys come only from the card. For a powered gate, `judgeStep` compares the value with `expect` through the `src/rules` interval helpers (`contains`), and with the unit conversion `mV`/`V`/`mA` done once, in one function.

#### `stage-runner.ts`: `runStageCheck`

```ts
export interface StageCheckEnv {
  gateStatus(gateId: string): "passed" | "failed" | "skipped" | "none";   // the build state
  unpoweredGateIds: readonly string[];                                    // of this stage
  askPerson(prompt: PersonPrompt): Promise<PersonAnswer>;                 // yes/no, or a meter value, or cancel
  manifest: FirmwareManifest;
  cancelled(): boolean;
}
export type StepStatus = "passed" | "failed" | "skipped" | "blocked" | "cancelled" | "link_lost";
export interface StepResult { index: number; kind: StageCheckStep["kind"]; status: StepStatus; causes: Cause[]; simulated?: never }
export interface StageCheckResult { steps: StepResult[]; done: boolean; ended: "complete" | "failed" | "cancelled" | "link_lost" | "blocked" }
export function runStageCheck(api: CommandApi, steps: readonly StageCheckStep[], env: StageCheckEnv): Promise<StageCheckResult>;
```

The brief's call is `runStageCheck(api, steps)`. The runner also needs the gate ledger, the person channel and the manifest, so the design adds an `env` argument. It is an interface, so the lab and the real link pass different implementations and the same runner.

Behaviour:

- **Precondition (F1).** Before the first call, every id in `env.unpoweredGateIds` must have status `passed`. Otherwise the runner returns `blocked` and `api` has received zero calls, `hello` included.
- **`hello`.** Compare `proto` major and `fw_version` with `env.manifest`. A mismatch is `blocked` with a reinstall cause.
- **`config`.** `config_set` with `autostart:false`. Then `comparePinSync(expected, pins_echo, plan_hash)`. Any difference: `config_clear`, stay in test mode, `blocked`, naming the first differing pin.
- **`short_scan`, `line_probe`, `card_self_test`.** Issue the command and call `judgeStep`.
- **`powered_gate`.** `BoardRead` issues `adc_read` and judges against `expect`. `PersonRead` asks the person and judges the typed value. No reading is `skipped`, and a skipped gate with `protectsAgainst` makes the stage `blocked`.
- **`needs_user`.** The step passes only when the card's criteria and the person's answer are both in.
- **After each step.** The runner does not rely on the firmware alone for safe state: after a step that failed, was cancelled or lost the link, it sends `release_all` (when the link is up).
- **Cancel and link loss.** If a command is running, send `cancel`; then send `release_all`; return `cancelled` or `link_lost`.
- **Brownout.** A `boot` with `reset_reason: "brownout"` in a `servo-sweep-observe` step is a failed step with the card's brownout hint, not `link_lost` (`servoBrownout`).
- **Done.** When every step passes, `done: true`. The runner never writes a hand check, a card or a profile.

#### `causes.ts`: failure to cause

```ts
export interface Cause { source: "if_fail" | "fault_signature" | "code"; sentence: string; fix: string; suspect?: Suspect; rank?: number }
export function causesOf(step: StageCheckStep, verdict: Verdict): Cause[] | { gap: string };
```

Order: the step's `faults` by `rank` (most likely first), then the `ifFail` cases whose `reading` matches the verdict. For an `ok:false` answer, the sentence is built from `err.code` through `messages.ts`, the card and the gate. `err.msg` is never read. A failed step with no `if_fail` case and no `faults` entry is an internal gap that names the card and the check (requirement 11.4). A cause with a `suspect` is passed to the UI to mark on the breadboard drawing.

#### `deployAndRun` (extended) and `run-view.ts`

```ts
export interface GateLedger { allPassed(): boolean }
export function deployAndRun(api: CommandApi, config: RunConfig, expected: ExpectedBuild, ledger: GateLedger): Promise<DeployOutcome>;
export function reduceRunEvents(state: RunViewState, ev: BoardEvent, sync: boolean): RunViewState;
```

`deployAndRun`: refuse (no call) if `ledger.allPassed()` is false; `config_set` with `autostart:true`; compare `pins_echo` and `plan_hash` with `comparePinSync`; call `config_get` and compare again; only then `mode_set run`. Any difference sends `config_clear`, stays in test mode and returns `blocked`. `reduceRunEvents` is a pure reducer over `reading`, `rule` and `fault` events. It sets `alive` only on the first `reading` event while `sync` holds. A `fault` with `E_DEVICE_SILENT` or `E_DEVICE_ID` clears `alive` for that part. A value for a driver in `RUN_MODE_NOTE`'s "reads null" list is shown as "not simulated" when the source is the simulator.

#### `sketch.ts`: `sketchFor`

```ts
export type SketchResult =
  | { ok: true; files: { "igor_pins.h": string; [ino: string]: string } }
  | { ok: false; problems: BridgeProblem[] };
export function sketchFor(plan: IGORPlan, guide: BuildGuide, library: PartLibrary, profile: IGORBoardProfile): SketchResult;
```

`igor_pins.h` holds `#define PIN_<REF>_<PIN> <gpio>` per Pin_Map entry with the printed label in a comment, the Plan_Hash, and the list of unverified cards. `<plan id>.ino` is built from each card's `code.library` and `code.snippet` (`{{pin.<ID>}}` and `{{ref}}` placeholders), with `behavior.rules` translated to code. A card with `code: null` returns a problem naming the card and no files. Compiling is a hand check.

#### `src/connect/pin-constants.ts`: `parsePinConstants`

```ts
export type ParsedPins = { ok: true; pins: { ref: string; pin: string; gpio: number; label: string | null }[] } | { ok: false; issues: { line: number; text: string }[] };
export function parsePinConstants(text: string): ParsedPins;
```

A regex over `#define PIN_<REF>_<PIN> <int>` lines. It imports nothing from `src/bridge`, and `sketch.ts` imports nothing from it. A non-matching `PIN_` line is an issue, not a guess.

#### `src/lab/world.ts`: `simWorldFor`

```ts
export function simWorldFor(circuit: Circuit): BoardWorld;   // pure; same device model as simulateSelfTest
```

#### Connect page and first-contact list (`app/connect/*`)

- `connect-client.tsx` builds its config with `runConfigFor` for the chosen example plan. It no longer calls `blinkPins` or reads the fixture.
- A **First contact** list shows: the flash, the `boot` event after the port opens, the port filter from `usb_serial.usb_ids`, safe state and the 10 s release, each next to the hand checks it bears on (`usb-chip-marking`, `auto-reset`, `vin-on-usb`, `rail-3v3`, `adc-attenuation-ranges`). Reported facts are labelled "the board reported". The page reads the profile's hand checks and never writes them.
- New first-contact checks go into `data/boards/esp32-devkit-v1-30pin.json` with `origin: "ai-draft"` and `done: false`. Existing `done` and `result` values stay. `npm run validate:data` must pass.

#### Sketch link

A **Download sketch** link on every build screen and on the pack calls `sketchFor` and offers the two files. When `sketchFor` returns problems, the link is disabled and shows the first problem as a sentence.

### Stage-check sequence

```mermaid
sequenceDiagram
  autonumber
  actor P as Person
  participant UI as app (build or lab)
  participant R as runStageCheck
  participant S as stageCheckSteps
  participant A as CommandApi
  participant B as Board (real, or SimFirmware + simWorldFor)

  UI->>S: guide, stageIndex, plan, library, profile
  S-->>UI: ordered steps (hello, config, short_scan, line_probe, card_self_test, powered_gate)
  P->>UI: all unpowered gates passed, plugs in
  UI->>R: steps, env
  R->>R: every unpowered gate passed? (F1)
  alt a gate is not passed
    R-->>UI: blocked, zero calls
  else all passed
    R->>A: hello
    A->>B: hello
    B-->>R: proto, fw_version, caps
    R->>R: proto and fw_version match manifest?
    R->>A: config_set (autostart false)
    A->>B: config_set
    B-->>R: pins_echo, plan_hash
    R->>R: comparePinSync (P14)
    alt any difference
      R->>A: config_clear
      R-->>UI: blocked, first differing pin
    else in sync
      R->>A: short_scan (stage signal pins)
      B-->>R: shorts, stuck_low, stuck_high
      R->>A: line_probe (planned pull-ups)
      loop each card_self_test
        R->>A: card command (pins from guide, params from card)
        B-->>R: result
        opt needs_user
          R->>UI: ask the person
          P-->>R: yes or no
        end
        R->>R: judgeStep (card pass)
      end
      loop each powered_gate
        alt a GPIO sees the net
          R->>A: adc_read
          B-->>R: mv
        else no GPIO sees it
          R->>UI: ask for the meter reading
          P-->>R: typed value
        end
        R->>R: judge against gate expect
      end
      R->>A: release_all
      R-->>UI: per-step results, causes, suspects, done
    end
  end
  Note over R,B: Cancel or link drop at any point: cancel (if a command runs), release_all, then cancelled or link_lost
```

### Run entry and the screen

```mermaid
sequenceDiagram
  participant UI as app
  participant D as deployAndRun
  participant A as CommandApi
  participant V as reduceRunEvents
  UI->>D: config, expected, ledger
  D->>D: all gates passed?
  D->>A: config_set (autostart true)
  A-->>D: pins_echo, plan_hash
  D->>D: comparePinSync
  D->>A: config_get
  A-->>D: summary, pins_echo
  D->>D: comparePinSync again
  alt in sync
    D->>A: mode_set run
    A-->>V: reading, rule, fault events
    V-->>UI: alive after first reading with sync
  else difference
    D->>A: config_clear
    D-->>UI: blocked
  end
```

## Data Models

No new JSON file format and no schema change, apart from new `hand_checks` entries in the board profile (they use the existing `handCheck` shape).

```ts
export interface BridgeProblem {
  code: string;                    // UPPER_SNAKE, stable
  ref?: string; pin?: string; card?: string; field?: string;
  limit?: "devices" | "rules" | "displays" | "line_bytes" | "stored_bytes";
  sentence: string;                // plain words for reader 1
}
```

New problem codes (proposed; the implementer checks them against the codes already in `src/rules` and `src/planner` before using them): `PIN_MAP_MISSING`, `PIN_MAP_AMBIGUOUS`, `RUNTIME_PIN_KEY_AMBIGUOUS`, `RUNTIME_OPT_MISSING`, `RUN_CONFIG_TOO_MANY_DEVICES`, `RUN_CONFIG_TOO_MANY_RULES`, `RUN_CONFIG_TOO_MANY_DISPLAYS`, `RUN_CONFIG_LINE_TOO_LONG`, `RUN_CONFIG_STORE_TOO_LARGE`, `RUN_CONFIG_PIN_NOT_USABLE`, `STAGE_STEP_UNKNOWN_COMMAND`, `PASS_KEY_UNKNOWN`, `STEP_NO_CAUSE`, `SKETCH_NO_CODE`, `PLAN_HASH_UNSERIALIZABLE`. Codes are stable API.

Existing types used as they are: `RunConfig`, `PinEcho {ref, role, gpio}`, `ExpectedBuild {plan_hash, pins}`, `PinSyncProblem`, `DeployOutcome`, `SimWorld`, `PinTie`.

### Planner and lab gaps (listed, not invented)

| # | Gap | How this design handles it | Owner to close it |
|---|---|---|---|
| 1 | `planBuild` is not exported by `src/planner/index.ts` (planner task 6). | Tests and pages take guides from `planBuild` when it lands. Tasks that need a complete guide depend on planner task 6. Until then only `planGuideParts` output and hand-made fixtures are available. | Planner spec |
| 2 | `GuideSelfTest.params` and `.pass` are open objects. | Key vocabulary per method is recorded in the `judgeStep` table. An unknown key fails closed (`PASS_KEY_UNKNOWN`). | Spec 1 (could type the keys) |
| 3 | `GuideGate` has no field that says whether a board GPIO can see the gated net. | Derived from `kind`, `black_node`, `red_node` and the Pin_Map (ADC1, `analog-in`). Not derivable means the person types the reading. | Planner spec (a `readable_by_board` field would be simpler) |
| 4 | `BuildGuide` has no pin map. | `pinMapOf` walks placements, wires and the planner's breadboard model, through two-terminal passives. | Planner spec (an explicit `pin_map` would replace `pinMapOf`) |
| 5 | `GuideSelfTest` lacks `method`, `needs_user`, `prompt`. | Read from the card through the gate's `ref` and the plan. | Planner spec |
| 6 | A card has no map from run-mode pin key (`signal`, `trig`, ...) to card pin id. | Derived from pin role and direction by driver, never by part id. Ambiguity is a blocker. | Spec 1 (a `runtime.pins` field) |
| Lab | `src/lab` has no `simulateSelfTest`, `simulateRun` or `devices.ts` yet (spec 5 task 5.2). | `simWorldFor` and the F4 clause b test wait for that task. | Spec 5 |

Gaps 4 to 6 are new findings of this design. Gaps 1 to 3 and the lab gap come from requirements.md.

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system-essentially, a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

### Reflection on the candidate list

The prework gave 11 candidate properties. Reflection removed these overlaps:

- The "pin changed on purpose fails closed" criteria (18.2, 18.3) are one mutation clause inside P14, not separate properties.
- The determinism criteria of `runConfigFor`, `stageCheckSteps` and `sketchFor` (6.9, 8.8, 13.6) are covered by "equal input gives deep-equal output" clauses in P14 and Property 11, so there is no separate determinism property.
- F4's "same step list" and the lab/real verdict agreement (10.3) are two clauses of one property, because both say the lab and the real link do not diverge.
- 9.12 to 9.14 (missing cancel or `release_all` after a trigger) are the safe-state half of F2 and are checked inside F2 by the recording API.
- F1 and 9.2 say the same thing and are one property.

Properties that remain, with oracles. Each is one fast-check test, tagged `Feature: firmware-and-bridge, Property N: <title>`, using `fcParams()` and at least 500 runs.

### Property 1: P14 firmware half, three pin maps agree

*For any* example plan or generated plan that has a Build_Guide, the `pins_echo` returned by `SimFirmware` after `config_set(runConfigFor(...).config)`, the Pin_Constants that `parsePinConstants` reads from `sketchFor(...)`, and the guide's own Pin_Map agree entry by entry (ref, role or pin id, GPIO, label). *For any* single pin changed in the echo or in the sketch, the report names exactly that difference and no other, and `comparePinSync` returns at least one problem. *For any* equal inputs, `runConfigFor` and `sketchFor` return deep-equal output.

**Oracle:** an independent walk of the guide, written in the test and sharing no code with `pinMapOf`, `runConfigFor` or `sketchFor`. It reads `placements[].holes[].net`: for each part pin placement, it follows net names across two-pin passive placements to the board header placement with the same net, and maps the header label to a GPIO through the profile. Production derives the same map from wires and strips; the oracle derives it from net names. The sketch side is read by `parsePinConstants`, which shares no code with `sketchFor`. Mutation: the test changes one `gpio` in the echo, or one `#define` value, then expects the difference list to be exactly that one entry.

**Validates: Requirements 6.2, 6.5, 6.9, 13.2, 13.6, 14.5, 18.1, 18.2, 18.3, 18.4, 18.5**

File: `tests/property/p14-pin-sync.property.test.ts`. `bridge-pin-sync.property.test.ts` stays.

### Property 2: F1 Gate before power

*For any* Build_Guide, stage index and assignment of statuses (`passed`, `failed`, `skipped`, `none`) to that stage's unpowered gates, `runStageCheck` issues zero `CommandApi` calls unless every unpowered gate is `passed`, and returns `blocked` with no call when one is not.

**Oracle:** a recording `CommandApi` that counts calls. The set of unpowered gates is read from the guide by an independent walk of `stage.steps` of kind `gate`, resolved to `guide.gates[].phase` in (`part-alone`, `unpowered`). Expected call count is 0 unless all of them are `passed`.

**Validates: Requirements 9.2, 19.1, 19.2, 19.3**

File: `tests/property/f1-gate-before-power.property.test.ts`.

### Property 3: F2 Safe state

*For any* Build_Guide, stage index, injected fault and cancel point (including none), after every step of `runStageCheck` against `SimFirmware`, whether the step passed, failed or was cancelled, every user pin is a high-impedance input. *For any* cancel or link drop, the recording shows `cancel` when a command was running, then `release_all`, and the result is `cancelled` or `link_lost`.

**Oracle:** `SimFirmware.unsafePins` (the simulator's own pin table), read after each step through an `observe` hook, and never the step result. The expected call pattern is computed from where the cancel was injected: a cancel inside a command expects `cancel`, then `release_all`.

**Validates: Requirements 9.9, 9.12, 9.13, 9.14, 10.6, 20.1, 20.2, 20.3**

File: `tests/property/f2-safe-state.property.test.ts`.

### Property 4: F3 Host judges

*For any* card `self_test.pass` object and gate `expect` and any measured value, `judgeStep` passes or fails exactly as the card's or gate's own limits say. *For any* change to a limit in `pass` or `expect`, the verdict changes with it. No file in `src/bridge` or `firmware/` holds a numeric threshold used in a pass or fail comparison of a measurement.

**Oracle:** a reference comparison written in the test from the card's keys (a closed-form check per method), plus a boundary scan like `src/lab/boundary.test.ts` over `src/bridge/**` and `firmware/**`. The allow-list holds only protocol limits (timeouts, line sizes, command ranges from the contract) and each entry carries a comment. Moving a limit by one unit must flip the verdict at that exact edge.

**Validates: Requirements 9.6, 21.1, 21.2, 21.3, 21.4**

Files: `src/bridge/boundary.test.ts`, `tests/property/f3-host-judges.property.test.ts`.

### Property 5: F4 One path

*For any* Build_Guide and stage index, the lab and the real link run the same step list, equal to `stageCheckSteps(...)`, and issue the same sequence of command names and params, apart from the board-specific values in `hello`. *For any* guide, stage and circuit, the pass or fail of each `card_self_test` step from `runStageCheck` on `SimFirmware` (world from `simWorldFor(circuit)`) equals `simulateSelfTest(...).ok` for that ref, with a person's confirmation taken as yes and `unknown` matching `manual_only`.

**Oracle:** clause a records commands on `SimFirmware` and on a scripted fake board and compares them. Clause b compares two implementations of one verdict (model-based): the protocol path against the lab's own per-part verdict. Clause b is switched on when spec 5 task 5.2 lands.

**Validates: Requirements 10.1, 10.2, 10.3, 22.1, 22.2**

File: `tests/property/f4-one-path.property.test.ts`.

### Property 6: F5 Honest failure

*For any* Build_Guide, stage index and single injected fault, every failing step maps to at least one cause from the card's `if_fail` or the gate's `fault_signature`. *For any* `ok:false` answer whose `err.msg` is a unique marker string, no user-facing text contains the marker.

**Oracle:** the guide's gate list and each gate's `fault_signature`. The marker string is generated and searched for in every sentence the runner returns. The set of `err.code` values comes from contract section 12 minus the codes a self-test cannot raise.

**Validates: Requirements 11.1, 11.3, 11.4, 23.1, 23.2, 23.3**

File: `tests/property/f5-honest-failure.property.test.ts`.

### Property 7: F6 Run only when green

*For any* sequence of stage results, gate statuses and board echoes, `mode_set run` is sent only after every gate has passed and Pin_Sync holds on both the `config_set` reply and `config_get`. *For any* board whose `pins_echo` or `plan_hash` differs from the Expected_Build, `config_clear` is sent and `mode_set run` is not.

**Oracle:** a recording `CommandApi`. The expected answer is "run was sent" if and only if (all gates passed) and (diff of echo and hash against the build is empty on both replies). Computed apart from `deployAndRun`.

**Validates: Requirements 12.1, 12.2, 12.6, 24.1, 24.2, 24.3**

File: `tests/property/f6-run-only-when-green.property.test.ts`.

### Property 8: F7 No auto-tick

*For any* call of a `src/bridge` function, and for any use of the pages in `app/connect`, `app/build`, `app/lab` and `app/pack`, every card's and board profile's `trust`, `done`, `result` and `verified_by` are deep-equal before and after, and no file in `app/` or `src/bridge` assigns those fields.

**Oracle:** deep-frozen inputs with a deep clone taken before the call, and a source scan for assignments to `done`, `result`, `verified_by` and `trust`.

**Validates: Requirements 15.4, 25.1, 25.2**

File: `tests/property/f7-no-auto-tick.property.test.ts`.

### Property 9: Alive only after the first reading with pins in sync

*For any* sequence of run events (`reading`, `rule`, `fault`) and any sync flag, the view state's `alive` is true if and only if a `reading` event has arrived while sync held and no `E_DEVICE_SILENT` or `E_DEVICE_ID` fault is active for that part. A value that the simulator reads as `null` is shown as "not simulated", never as a number.

**Oracle:** a left fold written in the test over the event list.

**Validates: Requirements 12.3, 12.4, 12.7, 12.8**

File: `tests/property/bridge-run-view.property.test.ts`.

### Property 10: Plan hash is stable and correct

*For any* valid plan, `planHashOf(plan)` equals `planHashOf(load(save(plan)))`, has the form `sha256:` plus 64 lower-case hex digits, and equals the SHA-256 of `serializeDocument(plan, "plan")` computed by Node `crypto` (test only). For the FIPS 180-4 vectors (empty, `abc`, the 448-bit message, one million `a`), `sha256Hex` returns the published value.

**Oracle:** Node `crypto.createHash("sha256")` in the test file only, and the published vectors.

**Validates: Requirements 7.1, 7.3, 7.4**

File: `tests/property/bridge-plan-hash.property.test.ts`.

### Property 11: Stage steps have a fixed shape and order

*For any* Build_Guide and stage index, `stageCheckSteps` returns steps in the order `hello`, `config`, `short_scan`, `line_probe`, `card_self_test` or `manual_only`, `powered_gate`. There is no `short_scan` when the stage has fewer than two signal pins. Every `short_scan` has 2 to 16 pins and the chunks together cover each signal pin exactly once. There is one `card_self_test` per self-test gate, one `powered_gate` per powered gate, and a `manual_only` for each part whose card has `self_test: null`. Equal input gives deep-equal output, including order. No step names a part id and no step holds a pass or fail number that is not copied from a card or a gate.

**Oracle:** an independent walk of the guide's stage steps and gates that computes the expected kind sequence and the chunk sizes.

**Validates: Requirements 8.1, 8.2, 8.3, 8.4, 8.5, 8.6, 8.8, 8.9**

File: `tests/property/bridge-stage-steps.property.test.ts`.

## Error Handling

| Situation | Behaviour |
|---|---|
| Config over a limit (12 devices, 8 rules, 2 displays, 12 000 bytes, 6 000 stored bytes) | `runConfigFor` returns every violated limit as a problem, each pointing to the sketch export. No config. |
| `opts` value missing on a card (`min_us`, `max_us`, `us_per_unit`) | `RUNTIME_OPT_MISSING` naming card and field. Never a default. |
| Pin forbidden, strapping, or input-only used as output | `RUN_CONFIG_PIN_NOT_USABLE`. The firmware refuses the same config. |
| Pin map not derivable | `PIN_MAP_MISSING` or `PIN_MAP_AMBIGUOUS`. Fail closed. |
| Unknown `pass` key, no cause for a failed step | `PASS_KEY_UNKNOWN`, `STEP_NO_CAUSE`: internal gap that names the card and the check. The step does not pass. |
| Unknown self-test command | `STAGE_STEP_UNKNOWN_COMMAND`, naming the card. |
| Unpowered gate not passed | `blocked`, zero calls. |
| `proto` or `fw_version` mismatch | `blocked`, offer to reinstall. Only `hello`, `ping`, `cancel` may be sent (CT-18). |
| `pins_echo` or `plan_hash` differs | `config_clear`, stay in test mode, blocker naming the first differing pin. |
| Command times out | Client sends `cancel` at maximum + 1 000 ms, then `link_lost` after 1 000 ms more (CT-06). Runner sends `release_all` if the link is up. |
| `boot` with `brownout` during `servo_sweep` | Failed step with the card's brownout hint. Session kept (CT-19). |
| `ok:false` answer | Sentence from `err.code`, card and gate. `err.msg` is never used. |
| Powered gate has no reading | `skipped`. A skipped gate with `protects_against` blocks the stage and blocks "It's alive!". |
| Cause has a `suspect` the drawing cannot mark | The self-test flow halts and shows an internal error (requirement 11.8). |
| `sketchFor` problem | **Download sketch** is disabled and shows the problem. |
| Web Serial missing (not Chrome or Edge desktop) | The Connect page says so and routes to the Virtual Lab. Exists: verify and document. |
| AI | None of these modules calls AI. |

Every user-facing sentence is plain, says what to do and what the person should see, and starts a wire-moving instruction with "Unplug USB." No failed step offers a bypass.

## Testing Strategy

PBT applies to the pure functions and the runner (Properties 1 to 11). It does not apply to the firmware on hardware, to the Web Serial transport, to rendering, or to flashing. Those use the tests named below.

**Library and settings.** fast-check, through `fcParams()` from `tests/property/helpers/fc-config.ts`. At least 500 cases per property, locally and in CI. Each test carries the tag `Feature: firmware-and-bridge, Property N: <title>` in a comment. One property test per property. A counterexample is kept under `tests/fixtures/counterexamples/`, a bugfix spec is opened, and the property is not weakened.

**Generators.** Guides come from `planBuild` over the nine example plans in `data/plans/examples/` and over generated plans (planner generators if they exist; otherwise the task adds one next to the property helpers). Faults come from the planner's `enumerateFaults` (the same source the Virtual Lab uses). Boards are `SimFirmware` with a world from hand-built `SimWorld` values, and `simWorldFor` once spec 5 task 5.2 exists.

**Unit and example tests (unchanged or added).**

- Exists, verify and document: `tests/contract/firmware-{protocol,commands,clarifications,sim-agreement,transcript,manifest,pins-sync}.test.ts`, `tests/property/bridge-*.property.test.ts`, `tests/component/{connect-client,install-panel}.test.tsx`, native `firmware/test/test_native/`. CT-01 to CT-22 and C-01 to C-16 map to requirements 1 to 4. C-07, C-08 and C-09 have no test named by id; the task adds named tests and does not edit the contract text.
- New examples: each `runConfigFor` limit and the all-limits-at-once case; `planHashOf` FIPS vectors; the `judgeStep` table, one example per method; `pinMapOf` on a divider and on a series LED resistor; the lab case `/lab?build=plant-alarm` (self-test stage labelled **Simulated**, one changed echo pin stops with one blocker sentence); Connect page builds its config for any example plan; **Download sketch** disabled state; first-contact list content.
- Contract-side checks: `tests/contract/sim-world-shape.test.ts` (mutual assignability of `BoardWorld` and `SimWorld`); manifest staleness rules (`source_commit` older than the last commit that touches `firmware/`, `scripts/gen-firmware-pins.ts` or the profile fields it reads; `fw_version` against `core.h` and `FW_VERSION`).
- Schema: `npm run validate:data` after the first-contact hand checks are added.
- Boundary: ESLint import rules for the edges above, plus `src/bridge/boundary.test.ts` for F3. Lint fails if `simWorldFor` is neither in `src/lab` nor recorded here as a `bridge -> lab` import.
- Reproducible images: two clean-clone runs of `npm run firmware:build`, compare SHA-256 of every image. Any differing bytes are traced and removed, or recorded in `docs/kiro-log.md` and the manifest notes.
- By hand, logged by Arun in `docs/kiro-log.md`: the flash, the first `boot`, the port filter, safe state and the 10 s release on a real board, and compiling the exported sketch. CI never needs a real board.

**Gate.** `validate:data`, `typecheck`, `lint`, `test`, `test:property`, `build` and `firmware:test` must all pass. One failure fails the gate (requirement 26.12).

### Traceability

| Property | Requirements | Test file |
|---|---|---|
| 1 P14 | 6, 13, 14, 18 | `tests/property/p14-pin-sync.property.test.ts` |
| 2 F1 | 9.2, 19 | `tests/property/f1-gate-before-power.property.test.ts` |
| 3 F2 | 9.9, 20 | `tests/property/f2-safe-state.property.test.ts` |
| 4 F3 | 9.6, 21 | `src/bridge/boundary.test.ts`, `tests/property/f3-host-judges.property.test.ts` |
| 5 F4 | 10, 22 | `tests/property/f4-one-path.property.test.ts` |
| 6 F5 | 11, 23 | `tests/property/f5-honest-failure.property.test.ts` |
| 7 F6 | 12, 24 | `tests/property/f6-run-only-when-green.property.test.ts` |
| 8 F7 | 15.4, 25 | `tests/property/f7-no-auto-tick.property.test.ts` |
| 9 Alive | 12.3 to 12.8 | `tests/property/bridge-run-view.property.test.ts` |
| 10 Plan hash | 7 | `tests/property/bridge-plan-hash.property.test.ts` |
| 11 Stage steps | 8 | `tests/property/bridge-stage-steps.property.test.ts` |

Properties 9 to 11 are added by this design. `testing.md` lists P14 and the F-series only; `tasks.md` should name the new files and Arun should confirm the three additions.

### Open items for Arun

1. Decision 1: `simWorldFor` in `src/lab` with a structural twin type (chosen), or a recorded `bridge -> lab` import.
2. The signature changes from the brief: `stageCheckSteps` takes `plan` and `profile`; `runStageCheck` takes `env`; `deployAndRun` takes a gate ledger.
3. Planner gaps 3 to 6: whether to ask the planner and spec 1 for `readable_by_board`, `pin_map`, `GuideSelfTest.method` and `runtime.pins`, or keep the derivations in `src/bridge`.
4. Properties 9 to 11 as additions to the property list.


## Addendum (2026-12-02): Put it on my board (requirement 27)

No command, no field and no contract text changes. `proto` stays 1 and `proto_minor` stays 1. The firmware images are not rebuilt.

### New components

| File | What it does |
|---|---|
| `src/bridge/run-plan.ts` | `runPlanFor(plan, ctx)`: `planBuild`, then `runConfigFor` and `pinMapOf`. Returns `{ ok: true, config, expected, parts, guide }` or `{ ok: false, sentences }`. The Connect page and the sheets page both call it with the plan after IGOR's accepted fixes. |
| `src/bridge/board-session.ts` | `putOnBoard(api, run)`: `hello` mode check, `mode_set test` if the board runs, `deployAndRun`; one `PutOutcome`. `stopBoard(api)`: `release_all`. `putOutcomeText(outcome)`: the plain sentence for each outcome, built from codes, never from `err.msg`. `updateThreshold(plan, leaf, value)` and the re-store (item 3). |
| `src/bridge/live-panel.ts` | `ruleReadingKeys(config)`: the `REF.reading` keys the rules use, nested `all` and `any` included. `liveRows(run, view)`: reading rows (label, unit, text) and output rows (name, state), pure. |
| `app/sheets/board-strip.tsx` | The screen-only React part: browser check, port request, install detour, buttons, live panel. It holds no pin or protocol detail. |

`deployAndRun` takes a `GateLedger`. The sheets page does not track meter gates (the bench page does), so the strip passes a ledger that answers `true` only after the person has pressed the button on a page that says, above the button, that the wires and the meter checks come first. The page never ticks a hand check or a gate in storage (property F7 stays).

### Output state

The board reports readings and `rule` events, not output levels. An output's state is derived from the rules: for each rule with a known state, the targets of `then` take that action when the state is true, and the targets of `otherwise` take theirs when it is false (an output with no `otherwise` action is "off"). A rule whose state is unknown (`unknown:true`) shows its outputs as "off" (C-08: they are inactive).

### Threshold edit

`config_set` is allowed only in test mode. Changing a number means: `release_all` (C-04: run mode ends, test mode), build the config again from the plan with the one number changed, `deployAndRun`. The plan hash is the hash of the changed plan. This stays inside the contract. The edit applies to this board only; the sheets and the plan text keep the original number, and the strip says so.

### Per-step tests

`runStageCheck` needs the stage's unpowered gates passed (F1), a `StageCheckEnv` with `askPerson`, and it stores a config with `autostart:false`, which replaces a running project. The sheets page does not track gates. It is left to a later session unless a small adapter suffices (task 9.7 decides and records).

### Correctness properties (additions)

Each is a fast-check test against `SimFirmware`, with `fcParams()`, at least 500 runs, and its own describe timeout where needed. File: `tests/property/put-on-board.property.test.ts`.

### Property 12: The echoed pins are the sheets' pins

*For any* example plan, and for the pasted water-level plan, after `putOnBoard` returns `running`, the `pins_echo` from `config_get` equals `runPlanFor(...).expected.pins`, and every GPIO in it is a used board pin on the plan's sheet pack. *Validates: Requirements 27.6, 27.9, 27.22.*

### Property 13: A failed pin sync never leaves the board in run mode

*For any* example plan and any single change to the board's reply (a wrong GPIO, a missing entry, an extra entry or a different hash on `config_set` or on `config_get`), `putOnBoard` returns a pin-sync outcome, the board is in test mode, and nothing is stored. *Validates: Requirements 27.6, 27.7.*

### Property 14: Stop always releases every pin

*For any* example plan, any point in the run (after any number of simulated samples and button states), `stopBoard` leaves the simulator in test mode with `unsafePins` empty. *Validates: Requirement 27.13.*

### Property 15: The live panel shows only what the rules use

*For any* example plan, any sequence of `reading`, `rule` and `fault` events, and any extra reading keys the board reports, every reading row of `liveRows` names a key from `ruleReadingKeys(config)`. *Validates: Requirements 27.11, 27.12.*

### Property 16: An updated threshold keeps the board and its hash in step

*For any* example plan with a numeric rule threshold and any new number in the leaf's range, after `updateThreshold` and the re-store the board stores the config of the changed plan, `plan_hash` equals the hash of the changed plan, the pins echo is unchanged, and the board runs. *Validates: Requirement 27.15.*