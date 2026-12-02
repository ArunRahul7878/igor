# Implementation Plan: firmware-and-bridge

## Overview

Spec 6 is brownfield. The firmware, the bridge transport, the simulator, pin sync, flashing and the Connect page already exist. Group 1 verifies and documents them. Groups 2 to 7 add what is missing, in dependency order: config from the plan, stage check steps, the stage runner, run mode, the sketch export, then the app wiring. Group 8 covers reproducible images and the final gate.

Language: TypeScript for `src/bridge`, `src/connect`, `src/lab`, `app/` and tests. C++17 only where group 1 finds a firmware gap. Design signatures differ from the brief in three places, recorded here so implementers do not "fix" them back:

- `stageCheckSteps(guide, stageIndex, plan, library, profile)` (brief: `(guide, stageIndex, library)`).
- `runStageCheck(api, steps, env)` (brief: `(api, steps)`).
- `deployAndRun(api, config, expected, ledger)` (adds a gate ledger).

## Rules for every task

- **Contract first.** If a task finds that `docs/contracts/firmware-serial-protocol.md` lacks a rule, change the contract, the firmware, `src/bridge` and the contract tests in one commit. Adding a command or field raises `proto_minor` and `caps`. Changing a meaning raises `proto`. Record it in `docs/contracts/firmware-protocol-questions.md` and `docs/kiro-log.md`. A rule with no test gets a test. The contract text is never edited to match missing behaviour (Req 5).
- **Purity.** `runConfigFor`, `planHashOf`, `pinMapOf`, `stageCheckSteps`, `judgeStep`, `sketchFor`, `parsePinConstants`, `reduceRunEvents` and `simWorldFor` have no DOM, clock, randomness or fetch, and name no part id (Req 16).
- **Imports.** `src/bridge` imports only public entries of `src/parts`, `src/rules`, `src/planner`. Only `app/` and `tests/` import `src/bridge`. `src/connect` and `src/bridge` do not import each other. No steering file is edited.
- **Properties.** Every property test uses `fcParams()` from `tests/property/helpers/fc-config.ts`, runs at least 500 cases, carries the tag `Feature: firmware-and-bridge, Property N: <title>`, and is never weakened. A counterexample goes to `tests/fixtures/counterexamples/`, a bugfix spec is opened, and it is logged with its seed (Req 18.7, 26.6).
- **Before each commit:** `npm run validate:data`, `npm run typecheck`, `npm run lint`, `npm test`, plus `npm run test:property` and `npm run firmware:test` when the group touched them.
- **Log.** Each group ends with one `docs/kiro-log.md` entry (date, spec and task, Kiro features used, anything surprising, counterexamples with shrunk input, seed and fix, only what happened). Real-board results are written there by Arun, never by the app or an implementer (Req 25.4).
- **Commit form:** `type(module): what [spec firmware-and-bridge task n]`, then push to `origin main`.
- **Planner dependency.** Tasks that need a complete `BuildGuide` use `planBuild` from `src/planner` (planner task 6). If it is not exported when the task starts, use `planGuideParts` output and fixtures under `tests/fixtures/`, report it as planner gap 1 in the log, and do not invent a guide shape.

## Tasks

- [x] 1. Contract as met: verify and document (exists: verify and document)
  - [x] 1.1 Exists: verify and document CT-01 to CT-22 and C-01 to C-16; add the missing named tests
    - Files: `tests/contract/firmware-protocol.test.ts`, `tests/contract/firmware-clarifications.test.ts`, `tests/contract/firmware-commands.test.ts`, `tests/contract/firmware-sim-agreement.test.ts`, `firmware/test/test_native/*`.
    - Run every existing contract test and `npm run firmware:test` and confirm each case in Req 1 to 4 has a test that names its id.
    - Add named tests where the Req 3 and 4 tables say "no test id found": C-07 (`no_pullups` still probes with internal pull-ups), C-08 (a `null` reading gives `state:false, unknown:true`; one `null` among several conditions sets every output of the rule inactive, for the Simulator in `tests/contract` and the Firmware natively), C-09 (`short_scan` skips input-only pins as drivers and never lists them stuck; `wait_edge.edge_count` includes the first edge), C-15 (a `ping` 300 ms late in run mode does not trip the maximum + 1 000 ms host timeout).
    - Confirm the CT-14 50 µs bound exists as a native firmware test; add it if absent.
    - Exported signatures: none new. Test names carry the id, for example `it("C-08: one null among several conditions sets outputs inactive")`.
    - If any test reveals missing behaviour, follow "Contract first" above in this same commit. Do not edit the contract text to fit.
    - _Requirements: 1.1-1.8, 2.1-2.10, 3.1-3.7, 4.1-4.11, 5.1-5.5_
  - [x] 1.2 Write the conformance table
    - File: `docs/contracts/firmware-conformance.md` (new). One row per CT-NN and C-NN: statement, requirement id, test file and test name, side (host, board, both). Rows with a gap found in 1.1 say what was added.
    - Verify that `src/bridge/web-serial-transport.ts` sets DTR and RTS false, filters by `usb_serial.usb_ids` and waits 3 000 ms for `boot`, and that the 4 096 and 12 000 byte limits are tested. Name the proving tests in the table.
    - _Requirements: 1.7, 1.8, 5.4, 26.7_
  - [x] 1.3 Exists: verify the existing bridge property tests use `fcParams()` and run at least 500 cases
    - Files: `tests/property/bridge-*.property.test.ts` (read; edit only the run count or `fcParams()` use if short of the rule; never loosen a property).
    - `tests/property/bridge-pin-sync.property.test.ts` stays and passes unchanged (Req 18.6).
    - _Requirements: 18.6, 26.5_
  - [x] 1.4 Log and commit group 1
    - Append the group 1 entry to `docs/kiro-log.md`, including any gap and its contract change.
    - Commit: `test(contract): verify CT and C coverage, add conformance table [spec firmware-and-bridge task 1]`. Push.
    - _Requirements: 26.7_

