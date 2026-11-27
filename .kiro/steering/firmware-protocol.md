---
inclusion: fileMatch
fileMatchPattern: ["firmware/**", "src/bridge/**", "docs/contracts/**", "tests/contract/**", "public/firmware/**", ".kiro/specs/firmware-and-bridge/**"]
---

# Firmware protocol

The contract is the source of truth: #[[file:docs/contracts/firmware-serial-protocol.md]]

Read it before changing anything in `firmware/` or `src/bridge/`. If the code needs something the contract does not say, change the contract first, in the same commit as the code and the contract tests.

## The shape in one screen

- USB serial, 115200 8N1, one JSON object per line.
- Request `{"id":N,"cmd":"...",...}` → exactly one response `{"id":N,"ok":true,"res":{...}}` or `{"id":N,"ok":false,"err":{"code":"E_...",...}}`.
- Events `{"evt":"...",...}` are unsolicited or progress.
- One command at a time. `ping` and `cancel` always work.
- Pins are GPIO numbers on the wire. Labels live on the host.
- Two modes: `test` (self-test commands, all pins safe) and `run` (project behaviour from stored config).

## Invariants (each has a contract test)

1. **The board never touches a forbidden pin.** GPIO 0, 1, 3, 6–11 are refused in every command. GPIO 34, 35, 36, 39 are never outputs and never get a pull. Strapping pins 2, 5, 12, 15 need an explicit override in test mode and are refused in `config_set`.
2. **Safe state.** In test mode, after every command — success, error or cancel — every user pin is a high-impedance input. Held outputs time out. Ten seconds of host silence releases everything.
3. **Measurements are results, not errors.** No I2C answer, HX711 not ready, echo timeout, zero pulses: all `ok:true` with data that says so. `ok:false` is only for requests the board could not or would not perform.
4. **The board measures; the host judges.** Pass criteria come from the part card and are evaluated in `src/bridge`. The firmware contains no part-specific thresholds.
5. **Pin sync.** `config_set` returns `pins_echo`. The host compares it and `plan_hash` with the build before entering run mode, and again on every reconnect (property P14).
6. **Config is atomic.** A failed or interrupted `config_set` leaves the previous config intact.
7. **Non-JSON lines are ignored by the host.** The ESP32 boot ROM prints text at reset. After start-up the firmware prints only JSON; debug output goes through `{"evt":"log"}`.
8. **Opening the port may reset the board.** The bridge sets DTR and RTS false after opening and waits for the `boot` event.

## Firmware rules

- C++17, Arduino-ESP32, PlatformIO. ArduinoJson for parsing and printing; size documents from the contract's line limits (12 000 bytes in, 4 096 out). Set the UART receive buffer to at least 16 384 bytes before `Serial.begin`.
- Structure: `transport` (lines in and out) → `dispatcher` (id, busy, cancel, timing) → `policy` (pin classes, safe state) → `commands/*` (one file per command) → `runtime/*` (drivers and rule engine for run mode).
- Every command goes through `policy` to claim pins and through a scope guard that releases them on every exit path.
- No blocking `delay()` longer than 10 ms inside a command. Long commands yield so `ping` and `cancel` are served.
- No dynamic allocation in interrupt handlers. `count_pulses` timestamps edges in an ISR into a fixed ring buffer.
- Wi-Fi and Bluetooth stay off in IGOR firmware. That keeps ADC2 usable and current low.
- The pin-policy table is generated from `data/boards/<id>.json` at build time, not typed by hand.
- The firmware has a `native` PlatformIO environment so the dispatcher, policy and command logic run on the desktop against mocked pins. Contract tests run there.

## Bridge rules

- `src/bridge` exposes typed functions, one per command, generated from or checked against the contract's command table. No stringly-typed command calls elsewhere in the app.
- Time-outs come from the contract (command maximum + 1 000 ms), not from guesses.
- User-facing text is built from `err.code` and from card `if_fail` hints, never from `err.msg`.
- A `boot` event in the middle of a command is a result: read `reset_reason`. `brownout` during a servo test is the servo-supply finding, not a lost link.
- Web Serial exists only in Chrome and Edge on desktop. Detect, explain, and route the user to the Virtual Lab otherwise.
- Port filter uses `usb_serial.usb_ids` from the board profile.
- Flashing uses esptool-js with the binary and SHA-256 from `public/firmware/manifest.json`. After flashing, hard-reset and require a `boot` event with matching `fw_version` and `proto`.

## Changing the protocol

- Adding a command or a field: bump `proto_minor`, add it to `caps`, add contract tests on both sides.
- Removing or changing meaning: bump `proto`. The host refuses a mismatched major and offers to reflash.
- Every `self_test.command` in `data/parts/` must exist in `caps` (CT-22). A new card that needs a new command is a protocol change, not a card change.
