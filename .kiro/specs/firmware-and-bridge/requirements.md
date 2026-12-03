# Requirements Document

## Introduction

The board measures and the host judges. Nothing is ticked for the person. After **Plug in**, IGOR tells the board the pins, checks that the board echoes them back, runs each part's self-test, and maps any failure to the likely cause on the drawing. When every stage passes, the board runs the project and IGOR says **"It's alive!"** on real hardware. The same flow runs against the simulator in the Virtual Lab.

This is spec 6 (`firmware-and-bridge`, brief `docs/briefs/006-spec-6-firmware-and-bridge.md`). It is **brownfield**. The firmware (`firmware/`), the bridge (`src/bridge/`), the Connect page (`app/connect/*`) and their tests were built by Claude agents before this spec. Requirements for what exists are marked **Already met: verify and document** and name the test that proves them. Requirements for what is missing are marked **New**. This spec writes no code. Claude agents implement from `tasks.md` after Arun approves it.

Scope: `firmware/`, `src/bridge/`, the protocol contract `docs/contracts/firmware-serial-protocol.md`, `app/connect`, and the parts of `app/build`, `app/lab` and `app/pack` that show the self-test stage, the run screen and the **Download sketch** link.

### Existing state (brownfield facts)

- **Firmware.** PlatformIO project with `env:esp32dev` and `env:native` (espressif32 8.0.0, ArduinoJson 7.4.2). The portable core `firmware/lib/igor_core/` has framing, dispatch, pin policy, safe state, holds and the silence release, both modes, 26 commands, `config_set` with `pins_echo`, A/B NVS records with CRC, and the run-mode engine. Native tests run with `npm run firmware:test`. `scripts/gen-firmware-pins.ts` writes `pins_generated.h` from the board profile.
- **Bridge.** `protocol.ts`, `codec.ts`, `client.ts` (`BridgeClient`, `commandApi`, `servoBrownout`), `web-serial-transport.ts`, `sim-firmware.ts` (`SimFirmware`, a port of the firmware; `RUN_MODE_NOTE` names the drivers that read `null`), `sim-world.ts`, `sim-config.ts`, `pin-sync.ts` (`comparePinSync`, `deployAndRun`, `verifyStoredConfig`), `card-runtime.ts` (`i2cGenericOpts`), `plan-pins.ts` (`blinkPins`, Blink and button only), `flash.ts` (`installIgor`, esptool-js 0.7.1), `firmware-manifest.ts`.
- **Connect page.** `app/connect/*` has the live link, the simulator and **Install IGOR on my board**. It builds its config through `blinkPins` from a hand-made fixture.
- **Images.** `npm run firmware:build` (`scripts/firmware-build.ts`) writes `public/firmware/esp32-devkit-v1-30pin/*.bin` and `public/firmware/manifest.json` with `source_commit` and a SHA-256 per image.
- **Tests.** `tests/contract/firmware-{protocol,commands,clarifications,sim-agreement,transcript,manifest,pins-sync}.test.ts`, `tests/property/bridge-*.property.test.ts`, `tests/component/{connect-client,install-panel}.test.tsx`. `firmware-protocol.test.ts` names its cases CT-01 to CT-22; `firmware-clarifications.test.ts` names C-01 to C-06, C-10 to C-14.

### Planner and lab gaps (listed, not invented)

- **Planner gap 1.** `src/planner/index.ts` does not yet export `planBuild`. It lands with planner task 6. This spec takes every guide type from `src/planner` (`BuildGuide`, `GuideStage`, `GuideStep`, `GuideGate`, `GuideSelfTest`, `FaultEntry`, `Suspect`) and does not define a second shape.
- **Planner gap 2.** The guide's `SelfTest` has `params` and `pass` typed as open objects. The set of keys each `self_test.method` reads from them is held by the cards, not by a type. Design records the keys per method.
- **Planner gap 3.** A `GuideGate` has `red_node`, `black_node` and `requires_reading`, but no field that says whether a board GPIO can see the gated net. The rule in requirement 9.5 derives this from the guide's pin map. If that proves not derivable, it is a planner gap to report and not a shape to invent.
- **Lab gap.** `src/lab` has no `simulateSelfTest` or `simulateRun` yet (spec 5, `virtual-lab`, requirement 8, is not implemented). Requirement 10 records how this spec relates to them.
- **Dependency gap.** `structure.md` has no `bridge -> lab` edge. `simWorldFor` needs the lab circuit. Requirement 16.3 puts `simWorldFor` in `src/lab` or records the import in `design.md` for Arun. Steering is not edited.

### Assumptions (stricter option taken, no questions asked)

- A value that cannot be justified is a blocker or `unknown`. It never gets a default and it never passes.
- A config over the limits of contract section 10 or C-12 is a blocker that points to the sketch export. The host never cuts a config down.
- The host builds user text from `err.code`, the card's `if_fail` and the gate's `fault_signature`. It never builds text from `err.msg`.
- Where a gate can be read by a board GPIO, the board's reading is used. Otherwise the person types the meter reading. In neither case does a gate pass without a reading.
- Real-board results are logged in `docs/kiro-log.md` by Arun. CI never needs a real board.
- Property tests use `fcParams()` and run at least 500 cases locally. P14 runs at least 500 cases in CI.
- The `/connect` fixture and `blinkPins` stay, with their tests. `/connect` stops using them.

## Glossary

- **Bridge**: The module `src/bridge`: protocol types, codec, client, transports, simulator, pin-sync, flashing, and the functions this spec adds.
- **Board**: An ESP32 DevKit V1 running IGOR firmware, or the Simulator standing in for it.
- **Firmware**: The C++ project in `firmware/`, one precompiled binary configured over USB.
- **Contract**: `docs/contracts/firmware-serial-protocol.md` including section 16 (C-01 to C-16).
- **Command_API**: The typed `CommandApi` returned by `commandApi(client)`, one function per contract command.
- **Simulator**: `SimFirmware` with a `SimWorld`. A port of the firmware that answers the same requests.
- **Plan**: An IGOR Plan document (`igor-plan.schema.json`).
- **Build_Guide**: The planner's `BuildGuide` for a Plan: stages, steps, gates, wires and a pin map.
- **Stage**: One `GuideStage` of the Build_Guide (power, module or sub).
- **Gate**: A `GuideGate`: a meter check or self-test with `phase`, `expect`, `if_fail` and `fault_signature`.
- **Unpowered_Gate**: A Gate whose `phase` is `part-alone` or `unpowered`.
- **Powered_Gate**: A Gate whose `phase` is `powered`.
- **Self_Test_Gate**: A Gate whose `phase` is `self-test` and whose `self_test` is not null.
- **Pin_Map**: The guide's assignment of each plan part pin to a board header label and a GPIO number.
- **Run_Config**: The `RunConfig` object of contract section 10 sent with `config_set`.
- **Expected_Build**: The `ExpectedBuild` the host compares against the board: the pin entries `{ref, role, gpio}` and the `plan_hash`.
- **Plan_Hash**: The SHA-256 of `serializeDocument(plan)`, written `sha256:<64 hex digits>`.
- **Pin_Sync**: The comparison of `pins_echo` and `plan_hash` with the Expected_Build (property P14).
- **Stage_Check**: The ordered list of Check_Steps for one Stage, returned by `stageCheckSteps`.
- **Check_Step**: One item of a Stage_Check: `hello`, `config`, `short_scan`, `line_probe`, `card_self_test` or `powered_gate`.
- **Stage_Check_Runner**: `runStageCheck(api, steps)`, which runs a Stage_Check on any Command_API.
- **Safe_State**: Every user pin is a high-impedance input with no pull (contract section 6).
- **Run_Mode_Screen**: The finished drawing shown live while the Board is in run mode.
- **Sketch_Export**: The two files returned by `sketchFor`: `igor_pins.h` and `<plan id>.ino`.
- **Pin_Constants**: The `PIN_<REF>_<PIN>` constants in `igor_pins.h`.
- **Pin_Constants_Parser**: The regex parser in `src/connect` that reads Pin_Constants back. It is written apart from the generator.
- **Firmware_Manifest**: `public/firmware/manifest.json`.
- **First_Contact_List**: The list on `/connect` of what to check the first time a real Board is connected.
- **Hand_Check**: A `hand_checks` entry in a card or board profile. Only a person writes its `done`, `result` and trust fields.
- **Simulated_Label**: The visible word "Simulated" on every result that came from the Simulator.
- **fcParams**: The shared fast-check parameter helper used by every property test.

