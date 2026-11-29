# Firmware protocol: questions and choices

Append-only. Each entry is a point where `firmware-serial-protocol.md` is ambiguous, with the choice made so far. The contract itself is not edited here. The bridge agent writes `B-nn`; the firmware agent writes `F-nn`. On a rebase conflict keep both sides.

Status words: **chosen** (implemented, waiting for a decision), **open** (needs the director or Kiro), **resolved** (decided; the outcome is in the contract, section 16 "Clarifications to v1", under the C-number given).

## Bridge side (2026-11-29, Claude Sonnet 5.5 bridge agent)

**B-01. A pin number that is not a sensible GPIO.** Section 6 says any number not on the headers is `E_PIN_FORBIDDEN`. Choice (stricter): a non-integer or negative pin, or a pin that is not a JSON number, is `E_BAD_PARAM`; any integer 0 or above that is off the headers (20, 24, 28 to 31, 37, 38, 40, 99, 1000) is `E_PIN_FORBIDDEN`. Status: resolved 2026-11-29: kept as written (C-16).

**B-02. Line limit 4 096 bytes (board to host) against `config_get`.** `config_get` returns the whole stored config, which may be up to 12 000 bytes. Choice: the simulator sends it in one line; the host accepts board lines up to 16 384 bytes. Alternative: cap stored configs at about 3 500 bytes, or make `config_get` return a hash only. Status: resolved 2026-11-29: replaced by F-02; `config_get` returns a summary and the host accepts board lines up to 4 096 bytes only (C-02).

**B-03. Which error code does `config_set` use for a bad pin.** Section 8.7 says strapping pins are "refused here with no override" and section 12 says `E_CONFIG_INVALID` carries `detail.path` and `detail.reason`. Choice: `E_CONFIG_INVALID`, with `detail: {path, reason, pin}` where `reason` is the pin error name (`"E_PIN_FORBIDDEN"`, `"E_PIN_INPUT_ONLY"`, `"E_PIN_STRAPPING"`, `"E_NO_INTERNAL_PULL"`, or `"E_BAD_PARAM"` for a GPIO used twice or an ADC role on a pin with no ADC) and `path` like `devices[1].pins.signal`. Other reasons are short snake_case words (`unknown_driver`, `missing_pin`, `duplicate_ref`, `unknown_ref`, `bad_op`). The host builds user text from `err.code` only. Status: resolved 2026-11-29: kept; non-pin reasons are the firmware's words, paths have no `config.` prefix (C-09).

**B-04. Order of checks.** Choice: bad JSON, then unknown command, then `E_BUSY`, then `E_WRONG_MODE`, then `E_BAD_PARAM` (shape and range), then the same GPIO used twice (`E_BAD_PARAM`), then `E_PIN_FORBIDDEN` for every pin of the request, then `E_PIN_INPUT_ONLY` / `E_NO_INTERNAL_PULL`, then `E_PIN_STRAPPING`. So a request with two equal forbidden pins answers `E_BAD_PARAM`, and a forbidden pin beats a strapping one. Status: resolved 2026-11-29: kept as written (C-16).

**B-05. Modes for commands the contract does not list.** `cancel` and `release_all` work in both modes (`release_all` while a command runs is `E_BUSY`). `config_clear` is test mode only (`E_WRONG_MODE` in run mode), like `config_set`. Status: resolved 2026-11-29: kept, with F-04 for run mode (C-04).

**B-06. Ranges the contract leaves open.** `count_pulses.progress_ms`: 0, or 100 to 1000, so 1 to 99 is `E_BAD_PARAM`. `servo_sweep.end_us`: 500 to 2500. `oled_pattern.width`/`height`: 1 to 256. `addresses`: 1 to 16 entries, each `"0x"` plus two hex digits. `reg`, `address`, data bytes: the same format, upper or lower case accepted, lower case sent. Status: resolved 2026-11-29: kept (C-09).

**B-07. `servo_sweep` length and `steps`.** `steps` = 2k + 2, with k = ceil(|to_us - from_us| / step_us): k+1 positions there, k back, one move to `end_us`. A sweep whose `steps` x `step_ms` exceeds 30 000 ms is `E_BAD_PARAM` (`detail.param` `"step_ms"`), because the contract caps the command at 30 s but the parameter ranges allow 160 s. Status: resolved 2026-11-29: kept as written (C-16).

**B-08. `adc_read` details.** A pin with no ADC channel (for example 23) is `E_BAD_PARAM`. The contract gives a usable range only for 11 dB (150 to 2450 mV in the board profile); for 0, 2.5 and 6 dB the simulator scales the upper limit by full-scale 1100, 1500, 2200 and 3900 mV, which is an ESP32 fact held in the simulator only. Status: resolved 2026-11-29: replaced by F-03; the ranges live in the board profile, not in code (C-03).

