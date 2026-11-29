# Brief 006 — spec 6: the board tests its own wiring (`firmware-and-bridge`) — brownfield

Written by Claude (director) for Kiro. Kiro writes the spec and stops. Claude agents implement from `tasks.md`. Arun approves.

**The board measures and the host judges. Nothing is ever ticked for the person.** After **Plug in**, IGOR tells the board the pins, checks that the board echoes them back, runs each part's self-test, and maps any failure to the likely cause on the drawing. When every stage passes, the board runs the project: **"It's alive!"** on real hardware. The same flow runs against the simulator in the Virtual Lab. Every screen leads with the breadboard drawing, with the part under test highlighted, and text is one sentence.

## Read first

- Steering (`product.md`, `structure.md`, `tech.md`, `electrical-safety.md`, `testing.md`, `firmware-protocol.md`).
- `docs/contracts/firmware-serial-protocol.md` in full: section 10 (run-mode config and pin sync), section 11 (self-test methods to commands) and section 16 "Clarifications to v1" (C-01 to C-16). Then `docs/contracts/firmware-protocol-questions.md` (B-01 to B-18 and F-01 to F-15, all resolved).
- `.kiro/specs/planner/*` and `src/planner/index.ts`: the `BuildGuide` stages, `GuideSelfTest`, gates with their phase, and `fault_signature`. `planBuild` lands with planner task 6. Take every type from there. If something is missing, list it as a planner gap and do not invent a shape.
- `.kiro/specs/virtual-lab/*`: `simulateSelfTest` and `simulateRun`. That spec owns the solver. This spec owns the protocol path that runs on top of it.

## What exists (built by Claude agents; document it, fix its shape, don't rebuild it)

- **Firmware.** `firmware/` is a PlatformIO project (`env:esp32dev`, `env:native`; espressif32 8.0.0 and ArduinoJson 7.4.2 pinned). The portable core `firmware/lib/igor_core/` has framing, dispatch, pin policy, safe state, holds and the silence release, both modes, all 26 commands, `config_set` with `pins_echo`, A/B NVS records with CRC, and the run-mode engine. The ESP32 HAL is in `firmware/src/`; native tests in `firmware/test/test_native/` (`npm run firmware:test`). `scripts/gen-firmware-pins.ts` writes `pins_generated.h` from the board profile, and `tests/contract/firmware-pins-sync.test.ts` fails when it is stale.
- **Bridge.** `src/bridge/`: `protocol.ts`, `codec.ts`, `client.ts` (`BridgeClient`, `commandApi`, `servoBrownout`), `web-serial-transport.ts`; `sim-firmware.ts` (`SimFirmware`, a port of the firmware; `RUN_MODE_NOTE` names the drivers that read `null`), `sim-world.ts`, `sim-config.ts`; `pin-sync.ts` (`comparePinSync`, `deployAndRun`, `verifyStoredConfig`), `card-runtime.ts` (`i2cGenericOpts`), `plan-pins.ts` (`blinkPins`, Blink + button only), `flash.ts` (`installIgor`, esptool-js 0.7.1), `firmware-manifest.ts`.
- **Connect page.** `app/connect/*` has the live link, the simulator and **Install IGOR on my board**. It reads the hand-made fixture through `blinkPins`.
- **Firmware images.** `npm run firmware:build` (`scripts/firmware-build.ts`) writes `public/firmware/esp32-devkit-v1-30pin/*.bin` and `public/firmware/manifest.json`, which holds `source_commit` and the SHA-256 of each image.
- **Tests.** `tests/contract/firmware-{protocol,commands,clarifications,sim-agreement,transcript,manifest,pins-sync}.test.ts`, `tests/property/bridge-*.property.test.ts` and `tests/component/{connect-client,install-panel}.test.tsx`.

## What to specify

