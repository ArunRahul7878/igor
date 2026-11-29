# Firmware protocol: questions and choices

Append-only. Each entry is a point where `firmware-serial-protocol.md` is ambiguous, with the choice made so far. The contract itself is not edited here. The bridge agent writes `B-nn`; the firmware agent writes `F-nn`. On a rebase conflict keep both sides.

Status words: **chosen** (implemented, waiting for a decision), **open** (needs the director or Kiro).

## Bridge side (2026-11-29, Claude Sonnet 5.5 bridge agent)

**B-01. A pin number that is not a sensible GPIO.** Section 6 says any number not on the headers is `E_PIN_FORBIDDEN`. Choice (stricter): a non-integer or negative pin, or a pin that is not a JSON number, is `E_BAD_PARAM`; any integer 0 or above that is off the headers (20, 24, 28 to 31, 37, 38, 40, 99, 1000) is `E_PIN_FORBIDDEN`. Status: chosen.

**B-02. Line limit 4 096 bytes (board to host) against `config_get`.** `config_get` returns the whole stored config, which may be up to 12 000 bytes. Choice: the simulator sends it in one line; the host accepts board lines up to 16 384 bytes. Alternative: cap stored configs at about 3 500 bytes, or make `config_get` return a hash only. Status: open.

**B-03. Which error code does `config_set` use for a bad pin.** Section 8.7 says strapping pins are "refused here with no override" and section 12 says `E_CONFIG_INVALID` carries `detail.path` and `detail.reason`. Choice: `E_CONFIG_INVALID`, with `detail: {path, reason, pin}` where `reason` is the pin error name (`"E_PIN_FORBIDDEN"`, `"E_PIN_INPUT_ONLY"`, `"E_PIN_STRAPPING"`, `"E_NO_INTERNAL_PULL"`, or `"E_BAD_PARAM"` for a GPIO used twice or an ADC role on a pin with no ADC) and `path` like `devices[1].pins.signal`. Other reasons are short snake_case words (`unknown_driver`, `missing_pin`, `duplicate_ref`, `unknown_ref`, `bad_op`). The host builds user text from `err.code` only. Status: chosen.

**B-04. Order of checks.** Choice: bad JSON, then unknown command, then `E_BUSY`, then `E_WRONG_MODE`, then `E_BAD_PARAM` (shape and range), then the same GPIO used twice (`E_BAD_PARAM`), then `E_PIN_FORBIDDEN` for every pin of the request, then `E_PIN_INPUT_ONLY` / `E_NO_INTERNAL_PULL`, then `E_PIN_STRAPPING`. So a request with two equal forbidden pins answers `E_BAD_PARAM`, and a forbidden pin beats a strapping one. Status: chosen.

**B-05. Modes for commands the contract does not list.** `cancel` and `release_all` work in both modes (`release_all` while a command runs is `E_BUSY`). `config_clear` is test mode only (`E_WRONG_MODE` in run mode), like `config_set`. Status: chosen.

**B-06. Ranges the contract leaves open.** `count_pulses.progress_ms`: 0, or 100 to 1000, so 1 to 99 is `E_BAD_PARAM`. `servo_sweep.end_us`: 500 to 2500. `oled_pattern.width`/`height`: 1 to 256. `addresses`: 1 to 16 entries, each `"0x"` plus two hex digits. `reg`, `address`, data bytes: the same format, upper or lower case accepted, lower case sent. Status: chosen.

**B-07. `servo_sweep` length and `steps`.** `steps` = 2k + 2, with k = ceil(|to_us - from_us| / step_us): k+1 positions there, k back, one move to `end_us`. A sweep whose `steps` x `step_ms` exceeds 30 000 ms is `E_BAD_PARAM` (`detail.param` `"step_ms"`), because the contract caps the command at 30 s but the parameter ranges allow 160 s. Status: chosen.

**B-08. `adc_read` details.** A pin with no ADC channel (for example 23) is `E_BAD_PARAM`. The contract gives a usable range only for 11 dB (150 to 2450 mV in the board profile); for 0, 2.5 and 6 dB the simulator scales the upper limit by full-scale 1100, 1500, 2200 and 3900 mV, which is an ESP32 fact held in the simulator only. Status: chosen; the firmware needs the same numbers to agree on `clipped`.

