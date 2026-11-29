# Firmware protocol conformance table

Spec `firmware-and-bridge`, task 1.2. One row per contract test id (section 14) and per clarification (section 16) of `docs/contracts/firmware-serial-protocol.md`, with the test that proves it. "Host" tests run `src/bridge` (client or simulator) under Vitest; "board" tests run the firmware core natively (`npm run firmware:test`, `firmware/test/test_native/`). Nothing here has run on a real ESP32: every board-side row is the native build of the portable core against a fake HAL. Real-board results are Arun's to log in `docs/kiro-log.md`.

Built by a Claude agent (fb-1) from the tests as they stand on 2026-11-29. Rows marked **added** got their named test in task 1.1.

## Contract tests (section 14)

| Id | Statement (short) | Req | Side | Test file: test name |
|---|---|---|---|---|
| CT-01 | Non-JSON lines before `boot` are ignored | 1.1 | host | `tests/contract/firmware-protocol.test.ts`: "CT-01 non-JSON lines before boot are ignored"; `src/bridge/line-splitter.test.ts` |
| CT-02 | One response per request, same `id` | 1.2 | both | `firmware-protocol.test.ts` "CT-02 ..."; `tests/property/bridge-client-matching.property.test.ts`; native `ct02_exactly_one_response_per_request_same_id` |
| CT-03 | Unknown fields ignored | 1.3 | both | `firmware-protocol.test.ts` "CT-03 ..."; native `ct03_unknown_request_fields_are_ignored` |
| CT-04 | `E_BUSY` while running; `ping` and `cancel` work | 2.1 | both | `firmware-protocol.test.ts` "CT-04 ..."; native `ct04_busy_while_running_ping_and_cancel_still_work` |
| CT-05 | Every command within its maximum | 2.2 | both | `firmware-protocol.test.ts` "CT-05 ..." (one case per command); native `ct05_every_command_answers_within_its_maximum` |
| CT-06 | Host timeout at max + 1 000 ms, `cancel`, link lost | 1.4 | host | `firmware-protocol.test.ts` "CT-06 host timeout, cancel, link lost" |
| CT-07 | Forbidden GPIO refused, no pin changes | 2.3 | both | `firmware-protocol.test.ts` "CT-07 ..."; `tests/property/bridge-sim-pin-policy.property.test.ts`; native `ct07_forbidden_gpio_refused_by_every_command_and_no_pin_changes` |
| CT-08 | No output or pull on 34, 35, 36, 39 | 2.4 | both | `firmware-protocol.test.ts` "CT-08 ..."; native `ct08_input_only_pins_never_outputs_never_pulled` |
| CT-09 | Strapping refused without `allow_strapping`, always in `config_set` | 2.5 | both | `firmware-protocol.test.ts` "CT-09 strapping GPIOs"; native `ct09_strapping_pins_need_allow_strapping`, `ct09_config_set_refuses_strapping_pins_always` |
| CT-10 | Safe state after every command | 2.6 | both | `firmware-protocol.test.ts` "CT-10 ..."; native `ct10_safe_state_after_success_error_and_cancel` |
| CT-11 | 10 s host silence releases held pins | 2.7 | both | `firmware-protocol.test.ts` "CT-11 ..."; `firmware-sim-agreement.test.ts`; native `ct11_host_silent_10_s_with_a_hold_releases_everything` |
| CT-12 | `count_pulses` exact 1 Hz..10 kHz, glitches, stuck | 3.1 | both | `firmware-protocol.test.ts` "CT-12 count_pulses"; native `ct12_*` (5 tests) |
| CT-13 | `pull:"up"` on input-only → `E_NO_INTERNAL_PULL` | 2.4 | both | `firmware-protocol.test.ts` "CT-13 ..."; native `ct13_count_pulses_pull_on_input_only_pin` |
| CT-14 | HX711: SCK high ≤ 50 µs; not ready is `ok:true` | 3.2 | both | `firmware-protocol.test.ts` "CT-14 hx711_read" (not-ready only; the simulator cannot express µs); native `ct14_hx711_sck_never_high_over_50_us_and_first_sample_discarded` (checks `maxHighUs <= 50`), `ct14_hx711_not_ready_is_a_result` |
| CT-15 | Invalid `config_set` stores nothing | 4.1 | both | `firmware-protocol.test.ts` "CT-15 ..."; native `ct15_any_invalid_field_stores_nothing_and_keeps_the_old_config` |
| CT-16 | `pins_echo` equals the pins sent | 4.2 | both | `firmware-protocol.test.ts` "CT-16 ..."; `tests/property/bridge-pin-sync.property.test.ts`; native `ct16_pins_echo_equals_the_config_for_random_valid_configs` |
| CT-17 | Host refuses run mode on echo or hash difference | 12.1 | host | `firmware-protocol.test.ts` "CT-17 ..." |
| CT-18 | `proto` mismatch: no test command, offer reflash | 1.5 | host | `firmware-protocol.test.ts` "CT-18 protocol major mismatch" |
| CT-19 | Brownout during `servo_sweep` is a result | 1.6 | host | `firmware-protocol.test.ts` "CT-19 ..." |
| CT-20 | Power loss during `config_set` never loads half a config | 4.3 | both | `firmware-protocol.test.ts` "CT-20 ..." (reset at each stage); native `ct20_power_loss_during_config_set_never_loads_a_half_config` |
| CT-21 | Run mode: outputs inactive first and on `E_DEVICE_SILENT` | 4.6 | both | `firmware-protocol.test.ts` "CT-21 ..."; native `ct21_outputs_inactive_before_the_first_sample`, `ct21_device_silent_sends_one_fault_and_drives_dependent_outputs_inactive` |
| CT-22 | Every card `self_test.command` is in `caps` | 3.6 | both | `firmware-protocol.test.ts` "CT-22 ..."; native `ct22_every_card_self_test_command_is_in_caps`, `ct22_every_cap_dispatches` |