- [x] 2. Config from the plan: plan hash, pin map, run config
  - [x] 2.1 Implement `planHashOf` and a pure SHA-256
    - Files: `src/bridge/sha256.ts`, `src/bridge/plan-hash.ts`, `src/bridge/plan-hash.test.ts`.
    - Signatures: `export function sha256Hex(bytes: Uint8Array): string;` and `export type PlanHashResult = { ok: true; hash: string } | { ok: false; problem: BridgeProblem }; export function planHashOf(plan: IGORPlan): PlanHashResult;` The hash is `"sha256:" + 64 lower-case hex` of `serializeDocument(plan, "plan")` as UTF-8.
    - Check whether `sha256Hex` in `src/bridge/firmware-manifest.ts` is pure (no `crypto.subtle`, no Node API). If it is, reuse it and have the manifest file import `sha256.ts`; do not keep two implementations.
    - A `serializeDocument` failure returns `PLAN_HASH_UNSERIALIZABLE`.
    - Unit tests: FIPS 180-4 vectors (empty, `abc`, the 448-bit message, one million `a`); an unserializable plan.
    - _Requirements: 7.1, 7.2, 7.3, 7.5, 16.1_
  - [x] 2.2 Implement `BridgeProblem`, `pinMapOf` and `runtimePinKeys`
    - Files: `src/bridge/problems.ts`, `src/bridge/pin-map.ts`, `src/bridge/value-keys.ts`, with `*.test.ts` beside each.
    - Signatures: `export interface BridgeProblem { code: string; ref?: string; pin?: string; card?: string; field?: string; limit?: "devices"|"rules"|"displays"|"line_bytes"|"stored_bytes"; sentence: string }`; `export interface PinMapEntry { ref: string; pin_id: string; role: string; label: string; gpio: number; header: string }`; `export function pinMapOf(guide: BuildGuide, plan: IGORPlan, library: PartLibrary, profile: IGORBoardProfile): PinMapResult`; `export function runtimePinKeys(card: IGORPartCard): { ok: true; keys: Record<string, string> } | { ok: false; problems: BridgeProblem[] }`.
    - `pinMapOf` walks the guide's placements and wires with the planner's breadboard helpers (`holesOfStrip`, `stripOf`, `sameHole`), passing through two-terminal passives. It returns `PIN_MAP_MISSING` or `PIN_MAP_AMBIGUOUS` and never guesses (design planner gap 4).
    - `runtimePinKeys` maps pin role and direction to the contract key by driver, never by part id, and returns `RUNTIME_PIN_KEY_AMBIGUOUS` naming the card (planner gap 6).
    - Check each proposed problem code against codes already in `src/rules` and `src/planner` before using it.
    - Unit tests: a divider on the HC-SR04 echo line, a series LED resistor, a missing wire, two board pins on one net, an ambiguous card.
    - _Requirements: 6.2, 6.8, 6.9, 16.1, 16.5_
  - [x] 2.3 Implement `runConfigFor`
    - Files: `src/bridge/run-config.ts`, `src/bridge/run-config.test.ts`.
    - Signature: `export function runConfigFor(plan: IGORPlan, guide: BuildGuide, library: PartLibrary, profile: IGORBoardProfile): { ok: true; config: RunConfig; expected: ExpectedBuild } | { ok: false; problems: BridgeProblem[] }`.
    - Driver, readings and `opts` come from the card's `runtime`; pins from `pinMapOf`; `i2c-generic` uses `i2cGenericOpts(card, address)`; `rules` and `display` are copied from `behavior` (contract section 10, C-13); `plan_hash` is `planHashOf(plan)`; `expected.pins` is built from the same `PinEcho[]` as `config.devices[].pins`, in the same order.
    - Check every limit and report all violations in one result: 12 devices, 8 rules, 2 displays, 12 000 byte line, 6 000 byte stored record (C-12). Each problem points to the sketch export. Return no config.
    - `RUNTIME_OPT_MISSING` for `min_us`, `max_us` (`pwm-servo`) and `us_per_unit` (`pulse-echo` reading not ending in `_us`), naming card and field (C-14). `RUN_CONFIG_PIN_NOT_USABLE` for a strapping or forbidden GPIO, or an input-only GPIO used as an output.
    - Do not touch `src/bridge/plan-pins.ts` or its tests (`blinkPins` stays, Req 6.11).
    - Unit tests: one passing config for each example plan in `data/plans/examples/`; each limit alone; all limits at once; each missing `opts`; each unusable pin; deep-equal output on repeat calls.
    - _Requirements: 6.1-6.9, 6.11, 6.12, 16.1, 16.5_
  - [x] 2.4 Write property test for plan hash
    - File: `tests/property/bridge-plan-hash.property.test.ts`.
    - **Property 10: Plan hash is stable and correct.** Oracle: Node `crypto.createHash("sha256")` in the test file only, and the FIPS vectors. Includes save, load, save equality (P10).
    - **Validates: Requirements 7.1, 7.3, 7.4**
  - [x] 2.5 Write unit tests for the existing client-side plan helpers touched by 2.1
    - File: `src/bridge/firmware-manifest.test.ts` (extend). Confirms the manifest still hashes images identically after the `sha256Hex` reuse in 2.1.
    - _Requirements: 7.2, 17.5_
  - [x] 2.6 Log and commit group 2
    - Append the group 2 entry to `docs/kiro-log.md`.
    - Commit: `feat(bridge): run config, pin map and plan hash from the plan [spec firmware-and-bridge task 2]`. Push.
    - _Requirements: 26.7_

