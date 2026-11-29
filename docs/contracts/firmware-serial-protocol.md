# IGOR firmware serial protocol — contract v1

**Status:** draft for spec 6 (firmware and bridge). **Protocol version:** `proto: 1`, `proto_minor: 1` (section 16, Clarifications to v1, 2026-11-29).
**Parties:** the *host* (IGOR web app, `src/bridge`, over Web Serial) and the *board* (IGOR firmware on an ESP32 DevKit V1).

This document is the contract. Firmware and bridge are each tested against it, not against each other. A change here comes first; code follows; contract tests change in the same commit.

Words: **must** is a requirement on the named party. **Host must ignore** means tolerate without error.

---

## 1. Principles

1. **The board is a measuring instrument, not a decision maker.** It reports what it measured. The host compares results with the pass criteria from the part card.
2. **The board protects itself.** It refuses commands that touch forbidden pins, whatever the host sends.
3. **Safe by default.** Outside a running command, every user pin is a high-impedance input in test mode.
4. **One firmware for every project.** Pins and behaviour arrive as data (`config_set`). Nothing is compiled per project.
5. **Pin sync.** The board echoes the pin map it stored. The host must compare that echo with the plan before leaving test mode.

## 2. Transport

| Item | Value |
|---|---|
| Link | UART0 through the on-board USB-serial chip |
| Settings | 115200 baud, 8 data bits, no parity, 1 stop bit, no flow control |
| Framing | One JSON object per line (NDJSON). UTF-8. Board ends lines with `\n`; host may send `\n` or `\r\n`. |
| Max line, host → board | 12 000 bytes. The board must set its receive buffer to at least 16 384 bytes. |
| Max line, board → host | 4 096 bytes |
| Numbers | JSON numbers. Integers unless stated. Times in `_ms` or `_us` as named. |

- Every line the board sends after start-up must be a complete JSON object beginning with `{`.
- The ESP32 boot ROM prints plain text at reset. **The host must ignore any line that does not parse as a JSON object.**
- The board must ignore empty lines. A line that is not valid JSON gets `{"id":null,"ok":false,"err":{"code":"E_BAD_JSON",...}}`.
- Unknown fields must be ignored by both sides. This is how the protocol grows.

## 3. Connecting and reset

- Opening the port may reset the board through DTR/RTS. After opening, the host must set `dataTerminalReady: false` and `requestToSend: false`, so the board is not held in reset or forced into download mode.
- On every start the board must send one `boot` event within 2 000 ms:

```json
{"evt":"boot","fw":"igor","fw_version":"0.1.0","proto":1,"proto_minor":0,"board":"esp32-devkit-v1-30pin","mode":"test","reset_reason":"poweron"}
```

- The host waits up to 3 000 ms for `boot`. If none arrives it sends `hello` and waits 1 000 ms. If that fails too, the board has no IGOR firmware: offer to flash.
- `reset_reason` is one of `poweron`, `external` (EN button or DTR), `software`, `brownout`, `watchdog`, `panic`, `other`. A `brownout` during a test is a result the host uses (servo self-test).
- If `proto` differs from the host's major version, the host must not send test commands. It offers to reflash.
- Flashing uses esptool-js on the same port and is outside this contract. After flashing, the host hard-resets the board and expects `boot`.

## 4. Frames

**Request (host → board)**

```json
{"id":12,"cmd":"adc_read","pin":34,"samples":32}
```

`id` is an integer from 1 to 2 147 483 647, chosen by the host, unique among requests in flight.

**Response (board → host)** — exactly one per request, carrying the same `id`:

```json
{"id":12,"ok":true,"res":{"mv":2412,"mv_min":2398,"mv_max":2425,"raw":2990,"clipped":false}}
{"id":12,"ok":false,"err":{"code":"E_PIN_FORBIDDEN","msg":"GPIO1 is the USB serial link","detail":{"pin":1}}}
```

`err.msg` is for developers and logs. The host must build user-facing text from `err.code`, never from `msg`.