## Clarifications (section 16)

| Id | Statement (short) | Req | Side | Test file: test name |
|---|---|---|---|---|
| C-01 | Declarative `i2c-generic` steps, identity check | 4.8 | both | `tests/contract/firmware-clarifications.test.ts` "C-01 ..." (5 cases); native `q1_*`, `c01_*` |
| C-02 | `config_get` summary; 4 096-byte board line | 1.8, 4.5 | host | `firmware-clarifications.test.ts` "C-02 ..."; `src/bridge/codec.test.ts`; `tests/property/bridge-codec.property.test.ts`; native `responses_never_exceed_4096_bytes` |
| C-03 | `adc_read.clipped` from the profile per attenuation | 3.3 | both | `firmware-clarifications.test.ts` "C-03 ..."; native `c03_adc_clipped_uses_the_profile_range_for_each_attenuation` |
| C-04 | `release_all` in run mode returns to test mode | 2.8 | both | `firmware-clarifications.test.ts` "C-04 ..."; native `f04_release_all_in_run_mode_stops_run_mode` |
| C-05 | `oled_pattern` releases pins, display-off timer | 2.6 | host | `firmware-clarifications.test.ts` "C-05 ..." (3 cases) |
| C-06 | Calibrations; `null` until calibrated | 4.7 | both | `firmware-clarifications.test.ts` "C-06 calibrations (F-06)"; native `cal_set_and_read_now_in_test_mode`, `read_now_and_cal_set_without_config` |
| C-07 | `no_pullups` bus still probed | 3.5 | both | **added**: `firmware-clarifications.test.ts` "C-07: no_pullups still probes with the internal pull-ups"; native `c07_no_pullups_still_probes_with_the_internal_pullups`. The simulator's world model finds nothing above 100 kHz without external pull-ups (a model of weak internal pull-ups, not a protocol rule); the firmware probes at the requested `khz`. |
| C-08 | `null` reading: `state:false, unknown:true`, outputs inactive | 4.9, 4.11 | both | **added**: `firmware-clarifications.test.ts` "C-08: a null reading gives state:false, unknown:true ...", "C-08: one null among several conditions sets outputs inactive", "C-08: any with one false and one null is unknown ..."; native `c08_a_null_reading_gives_unknown_and_inactive_outputs`, `c08_one_null_among_several_conditions_sets_outputs_inactive`, `c08_any_with_one_false_and_one_null_is_unknown` |
| C-09 | `short_scan` input-only details; `edge_count` includes the first edge | 3.4 | both | **added**: `firmware-clarifications.test.ts` "C-09: short_scan skips input-only pins ...", "C-09: short_scan reports shorts in request order", "C-09: wait_edge.edge_count includes the first edge"; native `c09_short_scan_never_drives_or_lists_input_only_pins_as_stuck`, `c09_wait_edge_edge_count_includes_the_first_edge`, and the existing `short_scan_finds_shorts_and_stuck_lines_and_never_drives_two_pins` |
| C-10 | Holds end on use; silence only between commands | 2.7 | both | `firmware-clarifications.test.ts` "C-10 ..."; native `ct11_lines_from_the_host_keep_a_hold_alive`, `holds_drive_then_return_to_input` |
| C-11 | An `id` in flight gets `E_BAD_PARAM`, `id: null` | 2.9 | both | `firmware-clarifications.test.ts` "C-11 ..."; native `id_reuse_in_flight_is_refused_without_that_id` |
| C-12 | Stored record ≤ 6 000 bytes | 4.4 | host | `firmware-clarifications.test.ts` "C-12 ..." |
| C-13 | Config validation is the firmware's | 4.1 | both | `firmware-clarifications.test.ts` "C-13 and C-14 ..."; native `config_set_validates_driver_specific_options` |
| C-14 | `min_us`, `max_us`, `us_per_unit` not invented | 4.1 | both | as C-13 |
| C-15 | Known limits: ~7 digits; `ping` ≤ ~300 ms late in run mode | 4.10 | host | **added**: `firmware-clarifications.test.ts` "C-15: a ping 300 ms late in run mode does not trip the maximum + 1 000 ms host timeout"; native `config_numbers_are_stored_exactly_as_sent` (digits) |
| C-16 | B-01, B-04, B-07, B-14..B-18 agreed as written | 1, 2 | both | covered by the rows they name: B-01 native `b01_*`, B-04 native `b04_order_of_checks`, B-14 CT-01, B-15 C-02, B-16 CT-19, B-17 CT-06, B-18 CT-18; B-07 is a wording point with no behaviour of its own |