## Requirements

### Requirement 1: The contract as met: transport, handshake and link behaviour

**User Story:** As a maintainer, I want the contract's framing, handshake and timeout rules recorded against the tests that prove them, so that a later change to either side shows up as a failing test.

*Already met: verify and document.* Test file: `tests/contract/firmware-protocol.test.ts` unless another is named.

#### Acceptance Criteria

1. WHEN non-JSON lines arrive before or after `boot`, THE Bridge SHALL ignore them and keep the session (CT-01; B-14). *Already met. Proof: CT-01; `src/bridge/line-splitter.test.ts`.*
2. THE Bridge SHALL match each request to exactly one response carrying the same `id` (CT-02). *Already met. Proof: CT-02; `tests/property/bridge-client-matching.property.test.ts`.*
3. WHEN a request or response carries an unknown field, THE Bridge and THE Firmware SHALL ignore that field (CT-03). *Already met. Proof: CT-03.*
4. WHEN a command exceeds its contract maximum plus 1 000 ms, THE Bridge SHALL send `cancel` and SHALL report a lost link if `cancel` gets no answer within 1 000 ms (CT-06; B-17). *Already met. Proof: CT-06.*
5. IF the `proto` major of a `boot` or `hello` differs from the host's, THEN THE Bridge SHALL send no command other than `hello`, `ping` and `cancel` and SHALL offer to reinstall IGOR (CT-18; B-18). *Already met. Proof: CT-18.*
6. WHEN a `boot` event with `reset_reason` `brownout` arrives during `servo_sweep`, THE Bridge SHALL resolve the request as a reset reply with the brownout reason and keep the session (CT-19; B-16). *Already met. Proof: CT-19.*
7. WHEN the port is opened, THE Bridge SHALL set `dataTerminalReady` and `requestToSend` to false, filter ports by `usb_serial.usb_ids` of the board profile, and wait up to 3 000 ms for `boot` before sending `hello`. *Already met. Proof: `src/bridge/web-serial-transport.test.ts`; `tests/component/connect-client.test.tsx`.*
8. IF the Bridge receives a line over 4 096 bytes from the board, THEN THE Bridge SHALL refuse the line, and IF the Bridge is asked to send a line over 12 000 bytes, THEN THE Bridge SHALL refuse to send it (C-02; B-15). *Already met. Proof: `src/bridge/codec.test.ts`; `tests/property/bridge-codec.property.test.ts`; C-02 in `firmware-clarifications.test.ts`.*

### Requirement 2: The contract as met: pin policy, safe state and concurrency

**User Story:** As a builder, I want the board to protect itself whatever the host sends, so that a software mistake never damages a part.

*Already met: verify and document.* Test file: `tests/contract/firmware-protocol.test.ts` for the host and the Simulator; `firmware/test/test_native/` for the Firmware.

#### Acceptance Criteria

1. WHILE a command runs, THE Firmware SHALL accept only `ping` and `cancel` and SHALL answer every other request with `E_BUSY` (CT-04). *Already met. Proof: CT-04; native `test_native`.*
2. THE Firmware SHALL answer every command within its contract maximum duration (CT-05). *Already met. Proof: CT-05 (one case per command name).*
3. WHEN a command names a forbidden GPIO, THE Firmware SHALL answer `E_PIN_FORBIDDEN` and change no pin (CT-07; B-01, B-04). *Already met. Proof: CT-07; `tests/property/bridge-sim-pin-policy.property.test.ts`.*
4. WHEN a command asks for an output or an internal pull on GPIO 34, 35, 36 or 39, THE Firmware SHALL refuse it with `E_PIN_INPUT_ONLY` or `E_NO_INTERNAL_PULL` (CT-08, CT-13). *Already met. Proof: CT-08, CT-13.*
5. WHEN a command names a strapping GPIO without `allow_strapping`, THE Firmware SHALL answer `E_PIN_STRAPPING`, and in `config_set` THE Firmware SHALL refuse a strapping GPIO with no override (CT-09). *Already met. Proof: CT-09.*
6. WHEN any command ends by success, error or cancel, THE Firmware SHALL leave every user pin in Safe_State (CT-10; C-05). *Already met. Proof: CT-10; `tests/contract/firmware-clarifications.test.ts` C-05.*
7. WHEN the host sends no line for 10 000 ms while a pin is held in test mode, THE Firmware SHALL release every pin and send `{"evt":"released","reason":"host_silent"}` (CT-11; C-10). *Already met. Proof: CT-11; C-10; `firmware-sim-agreement.test.ts`.*
8. WHEN `release_all` is received in run mode, THE Firmware SHALL release every pin, answer `{released, mode:"test"}` and leave the stored config unchanged (C-04). *Already met. Proof: C-04 in `firmware-clarifications.test.ts`.*
9. WHEN a request carries the `id` of the running request, THE Firmware SHALL answer `E_BAD_PARAM` with `id: null` and detail `{param:"id", reason:"in_flight"}` (C-11). *Already met. Proof: C-11.*
10. THE Firmware SHALL copy the forbidden, input-only and strapping lists from `pins_generated.h`, generated from `data/boards/esp32-devkit-v1-30pin.json`, and THE contract test SHALL fail when the generated header is stale. *Already met. Proof: `tests/contract/firmware-pins-sync.test.ts`.*

### Requirement 3: The contract as met: command results

**User Story:** As a builder, I want every measurement to be a result the host can judge, so that a missing device shows as a failed check and not as a broken link.

*Already met: verify and document.*

#### Acceptance Criteria