- [x] 3. Stage check steps, judging and causes
  - [x] 3.1 Implement `stageCheckSteps`
    - Files: `src/bridge/stage-steps.ts`, `src/bridge/stage-steps.test.ts`.
    - Signature: `export function stageCheckSteps(guide: BuildGuide, stageIndex: number, plan: IGORPlan, library: PartLibrary, profile: IGORBoardProfile): { ok: true; steps: StageCheckStep[] } | { ok: false; problems: BridgeProblem[] }`, with `StageCheckStep` as in design.md (`hello`, `config`, `short_scan`, `line_probe`, `card_self_test`, `powered_gate`, `manual_only`).
    - Order: `hello`, `config` (`autostart:false`, with the config and `ExpectedBuild` from `runConfigFor`), `short_scan`, `line_probe`, `card_self_test` or `manual_only`, `powered_gate`.
    - No `short_scan` below 2 signal pins. Above 16, chunks of 2 to 16 that cover each pin once (a one-pin remainder joins the previous chunk). `line_probe` only where the guide plans an external pull-up.
    - `card_self_test` takes `command`, `params`, `pass` from the guide's `GuideSelfTest`, and `method`, `needs_user` and the prompt from the card via the gate's `ref` (planner gap 5). A test checks the guide's copy equals the card's.
    - `powered_gate` is a board read only when `kind` is `rail-voltage` or `bound`, `black_node` is ground, and `red_node` is a net the pin map puts on an ADC1 `analog-in` GPIO. Everything else is a person read. A 5 V rail is never board-read. Not derivable means person read (planner gap 3).
    - `STAGE_STEP_UNKNOWN_COMMAND` when a command is not in contract section 8 or `caps`, naming the card. No part id, no pass or fail number.
    - Unit tests: stage with 0, 1, 2, 16, 17, 33 signal pins; card with `self_test: null`; unknown command; each example plan's stages.
    - _Requirements: 8.1-8.9, 9.5, 16.1, 16.5_
  - [x] 3.2 Implement `judgeStep`
    - Files: `src/bridge/judge.ts`, `src/bridge/judge.test.ts`.
    - Signature: `export type Verdict = { status: "passed" } | { status: "failed"; code: string; detail?: JsonObject } | { status: "unknown" }; export function judgeStep(step: StageCheckStep, answers: StepAnswers): Verdict;`
    - A table of key shapes per method (design.md), holding no numbers. Keys read: `found_one_of`, `id_one_of`, `echo_us_min`, `echo_us_max`, `min_valid_of_repeats`, `noise_pp_max_counts`, `press_delta_min_counts`, `not_saturated`, `not_stuck`, `ready`, `min_count`, `phases`, `<phase>_mv_min`, `<phase>_mv_max`, `air_mv_min`, `air_mv_max`, `wet_drop_min_mv`, `edge_seen`, `idle_level`, `no_brownout`, `user_confirms`. An unknown key returns failed with `PASS_KEY_UNKNOWN` (fail closed).
    - Powered gates compare through `src/rules/interval.ts` (`contains`) against the gate's `expect`, with one unit conversion function for `mV`, `V`, `mA`. No `===` on floats.
    - Unit tests: one passing and one failing example per method, using each card in `data/parts/`; unknown key; edge values exactly on a limit.
    - _Requirements: 9.6, 9.7, 21.1, 16.5_
  - [x] 3.3 Implement `causesOf`
    - Files: `src/bridge/causes.ts`, `src/bridge/causes.test.ts`; extend `src/bridge/messages.ts` only to add `err.code` entries that a self-test can raise.
    - Signature: `export function causesOf(step: StageCheckStep, verdict: Verdict): Cause[] | { gap: string }`.
    - Order: `fault_signature` by `rank`, most likely first, then matching `if_fail` cases. Sentences come from `err.code`, the card and the gate. `err.msg` is never read. No `if_fail` and no `fault_signature` gives `STEP_NO_CAUSE` naming the card and the check, not "something is wrong". A cause with a `suspect` is passed through for the drawing.
    - Unit tests: every `err.code` of contract section 12 that a self-test can raise; a marker string in `err.msg` never appears; a step with no cause.
    - _Requirements: 11.1, 11.3, 11.4_
  - [x] 3.4 Write property test for stage steps
    - File: `tests/property/bridge-stage-steps.property.test.ts`.
    - **Property 11: Stage steps have a fixed shape and order.** Oracle: an independent walk of the guide's stage steps and gates that computes the expected kind sequence and chunk sizes; deep-equal on repeat calls.
    - **Validates: Requirements 8.1, 8.2, 8.3, 8.4, 8.5, 8.6, 8.8, 8.9**
  - [x] 3.5 Write the F3 boundary scan and property test
    - Files: `src/bridge/boundary.test.ts` (scan like `src/lab/boundary.test.ts` over `src/bridge/**` and `firmware/**`, with a named allow-list for protocol limits, each entry commented), `tests/property/f3-host-judges.property.test.ts`.
    - **Property 4 (F3): Host judges.** Oracle: a closed-form per-method check written in the test from the card's keys. The test moves a card's `pass` limit and a gate's `expect` limit by one unit and requires the verdict to flip at that edge.
    - **Validates: Requirements 9.6, 21.1, 21.2, 21.3, 21.4, 21.5**
  - [x] 3.6 Log and commit group 3
    - Append the group 3 entry to `docs/kiro-log.md`, including the key vocabulary per method (planner gap 2).
    - Commit: `feat(bridge): stage check steps, judging and causes [spec firmware-and-bridge task 3]`. Push.
    - _Requirements: 26.7_