**B-09. Results for "nothing there".** `i2c_read` with no device answering: `ok:true`, `data:null`. `i2c_id` with no device, or a device that lacks the register: `data:null`, `address:null` if none answered. `hx711_read` not ready: `ready:false`, `ready_ms:null`, `samples:[]`, `mean:0`, `noise_pp:0`, `saturated:false`, `stuck:false`, `samples_per_s:0`. The host's result check requires all of these fields to be present. Status: resolved 2026-11-29: kept; `i2c_read` also carries `bus` (C-09).

**B-10. `oled_pattern` hold against the safe state.** Section 6 allows timed holds only for `gpio_write` and `servo_write`, and CT-10 says all pins are safe after every command, but section 8.3 says `hold_ms` 0 means "until the next command that uses these pins". Also, the 10 s silence rule (CT-11) can only fire for holds longer than 5 s, and only `oled_pattern` (up to 60 s, or 0) can hold that long. Choice: `oled_pattern` holds SDA and SCL (with internal pull-ups) for `hold_ms`, or until the next command that uses either pin, `release_all`, or 10 s of host silence. Status: resolved 2026-11-29: replaced by F-05 (C-05).

**B-11. `cal_set`.** Needs a stored config (`E_NO_CONFIG`) and a known ref (`E_BAD_PARAM`, `detail.param` `"ref"`). `two-point` maps linearly from (`raw_lo`, `raw_hi`) to (`out_lo`, `out_hi`); `tare-and-scale` gives `(raw - offset) * scale`. Both are applied to every numeric reading of that ref. Status: resolved 2026-11-29: narrowed by F-06, the stricter reading (C-06).

**B-12. Shapes of `hello.config` and `config_get`.** `hello.config` is `null` or `{plan_hash, rev, title}`, where `rev` and `title` may be `null` or absent. `config_get` with nothing stored: `{config:null, autostart:false, pins_echo:[]}`. Status: resolved 2026-11-29: kept; the firmware now sends `null` for an absent `rev` or `title`; `config_get.config` is the summary of C-02.

**B-13. What `config_set` validates.** `plan_hash` non-empty string; `devices` at most 12; unique non-empty `ref`; `driver` from the list; `pins` has exactly the keys of that driver (section 10), integers; I2C drivers need `opts.address` (`"0x.."`); ADC drivers need an ADC pin; the same GPIO twice is refused except the identical SDA/SCL pair shared by I2C devices; `rules` at most 8, each with `when.reading` as `"REF.name"` for a known ref, `when.op` one of `lt le gt ge eq ne`, numeric `when.value`, optional integer `for_ms`, and `then`/`otherwise` actions whose `target` is a known ref; `display` at most 2 objects. `pins_echo` lists each device's pins in the order they appear in the JSON object. The host compares order-insensitively, by `ref` and `role`. Status: resolved 2026-11-29: widened to the firmware's stricter validation; the simulator's validator is now a port of the firmware's (C-13).

**B-14. What the host tolerates.** Unknown fields, unknown event names and unknown error codes of the form `E_[A-Z0-9_]+` are tolerated. A known event or response that breaks its shape (wrong type, missing field, a `reset_reason` outside the list) is dropped and reported through `onIssue`; if it was the answer to a request, that request times out. Status: resolved 2026-11-29: kept as written (C-16).

**B-15. Host line longer than 12 000 bytes.** The simulator answers `E_BAD_JSON` with `id:null` and `detail.reason` `"line_too_long"`. The host refuses to send such a line (`CodecError` `line_too_long`). Status: resolved 2026-11-29: kept as written (C-16).

**B-16. A `boot` event while commands are in flight.** The client resolves every in-flight request with `{ok:false, kind:"reset", boot}` (not an error, not a lost link) and keeps the session. Status: resolved 2026-11-29: kept as written (C-16).

**B-17. "Link lost" after a timeout.** The host sends `cancel` at maximum + 1 000 ms. If the board answers `cancel` the link is alive: the original request rejects with `LinkError` kind `timeout`. If `cancel` gets no answer within 1 000 ms the link is lost and everything rejects with `link_lost`. A timeout of `ping` or `cancel` themselves is a lost link at once. Status: resolved 2026-11-29: kept as written (C-16).

**B-18. Handshake.** After `boot` (or after `hello` if no `boot` came in 3 000 ms) the host always sends `hello` to read `caps`. A `proto` that differs from 1 in `boot` or `hello` blocks every command except `hello`, `ping`, `cancel`. Status: resolved 2026-11-29: kept as written (C-16).