1. WHEN `count_pulses` runs, THE Firmware SHALL count exactly for trains from 1 Hz to 10 kHz, reject glitches shorter than `glitch_us`, and report `stuck` for constant levels (CT-12; C-09). *Already met. Proof: CT-12.*
2. WHEN the HX711 is not ready, THE Firmware SHALL answer `ok:true` with `ready:false`, and THE Firmware SHALL hold SCK high for no more than 50 µs while clocking (CT-14). *Already met. Proof: CT-14 for `ready:false`; the 50 µs bound is a native firmware test, because the Simulator cannot express it.*
3. WHEN `adc_read` runs at an attenuation, THE Firmware and THE Simulator SHALL set `clipped` from `gpio_electrical.adc.attenuations` of the board profile and hold no range in code (C-03). *Already met. Proof: C-03 in `firmware-clarifications.test.ts`.*
4. WHEN `short_scan` runs, THE Firmware SHALL drive one pin at a time and SHALL read input-only pins without a pull and without driving them (C-09). *Already met. Proof: `firmware-commands.test.ts`. If no test id names C-09, the task adds one.*
5. WHEN `i2c_scan` or `i2c_id` finds a bus with no pull-ups, THE Firmware SHALL report `no_pullups` and still probe with the internal pull-ups (C-07). *Already met. Proof: `firmware-commands.test.ts`. If no test id names C-07, the task adds one.*
6. THE card library SHALL name, in every `self_test.command`, a command listed in the `caps` of the Firmware's `hello` (CT-22). *Already met. Proof: CT-22.*
7. THE Simulator SHALL give the same answers as the Firmware for the Firmware's scripted session. *Already met. Proof: `tests/contract/firmware-sim-agreement.test.ts`; `firmware-transcript.test.ts`.*

### Requirement 4: The contract as met: config, storage and run mode

**User Story:** As a builder, I want a bad or half-written config never to run, so that the board never drives pins the plan did not approve.

*Already met: verify and document.*

#### Acceptance Criteria

1. WHEN `config_set` receives an invalid field, THE Firmware SHALL store nothing and keep the previous config (CT-15; C-12, C-13, C-14). *Already met. Proof: CT-15; C-12; "C-13 and C-14" in `firmware-clarifications.test.ts`.*
2. WHEN `config_set` stores a config, THE Firmware SHALL answer `pins_echo` equal to the pins that were sent, in order (CT-16). *Already met. Proof: CT-16; `tests/property/bridge-pin-sync.property.test.ts`.*
3. WHEN power is lost during `config_set`, THE Firmware SHALL never load a half-written config (CT-20). *Already met. Proof: CT-20 (modelled as a reset at each stage); native A/B-slot tests.*
4. WHEN a config is larger than 6 000 stored bytes, THE Firmware SHALL answer `E_CONFIG_INVALID` with reason `too_large` and store nothing (C-12). *Already met. Proof: C-12.*
5. WHEN `config_get` runs, THE Firmware SHALL answer a summary `{plan_hash, rev, title, sample_ms, bytes}` and `pins_echo`, never the stored body (C-02). *Already met. Proof: C-02.*
6. WHEN run mode starts, THE Firmware SHALL drive every output device inactive before the first sample and on `E_DEVICE_SILENT` or `E_DEVICE_ID` (CT-21; C-01, C-08). *Already met. Proof: CT-21.*
7. WHEN a reading needs a calibration and none is stored, THE Firmware SHALL report `null` for it (C-06). *Already met. Proof: C-06.*
8. WHERE a device uses the `i2c-generic` driver, THE Firmware SHALL write only the `init` bytes of its config, only to its own address, and SHALL check `opts.id` when present (C-01). *Already met. Proof: C-01 in `firmware-clarifications.test.ts`; native `q1_*` tests.*
9. WHEN a rule's condition reads a `null` reading, THE Firmware SHALL send a `rule` event with `state:false` and `unknown:true` and set every output of that rule inactive (C-08). *Already met. Proof: native firmware tests. If no test id names C-08 in `tests/contract`, the task adds one for the Simulator.*
10. THE Bridge SHALL hold the known limits of C-15 (about seven significant digits in decimals, `ping` up to about 300 ms late in run mode) as documented, not as defects. *Already met: documented in the Contract. Task: confirm the host timeout of maximum plus 1 000 ms covers the 300 ms.*
11. WHEN a rule has several conditions and any one of them reads `null`, THE Firmware and THE Simulator SHALL set every output controlled by that rule inactive (C-08). *Analysis answer 4.9; the task adds a test with one `null` among several conditions.*

### Requirement 5: A protocol change is made in the contract first

**User Story:** As a maintainer, I want any gap found in the contract to be fixed in the contract first, so that firmware, bridge and tests never drift apart.

#### Acceptance Criteria

1. IF a task finds that the Contract is missing a rule that the Firmware or the Bridge needs, THEN THE task SHALL change the Contract, then the Firmware, the Bridge and the contract tests, in one commit.
2. WHEN the Contract changes by adding a command or field, THE task SHALL raise `proto_minor`, add the command to `caps` and add contract tests on both sides.
3. WHEN the Contract changes the meaning of a command or field, or removes one, THE task SHALL raise `proto`.
4. THE task SHALL record every Contract change in `docs/contracts/firmware-protocol-questions.md` and in `docs/kiro-log.md`.
5. IF verification of requirements 1 to 4 finds a Contract rule with no test, THEN THE task SHALL add that test and SHALL NOT edit the Contract text to match missing behaviour.

### Requirement 6: Run config from the plan (New)

**User Story:** As a builder, I want the board's config built from my own plan and its build guide, so that the board drives the pins the drawing shows.

#### Acceptance Criteria

1. THE Bridge SHALL export `runConfigFor(plan, guide, library, profile)` as a pure function that returns `{ ok: true, config: RunConfig, expected: ExpectedBuild }` or `{ ok: false, problems }`.
2. THE function `runConfigFor` SHALL take each device's `driver`, `readings` and `opts` from the card's `runtime` (C-01, C-14) and SHALL take each device's pins from the Build_Guide's Pin_Map.
3. WHEN a device is `i2c-generic`, THE function `runConfigFor` SHALL build `opts` through `i2cGenericOpts` with the address the build uses.
4. WHEN the Plan has `behavior.rules` and `behavior.display`, THE function `runConfigFor` SHALL copy them into `rules` and `display` in the shape the Contract section 10 and C-13 define.
5. THE function `runConfigFor` SHALL return an `expected.pins` list equal, entry by entry by `ref` and `role`, to the `pins` of the returned config.
6. IF the config would exceed 12 devices, 8 rules, 2 displays, the 12 000-byte line limit or the 6 000-byte stored limit of C-12, THEN THE function `runConfigFor` SHALL return a problem that points to the Sketch_Export and SHALL return no config.
7. IF a card needs an `opts` value that it does not carry (`min_us` and `max_us` for `pwm-servo`; `us_per_unit` for a `pulse-echo` reading not ending in `_us`), THEN THE function `runConfigFor` SHALL return a problem that names the card and the missing field.
8. IF a device's pin is a strapping GPIO, a forbidden GPIO or an input-only GPIO used as an output, THEN THE function `runConfigFor` SHALL return a blocker, because the Firmware refuses the same config.
9. THE function `runConfigFor` SHALL contain no part id, SHALL read no clock, no randomness and no network, and SHALL return deep-equal output for equal input.
10. WHEN `/connect` builds a config, THE Connect page SHALL call `runConfigFor` for the chosen example Plan and SHALL NOT call `blinkPins` or read the hand-made fixture.
11. THE existing tests of `blinkPins` and of the fixture SHALL pass unchanged.
12. IF the config violates more than one limit of criterion 6, THEN THE function `runConfigFor` SHALL report every violated limit in the `problems` list in one result and SHALL NOT stop at the first.

### Requirement 7: Plan hash (New)

**User Story:** As a builder, I want the board and the host to agree on which plan the board holds, so that a board never runs a stale plan.

#### Acceptance Criteria