1. **The contract as met.** CT-01 to CT-22 and C-01 to C-16 become acceptance criteria marked "already met", each with the test that proves it. A gap found here is a protocol change. Change the contract first, then both sides and the contract tests, all in the same commit.
2. **Config from the plan.** `runConfigFor(plan, guide, library, profile)` is pure and returns `{ config: RunConfig, expected: ExpectedBuild }` or problems.
   Drivers, readings and `opts` come from card `runtime` (C-01, C-14); pins come from the guide. `plan_hash` is the SHA-256 of `serializeDocument(plan)`, by a pure function (no `crypto.subtle`). Over the limits of section 10 or C-12 is a blocker that points to the sketch export, never a cut-down config. `/connect` stops using `blinkPins` and the fixture; their tests stay.
3. **The board self-test stage.** It runs after **Plug in**, and only when every unpowered gate of the stage has passed (P5). `stageCheckSteps(guide, stageIndex, library)` is pure and gives an ordered list. `runStageCheck(api, steps)` runs it on any `CommandApi`:
   1. `hello`: check the `proto` major and `fw_version` against the manifest.
   2. `config_set` with `autostart: false`, then compare `pins_echo` and `plan_hash` with `comparePinSync` (P14). Any difference sends `config_clear`, stays in test mode and is a blocker.
   3. `short_scan` on the stage's signal pins, and `line_probe` where an external pull-up is planned (section 11).
   4. Each part's card self-test: the command from section 11, pins from the guide, `params` from the card. Pass is decided from `checks.self_test.pass`.
   5. Each powered gate: read by the board where a GPIO sees the net, otherwise typed in by the person from the meter. No powered gate passes by itself.

   A failure shows the matching `if_fail` case and the gate's `fault_signature`, most likely first, with the suspect marked on the drawing. Text comes from `err.code` and the card, never from `err.msg`. In the Virtual Lab the same `runStageCheck` runs against `SimFirmware`. Its world is built from the lab circuit at that step (`simWorldFor(circuit)`), and every result there shows **Simulated**. Record in `design.md` how this relates to spec 5's `simulateSelfTest`, so there is one source of truth.
4. **Run mode.** After the last stage, `deployAndRun` stores the config with `autostart: true`, checks P14 again, then sends `mode_set run`.
   The screen is the finished drawing, live: `reading` values on their parts, `rule` events lighting outputs, a `fault` event as one sentence. **"It's alive!"** appears only after the first `reading` event with pins in sync. `verifyStoredConfig` runs first on every reconnect. Where the simulator reads a driver as `null`, the lab says "not simulated" and never shows a made-up value.
5. **Arduino sketch export.** `sketchFor(plan, guide, library, profile)` is pure and returns two files:
   - `igor_pins.h`: constants `PIN_<REF>_<PIN>` generated from the guide, each with the printed label in a comment;
   - `<plan id>.ino`: built from each card's `code.library` and `snippet`, with `behavior.rules` translated into code.

   The header carries `plan_hash` and lists every unverified card. A **Download sketch** link sits on every build and on the pack. A test reads the constants back with a regex parser written apart from the generator, and checks they equal both the guide and `runConfigFor(...).expected` (P14). The parser lives in `src/connect`, where spec 8's `pin_sync_check` also uses it. Compiling the sketch is a hand check, logged.
6. **First contact with a real board.** `/connect` shows a first-contact list: the flash, the `boot` event after the port opens, the port filter from `usb_serial.usb_ids`, safe state and the 10 s release, next to the profile hand checks they bear on (`usb-chip-marking`, `auto-reset`, `vin-on-usb`, `rail-3v3`, `adc-attenuation-ranges`). New checks are added to `data/boards/esp32-devkit-v1-30pin.json` as open hand checks (`ai-draft`, `done: false`). The app shows what the board reported. It never writes `done`, `result` or `trust`, because only a person does that (`workflow.md`).
7. **Reproducible images.** Two runs of `npm run firmware:build` from clean clones give the same SHA-256 for every image. Find any bytes that differ (paths, timestamps), then remove the cause or record it.
   The manifest test fails when `source_commit` is older than the last commit that touches `firmware/`, the pin generator, or the profile fields it reads, and when `fw_version` disagrees with `core.h` or with `FW_VERSION`.