**Event (board → host)** — unsolicited, or progress for a running command (then it carries that command's `id`):

```json
{"evt":"pulses","id":7,"count":18,"t_ms":1250,"level":1}
```

## 5. Concurrency, timeouts, cancel

- The board runs **one command at a time**. While one runs, only `ping` and `cancel` are accepted; anything else gets `E_BUSY` immediately.
- Each command has a maximum duration (section 8). The board must answer within it. The host times out at that maximum plus 1 000 ms, then sends `cancel`, then treats the link as lost if no answer comes within 1 000 ms more.
- `cancel` stops the running command. The cancelled command answers `ok:false` with `E_CANCELLED`, and `err.detail` holds whatever partial result exists. `cancel` itself then answers `ok:true`. With nothing running, `cancel` answers `ok:true` with `"res":{"cancelled":false}`.

## 6. Pins and the pin policy

Pins are **GPIO numbers** on the wire. Printed labels (`D21`, `TX2`) exist only on the host, mapped through the board profile.

The board holds this table for its board id and enforces it on every command:

| Class | GPIOs | Board behaviour |
|---|---|---|
| Forbidden | 0, 1, 3, 6, 7, 8, 9, 10, 11, and any number not on the headers | `E_PIN_FORBIDDEN`, always |
| Input only | 34, 35, 36, 39 | Any output use → `E_PIN_INPUT_ONLY`. Any internal pull → `E_NO_INTERNAL_PULL`. |
| Strapping | 2, 5, 12, 15 | `E_PIN_STRAPPING` unless the request carries `"allow_strapping":true` |
| General | 4, 13, 14, 16, 17, 18, 19, 21, 22, 23, 25, 26, 27, 32, 33 | Allowed |

- The same GPIO used twice in one command (for example `sda` = `scl`) → `E_BAD_PARAM`.
- A GPIO claimed by the stored run-mode config is still usable in test mode; test mode owns all pins.

**Safe state (test mode).** At boot, after every command (success, error or cancel) and after `release_all`, every general, strapping and input-only pin must be an input with no pull. The exceptions are explicit and time-limited: `gpio_write` with `hold_ms`, and `servo_write` with `hold_ms`. If no line arrives from the host for 10 000 ms while any pin is held, the board must release all pins and send `{"evt":"released","reason":"host_silent"}`.

## 7. Modes

| Mode | Purpose | Entered |
|---|---|---|
| `test` | Self-test commands. No project behaviour runs. | Default at boot when no config is stored, or config has `autostart:false`; or `mode_set` |
| `run` | The project's behaviour from the stored config. | At boot when a valid config with `autostart:true` is stored; or `mode_set` |

- In `run` mode, test commands (section 8.2 to 8.6) answer `E_WRONG_MODE`. `hello`, `ping`, `mode_set`, `config_get`, `read_now` and `cal_set` work in both modes.
- `mode_set` to `run` with no valid config → `E_NO_CONFIG`.
- Switching to `test` must release every pin to the safe state before the response is sent.

## 8. Commands

Maximum durations are in the last column. `(R)` marks required parameters. Defaults are in brackets.

### 8.1 Session

| `cmd` | Parameters | `res` | Max |
|---|---|---|---|
| `hello` | — | `fw`, `fw_version`, `proto`, `proto_minor`, `board`, `chip`, `mac`, `mode`, `reset_reason`, `uptime_ms`, `caps` (array of command names), `config` (`null` or `{plan_hash, rev, title}`) | 200 ms |
| `ping` | — | `uptime_ms` | 100 ms |
| `cancel` | — | `cancelled` (bool) | 500 ms |
| `release_all` | — | `released` (count of pins) | 200 ms |
| `mode_set` | `mode` (R): `"test"` or `"run"` | `mode` | 1 000 ms |

### 8.2 Basic pin commands

| `cmd` | Parameters | `res` | Max |
|---|---|---|---|
| `gpio_read` | `pin` (R); `pull`: `"none"`, `"up"`, `"down"` [`none`] | `level` (0 or 1) | 100 ms |
| `gpio_write` | `pin` (R); `level` (R) 0 or 1; `hold_ms` 1..5000 [1000] | `level` — the pin drives for `hold_ms`, then returns to input. The response is sent when driving starts. | 100 ms |
| `gpio_pulse` | `pin` (R); `active`: `"high"` or `"low"` [`high`]; `on_ms` 1..2000 [200]; `off_ms` 1..2000 [200]; `count` 1..20 [3] | `count` — sent after the last pulse. Between pulses and afterwards the pin is driven to the inactive level, then released. | `count` × (`on_ms` + `off_ms`) + 200 ms |
| `line_probe` | `pin` (R) | `with_pullup` (0/1), `with_pulldown` (0/1), `state`: `"floating"`, `"pulled_or_driven_high"`, `"pulled_or_driven_low"` | 100 ms |
| `short_scan` | `pins` (R): 2..16 GPIOs | `shorts`: array of `[a,b]` pairs that follow each other; `stuck_low`: pins that read 0 with pull-up; `stuck_high`: pins that read 1 with pull-down | 1 000 ms |
| `adc_read` | `pin` (R); `samples` 1..256 [32]; `atten_db`: 0, 2.5, 6, 11 [11] | `mv` (mean, calibrated), `mv_min`, `mv_max`, `raw` (mean), `clipped` (true if outside the usable range for that attenuation) | 500 ms |
| `wait_edge` | `pin` (R); `pull` (R); `edge` (R): `"rising"`, `"falling"`, `"both"`; `timeout_ms` 100..30000 [10000]; `glitch_us` 0..10000 [2000] | `idle_level` (level before waiting), `edge_seen` (bool), `t_ms` (time to first edge, or `null`), `edge_count` (accepted edges in the 500 ms after the first) | `timeout_ms` + 600 ms |

`line_probe` reads the pin once with the internal pull-up and once with the pull-down. Different readings mean nothing external holds the line. On input-only pins it answers `E_NO_INTERNAL_PULL`.

`short_scan` drives each listed pin low in turn through its own output while the others are inputs with pull-ups, and reports which others follow. It must never drive two pins at once, and it must skip input-only pins as drivers (they are still read).

### 8.3 I2C

| `cmd` | Parameters | `res` | Max |
|---|---|---|---|
| `i2c_scan` | `sda` (R), `scl` (R); `khz` 10..400 [100] | `found`: array of `"0x.."` strings; `bus`: `"ok"`, `"sda_low"`, `"scl_low"`, `"no_pullups"` | 2 000 ms |
| `i2c_id` | `sda` (R), `scl` (R); `addresses` (R): array of `"0x.."`; `reg` (R) `"0x.."`; `len` 1..4 [1]; `khz` [100] | `bus`; `found`: addresses that answered; `address`: the first that answered, or `null`; `data`: bytes read from `reg` as `"0x.."` strings, or `null` | 1 000 ms |
| `i2c_read` | `sda` (R), `scl` (R), `address` (R), `reg` (R), `len` 1..32 (R) | `data` | 500 ms |
| `oled_pattern` | `sda` (R), `scl` (R); `addresses` (R); `width` [128]; `height` [64]; `pattern`: `"border-and-text"`, `"checker"`, `"blank"` [`border-and-text`]; `hold_ms` 0..60000 [0 = until the next command that uses these pins] | `bus`, `found`, `address` | 1 500 ms |

- Before any I2C transaction the board must check the idle bus: both lines released should read high. `sda_low` / `scl_low` mean a line is stuck. `no_pullups` means a line reads low with internal pull-ups off and high with them on (nothing external is pulling up).
- The board uses its internal pull-ups during I2C so a bus with weak or missing pull-ups can still be probed at 100 kHz, but it must report `no_pullups` truthfully.
- There is no general `i2c_write`. Writes happen only inside named commands.

### 8.4 HX711

| `cmd` | Parameters | `res` | Max |
|---|---|---|---|
| `hx711_read` | `dout` (R), `sck` (R); `samples` 1..80 [10]; `gain`: 128, 64 or 32 [128]; `ready_timeout_ms` 100..3000 [1000] | `ready` (bool); `ready_ms` (time until DOUT first went low, or `null`); `samples` (array of signed 24-bit integers); `mean`; `noise_pp` (max − min); `saturated` (any sample at 8388607 or −8388608); `stuck` (all samples identical); `samples_per_s` (measured, 1 decimal) | `ready_timeout_ms` + `samples` × 150 ms |

- `sck` must idle low. The board must never leave `sck` high for more than 50 µs while clocking (interrupts off around each bit), because 60 µs high puts the HX711 to sleep.
- `ready:false` is a normal `ok:true` response with `samples: []`. It is a measurement, not an error.
- The first sample after power-up or a gain change is discarded.

### 8.5 Pulses

| `cmd` | Parameters | `res` | Max |
|---|---|---|---|
| `pulse_echo` | `trig` (R), `echo` (R); `trig_us` 5..1000 [10]; `timeout_ms` 10..200 [60]; `repeats` 1..20 [5]; `gap_ms` 20..500 [60] | `echoes_us`: array, one per repeat, the high time of `echo` or `null` on timeout; `valid` (count of non-null); `echo_idle_level` (level of `echo` before the first trigger) | `repeats` × (`timeout_ms` + `gap_ms`) + 200 ms |
| `count_pulses` | see section 9 | see section 9 | `window_ms` + 500 ms |

`echo_idle_level: 1` means the echo line is stuck high before any trigger (wiring fault, missing divider bottom resistor).

### 8.6 Servo

| `cmd` | Parameters | `res` | Max |
|---|---|---|---|
| `servo_write` | `pin` (R); `us` (R) 500..2500; `hold_ms` 100..5000 [1000] | `us` | 100 ms |
| `servo_sweep` | `pin` (R); `from_us` (R), `to_us` (R), each 500..2500; `step_us` 5..200 [20]; `step_ms` 5..200 [20]; `end_us` [1500] | `steps` (count), `done` (bool) — sent after the sweep there and back and the move to `end_us` | 30 s |

- Pulses repeat at 50 Hz. After the command the pin is released, so the servo relaxes.
- If the board browns out during a sweep it resets; the host sees a `boot` event with `reset_reason: "brownout"` in place of the response. The host must treat that as the test result "supply cannot carry the servo".

### 8.7 Config and run mode

| `cmd` | Parameters | `res` | Max |
|---|---|---|---|
| `config_set` | `config` (R): object, section 10; `autostart` (bool) [true] | `stored` (bool), `bytes`, `plan_hash`, `pins_echo`: array of `{ref, role, gpio}` exactly as the board parsed them | 2 000 ms |
| `config_get` | — | `config` (or `null`), `autostart`, `pins_echo` | 500 ms |
| `config_clear` | — | `cleared` (bool) | 1 000 ms |
| `read_now` | `refs`: array of refs [all] | `values`: object of `"<ref>.<reading>"` → number or `null` | 3 000 ms |
| `cal_set` | `ref` (R); `kind` (R): `"two-point"` with `raw_lo`, `raw_hi`, `out_lo`, `out_hi`; or `"tare-and-scale"` with `offset`, `scale` | `stored` | 1 000 ms |

- `config_set` must validate everything before storing: every GPIO against the pin policy (strapping pins are refused here with no override), every driver name, every reference between rules and devices. Nothing is stored on failure, and the previous config stays.
- `config_set` is allowed only in `test` mode.
- Storage is non-volatile and survives power loss. A half-written config must never be loaded: write to a spare slot, verify by reading back, then switch.

## 9. `count_pulses`

Counts edges on one pin for a fixed window. Used to prove that a Hall, inductive or optical pulse sensor is alive and wired, and to identify an unknown wheel-speed or RPM sensor.

**Request**

```json
{"id":7,"cmd":"count_pulses","pin":27,"pull":"up","edge":"falling","window_ms":3000,"glitch_us":200,"progress_ms":250,"stop_after":0}
```

| Parameter | Type and range | Default | Meaning |
|---|---|---|---|
| `pin` (R) | GPIO, input-capable | — | The signal pin. |
| `pull` (R) | `"up"`, `"down"`, `"none"` | — | Internal pull during the count. Required, so the choice is always deliberate. `"up"` suits open-collector (NPN) sensors with no external resistor. Use `"none"` when the plan has an external pull-up. Input-only pins accept only `"none"`. |
| `edge` | `"rising"`, `"falling"`, `"both"` | `"falling"` | Which edges count. |
| `window_ms` | 10..10000 | 2000 | Counting time. |
| `glitch_us` | 0..10000 | 100 | An edge is rejected if it comes sooner than this after the previous accepted edge. |
| `progress_ms` | 0, or 100..1000 | 0 | If not 0, send a `pulses` event at this interval. |
| `stop_after` | 0..1000000 | 0 | If not 0, finish as soon as this many edges are accepted. |

**Progress event** (only when `progress_ms` > 0)

```json
{"evt":"pulses","id":7,"count":18,"t_ms":1250,"level":1}
```

**Response**

```json
{"id":7,"ok":true,"res":{
  "count":42,
  "elapsed_ms":3000,
  "hz":14.0,
  "period_us":{"min":70120,"avg":71400,"max":73010},
  "first_edge_ms":112,
  "level_start":1,
  "level_end":1,
  "rejected":3,
  "stuck":null,
  "overflow":false
}}
```

| Field | Meaning |
|---|---|
| `count` | Accepted edges of the chosen kind. |
| `elapsed_ms` | Actual counting time. Equals `window_ms` unless `stop_after` ended it early. |
| `hz` | `count` × 1000 / `elapsed_ms`, one decimal. For `edge:"both"` it is half of that, so it is still pulses per second. |
| `period_us` | Min, mean and max time between consecutive accepted edges of the same direction. `null` when fewer than 2 such edges were seen. |
| `first_edge_ms` | Time from start to the first accepted edge, or `null`. |
| `level_start`, `level_end` | Pin level when counting began and ended. |
| `rejected` | Edges discarded by `glitch_us`. A large number means contact bounce or noise. |
| `stuck` | When `count` is 0: `"high"` or `"low"`, the level seen throughout. Otherwise `null`. |
| `overflow` | `true` if edges arrived faster than the board can timestamp. Then `count` is a lower bound and `period_us` is `null`. |

**Board requirements**

- `count` must be exact for edge rates up to 10 000 per second with `glitch_us` at or below 50.
- Timestamps must have a resolution of 10 µs or better.
- The pin and its pull are released to the safe state before the response is sent.
- The command must not block `ping` or `cancel`.

**Errors:** `E_PIN_FORBIDDEN`, `E_PIN_STRAPPING`, `E_NO_INTERNAL_PULL`, `E_BAD_PARAM`, `E_BUSY`, `E_CANCELLED` (with the partial result in `err.detail`).

**How the host reads the result** (from the part card's pass criteria, e.g. `min_count`):

| Result | Meaning for the user |
|---|---|
| `count` ≥ required | Sensor is alive and wired. |
| `count` 0, `stuck:"high"` | The sensor never pulled the line low: target not passing the sensor, gap too wide, sensor unpowered, or signal wire on the wrong pin. |
| `count` 0, `stuck:"low"` | Line held low: signal shorted to GND, an NPN sensor permanently on (target parked in front of it), or a PNP sensor with no pull-down. |
| `rejected` much larger than `count` | Bounce or noise: mechanical switch, long unshielded wire, missing pull-up. |
| `overflow:true` | Signal faster than expected: wrong pin (a clock or PWM line), or mains pickup on a floating wire. |

## 10. Run-mode config

The host derives this object from the plan and the build. It is the only project-specific data the board ever receives.

```json
{
  "plan_hash": "sha256:9f2c…",
  "title": "Plant alarm",
  "rev": "A",
  "sample_ms": 2000,
  "devices": [
    {"ref":"U1","driver":"adc","pins":{"signal":34},"opts":{"atten_db":11},"readings":["moisture_mv","moisture_pct"]},
    {"ref":"BZ1","driver":"digital-out","pins":{"signal":25},"opts":{"active":"low"}},
    {"ref":"LED1","driver":"digital-out","pins":{"signal":26},"opts":{"active":"high"}},
    {"ref":"SW1","driver":"digital-in","pins":{"signal":27},"opts":{"pull":"up","active":"low","debounce_ms":20}}
  ],
  "rules": [
    {"when":{"reading":"U1.moisture_pct","op":"lt","value":30,"for_ms":10000},
     "then":[{"target":"LED1","action":"on"},{"target":"BZ1","action":"beep","params":{"on_ms":200,"off_ms":1800,"count":0}}],
     "otherwise":[{"target":"LED1","action":"off"},{"target":"BZ1","action":"off"}]}
  ],
  "display": []
}
```

- `driver` is one of the part card `runtime.driver` values: `adc`, `digital-in`, `digital-out`, `pwm-servo`, `pulse-echo`, `pulse-count`, `hx711`, `i2c-generic`, `bme280`, `ssd1306`.
- `pins` keys by driver: `adc`, `digital-in`, `digital-out`, `pwm-servo`, `pulse-count` → `signal`; `pulse-echo` → `trig`, `echo`; `hx711` → `dout`, `sck`; I2C drivers → `sda`, `scl` (plus `address` in `opts`).
- `rules` and `display` have the same shape as `behavior.rules` and `behavior.display` in the IGOR Plan schema. Limits: 12 devices, 8 rules, 2 displays, 12 000 bytes as one line.
- `plan_hash` is the host's SHA-256 of the canonical plan JSON. The board stores and returns it; it does not compute it.
- In run mode the board must drive every output device to its inactive level before the first sample, and must apply `otherwise` actions when a rule's condition is false.

**Pin sync (property P14).** After `config_set`, the host must compare `pins_echo` with the build's pin map, entry by entry, and `plan_hash` with its own. Any difference: send `config_clear`, stay in test mode, and report a blocker. The same comparison runs against `config_get` each time the host connects to a board that reports a stored config.

**Run-mode events**

```json
{"evt":"reading","t_ms":120000,"values":{"U1.moisture_pct":27.5,"U1.moisture_mv":2110,"SW1.pressed":0}}
{"evt":"rule","t_ms":130000,"index":0,"state":true}
{"evt":"fault","t_ms":131000,"ref":"U1","code":"E_DEVICE_SILENT"}
```

`reading` is sent every `sample_ms`. A device that stops answering yields `null` for its values and one `fault` event; outputs driven by rules that depend on it go to their inactive level.

## 11. Self-test methods → commands

Part cards name a `self_test.method` and `command`. The host fills in GPIO numbers from the build and copies the card's `params`.

| Card `method` | Command(s) | Host adds | Host decides pass from |
|---|---|---|---|
| `i2c-id` | `i2c_id` | `sda`, `scl` | `address` in `found_one_of`, `data[0]` in `id_one_of` |
| `i2c-ack-then-observe` | `oled_pattern` | `sda`, `scl` | `address` found, then the user's yes |
| `hx711-read` | `hx711_read` twice (at rest, while pressed) | `dout`, `sck` | `ready`, not `saturated`, not `stuck`, noise limit, press delta |
| `pulse-echo` | `pulse_echo` | `trig`, `echo` | enough echoes inside the range |
| `count-pulses` | `count_pulses` | `pin`, `pull` from the plan | `count` ≥ minimum |
| `adc-range` | `adc_read` once per phase | `pin` | each phase's range and the drop between phases |
| `digital-edge-prompt` | `wait_edge` | `pin` | `idle_level`, `edge_seen` |
| `output-observe` | `gpio_pulse` | `pin`, `active` from the build | the user's yes |
| `servo-sweep-observe` | `servo_sweep` | `pin` | the user's yes, and no `brownout` boot event |

Before each stage's self-test the host should run `short_scan` on that stage's signal pins and `line_probe` on any pin that is supposed to have an external pull-up.

## 12. Error codes

| Code | Meaning |
|---|---|
| `E_BAD_JSON` | Line was not a JSON object. `id` is `null`. |
| `E_UNKNOWN_CMD` | Command name not known to this firmware. |
| `E_BAD_PARAM` | Missing, mistyped or out-of-range parameter. `detail.param` names it. |
| `E_BUSY` | Another command is running. |
| `E_CANCELLED` | The command was cancelled. `detail` holds partial results. |
| `E_WRONG_MODE` | Command not allowed in the current mode. |
| `E_PIN_FORBIDDEN` | GPIO is never usable on this board. |
| `E_PIN_INPUT_ONLY` | Output requested on an input-only GPIO. |
| `E_NO_INTERNAL_PULL` | Pull requested on a GPIO that has none. |
| `E_PIN_STRAPPING` | Strapping GPIO without `allow_strapping`. |
| `E_NO_CONFIG` | Run mode requested with no valid stored config. |
| `E_CONFIG_INVALID` | `config_set` failed validation. `detail.path` and `detail.reason` say where. |
| `E_STORAGE` | Non-volatile storage failed. |
| `E_DEVICE_SILENT` | Run mode: a device stopped answering. |
| `E_DEVICE_ID` | Run mode, `fault` event only: an `i2c-generic` device answered with an identity outside `opts.id.expect` (section 16, C-01). |
| `E_INTERNAL` | Firmware bug. `detail` carries a short diagnostic. |

A bus that does not answer, an HX711 that is not ready, an echo that times out: these are **results** (`ok:true`), not errors. Errors are for requests the board could not or would not carry out.

## 13. Versioning

- `proto` (major) changes only for breaking changes: a removed command or field, a changed meaning, a changed unit.
- `proto_minor` increases when commands or fields are added.
- The host must read `caps` from `hello` and must not send a command that is not listed.
- The firmware manifest in `public/firmware/manifest.json` carries `fw_version`, `proto`, `proto_minor` and the binary's SHA-256.

## 14. Contract tests

Host-side tests run `src/bridge` against a scripted fake board. Firmware-side tests run the firmware's command dispatcher natively (PlatformIO `native` env) against scripted requests, with pins mocked. Each row is at least one test on each side where both columns apply.

| Id | Statement | Host | Board |
|---|---|---|---|
| CT-01 | Non-JSON lines before `boot` are ignored and do not break the session. | ✓ | |
| CT-02 | Exactly one response per request, with the same `id`. | ✓ | ✓ |
| CT-03 | Unknown fields in requests and responses are ignored. | ✓ | ✓ |
| CT-04 | A second command while one runs gets `E_BUSY`; `ping` and `cancel` still work. | ✓ | ✓ |
| CT-05 | Every command answers within its maximum duration. | | ✓ |
| CT-06 | Host times out at maximum + 1 000 ms, sends `cancel`, then reports link lost. | ✓ | |
| CT-07 | For every command and every forbidden GPIO: `E_PIN_FORBIDDEN`, and no pin changes state. | | ✓ |
| CT-08 | Output or pull on GPIO 34, 35, 36, 39 is refused with the right code. | | ✓ |
| CT-09 | Strapping GPIOs are refused without `allow_strapping`, and always in `config_set`. | | ✓ |
| CT-10 | After any command, success or error or cancel, all pins are in the safe state. | | ✓ |
| CT-11 | Host silent for 10 s with a pin held → pins released and `released` event sent. | | ✓ |
| CT-12 | `count_pulses`: exact count for generated trains from 1 Hz to 10 kHz; `glitch_us` rejects injected glitches; `stuck` is correct for constant levels. | | ✓ |
| CT-13 | `count_pulses`: `pull:"up"` on an input-only GPIO → `E_NO_INTERNAL_PULL`. | | ✓ |
| CT-14 | `hx711_read`: `sck` never high for more than 50 µs; not-ready is `ok:true`, `ready:false`. | | ✓ |
| CT-15 | `config_set` with any invalid field stores nothing and keeps the old config. | | ✓ |
| CT-16 | `pins_echo` equals the pins in the config that was sent, for random valid configs. | ✓ | ✓ |
| CT-17 | Host refuses to enter run mode when `pins_echo` or `plan_hash` differ from the build (P14). | ✓ | |
| CT-18 | `proto` mismatch: host sends no test command and offers reflash. | ✓ | |
| CT-19 | A `boot` event with `reset_reason:"brownout"` during `servo_sweep` becomes a failed self-test with the brownout hint, not a link error. | ✓ | |
| CT-20 | Power loss during `config_set` never yields a loadable half config. | | ✓ |
| CT-21 | Run mode drives all outputs inactive before the first sample and on `E_DEVICE_SILENT`. | | ✓ |
| CT-22 | Every `self_test.command` named by any card in `data/parts/` exists in `caps`. | ✓ | ✓ |

## 15. Open points (decide in spec 6)

- Whether `oled_pattern` should also support SH1106, so the lookalike can be identified rather than only suspected.
- ~~Whether `i2c-generic` run-mode devices need a write step.~~ Decided in section 16, C-01: declarative `init` / `id` / `reads` steps from the card's `runtime.i2c`, no general write.
- Baud rate: 115200 is chosen so boot ROM text stays readable. A faster rate is not needed for any command here.

## 16. Clarifications to v1 (2026-11-29)

Decided by the director as the contract's author, from the questions file (`firmware-protocol-questions.md`, B-01 to B-18 from the bridge, F-01 to F-15 from the firmware). Where the two sides differed, the stricter or safer reading won; where they agreed, that reading is now the contract. These additions raise `proto_minor` to 1 (`proto` stays 1). Firmware `fw_version` 0.2.0 implements them. Both sides are tested against them: the firmware natively, the bridge against the simulator, and `tests/contract/firmware-sim-agreement.test.ts` replays the firmware's scripted session against the simulator and requires the same answers.

**C-01. Declarative I2C steps for `i2c-generic` (F-01; open point 2 of section 15).** There is still no general `i2c_write`. An `i2c-generic` device may carry, in `opts`:

| Key | Shape | Meaning |
|---|---|---|
| `init` | at most 4 of `{reg, value}`, each `"0x.."` | Single-byte register writes, done once before the first read and again after the device was silent and answers again. |
| `init_delay_ms` | 0..500 [0] | Wait after `init`. |
| `id` | `{reg, expect}`; `expect` 1..4 bytes | After `init`, read one byte from `reg`; a value outside `expect` means the wrong chip. |
| `reads` | at most 8 of `{reading, reg, len (1, 2 or 4) [2], signed [true], big_endian [true], scale [1], offset [0]}` | value = raw × `scale` + `offset`, rounded to 3 decimals. Every reading of the device must have a `reads` entry (`E_CONFIG_INVALID`, `unknown_reading`). |

`config_set` validates every byte before storing; the board writes only these bytes, only to `opts.address`. A wrong identity gives one `fault` event with `code: "E_DEVICE_ID"`, its readings are `null`, and outputs that depend on them go inactive, exactly as for `E_DEVICE_SILENT`. The data comes from the new optional part-card field `runtime.i2c` (`origin`, `init`, `init_delay_ms`, `check_id`, `reads`); with `check_id: true` the host copies `interface.id_register` into `opts.id`, so the expected value is written once, on the card (`src/bridge/card-runtime.ts`).

**C-02. `config_get` returns a summary (F-02; replaces B-02).** `res.config` is `null` or `{plan_hash, rev, title, sample_ms, bytes}`, never the stored body; `bytes` is the size of the stored config text. The 4 096-byte board line limit of section 2 stands without exception, and the host refuses longer board lines.

**C-03. `adc_read.clipped` per attenuation (F-03; replaces B-08).** The board profile carries `gpio_electrical.adc.attenuations` (optional, `origin: "ai-draft"`, hand check `adc-attenuation-ranges`): for each attenuation `usable_min_mv`, `usable_max_mv` and `full_scale_mv`. `clipped` is true when any sample is below the usable minimum or above the usable maximum for the requested attenuation. With no row for that attenuation, `clipped` reports saturation only (a raw sample of 0 or the top count). The firmware reads the table from `pins_generated.h` (written by `scripts/gen-firmware-pins.ts`), the simulator from the profile; neither holds the numbers in code.

**C-04. `release_all` in run mode (F-04, B-05).** Accepted in both modes; refused with `E_BUSY` while a command runs. In run mode it also stops run mode: the response is `{released, mode: "test"}` and the board is in test mode afterwards (the stored config and `autostart` are unchanged). In test mode the response is `{released}`.

**C-05. `oled_pattern` (F-05; replaces B-10).** The board sends the picture, then returns SDA and SCL to the safe state before the response, so CT-10 holds with no exception. The response adds `drawn` (bool). `hold_ms` > 0 sets a display-off timer, dropped if another command uses SDA or SCL or on `release_all`; while it runs it counts as held for the 10 s silence rule, and the silence release drops it without sending display-off. `hold_ms` 0 sets nothing and the picture stays.

**C-06. Calibrations (F-06, B-11).** `two-point` is for `adc` devices and maps every reading not ending in `_mv`; `tare-and-scale` is for `hx711` devices, `(raw − offset) × scale`, on every reading except `raw`. A reading that needs a calibration is `null` until one is stored (fail closed; no percentage is derived from a fixed voltage). A kind that does not suit the driver is `E_BAD_PARAM` with `detail {param: "kind", reason: "driver", driver}`; `raw_lo = raw_hi` and `scale = 0` are `E_BAD_PARAM`. The run-mode `tare` action changes the offset in RAM only.

**C-07. I2C bus check (F-07).** "Pull-ups off" is read with the internal pull-down on. A bus reported `no_pullups` is still probed, with the internal pull-ups, at the requested `khz`.

**C-08. Rules (F-08).** A rule acts and sends its `rule` event only when its state changes. A condition with a `null` reading makes the state unknown: the event carries `state: false, unknown: true`, and every output that rule drives goes to its inactive level. `when` may nest `all` / `any` (2 to 4 children, depth 3, 48 conditions in all). Run mode samples once at once on entry, then every `sample_ms`.

**C-09. Result details (F-09, B-03, B-06, B-09).** `wait_edge.edge_count` includes the first edge. `short_scan` reads input-only pins without a pull, never drives them and never lists them as stuck; `shorts` pairs are in request order. `count_pulses.stuck` is `null` when `count` is 0 but the level changed. `i2c_read` adds `bus`. `E_BUSY.detail.running` is the running request's `id`. In `E_CONFIG_INVALID`, `reason` is an error-code name for a refused GPIO (B-03) and otherwise one of the firmware's words (`missing`, `type`, `value`, `range`, `length`, `duplicate`, `unknown_role`, `unknown_driver`, `unknown_device`, `unknown_reading`, `unknown_action`, `no_readings`, `address_in_use`, `too_many_pulse_inputs`, `too_large`, ...); paths have no `config.` prefix (`devices[1].pins.signal`). Hex goes out lower case and is accepted in either case. An absent `rev` or `title` is `null` in `hello.config` and `config_get.config` (B-12).

**C-10. Holds and silence (F-10).** A command that uses a held pin ends that hold first; holds on other pins survive. The 10 s silence rule runs only between commands and only in test mode.

**C-11. An `id` still in flight (F-11).** A request whose `id` equals the running request's gets `E_BAD_PARAM` with `id: null` and `detail {param: "id", reason: "in_flight", value}`, so the running request never sees two responses.

**C-12. Stored size (F-12).** The board stores the exact config text in two NVS slots and reads it back before switching. A stored record (the config text plus a small wrapper) is at most 6 000 bytes; a larger config is `E_CONFIG_INVALID` with `detail {path: "", reason: "too_large", max_bytes: 6000}` and nothing is stored. The 12 000-byte host line limit still applies to the request line. Real plans are 1 to 2 KB.

**C-13. Config validation is the firmware's (B-13 widened).** In addition to section 8.7: `ref` matches `^[A-Z]{1,3}[0-9]{1,2}$`; reading ids `^[a-z][a-z0-9_]*$`, at most 31 characters, at most 8 per device; `plan_hash` 1..80 bytes, `title` ≤ 64, `rev` ≤ 8; `sample_ms` 50..600 000 [1 000]; `devices` 1..12; at most 3 `pulse-count` inputs; I2C devices may share a bus only with different addresses; a rule's `reading` must name a declared reading of its device; actions must suit the target's driver (`digital-out`: `on`, `off`, `beep`/`blink` with `on_ms`, `off_ms`, `count`, `mute` with `for_s`; `pwm-servo`: `release`, `set_angle`; `ssd1306`: `show`, `clear`; `hx711`: `tare`); `display` targets an `ssd1306` with 1..4 lines of ≤ 48 bytes and `{REF.reading[:d]}` placeholders. The simulator's validator is a port of the firmware's (`src/bridge/sim-config.ts`).

**C-14. Values the board will not invent (F-14).** `pwm-servo` needs `opts.min_us` and `opts.max_us` (from the card); a `pulse-echo` reading not ending in `_us` needs `opts.us_per_unit` (from the card). Without them `config_set` is `E_CONFIG_INVALID`.

**C-15. Known limits (F-13, F-15).** Decimal numbers in a config are kept to about 7 significant digits. In run mode a `ping` can answer up to about 300 ms late while a sample is taken; that is inside the host's timeout (maximum + 1 000 ms) and is accepted for v1.

**C-16. Agreed as written.** B-01, B-04, B-07, B-14, B-15, B-16, B-17 and B-18 are confirmed as the contract's reading.