1. THE Bridge SHALL export a pure function `planHashOf(plan)` that returns `sha256:` followed by 64 lower-case hex digits of the SHA-256 of `serializeDocument(plan, "plan")`.
2. THE function `planHashOf` SHALL use a SHA-256 written in `src/bridge` and SHALL NOT call `crypto.subtle` or any Node-only API.
3. THE function `planHashOf` SHALL return the published SHA-256 value for each of the standard test vectors (empty input, `abc`, and the 448-bit and million-`a` vectors of FIPS 180-4).
4. FOR ALL valid Plans, THE function `planHashOf` SHALL return the same value for the Plan after a save, load and save round trip (P10).
5. IF `serializeDocument` fails for a Plan, THEN THE function `planHashOf` SHALL return a problem and SHALL NOT return a hash.

### Requirement 8: Stage check steps (New)

**User Story:** As a builder, I want the board's checks for a stage listed in a fixed order, so that the lab and the real board run the same checks.

#### Acceptance Criteria

1. THE Bridge SHALL export `stageCheckSteps(guide, stageIndex, library)` as a pure function that returns an ordered Stage_Check.
2. THE Stage_Check SHALL contain, in this order: `hello`; `config` (`config_set` with `autostart:false`, then Pin_Sync); `short_scan` on the Stage's signal pins; `line_probe` on each pin of the Stage where the guide plans an external pull-up; one `card_self_test` per Self_Test_Gate of the Stage; one `powered_gate` per Powered_Gate of the Stage.
3. WHEN the Stage has fewer than two signal pins, THE function `stageCheckSteps` SHALL omit the `short_scan` step, because the contract needs 2 to 16 pins.
4. WHEN the Stage has more than 16 signal pins, THE function `stageCheckSteps` SHALL split the `short_scan` step into steps of at most 16 pins.
5. THE function `stageCheckSteps` SHALL fill each `card_self_test` from contract section 11: the card's `self_test.command`, the pins from the guide, and `params` copied from the card.
6. THE function `stageCheckSteps` SHALL name no part id and SHALL hold no pass or fail number.
7. IF a Self_Test_Gate names a `command` that the Contract does not list, THEN THE function `stageCheckSteps` SHALL return a problem that names the card.
8. FOR ALL Build_Guides and stage indexes, THE function `stageCheckSteps` SHALL return deep-equal output, including order, for equal input.
9. WHEN a card has `self_test: null`, THE function `stageCheckSteps` SHALL add no `card_self_test` for that part and SHALL add a `manual_only` marker so that the part's own Gates still decide the Stage.

### Requirement 9: Run a stage check (New)

**User Story:** As a builder, I want IGOR to run the board checks for me after I plug in, so that I find out which wire is wrong before I trust the circuit.

#### Acceptance Criteria

1. THE Bridge SHALL export `runStageCheck(api, steps)` that runs a Stage_Check on any Command_API and returns one result per step, in order.
2. THE Stage_Check_Runner SHALL start only when every Unpowered_Gate of the Stage has the status `passed` in the build state.
3. WHEN the `hello` step runs, THE Stage_Check_Runner SHALL check the `proto` major and the `fw_version` against the Firmware_Manifest, and SHALL stop with a blocker on a mismatch.
4. WHEN the `config` step runs, THE Stage_Check_Runner SHALL call `config_set` with `autostart:false`, SHALL compare `pins_echo` and `plan_hash` with `comparePinSync`, and IF the comparison finds any difference, THEN THE Stage_Check_Runner SHALL send `config_clear`, stay in test mode and return a blocker that names the first differing pin.
5. WHEN a Powered_Gate's net is seen by a board GPIO in the Pin_Map, THE Stage_Check_Runner SHALL read it from the Board, and WHERE no GPIO sees the net, THE Stage_Check_Runner SHALL ask the person for the meter reading.
6. THE Stage_Check_Runner SHALL decide each pass or fail from the card's `self_test.pass` or from the Gate's `expect`, and SHALL decide no pass or fail from a number held in `src/bridge`.
7. WHEN a Self_Test_Gate has `needs_user: true`, THE Stage_Check_Runner SHALL pass it only after both the card's pass criteria and the person's answer are in.
8. IF a Powered_Gate has no reading, THEN THE Stage_Check_Runner SHALL record it as `skipped`, and a `skipped` Gate with `protects_against` SHALL block the Stage.
9. WHEN the person cancels or the link drops, THE Stage_Check_Runner SHALL send `cancel` where a command runs, send `release_all`, and return a result of `cancelled` or `link_lost`.
10. IF a `boot` event with `reset_reason` `brownout` arrives during a `servo-sweep-observe` step, THEN THE Stage_Check_Runner SHALL return a failed step with the card's brownout hint and SHALL NOT report a lost link.
11. WHEN every step of a Stage_Check passes, THE Stage_Check_Runner SHALL mark the Stage as done in its result and SHALL tick no Hand_Check.
12. IF a Stage_Check ends with a `cancelled` or `link_lost` result and no `cancel` was sent for a command that was running, THEN THE test SHALL infer that the cancel or link-drop trigger occurred and SHALL report the missing `cancel` as a concrete failure.
13. IF a Stage_Check ends with a `cancelled` or `link_lost` result and no `release_all` was sent, THEN THE test SHALL infer that the trigger occurred and SHALL report the missing `release_all` as a concrete failure.
14. IF a cancel or link-drop trigger occurred and the Stage_Check_Runner returned neither `cancelled` nor `link_lost`, THEN THE test SHALL report the missing result as a concrete failure.

### Requirement 10: One source of truth for lab and real self-tests (New)

**User Story:** As a maintainer, I want the lab and the real link to run the same checks, so that the lab never teaches a person something the board would not do.

#### Acceptance Criteria

1. WHEN the Virtual Lab runs a Stage's board checks, THE Virtual_Lab SHALL call `runStageCheck` against the Simulator with a world from `simWorldFor(circuit)`.
2. THE `design.md` SHALL state how `simulateSelfTest` of spec 5 relates to `runStageCheck`: `simulateSelfTest` SHALL be the world-building and card-driven source of the simulated result, and `runStageCheck` SHALL be the only code path that issues commands and judges them.
3. IF `simulateSelfTest` and `runStageCheck` give different pass or fail answers for the same guide, stage and circuit, THEN THE test suite SHALL fail (F4).
4. THE Virtual_Lab SHALL show the Simulated_Label on every result that came from the Simulator.
5. WHERE a driver reads `null` in the Simulator (`RUN_MODE_NOTE`), THE Virtual_Lab SHALL show "not simulated" and SHALL NOT show a made-up value.
6. WHEN a Stage_Check runs against the Simulator, THE Simulator SHALL start in Safe_State and SHALL be in Safe_State after each step (F2).

### Requirement 11: Failures point to a cause (New)

**User Story:** As a builder, I want a failed check to say what to try first and to mark it on the drawing, so that I fix the right wire.

#### Acceptance Criteria