- [x] 4. Stage runner
  - [x] 4.1 Implement `runStageCheck`
    - Files: `src/bridge/stage-runner.ts`, `src/bridge/stage-runner.test.ts`.
    - Signatures: `export interface StageCheckEnv { gateStatus(gateId: string): "passed"|"failed"|"skipped"|"none"; unpoweredGateIds: readonly string[]; askPerson(prompt: PersonPrompt): Promise<PersonAnswer>; manifest: FirmwareManifest; cancelled(): boolean }`; `export type StepStatus = "passed"|"failed"|"skipped"|"blocked"|"cancelled"|"link_lost"`; `export interface StageCheckResult { steps: StepResult[]; done: boolean; ended: "complete"|"failed"|"cancelled"|"link_lost"|"blocked" }`; `export function runStageCheck(api: CommandApi, steps: readonly StageCheckStep[], env: StageCheckEnv): Promise<StageCheckResult>`.
    - Before any call, every id in `env.unpoweredGateIds` must be `passed`; otherwise return `blocked` with zero calls, `hello` included.
    - `hello`: compare `proto` major and `fw_version` with `env.manifest`; mismatch is `blocked` with a reinstall cause, and only `hello`, `ping`, `cancel` may follow.
    - `config`: `config_set` with `autostart:false`, then `comparePinSync`; any difference sends `config_clear`, stays in test mode, returns `blocked` naming the first differing pin.
    - Each command step is judged by `judgeStep`; failures get `causesOf`. `needs_user` passes only with both the card criteria and the person's yes. A powered gate with no reading is `skipped`, and a skipped gate with `protectsAgainst` blocks the stage.
    - After a failed, cancelled or lost step, send `release_all` when the link is up. Cancel with a command running sends `cancel` then `release_all` and returns `cancelled`; a dropped link returns `link_lost`. A `boot` with `reset_reason:"brownout"` in a `servo-sweep-observe` step is a failed step with the card's hint (use `servoBrownout`), not `link_lost`.
    - On full success `done: true`. The runner never writes a hand check, card or profile.
    - Unit tests: precondition blocked with zero calls; `proto` mismatch; echo differs by one pin; brownout; skipped protected gate; `needs_user` both ways; cancel inside a command; link drop; timeouts follow maximum + 1 000 ms.
    - _Requirements: 9.1-9.14, 11.1, 11.3, 11.7, 15.4_
  - [x] 4.2 Write property test F1
    - File: `tests/property/f1-gate-before-power.property.test.ts`.
    - **Property 2 (F1): Gate before power.** Oracle: a recording `CommandApi` and an independent walk of `stage.steps` and `guide.gates[].phase`; zero calls unless every unpowered gate is `passed`; any `failed`, `skipped` or `none` gives zero calls.
    - **Validates: Requirements 9.2, 19.1, 19.2, 19.3, 19.4**
  - [x] 4.3 Write property test F2
    - File: `tests/property/f2-safe-state.property.test.ts`.
    - **Property 3 (F2): Safe state.** Oracle: `SimFirmware.unsafePins` after each step, never the step result; random cancel point; expected `cancel` then `release_all` then `cancelled` or `link_lost`.
    - **Validates: Requirements 9.9, 9.12, 9.13, 9.14, 10.6, 20.1, 20.2, 20.3, 20.4**
  - [x] 4.4 Write property test F5
    - File: `tests/property/f5-honest-failure.property.test.ts`.
    - **Property 6 (F5): Honest failure.** Oracle: the guide's gates and their `fault_signature`; every failing step has at least one cause; a unique marker in `err.msg` never appears in any returned sentence; covers the `err.code` values a self-test can raise.
    - **Validates: Requirements 11.1, 11.3, 11.4, 23.1, 23.2, 23.3, 23.4**
  - [x] 4.5 Log and commit group 4
    - Append the group 4 entry to `docs/kiro-log.md`.
    - Commit: `feat(bridge): run a stage check on any command api [spec firmware-and-bridge task 4]`. Push.
    - _Requirements: 26.7_