## Firmware side (2026-11-29, Claude Opus 5.5 firmware agent)

Where the bridge already chose, the firmware follows: B-01, B-03 (detail `{path, reason, pin}`; a GPIO used twice or an ADC role on a pin with no ADC gives reason `"E_BAD_PARAM"`), B-04 (order of checks), B-05 (with F-04), B-06 (lower-case hex out, either case in; `addresses` 1 to 16; `width`/`height` 1 to 256), B-07, B-09, B-11 (formula), B-12, B-13, B-15. The entries below are new points, or the places where the firmware differs and why.

**F-01. Proposal for the open point in section 15: I2C devices that need a register write before they answer (MPU6050 `PWR_MGMT_1`).** Smallest addition inside protocol v1: declarative steps in the `opts` of an `i2c-generic` device in the run-mode config. No general `i2c_write` command, and no write outside run mode or `read_now`.

```json
{"ref":"U1","driver":"i2c-generic","pins":{"sda":21,"scl":22},
 "opts":{"address":"0x68",
         "init":[{"reg":"0x6b","value":"0x00"}], "init_delay_ms":10,
         "reads":[{"reading":"accel_x_g","reg":"0x3b","len":2,"signed":true,"scale":0.00006103515625},
                  {"reading":"temperature_c","reg":"0x41","len":2,"signed":true,"scale":0.0029411764705882353,"offset":36.53}]},
 "readings":["accel_x_g","temperature_c"]}
```