1. WHEN a step fails, THE Bridge SHALL return the matching `if_fail` case of the card or Gate and the Gate's `fault_signature`, most likely first.
2. WHEN a failed step has a `fault_signature` entry with a `suspect`, THE app SHALL mark that suspect on the breadboard drawing and show one sentence.
3. WHEN a command answers `ok:false`, THE Bridge SHALL build the sentence from `err.code`, the card and the Gate, and SHALL NOT use `err.msg` (F5).
4. IF a failed step has no `if_fail` case and no `fault_signature` entry, THEN THE Bridge SHALL report the step as an internal gap that names the card and the check, and SHALL NOT show a general "something is wrong".
5. THE app SHALL lead every self-test screen with the breadboard drawing and highlight the part under test.
6. THE app SHALL write each user-facing sentence in plain words, say what to do and what the person should see, and begin any wire-moving instruction with "Unplug USB".
7. WHEN a step fails, THE app SHALL NOT offer a way to bypass the failed Gate.
8. IF a failed step has a `fault_signature` entry with a `suspect` and THE app cannot mark that suspect on the breadboard drawing and show the one sentence, THEN THE app SHALL halt the self-test flow and SHALL show an internal error.

### Requirement 12: Run mode and "It's alive!" (New)

**User Story:** As a builder, I want the project to start only when every check is green, so that "It's alive!" means the circuit on my desk works.

#### Acceptance Criteria

1. WHEN the last Stage is done, THE Bridge SHALL call `deployAndRun`, which stores the config with `autostart:true`, repeats Pin_Sync against the reply and `config_get`, and only then sends `mode_set run` (F6).
2. IF any Gate has not passed, or IF Pin_Sync finds any difference, THEN THE Bridge SHALL NOT send `mode_set run` (F6).
3. WHILE the Board is in run mode, THE Run_Mode_Screen SHALL show each `reading` value on its part, light each output that a `rule` event turns on, and show a `fault` event as one sentence.
4. WHEN the first `reading` event arrives with Pin_Sync holding, THE Run_Mode_Screen SHALL show "It's alive!" and SHALL NOT show it earlier.
5. WHEN the Bridge reconnects to a Board that reports a stored config, THE Bridge SHALL run `verifyStoredConfig` before any other step.
6. IF `verifyStoredConfig` finds a difference, THEN THE Bridge SHALL send `config_clear`, stay in test mode and show a blocker.
7. WHERE the Simulator reads a driver as `null`, THE Run_Mode_Screen SHALL show "not simulated" for that value.
8. WHEN a `fault` event with `E_DEVICE_SILENT` or `E_DEVICE_ID` arrives, THE Run_Mode_Screen SHALL show the part and one sentence from the card and SHALL NOT show "It's alive!" for that part.

*Partly met: `deployAndRun` and `verifyStoredConfig` exist in `src/bridge/pin-sync.ts` (CT-17). Task: verify them, extend them to the sequence above, and add the screen.*

### Requirement 13: Arduino sketch export (New)

**User Story:** As a builder, I want a sketch with the same pins as my plan, so that I can leave IGOR firmware and keep a working project.

#### Acceptance Criteria

1. THE Bridge SHALL export `sketchFor(plan, guide, library, profile)` as a pure function that returns two files: `igor_pins.h` and `<plan id>.ino`.
2. THE file `igor_pins.h` SHALL define one constant `PIN_<REF>_<PIN>` per Pin_Map entry, with the printed header label in a comment.
3. THE file `igor_pins.h` SHALL carry the Plan_Hash and SHALL list every unverified card of the Plan.
4. THE file `<plan id>.ino` SHALL be built from each card's `code.library` and `code.snippet`, and SHALL translate `behavior.rules` into code.
5. IF a card has `code: null`, THEN THE function `sketchFor` SHALL return a problem that names the card and SHALL return no sketch.
6. THE function `sketchFor` SHALL contain no part id, no clock, no randomness and no network call, and SHALL return deep-equal output for equal input.
7. WHEN a build screen or the pack is shown, THE app SHALL show a **Download sketch** link that gives the two files.
8. THE person SHALL compile the sketch by hand, and THE result SHALL be logged in `docs/kiro-log.md` by Arun. No test SHALL compile the sketch.
9. IF `sketchFor` returns a problem (for example a card with `code: null`), THEN THE app SHALL show the **Download sketch** link in a disabled state together with the problem message.

### Requirement 14: Pin constants parser (New)

**User Story:** As a maintainer, I want the exported pins read back by a separate parser, so that a bug in the generator cannot hide itself.

#### Acceptance Criteria

1. THE module `src/connect` SHALL export `parsePinConstants(text)` that reads `PIN_<REF>_<PIN>` constants with a regex and returns each constant's value.
2. THE parser SHALL be written apart from the code of `sketchFor` and SHALL import nothing from it.
3. THE parser SHALL be the one that spec 8's `pin_sync_check` uses.
4. IF a constant line does not match, THEN THE parser SHALL report it as an issue and SHALL NOT guess its value.
5. FOR ALL Sketch_Exports of the example Plans, THE parsed constants SHALL equal the Pin_Map of the guide and the `expected.pins` of `runConfigFor` (P14).
6. THE `src/bridge` module SHALL NOT import from `src/connect`. The test SHALL import the parser from `src/connect`.

### Requirement 15: First contact with a real board (New)

**User Story:** As Arun, I want a list of what to watch on the first real board, next to the hand checks it bears on, so that the first run teaches me the facts the profile still lacks.

#### Acceptance Criteria

1. THE Connect page SHALL show a First_Contact_List with: the flash, the `boot` event after the port opens, the port filter from `usb_serial.usb_ids`, safe state and the 10 s release.
2. THE First_Contact_List SHALL show, next to each item, the Hand_Checks it bears on: `usb-chip-marking`, `auto-reset`, `vin-on-usb`, `rail-3v3` and `adc-attenuation-ranges`.
3. WHEN the Connect page shows a reported fact (a `boot` event, a `hello` answer, a port id), THE Connect page SHALL label it as what the Board reported.
4. THE Connect page and THE Bridge SHALL NOT write `done`, `result`, `verified_by` or `trust` of any Hand_Check, card or board profile (F7).
5. THE task SHALL add each new first-contact check to `data/boards/esp32-devkit-v1-30pin.json` with `origin` `ai-draft` and `done: false`, and SHALL leave every existing `done` and `result` unchanged.
6. WHEN `npm run validate:data` runs, THE board profile SHALL pass its schema with the new checks.
7. IF `npm run validate:data` reports any schema failure after the first-contact checks are added, THEN THE task SHALL be blocked until the failure is fixed.

### Requirement 16: Module shape (New)

**User Story:** As a maintainer, I want the pure functions to stay pure and the module edges to stay where the architecture puts them, so that the same code runs in the browser, the lab and the tests.

#### Acceptance Criteria

1. THE functions `runConfigFor`, `planHashOf`, `stageCheckSteps`, `sketchFor` and `simWorldFor` SHALL be pure: no DOM, clock, randomness or `fetch`.
2. THE module `src/bridge` SHALL import only the public entries of `src/parts`, `src/rules` and `src/planner`, and only `app/` SHALL import `src/bridge`.
3. WHERE `simWorldFor` needs the lab circuit, THE `simWorldFor` function SHALL live in `src/lab`, or THE `design.md` SHALL record the `bridge -> lab` import for Arun to decide, and THE steering files SHALL NOT be edited.
4. THE pages in `app/` SHALL only wire module calls and SHALL hold no electrical logic.
5. THE code in `src/bridge` and `firmware/` SHALL contain no part id.
6. WHEN `npm run lint` runs, THE repository SHALL pass its import-boundary checks.
7. IF `simWorldFor` is neither in `src/lab` nor recorded as a `bridge -> lab` import in `design.md`, THEN lint or CI SHALL fail as a hard architecture violation.