## Transport and limits (Req 1.7, 1.8)

| Rule | Code | Test |
|---|---|---|
| DTR and RTS false on open | `src/bridge/web-serial-transport.ts` (`setSignals`) | `src/bridge/web-serial-transport.test.ts` "opens at 115200 8N1, drops DTR and RTS, ..." |
| Port filter from `usb_serial.usb_ids` | `requestBoardPort` | `web-serial-transport.test.ts` "is false without navigator.serial and true with it" (filter check) |
| Wait 3 000 ms for `boot`, then `hello` | `BridgeClient.connect` (`BOOT_WAIT_MS`) | **added**: `web-serial-transport.test.ts` "waits 3 000 ms for boot before it sends hello" |
| Board line over 4 096 bytes refused | `codec.ts`, `line-splitter.ts` | `firmware-clarifications.test.ts` C-02; `line-splitter.test.ts`; `bridge-codec.property.test.ts` |
| Host line over 12 000 bytes refused | `codec.ts` (`encodeRequest`) | `src/bridge/codec.test.ts` "refuses what the contract refuses" (`line_too_long`); native `malformed_line_of_exactly_12000_bytes_is_accepted` |

## Gaps found

No contract rule was missing behaviour: every added test passed against the existing simulator and firmware, so the contract text, `proto` and `proto_minor` are unchanged. One property (`bridge-codec.property.test.ts`, "a result with any required field removed is refused") ran its outer loop at 60 cases; it now uses `fcParams()` (500-run floor).