**B-09. Results for "nothing there".** `i2c_read` with no device answering: `ok:true`, `data:null`. `i2c_id` with no device, or a device that lacks the register: `data:null`, `address:null` if none answered. `hx711_read` not ready: `ready:false`, `ready_ms:null`, `samples:[]`, `mean:0`, `noise_pp:0`, `saturated:false`, `stuck:false`, `samples_per_s:0`. The host's result check requires all of these fields to be present. Status: chosen.

**B-10. `oled_pattern` hold against the safe state.** Section 6 allows timed holds only for `gpio_write` and `servo_write`, and CT-10 says all pins are safe after every command, but section 8.3 says `hold_ms` 0 means "until the next command that uses these pins". Also, the 10 s silence rule (CT-11) can only fire for holds longer than 5 s, and only `oled_pattern` (up to 60 s, or 0) can hold that long. Choice: `oled_pattern` holds SDA and SCL (with internal pull-ups) for `hold_ms`, or until the next command that uses either pin, `release_all`, or 10 s of host silence. Status: open (contract should list `oled_pattern` among the exceptions).

**B-11. `cal_set`.** Needs a stored config (`E_NO_CONFIG`) and a known ref (`E_BAD_PARAM`, `detail.param` `"ref"`). `two-point` maps linearly from (`raw_lo`, `raw_hi`) to (`out_lo`, `out_hi`); `tare-and-scale` gives `(raw - offset) * scale`. Both are applied to every numeric reading of that ref. Status: chosen (formula for `tare-and-scale` is a guess from its name).

**B-12. Shapes of `hello.config` and `config_get`.** `hello.config` is `null` or `{plan_hash, rev, title}`, where `rev` and `title` may be `null` or absent. `config_get` with nothing stored: `{config:null, autostart:false, pins_echo:[]}`. Status: chosen.

**B-13. What `config_set` validates.** `plan_hash` non-empty string; `devices` at most 12; unique non-empty `ref`; `driver` from the list; `pins` has exactly the keys of that driver (section 10), integers; I2C drivers need `opts.address` (`"0x.."`); ADC drivers need an ADC pin; the same GPIO twice is refused except the identical SDA/SCL pair shared by I2C devices; `rules` at most 8, each with `when.reading` as `"REF.name"` for a known ref, `when.op` one of `lt le gt ge eq ne`, numeric `when.value`, optional integer `for_ms`, and `then`/`otherwise` actions whose `target` is a known ref; `display` at most 2 objects. `pins_echo` lists each device's pins in the order they appear in the JSON object. The host compares order-insensitively, by `ref` and `role`. Status: chosen.

**B-14. What the host tolerates.** Unknown fields, unknown event names and unknown error codes of the form `E_[A-Z0-9_]+` are tolerated. A known event or response that breaks its shape (wrong type, missing field, a `reset_reason` outside the list) is dropped and reported through `onIssue`; if it was the answer to a request, that request times out. Status: chosen.

**B-15. Host line longer than 12 000 bytes.** The simulator answers `E_BAD_JSON` with `id:null` and `detail.reason` `"line_too_long"`. The host refuses to send such a line (`CodecError` `line_too_long`). Status: chosen.

**B-16. A `boot` event while commands are in flight.** The client resolves every in-flight request with `{ok:false, kind:"reset", boot}` (not an error, not a lost link) and keeps the session. Status: chosen (this is what CT-19 asks for).

**B-17. "Link lost" after a timeout.** The host sends `cancel` at maximum + 1 000 ms. If the board answers `cancel` the link is alive: the original request rejects with `LinkError` kind `timeout`. If `cancel` gets no answer within 1 000 ms the link is lost and everything rejects with `link_lost`. A timeout of `ping` or `cancel` themselves is a lost link at once. Status: chosen.

**B-18. Handshake.** After `boot` (or after `hello` if no `boot` came in 3 000 ms) the host always sends `hello` to read `caps`. A `proto` that differs from 1 in `boot` or `hello` blocks every command except `hello`, `ping`, `cancel`. Status: chosen.