### Requirement 17: Reproducible firmware images (New)

**User Story:** As a maintainer, I want two clean builds to give the same images, so that the manifest hash proves which source the board runs.

#### Acceptance Criteria

1. WHEN `npm run firmware:build` runs twice from clean clones of the same commit, THE build SHALL give the same SHA-256 for every image.
2. IF any image bytes differ between the two runs, THEN THE task SHALL find them (paths, timestamps), remove the cause or record it in `docs/kiro-log.md` and in the Firmware_Manifest notes.
3. IF the `source_commit` of the Firmware_Manifest is older than the last commit that touches `firmware/`, `scripts/gen-firmware-pins.ts` or the board-profile fields it reads, THEN THE manifest test SHALL fail.
4. IF the `fw_version` of the Firmware_Manifest differs from `FW_VERSION` or from `core.h`, THEN THE manifest test SHALL fail.
5. THE manifest test SHALL pass for the committed manifest at every commit.

*Partly met: `tests/contract/firmware-manifest.test.ts` exists. Task: verify what it checks today, add the two staleness rules, and run the clean-clone comparison.*

### Requirement 18: Property P14, firmware half

**User Story:** As a builder, I want the pins in the board config, the sketch and the drawing to be the same pins, so that the wire I place is the pin the code uses.

#### Acceptance Criteria