- [x] 5. Run mode and "It's alive!"
  - [x] 5.1 Extend `deployAndRun` and verify `verifyStoredConfig`
    - Files: `src/bridge/pin-sync.ts` (exists: verify and document `comparePinSync`, `verifyStoredConfig`, then extend `deployAndRun`), `src/bridge/pin-sync.test.ts`.
    - Signature: `export interface GateLedger { allPassed(): boolean }; export function deployAndRun(api: CommandApi, config: RunConfig, expected: ExpectedBuild, ledger: GateLedger): Promise<DeployOutcome>`.
    - Order: refuse with no call if `!ledger.allPassed()`; `config_set` with `autostart:true`; `comparePinSync` on the reply; `config_get` and `comparePinSync` again; only then `mode_set run`. Any difference sends `config_clear`, stays in test mode, returns `blocked`.
    - `verifyStoredConfig` runs first on every reconnect to a board that reports a stored config; a difference sends `config_clear` and blocks (Req 12.5, 12.6). Update existing callers; `tests/contract` CT-16 and CT-17 pass unchanged.
    - _Requirements: 12.1, 12.2, 12.5, 12.6, 24.1_
  - [x] 5.2 Implement `reduceRunEvents`
    - Files: `src/bridge/run-view.ts`, `src/bridge/run-view.test.ts`.
    - Signature: `export function reduceRunEvents(state: RunViewState, ev: BoardEvent, sync: boolean): RunViewState`. Pure. `alive` becomes true only on the first `reading` while `sync` holds; an `E_DEVICE_SILENT` or `E_DEVICE_ID` fault clears it for that part and carries one card-based sentence. A value for a driver in `RUN_MODE_NOTE` reads `null` in the simulator and is shown as "not simulated", never a number.
    - _Requirements: 12.3, 12.4, 12.7, 12.8_
  - [x] 5.3 Write property test F6
    - File: `tests/property/f6-run-only-when-green.property.test.ts`.
    - **Property 7 (F6): Run only when green.** Oracle: a recording `CommandApi`; `mode_set run` is sent if and only if all gates passed and the echo and hash diff against the build is empty on both replies, computed apart from `deployAndRun`; a differing board always gets `config_clear` and no run.
    - **Validates: Requirements 12.1, 12.2, 12.6, 24.1, 24.2, 24.3, 24.4**
  - [x] 5.4 Write property test for the run view
    - File: `tests/property/bridge-run-view.property.test.ts`.
    - **Property 9: Alive only after the first reading with pins in sync.** Oracle: a left fold written in the test over the event list.
    - **Validates: Requirements 12.3, 12.4, 12.7, 12.8**
  - [x] 5.5 Log and commit group 5
    - Append the group 5 entry to `docs/kiro-log.md`.
    - Commit: `feat(bridge): deploy and run only when green, live run view [spec firmware-and-bridge task 5]`. Push.
    - _Requirements: 26.7_