- `init`: at most 4 single-byte register writes, done once before the first read, and again after the device was silent and answers again (it may have been power-cycled). `init_delay_ms` 0 to 500 [0] after them.
- `reads`: at most 8. `len` 1, 2 or 4 [2]; `signed` [true]; `big_endian` [true]; value = raw × `scale` + `offset`. Every reading of an `i2c-generic` device must be named in `reads`, else `E_CONFIG_INVALID` reason `unknown_reading`.
- Every byte is validated by `config_set` before anything is stored, so the board writes only what the host showed it, and only to the address in `opts.address`.
- Where the data comes from: a new optional, additive part-card field `runtime.i2c` with the same three keys, copied by the host into `opts`. For the MPU6050 card: `init` `[{reg 0x6b, value 0x00}]`; reads `0x3b`/`0x3d`/`0x3f` scale 1/16384 (g at ±2 g), `0x43`/`0x45`/`0x47` scale 1/131 (deg/s at ±250 deg/s), `0x41` scale 1/340 offset 36.53 (datasheet register map; to be checked against the card's datasheet links by a person).
- Versioning: these are new fields inside `opts`, which v1 says to ignore when unknown, so `proto` stays 1. When the contract adopts it, `proto_minor` becomes 1; the firmware reports 0 until then.
- Implemented and tested in the firmware (`q1_*` native tests). Status: resolved 2026-11-29: accepted, plus an `id` check copied from the card's `interface.id_register` and the fault code `E_DEVICE_ID`; card field `runtime.i2c`; `proto_minor` 1 (C-01).

**F-02. `config_get` body (disagrees with B-02).** The contract caps board lines at 4 096 bytes, and a config may be 12 000. The firmware sends `config` as the config's identity, `{plan_hash, rev, title, sample_ms, bytes}`, never the body. The host's `verifyStoredConfig` uses only `config.plan_hash` and `pins_echo`, and the codec accepts any object, so the two interoperate. Proposal: the contract says `config_get.config` is that summary. Status: resolved 2026-11-29: accepted (C-02).

**F-03. `adc_read.clipped` at 0, 2.5 and 6 dB (differs from B-08).** The board profile gives a usable range only for 11 dB, and firmware values must come from the profile. At other attenuations the firmware reports `clipped` only for saturation (a raw sample of 0 or 4095). The simulator's full-scale table (1 100 / 1 500 / 2 200 / 3 900 mV) is a code constant. Proposal: add `gpio_electrical.adc.ranges` per attenuation to the board profile; `scripts/gen-firmware-pins.ts` then emits it and both sides agree. All card self-tests use 11 dB, where both already agree. Status: resolved 2026-11-29: accepted; field `gpio_electrical.adc.attenuations` with usable range and full scale per attenuation (C-03).

**F-04. `release_all` in run mode (B-05, detail).** Accepted in both modes. In run mode the rules would drive the outputs again at the next sample, so `release_all` also leaves run mode: the response is `{released, mode:"test"}` and the board is in test mode afterwards. Status: resolved 2026-11-29: accepted (C-04).

**F-05. `oled_pattern` holds (differs from B-10).** The firmware releases SDA and SCL to the safe state as soon as the picture is sent (the SSD1306 keeps its picture without the bus), so CT-10 holds with no exception. `hold_ms` > 0 sets a timer that sends display-off when it ends, or is dropped when another command uses either pin. While that timer runs it counts as held for the 10 s silence rule. `hold_ms` 0 leaves the picture and sets nothing. Difference the host can see: after `hold_ms` 0 and 10 s of silence the simulator sends `released`; the firmware does not. Status: resolved 2026-11-29: accepted; the simulator now does the same (C-05).

**F-06. Which readings a calibration changes (B-11 scope).** `two-point` applies to `adc` readings whose id does not end in `_mv`; `tare-and-scale` to `hx711` readings other than `raw`, as `(raw - offset) * scale`. Raw readings stay raw. A calibrated reading with no stored calibration is `null` (fail closed), where the simulator derives `_pct` from 3 300 mV. `cal_set` with a kind that does not suit the driver is `E_BAD_PARAM` (`detail.param` `"kind"`). The run-mode `tare` action changes the offset in RAM only. Status: resolved 2026-11-29: accepted, the stricter reading; the simulator follows (C-06).

**F-07. I2C bus check and speed.** "Pull-ups off" is measured with the internal pull-down on, so a floating line cannot read high by chance. A bus with `no_pullups` is still probed (with the internal pull-ups) at the requested `khz`; whether devices answer is then a physical result. Status: resolved 2026-11-29: accepted (C-07).

**F-08. A rule whose reading is `null`.** The `rule` event's `state` must be a boolean for the host, so it is `false` with an extra `"unknown":true`; every output that rule drives goes to its inactive level (section 10, CT-21). Status: resolved 2026-11-29: accepted; the simulator follows (C-08).

**F-09. Small result details.** `wait_edge.edge_count` includes the first edge (so it is at least 1 when `edge_seen`). `short_scan` reads input-only pins without a pull, never drives them, and never lists them as stuck. `count_pulses.stuck` is `null` when `count` is 0 but the level changed. An `i2c_read` adds `bus`. `oled_pattern` adds `drawn`. In `E_CONFIG_INVALID`, the non-pin `reason` words are the firmware's own (`missing`, `type`, `range`, `duplicate`, `unknown_device`, `unknown_reading`, `unknown_action`, ...), not the examples in B-03; the host reads only `err.code`. Status: resolved 2026-11-29: accepted; the simulator follows, including request-order `shorts` and `E_BUSY.detail.running` as the id (C-09).

**F-10. Holds and silence.** A new command that uses a held pin ends that hold first; holds survive commands on other pins. The 10 s silence rule runs only between commands and only in test mode: a host waiting on a 30 s `servo_sweep` is not silent, and run mode runs without a host. Status: resolved 2026-11-29: accepted; the simulator follows (C-10).

**F-11. An `id` reused while still in flight** (for example a `ping` with the running command's id) gets `E_BAD_PARAM` with `id:null` and `detail {param:"id", reason:"in_flight", value}`, so the running request never sees two responses. After the response, the id may be used again. Status: resolved 2026-11-29: accepted; the simulator follows (C-11).

**F-12. Storage size.** Records are written to NVS in two slots (`IGC1` header, sequence number, length, CRC-32), read back, and only then used; the newest valid slot wins at boot. The config is stored as the exact bytes the host sent (re-serializing would round numbers). The default NVS partition is 20 KB, so a stored record is limited to 6 000 bytes; a larger config is `E_CONFIG_INVALID` with `reason:"too_large"`. Real plans are about 1 to 2 KB. Status: resolved 2026-11-29: accepted, the stricter reading: 6 000-byte record cap, `too_large`; the simulator follows (C-12).

**F-13. Number precision.** ArduinoJson 7 keeps short decimals as 32-bit floats, so `value`, `scale`, `offset` and calibration numbers are exact to about 7 significant digits. Status: resolved 2026-11-29: accepted as a known limit (C-15).

**F-14. Values the firmware will not invent.** `pulse-echo` readings not ending in `_us` need `opts.us_per_unit` (58 for cm, from the HC-SR04 card); `pwm-servo` needs `opts.min_us` and `opts.max_us` (from the card's `pulse_min_us` / `pulse_max_us`). Without them `config_set` answers `E_CONFIG_INVALID`. Status: resolved 2026-11-29: accepted; the simulator follows (C-14).

**F-15. `ping` latency in run mode.** A run-mode sample can block for up to about 300 ms (HX711 wait, echo timeout, BME280 conversion), so a `ping` that arrives then can answer later than the 100 ms in section 8.1 (still well inside the host's maximum + 1 000 ms). Status: resolved 2026-11-29: accepted as a known limit for v1 (C-15).