1. **[P14]** FOR ALL example Plans and generated Plans with a Build_Guide, THE `SimFirmware` `pins_echo` after `config_set(runConfigFor(...).config)`, THE Pin_Constants parsed from `sketchFor` and THE guide's own Pin_Map SHALL agree entry by entry.
2. **[P14]** WHEN a single pin differs in the echo or in the sketch, THE test SHALL report exactly that difference and no other.
3. **[P14]** THE test SHALL change a pin on purpose (the "break them on purpose" rule of `testing.md`) and SHALL fail closed: `comparePinSync` returns at least one problem.
4. THE P14 test SHALL use an oracle written apart from `runConfigFor` and `sketchFor` (a direct walk of the guide's Pin_Map).
5. THE P14 test SHALL live in `tests/property/p14-pin-sync.property.test.ts`, use `fcParams()` and run at least 500 cases, and in CI at least 500.
6. THE file `tests/property/bridge-pin-sync.property.test.ts` SHALL stay and pass unchanged.
7. IF the P14 test finds a counterexample, THEN THE implementer SHALL keep the shrunk input under `tests/fixtures/counterexamples/`, open a bugfix spec and SHALL NOT weaken the property.
8. IF a property is weakened to make a test pass, THEN THE weakening SHALL count as an independent AC7 violation, whichever other steps were followed.

### Requirement 19: Property F1, gate before power

**User Story:** As a builder, I want no board command sent until my unpowered checks pass, so that the board is never asked to power a circuit that could burn it.

#### Acceptance Criteria

1. **[F1]** FOR ALL Build_Guides and stage indexes, THE Stage_Check_Runner SHALL issue no Command_API call for a Stage until every Unpowered_Gate of that Stage has the status `passed`.
2. **[F1]** FOR ALL Build_Guides and stage indexes, IF an Unpowered_Gate has the status `failed`, `skipped` or no reading, THEN THE Stage_Check_Runner SHALL issue no call.
3. THE F1 test SHALL count the calls made on a recording Command_API and SHALL require zero until the precondition holds.
4. THE F1 test SHALL live in `tests/property/f1-gate-before-power.property.test.ts`, use `fcParams()` and run at least 500 cases.

### Requirement 20: Property F2, safe state

**User Story:** As a builder, I want every pin released after every check, so that a failed or cancelled test never leaves a pin driving.

#### Acceptance Criteria

1. **[F2]** FOR ALL Build_Guides and stage indexes, AFTER every step of `runStageCheck` against the Simulator, whether the step passes, fails or is cancelled, every user pin SHALL be a high-impedance input.
2. **[F2]** THE F2 test SHALL cancel at a random step and SHALL check the pins after the cancel.
3. THE F2 test SHALL read pin state from the Simulator's pin table and SHALL NOT read it from the result of the step.
4. THE F2 test SHALL live in `tests/property/f2-safe-state.property.test.ts`, use `fcParams()` and run at least 500 cases.

### Requirement 21: Property F3, host judges

**User Story:** As a maintainer, I want no pass or fail number in the bridge or the firmware, so that a card or a gate is the only place a threshold lives.

#### Acceptance Criteria

1. **[F3]** FOR ALL pass or fail decisions in `src/bridge`, THE decision SHALL come from a card's `self_test.pass` or a Gate's `expect`.
2. **[F3]** THE boundary scan SHALL fail when a file in `src/bridge` or `firmware/` holds a numeric threshold used in a pass or fail comparison of a measurement.
3. THE F3 boundary scan SHALL work like `src/lab/boundary.test.ts`, with a named allow-list for protocol limits (timeouts, line sizes, ranges of the Contract) and for each entry a comment.
4. THE F3 test SHALL change a card's `pass` limit and SHALL require the Stage_Check_Runner's decision to change with it.
5. THE F3 test SHALL live in `src/bridge/boundary.test.ts` and `tests/property/f3-host-judges.property.test.ts`, and the property SHALL use `fcParams()` and run at least 500 cases.

### Requirement 22: Property F4, one path

**User Story:** As a maintainer, I want the lab and the real link to run the same steps, so that the lab never hides a step the board would run.

#### Acceptance Criteria

1. **[F4]** FOR ALL Build_Guides and stage indexes, THE Virtual_Lab and THE real link SHALL run the same Stage_Check, equal by `stageCheckSteps(guide, stageIndex, library)`.
2. **[F4]** THE F4 test SHALL record the commands issued against the Simulator and against a scripted fake Board, and SHALL require the same sequence of command names and params, apart from the Board-specific values of `hello`.
3. THE F4 test SHALL live in `tests/property/f4-one-path.property.test.ts`, use `fcParams()` and run at least 500 cases.

### Requirement 23: Property F5, honest failure

**User Story:** As a builder, I want every failure to point to a cause I can act on, so that I never see an error I cannot use.

#### Acceptance Criteria

1. **[F5]** FOR ALL Build_Guides, stage indexes and single injected faults, EVERY failing step SHALL map to at least one cause from the card's `if_fail` or the Gate's `fault_signature`.
2. **[F5]** FOR ALL error answers, THE user-facing text SHALL NOT contain `err.msg` (the test uses a unique marker string in `msg`).
3. THE F5 test SHALL cover the `err.code` values of Contract section 12 that a self-test can raise.
4. THE F5 test SHALL live in `tests/property/f5-honest-failure.property.test.ts`, use `fcParams()` and run at least 500 cases.

### Requirement 24: Property F6, run only when green

**User Story:** As a builder, I want the project to run only after every check passes, so that I never run a half-checked build.

#### Acceptance Criteria

1. **[F6]** FOR ALL sequences of Stage_Check results, THE Bridge SHALL send `mode_set run` only after every Gate has passed and Pin_Sync holds.
2. **[F6]** FOR ALL sequences with at least one failed, skipped or missing Gate, THE recording Command_API SHALL show no `mode_set run`.
3. **[F6]** FOR ALL Boards whose `pins_echo` or `plan_hash` differs from the Expected_Build, THE Bridge SHALL send `config_clear` and no `mode_set run`.
4. THE F6 test SHALL live in `tests/property/f6-run-only-when-green.property.test.ts`, use `fcParams()` and run at least 500 cases.

### Requirement 25: Property F7, no auto-tick

**User Story:** As Arun, I want only a person to tick a hand check or mark a card verified, so that "verified" keeps its meaning.

#### Acceptance Criteria

1. **[F7]** FOR ALL calls of `src/bridge` functions and of the pages in `app/connect`, `app/build`, `app/lab` and `app/pack`, THE Bridge and THE app SHALL leave every card's and board profile's `trust`, `done`, `result` and `verified_by` unchanged (deep-equal before and after).
2. THE F7 source scan SHALL fail when a file in `app/` or `src/bridge` assigns `done`, `result`, `verified_by` or `trust`.
3. THE F7 test SHALL live in `tests/property/f7-no-auto-tick.property.test.ts`, use `fcParams()` and run at least 500 cases.
4. WHEN Arun reports a real-board result, THE implementer SHALL record it in `docs/kiro-log.md` with his name and the date and SHALL NOT write the Hand_Check.

### Requirement 26: Task structure and process

**User Story:** As the director, I want the work in a few testable groups with the brownfield parts marked, so that each checkpoint can be reviewed.

#### Acceptance Criteria

1. THE spec's `tasks.md` SHALL have 8 task groups or fewer.
2. THE spec's `tasks.md` SHALL name, for each task, its files, exported signatures, tests and requirement ids.
3. WHERE a task covers something that already exists, THE `tasks.md` SHALL word it "exists: verify and document" and not "build".
4. THE spec's `design.md` SHALL give each property an oracle and SHALL draw the stage-check sequence as a diagram.
5. THE spec's tasks SHALL leave P14, F1 to F7 and every existing property green, each running its own case count independently.
6. WHEN a property test finds a counterexample, THE implementer SHALL open a bugfix spec and SHALL NOT weaken the property.
7. THE `docs/kiro-log.md` SHALL hold the spec entry, one entry per task group, and every counterexample with its seed.
8. WHEN the implementers finish, THE gate (`validate:data`, `typecheck`, `lint`, `test`, `test:property`, `build`) and `npm run firmware:test` SHALL pass.
9. WHEN `/lab?build=plant-alarm` is open, THE self-test stage SHALL run against the Simulator, show the Simulated_Label, and stop with one blocker sentence when one pin in the echo is changed.
10. WHEN `/connect` is open, THE Connect page SHALL build its config from any example Plan, and a **Download sketch** for `plant-alarm` SHALL give an `igor_pins.h` that matches the guide.
11. THE spec SHALL be committed as `chore(spec): add firmware-and-bridge spec [spec firmware-and-bridge]` after `git pull --rebase --autostash origin main`, and no task SHALL run before Arun approves it.
12. THE gate of criterion 8 SHALL be an all-or-nothing conjunction of `validate:data`, `typecheck`, `lint`, `test`, `test:property`, `build` and `firmware:test`, and IF any one fails, THEN THE whole gate SHALL fail.

## Traceability

| Property | Requirement | Test file |
|---|---|---|
| P14 (firmware half) | 18 | `tests/property/p14-pin-sync.property.test.ts` (new); `bridge-pin-sync.property.test.ts` stays |
| F1 Gate before power | 19 | `tests/property/f1-gate-before-power.property.test.ts` |
| F2 Safe state | 20 | `tests/property/f2-safe-state.property.test.ts` |
| F3 Host judges | 21 | `src/bridge/boundary.test.ts`; `tests/property/f3-host-judges.property.test.ts` |
| F4 One path | 22 | `tests/property/f4-one-path.property.test.ts` |
| F5 Honest failure | 23 | `tests/property/f5-honest-failure.property.test.ts` |
| F6 Run only when green | 24 | `tests/property/f6-run-only-when-green.property.test.ts` |
| F7 No auto-tick | 25 | `tests/property/f7-no-auto-tick.property.test.ts` |

| Contract item | Requirement | Proof today |
|---|---|---|
| CT-01, CT-02, CT-03, CT-06, CT-18, CT-19 | 1 | `tests/contract/firmware-protocol.test.ts` |
| CT-04, CT-05, CT-07 to CT-11 | 2 | `firmware-protocol.test.ts`; native `test_native` |
| CT-12 to CT-14, CT-22 | 3 | `firmware-protocol.test.ts` |
| CT-15, CT-16, CT-17, CT-20, CT-21 | 4, 12 | `firmware-protocol.test.ts` |
| C-01 to C-06, C-10 to C-14 | 2, 3, 4 | `tests/contract/firmware-clarifications.test.ts` |
| C-07, C-08, C-09, C-15, C-16 | 3, 4 | No test id found by name; verify and add (requirement 5.5) |
| Pins sync of the generated header | 2.10 | `tests/contract/firmware-pins-sync.test.ts` |
| Simulator and Firmware agree | 3.7 | `firmware-sim-agreement.test.ts`; `firmware-transcript.test.ts` |
| Manifest | 17 | `tests/contract/firmware-manifest.test.ts` |

## Requirements analysis

Rows 1 to 12 are the stricter readings applied while drafting. Each is written into the requirement named, and each is open to Arun's correction. Rows 13 to 22 are the outcomes of the Analyze Requirements run: rows 13 and 14 were auto-resolved, rows 15 to 21 are Arun's answers (stricter option taken in each). Each outcome is now an acceptance criterion in the requirement named.

| # | Req | Question | Answer applied |
|---|---|---|---|
| 1 | 6.6 | What happens when a config exceeds a limit? | A blocker that points to the Sketch_Export. The host never cuts the config down. |
| 2 | 8.3, 8.4 | What if a Stage has fewer than 2 or more than 16 signal pins? | Omit `short_scan` below 2; split into steps of at most 16 above. The Contract allows 2 to 16. |
| 3 | 8.9 | What if a card has no self-test? | No `card_self_test`, a `manual_only` marker, and the part's own Gates still decide the Stage. |
| 4 | 9.5 | Which Powered_Gates are read by the board? | Those whose net a board GPIO sees in the Pin_Map. All others are typed in. The rule is a planner gap if the guide cannot say (Planner gap 3). |
| 5 | 9.8 | Can a Gate with no reading pass? | No. It is `skipped`, and a skipped Gate with `protects_against` blocks the Stage (electrical-safety.md). |
| 6 | 10.2 | How do `simulateSelfTest` and `runStageCheck` relate? | `runStageCheck` is the only path that issues commands and judges them. `simulateSelfTest` feeds the world. Arun to confirm the split once spec 5 task 8 lands. |
| 7 | 12.4 | When is "It's alive!" shown? | Only after the first `reading` event with Pin_Sync holding. |
| 8 | 13.8 | Does a test compile the sketch? | No. Compiling is a hand check, logged by Arun. |
| 9 | 15.5 | May the app tick a first-contact check? | No. New checks are added `ai-draft`, `done: false`. Only a person writes `done`. |
| 10 | 16.3 | Where does `simWorldFor` live? | In `src/lab`, or the `bridge -> lab` import is recorded in `design.md` for Arun. Steering is not edited. |
| 11 | 17.3 | What makes the manifest stale? | A `source_commit` older than the last commit touching `firmware/`, the pin generator or the profile fields it reads, or a `fw_version` that disagrees with `core.h` or `FW_VERSION`. |
| 12 | 5.5 | What if a contract rule has no test? | Add the test. The Contract text is not edited to match missing behaviour. |
| 13 | 18.7 | Is weakening a property to make a test pass a violation when the other steps were followed? | Auto-resolved: yes. It is an independent AC7 violation whatever else was done. Added as 18.8. |
| 14 | 15.6 | What if `validate:data` fails after the first-contact checks are added? | Auto-resolved: `validate:data` must pass, and any schema failure blocks the task. Added as 15.7. |
| 15 | 9.9 | What if the required cancel, release or result did not happen? | Infer that the cancel or link-drop trigger occurred and treat each missing step as a concrete failure. Added as 9.12 (`cancel`), 9.13 (`release_all`) and 9.14 (result). |
| 16 | 4.9 | When a rule has several conditions and one reads `null`, what happens to its outputs? | Every output controlled by that rule is set inactive. Added as 4.11. |
| 17 | 6.6 | Does `runConfigFor` report one violated limit or all of them? | All violated limits at once in the `problems` list. Added as 6.12. |
| 18 | 11.2 | What if the app cannot mark the suspect on the drawing and show the sentence? | A blocking failure: halt the self-test flow and show an internal error. Added as 11.8. |
| 19 | 13.7 | What does the **Download sketch** link do when `sketchFor` returns a problem? | The link is shown but disabled, with the problem message. Added as 13.9. |
| 20 | 16.3 | What if `simWorldFor` is neither in `src/lab` nor recorded as a `bridge -> lab` import in `design.md`? | Lint or CI fails as a hard architecture violation. Added as 16.7. |
| 21 | 26.8 | Is the final gate partial or all-or-nothing? | All-or-nothing conjunction of `validate:data`, `typecheck`, `lint`, `test`, `test:property`, `build` and `firmware:test`; any failure fails the whole gate. Added as 26.12. |


### Requirement 27: Put it on my board, from the wiring sheets page (New, 2026-12-02)

**User Story:** As a builder with the wires in and IGOR on my board, I want one button on the sheets page that puts my plan on the board and shows it running, so that I do not need the Arduino IDE to see the project work.

*Context: on 2 Dec 2026 IGOR's firmware (igor 0.2.0, protocol 1.1) was installed on a real ESP32 DevKit V1 from the Connect page. The bridge already holds the whole flow (`runConfigFor`, `deployAndRun`, `verifyStoredConfig`, `reduceRunEvents`); no page called it. This requirement adds the page; it adds no command and no field, so the protocol version does not change.*

#### Acceptance Criteria

1. WHERE a plan on `/sheets/plan` or `/sheets/[id]` has a build guide and a run config, THE sheets page SHALL show a button **Put it on my board** in the screen-only strip, and SHALL NOT show it in print or in the PDF.
2. WHERE the browser has no Web Serial, THE sheets page SHALL show one quiet line saying that Chrome or Edge on a computer is needed, and SHALL NOT show the button.
3. WHERE the plan has no run config, THE sheets page SHALL show no button and SHALL say in one sentence why, using the first problem sentence of `runConfigFor`.
4. WHEN the person presses the button, THE sheets page SHALL ask for the port, using the USB ids of the board profile, and SHALL open it through the existing transport and client.
5. IF the board does not answer as IGOR firmware, or answers another protocol major, THEN THE sheets page SHALL offer **Install IGOR on my board** with the existing install panel, and WHEN the install finishes THE sheets page SHALL return to the button without losing the plan.
6. WHEN the link is ready, THE Bridge function `putOnBoard` SHALL: return the board to test mode if it reports run mode; call `deployAndRun` (store with `autostart:true`, compare `pins_echo` and `plan_hash` on the reply, read back with `config_get` and compare again, then `mode_set run`); and return one outcome.
7. IF pin sync fails at either comparison, THEN `putOnBoard` SHALL leave the board in test mode with nothing stored (`config_clear`), and THE sheets page SHALL say in one plain sentence which pin or plan the board reported differently.
8. IF the board refuses the config (`E_CONFIG_INVALID`, `E_STORAGE`) or the mode change, THEN THE sheets page SHALL say so with the sentence for the code from `boardErrorText`, and never from `err.msg`.
9. THE sheets page SHALL NOT hold any pin, option, threshold or protocol detail: it SHALL call `runPlanFor` and `putOnBoard` only.
10. THE sheets page SHALL say, before the button is pressed, that the board will start driving its pins as the plan says and that the wires and the meter checks on the sheets should be done first.
11. WHILE the board runs, THE sheets page SHALL show a live panel with each reading that a rule of the plan uses (with the unit from the card) and each output's state, updated from the board's `reading` and `rule` events by `reduceRunEvents`, for example "Water level sensor 1840 mV · LED on".
12. THE live panel SHALL NOT show a reading that no rule uses, and SHALL show "no reading yet" for a reading the board reports as `null`.
13. WHEN the person presses **Stop**, THE Bridge function `stopBoard` SHALL send `release_all`, and the board SHALL be in test mode with every user pin released; THE sheets page SHALL say that the project is still stored and starts again when the board is powered up.
14. IF the link drops, THEN THE sheets page SHALL say so in one sentence and offer **Reconnect**, and SHALL NOT show readings as current.
15. WHERE a rule's threshold is a number in the plan, THE live panel MAY let the person change it and press **Update the board**, WHICH SHALL rebuild the run config from the changed plan, and store it with the same pin-sync flow as criterion 6 (`release_all`, then `deployAndRun`). The plan hash SHALL then be the hash of the changed plan, so the board never holds settings whose hash names another plan.
16. WHERE a step page on screen can run that step's checks through `runStageCheck` on the real board with the gates the page knows, THE page MAY offer **Test this step**. Otherwise the log records why it was left out.
17. THE last step's "Load your program" line SHALL name the ways in this order when each exists: **Put it on my board** on IGOR's sheets page (computer with Chrome or Edge), the sketch download, the plan text for a coding AI. No sheet SHALL say "self-test", and no sheet SHALL promise what the app cannot do.
18. THE "How to load the sketch" box SHALL contain the line: "If Serial Monitor stays blank after upload, press the EN button on the board once."
19. WHERE the plan's LED variant is blue or white, THE sheets SHALL print, where the LED's resistor is listed: "A blue or white LED may be dim with this resistor. For blue or white only, 47 to 100 Ω is fine on a 3.3 V pin. Keep this value for red, yellow and green." (Sizing the resistor by LED colour is a rule-engine change, left for a later session.)
20. THE Connect page SHALL build its board settings from the plan after IGOR's accepted fixes, as the sheets do, so that "LED + button" gives a run config and enables **Blink the LED** and **Read the button**.
21. THE tests SHALL use `SimFirmware` only and SHALL NOT need a real board.
22. THE two plans the owner tests on a real board SHALL each get the button and SHALL each be in the simulator tests: (a) the "LED + button" example (`blink-button`); (b) a pasted plan with a water-level sensor (variant `red-3pin`: VCC to 3V3, GND to GND, S to D34), a red `led-5mm` with a 220R resistor on D26, and one rule: LED on when `U1.level_mv` is greater than 400, otherwise off, `sample_ms` 500.