- [x] 6. Arduino sketch export and pin constants parser
  - [x] 6.1 Implement `parsePinConstants`
    - Files: `src/connect/pin-constants.ts`, `src/connect/pin-constants.test.ts`; export from the `src/connect` public entry (create it if absent).
    - Signature: `export function parsePinConstants(text: string): { ok: true; pins: { ref: string; pin: string; gpio: number; label: string | null }[] } | { ok: false; issues: { line: number; text: string }[] }`.
    - A regex over `#define PIN_<REF>_<PIN> <int>` lines with an optional label comment. A non-matching `PIN_` line is an issue, never a guess. Imports nothing from `src/bridge`; spec 8's `pin_sync_check` uses this same function.
    - _Requirements: 14.1-14.4, 14.6_
  - [x] 6.2 Implement `sketchFor`
    - Files: `src/bridge/sketch.ts`, `src/bridge/sketch.test.ts`.
    - Signature: `export function sketchFor(plan: IGORPlan, guide: BuildGuide, library: PartLibrary, profile: IGORBoardProfile): { ok: true; files: Record<string, string> } | { ok: false; problems: BridgeProblem[] }`.
    - `igor_pins.h`: `#define PIN_<REF>_<PIN> <gpio>` per `pinMapOf` entry with the printed label in a comment, the `plan_hash`, and a list of every unverified card. `<plan id>.ino`: from each card's `code.library` and `code.snippet` (`{{pin.<ID>}}`, `{{ref}}`), with `behavior.rules` translated to code. `code: null` returns `SKETCH_NO_CODE` naming the card and no files. Imports nothing from `src/connect`.
    - Unit tests: each example plan; unverified card listed; `code: null`; deep-equal repeat. No test compiles the sketch (Req 13.8).
    - _Requirements: 13.1-13.6, 13.8, 16.1, 16.5_
  - [x] 6.3 Write property test P14 (firmware half)
    - File: `tests/property/p14-pin-sync.property.test.ts`; generators in `tests/property/arbitraries/` (extend `arbPlan` if it exists).
    - **Property 1 (P14): three pin maps agree.** Compare entry by entry the `SimFirmware` `pins_echo` after `config_set(runConfigFor(...).config)`, the `parsePinConstants` output of `sketchFor(...)`, and an oracle written in the test that follows `placements[].holes[].net` across two-pin passives to the header and maps the label to a GPIO. Change one pin in the echo, then one `#define`, and require exactly that one difference and a non-empty `comparePinSync` result. At least 500 cases in CI as well as locally.
    - `bridge-pin-sync.property.test.ts` stays. A counterexample is kept, a bugfix spec opened, the property not weakened.
    - **Validates: Requirements 6.2, 6.5, 6.9, 13.2, 13.6, 14.5, 18.1, 18.2, 18.3, 18.4, 18.5, 18.7, 18.8**
  - [x] 6.4 Log and commit group 6
    - Append the group 6 entry to `docs/kiro-log.md`, with any P14 counterexample, seed and fix. Note that compiling the sketch is a hand check for Arun.
    - Commit: `feat(bridge): sketch export and pin constants parser [spec firmware-and-bridge task 6]`. Push.
    - _Requirements: 26.7_