## Module shape

`runConfigFor`, `stageCheckSteps`, `sketchFor` and `simWorldFor` are pure: no DOM, clock, randomness or fetch. They live in `src/bridge`, which imports the public APIs of `src/parts`, `src/rules` and `src/planner`; only `app/` imports `src/bridge`. `simWorldFor` needs the lab's circuit, and `structure.md` has no `bridge -> lab` edge. Either put it in `src/lab`, or record the import in `design.md` for Arun. Do not edit steering. Pages only wire calls, and no part id appears in code.

## Properties this spec owns

- **P14, firmware half:** for the guide of every example plan and of generated plans, three pin maps agree entry by entry: the `SimFirmware` `pins_echo` after `config_set(runConfigFor(...).config)`, the constants parsed from `sketchFor`, and the guide's own pin map. A single changed pin in the echo or the sketch is reported as exactly that difference. File: `tests/property/p14-pin-sync.property.test.ts`. `bridge-pin-sync.property.test.ts` stays.
- **F1 Gate before power:** no board command is issued for a stage until all of its unpowered gates have passed.
- **F2 Safe state:** after every step of `runStageCheck` against the simulator, whether it passes, fails or is cancelled, every user pin is a high-impedance input.
- **F3 Host judges:** every pass or fail comes from a card's `pass` or a gate's `expect`, never from a number in `src/bridge` or `firmware/`. This is checked by a boundary scan like `src/lab/boundary.test.ts`.
- **F4 One path:** the lab and the real link run the same step list for the same guide and stage.
- **F5 Honest failure:** every failing step maps to at least one cause from `if_fail` or `fault_signature`, and no text comes from `err.msg`.
- **F6 Run only when green:** `mode_set run` is sent only after every gate has passed and P14 holds.
- **F7 No auto-tick:** nothing in `app/` or `src/bridge` writes `done`, `result`, `verified_by` or `trust`.

Property tests use `fcParams()`.

## Rules that apply to every task

These are the rules in `docs/briefs/002-spec-2-rules-and-recipes.md`, "Rules that apply to every task", with `src/bridge` in place of `src/rules`. In addition, the contract changes first, CI never needs a real board, and real-board results are logged in `docs/kiro-log.md` by Arun.

## Working method

1. Kiro writes `.kiro/specs/firmware-and-bridge/requirements.md` in EARS form, with each property above as a tagged acceptance criterion. Each requirement that is already met says so.
2. Kiro runs **Analyze Requirements**, takes the stricter option each time, and records the questions and answers in `requirements.md` and in `docs/kiro-log.md`.
3. Kiro writes `design.md` (each property with its oracle, and the stage-check sequence as a diagram) and `tasks.md`: 8 task groups or fewer. Each task names its files, exported signatures, tests and requirement ids. A task for something that already exists says "exists: verify and document", not "build".
4. Commit `chore(spec): add firmware-and-bridge spec [spec firmware-and-bridge]`, run `git pull --rebase --autostash origin main`, and push.
5. **STOP.** Kiro runs no task. Claude agents implement from `tasks.md`.

## Done when (for the implementers)

- The gate passes, `npm run firmware:test` passes, and P14 runs at least 500 cases.
- On `/lab?build=plant-alarm`, the self-test stage runs against the simulator and is labelled **Simulated**. Changing one pin in the echo stops it with one blocker sentence.
- `/connect` builds its config from any example plan, not from the fixture. **Download sketch** for `plant-alarm` gives an `igor_pins.h` that matches the guide.
- Two clean builds give the same manifest hashes, or the remaining difference is recorded.
- Every task is ticked, and `docs/kiro-log.md` has the spec entry and one entry per task group.