- [ ] 7. Lab, Connect page and app wiring
  - [ ] 7.1 Implement `simWorldFor` in `src/lab`
    - Files: `src/lab/world.ts` (export from `src/lab/index.ts`), `src/lab/world.test.ts`, `tests/contract/sim-world-shape.test.ts`.
    - Signature: `export function simWorldFor(circuit: Circuit): BoardWorld` with a structural `BoardWorld` twin of `SimWorld` (ties, shorts, i2c, hx711, echo, `brownoutOnServo`, `silentDevices`, `adcNoiseMv`). It reads the device model in `src/lab/devices.ts`. The shape test asserts at compile time that `BoardWorld` and `SimWorld` are mutually assignable. No `src/lab` import from `src/bridge`; no steering edit (design Decision 1).
    - If spec 5 task 5.2 (`src/lab/devices.ts`) has not landed, do not invent a device model: report this task as blocked in the log, finish 7.2 to 7.5 with hand-built `SimWorld` values, and skip F4 clause b with a recorded reason.
    - _Requirements: 10.1, 10.2, 16.1, 16.3, 16.7_
  - [x] 7.2 Rewire `/connect` to `runConfigFor`
    - Files: `app/connect/connect-client.tsx`, `app/connect/page.tsx`, `tests/component/connect-client.test.tsx`.
    - The page builds its config from any chosen example plan through `planBuild` and `runConfigFor`, and shows `problems` as sentences. It no longer calls `blinkPins` or reads the hand-made fixture. Existing `blinkPins` and fixture tests pass unchanged. Web Serial detection and the route to the Virtual Lab stay (exists: verify and document).
    - _Requirements: 6.10, 6.11, 16.4_
  - [x] 7.3 Add the first-contact list and board hand checks
    - Files: `app/connect/first-contact.tsx` (new), `app/connect/connect-client.tsx`, `data/boards/esp32-devkit-v1-30pin.json`, `tests/component/first-contact.test.tsx`.
    - List the flash, the `boot` event after the port opens, the port filter from `usb_serial.usb_ids`, and safe state with the 10 s release, each beside the hand checks it bears on (`usb-chip-marking`, `auto-reset`, `vin-on-usb`, `rail-3v3`, `adc-attenuation-ranges`). Reported facts are labelled "the board reported". The page reads the profile and writes nothing.
    - Add new first-contact checks to the board profile as `origin: "ai-draft"`, `done: false`. Leave every existing `done` and `result` unchanged. `npm run validate:data` must pass; any schema failure blocks the task.
    - _Requirements: 15.1, 15.2, 15.3, 15.4, 15.5, 15.6, 15.7_
  - [ ] 7.4 Wire the self-test stage and run screen
    - Files: `app/lab/*` (self-test stage using `runStageCheck` against `SimFirmware` with `simWorldFor`), `app/build/[id]/*` (the same stage on the real link), `app/lab/lab-self-test.test.tsx`, `tests/component/self-test-stage.test.tsx`.
    - The drawing leads every self-test screen with the part under test highlighted; one sentence per result; wire-moving text starts "Unplug USB"; no way to bypass a failed gate. A cause with a `suspect` is marked on the drawing; if it cannot be, halt the flow and show an internal error. Every simulated result shows **Simulated**; a `null` driver shows "not simulated". "It's alive!" is shown only through `reduceRunEvents` and `deployAndRun`. Pages hold no electrical logic.
    - Component test on `plant-alarm`: the stage runs against the simulator, is labelled **Simulated**, and one changed pin in the echo stops it with exactly one blocker sentence.
    - _Requirements: 10.1, 10.4, 10.5, 11.2, 11.5, 11.6, 11.7, 11.8, 12.3, 12.4, 16.4, 26.9_
  - [ ] 7.5 Add the **Download sketch** link
    - Files: `app/build/[id]/*`, `app/pack/[id]/*`, `tests/component/download-sketch.test.tsx`.
    - The link calls `sketchFor` and offers `igor_pins.h` and `<plan id>.ino`. When `sketchFor` returns a problem, the link is disabled and shows the first problem as a sentence. Test: `plant-alarm` gives an `igor_pins.h` that matches the guide; the disabled state.
    - _Requirements: 13.7, 13.9, 26.10_
  - [x] 7.6 Write property test F4
    - File: `tests/property/f4-one-path.property.test.ts`.
    - **Property 5 (F4): One path.** Clause a: commands recorded on `SimFirmware` and on a scripted fake board are the same sequence of names and params apart from `hello` board values. Clause b (when 7.1 landed): each `card_self_test` verdict from `runStageCheck` on `SimFirmware` equals `simulateSelfTest(...).ok`, with a person's confirmation as yes and `unknown` matching `manual_only`.
    - **Validates: Requirements 10.2, 10.3, 22.1, 22.2, 22.3**
  - [x] 7.7 Write property test F7
    - File: `tests/property/f7-no-auto-tick.property.test.ts`.
    - **Property 8 (F7): No auto-tick.** Oracle: deep-frozen inputs with a clone taken before the call, and a source scan of `app/` and `src/bridge` for assignment to `done`, `result`, `verified_by` or `trust`.
    - **Validates: Requirements 15.4, 25.1, 25.2, 25.3**
  - [ ] 7.8 Confirm the judge path still passes
    - File: `tests/e2e/judge-path.spec.ts` (run; edit only if a selector changed because of 7.4, never weaken it).
    - _Requirements: 26.5_
  - [x] 7.9 Log and commit group 7
    - Append the group 7 entry to `docs/kiro-log.md`, listing hand checks for Arun (real board first contact, compiling the sketch) as open.
    - Commit: `feat(app): self-test stage, run screen, sketch link, first contact [spec firmware-and-bridge task 7]`. Push.
    - _Requirements: 25.4, 26.7_

- [ ] 8. Reproducible images, manifest rules and final gate
  - [x] 8.1 Add the reproducibility check
    - Files: `scripts/firmware-repro.ts` (clones the repo twice into temp dirs, runs `npm run firmware:build` in each, compares SHA-256 of every image), `scripts/firmware-build.ts` (exists: verify and document; remove any non-deterministic input such as paths or timestamps, or record it), `package.json` script `firmware:repro`.
    - Differing bytes are located and either removed or recorded in `docs/kiro-log.md` and the manifest notes.
    - _Requirements: 17.1, 17.2_
  - [x] 8.2 Add the manifest staleness rules
    - File: `tests/contract/firmware-manifest.test.ts` (exists: verify and document what it checks, then extend).
    - Fail when `source_commit` is older than the last commit touching `firmware/`, `scripts/gen-firmware-pins.ts` or the profile fields it reads, and when `fw_version` disagrees with `core.h` or `FW_VERSION`. Rebuild and commit `public/firmware/manifest.json` if the test finds it stale.
    - _Requirements: 17.3, 17.4, 17.5_
  - [x] 8.3 Run the clean-clone comparison
    - Run `npm run firmware:repro` and write the result (equal hashes, or the remaining difference and its cause) in `docs/kiro-log.md`.
    - _Requirements: 17.1, 17.2_
  - [ ] 8.4 Final checkpoint: all-or-nothing gate
    - Run `npm run validate:data`, `typecheck`, `lint`, `test`, `test:property`, `build`, and `npm run firmware:test`. Any one failing fails the gate. Confirm P14 and F1 to F7 each ran at least 500 cases, that every existing property is green, and that `/lab?build=plant-alarm` and `/connect` behave as in Req 26.9 and 26.10. Ask the user if questions arise.
    - _Requirements: 26.5, 26.8, 26.9, 26.10, 26.12_
  - [x] 8.5 Log and commit group 8
    - Append the group 8 entry and the spec-level entry to `docs/kiro-log.md`: Kiro features used, surprises, every counterexample with seed, the Arun-only hand checks still open.
    - Commit: `chore(firmware): reproducible images, manifest staleness, final gate [spec firmware-and-bridge task 8]`. Push.
    - _Requirements: 17, 26.7, 26.11_

- [ ] 9. Put it on my board, from the wiring sheets page (requirement 27)

  - [x] 9.1 Add `runPlanFor`, `putOnBoard`, `stopBoard` and the outcome sentences
    - Files: `src/bridge/run-plan.ts`, `src/bridge/board-session.ts`, `src/bridge/board-session.test.ts`; export from `src/bridge/index.ts`.
    - Property 12, 13 and 14 in `tests/property/put-on-board.property.test.ts`, against `SimFirmware`.
    - _Requirements: 27.6, 27.7, 27.8, 27.9, 27.13, 27.21, 27.22_
  - [x] 9.2 Add the sheets page strip: button, browser check, install detour, refusal sentences
    - Files: `app/sheets/board-strip.tsx`, `app/sheets/sheets-page.tsx` (mount only), `tests/component/put-on-board.test.tsx`.
    - _Requirements: 27.1, 27.2, 27.3, 27.4, 27.5, 27.10, 27.21_
  - [x] 9.3 Add the live panel and Stop
    - Files: `src/bridge/live-panel.ts`, `src/bridge/live-panel.test.ts`, the strip, Property 15.
    - _Requirements: 27.11, 27.12, 27.13, 27.14_
  - [x] 9.4 Connect page uses the plan after IGOR's accepted fixes
    - Files: `app/connect/plan-config.ts`, `tests/component/connect-client.test.tsx`.
    - _Requirements: 27.20_
  - [x] 9.5 Sheet text: the three ways in, the EN button line, the blue or white LED line
    - Files: `src/sheets/model.ts` and its tests.
    - _Requirements: 27.17, 27.18, 27.19_
  - [x] 9.6 Thresholds in the live panel (Property 16), or record why not
    - _Requirements: 27.15_
  - [ ] 9.7 Per-step tests, or record why not (left for a later session: it needs a gate-state store and person prompts; see docs/kiro-log.md, 2 Dec 2026)
    - _Requirements: 27.16_
  - [x] 9.8 Log the real-board watch list and commit
    - Append to `docs/kiro-log.md`. Commit: `... [spec firmware-and-bridge task 9] [kiro]`.
    - _Requirements: 27.22_

## Notes

- Test sub-tasks are not marked optional where the brief or `testing.md` requires them; the `*` marks are on the property suites that Arun may defer, but the done-when of brief 006 needs P14 and F1 to F7 green, so run them.
- Properties 9, 10 and 11 are additions proposed in design.md; Arun confirms them.
- Open items for Arun (design.md): `simWorldFor` location, the three signature changes, planner gaps 3 to 6, and the new properties.
- Only Arun ticks hand checks, marks cards verified, or writes real-board results.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1"] },
    { "id": 1, "tasks": ["1.2", "1.3"] },
    { "id": 2, "tasks": ["1.4"] },
    { "id": 3, "tasks": ["2.1", "2.2"] },
    { "id": 4, "tasks": ["2.3"] },
    { "id": 5, "tasks": ["2.4", "2.5"] },
    { "id": 6, "tasks": ["2.6"] },
    { "id": 7, "tasks": ["3.1", "3.2"] },
    { "id": 8, "tasks": ["3.3"] },
    { "id": 9, "tasks": ["3.4", "3.5"] },
    { "id": 10, "tasks": ["3.6"] },
    { "id": 11, "tasks": ["4.1"] },
    { "id": 12, "tasks": ["4.2", "4.3", "4.4"] },
    { "id": 13, "tasks": ["4.5"] },
    { "id": 14, "tasks": ["5.1", "5.2"] },
    { "id": 15, "tasks": ["5.3", "5.4"] },
    { "id": 16, "tasks": ["5.5"] },
    { "id": 17, "tasks": ["6.1", "6.2"] },
    { "id": 18, "tasks": ["6.3"] },
    { "id": 19, "tasks": ["6.4"] },
    { "id": 20, "tasks": ["7.1", "7.2"] },
    { "id": 21, "tasks": ["7.3", "7.4", "7.5"] },
    { "id": 22, "tasks": ["7.6", "7.7", "7.8"] },
    { "id": 23, "tasks": ["7.9"] },
    { "id": 24, "tasks": ["8.1", "8.2"] },
    { "id": 25, "tasks": ["8.3"] },
    { "id": 26, "tasks": ["8.4"] },
    { "id": 27, "tasks": ["8.5"] },
    { "id": 28, "tasks": ["9.1"] },
    { "id": 29, "tasks": ["9.2", "9.4", "9.5"] },
    { "id": 30, "tasks": ["9.3"] },
    { "id": 31, "tasks": ["9.6", "9.7"] },
    { "id": 32, "tasks": ["9.8"] }
  ]
}
```
