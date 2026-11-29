# Rules review, 29 Nov 2026

Reviewed by a Claude Sonnet 5.5 agent after the independent review of the same date
(`review-2026-11-29.md`). One line per rule: what it claims, and whether a competent electronics
engineer would agree at that severity. "Fixed" means changed in this pass. Figures come from the
part cards and the board profile in `data/`; nothing here is a measured value and no card was
marked verified.

Harm order used by `checkPlan` (`harmRank` in `src/rules/problems.ts`): 0 can damage the board or a
part now, 1 can damage something over time, 2 will not work, 3 advice. Within a rank, blockers come
before warnings, then code, then first endpoint.

## Rules and their severity

| Code | What it claims | Harm | Severity | Would an engineer agree? |
|---|---|---|---|---|
| PLAN_INVALID, BOARD_UNKNOWN, ENDPOINT_*, VALUE_MISSING, REF_DUPLICATE, PIN_UNCONNECTED | The plan is not readable, or a wire or value is missing | 2 | blocker | Yes. IGOR cannot check what it cannot read. |
| PART_NEEDS_IDENTIFY, VARIANT_UNCONFIRMED, VARIANT_UNKNOWN | IGOR does not know the part or which pin order it has | 2 | blocker | Yes. Wrong pin order can swap power and ground; failing closed is right. |
| SUPPLY_SHORT | Two rails joined by wires | 0 | blocker | Yes. |
| PART_BYPASSED | Both ends of a part on one net | 2 | warning | Yes. |
| REFUSED_VOLTAGE / HIGH_POWER / HAZARD | IGOR will not guide this build | 0 | blocker | Yes, a product limit rather than a physics claim. |
| DATA_MISSING | A figure the rule needs is not on the card | 2 | blocker | Yes as "cannot check"; it says so. |
| DATA_ASSUMED | A tolerance was assumed | 3 | info | Yes. |
| PIN_RESERVED, PIN_NOT_ON_BOARD, PIN_ROLE_UNSUPPORTED, PIN_NOT_ANALOG, NO_PIN_AVAILABLE | The pin cannot do the job | 2 | blocker | Mostly. See open item 2 (I2C and remapping). |
| PIN_INPUT_ONLY | An input-only pin used as an output | 2 | blocker | Yes. |
| PULLUP_MISSING | A switch-type output on a pin with no internal pull | 2 | blocker | Yes (GPIO34 to 39 have none). |
| STRAPPING_PIN | The attached circuit pulls a boot-strapping pin against what the boot mode needs, or can drive it | by pin: 2 / 3 | Severity comes from the pin's `strapping.consequence` in the profile: blocker for `will-not-boot` (D12), warning for `cannot-upload` (D2), info for `cosmetic` (D5, D15); a pin with no consequence recorded is a warning that says "not confirmed". A resistor must beat the internal pull by the profile's own numbers (divider on `vdd_v` and `pullup_ohm_typ` / `pulldown_ohm_typ`, read against `vih_min_v` / `vil_max_v`); an LED does not hold a level, so it counts as a full pull whatever its series resistor. A pull the boot mode wants, or one too weak to win, says nothing. | Fixed in round 2. See changed 9. |
| ADC2_WITH_WIFI | Analog read on ADC2 with Wi-Fi on | 2 | blocker | Yes. |
| ADC1_PREFERRED | A better ADC pin is free | 2 | warning | Yes. |
| PIN_SHARED | Two non-bus signals on one pin | 2 | blocker | Yes. |
| BOOT_PULSE_PIN | A load that must stay off on a pin that twitches at reset | 2 | warning | Yes. |
| SUPPLY_OVERVOLTAGE | A rail above the card's top voltage | 0 | blocker | Yes. |
| SUPPLY_MARGINAL | The card's stated minimum is above the rail's stated minimum | 2 | warning, note (module that sometimes has its own regulator), nothing (card says it regulates its own supply), blocker (the rail never reaches the minimum) | Fixed. It fired on every 3.3 V module with a regulator, and called a 4.8 V servo on 3V3 "barely enough". The new field `regulates_own_supply` on the card says which. |
| POWER_FROM_GPIO | A part powered from a signal pin | 0 over the limit, 2 under it | blocker when the card's worst-case supply current is above the profile's per-pin limit (or not on the card), warning when it is under | Fixed in round 2. Under the limit the pin can still supply it, but its voltage sags under load and the part can reset or misread, so it is poor practice, not damage. The fix (move the wire to a rail) is the same either way. |
| RAIL_BACKFEED | A supply output wired to 3V3 | 0 | blocker | Yes. |
| GROUND_MISSING, SUPPLY_ON_GROUND | Ground pin not on ground, power pin on ground | 2 / 0 | blocker | Yes. |
| EXTERNAL_V_MISSING, EXTERNAL_V_OUT_OF_RANGE | External supply voltage not given or outside the board's range | 2 / 0 | blocker | Yes. |
| MOVE_TO_3V3 | A module whose outputs follow its supply, on 5 V, though 3.3 V works | 2 | blocker | Yes, because the output can reach 5 V at a board pin. |
| LEVEL_5V_ON_3V3 | A part output can exceed the board pin's absolute maximum | 0 | blocker | Yes. Worst case 5.25 V against 3.6 V checked. |
| OUTPUT_CONFLICT | Two outputs on one wire | 0 | blocker | Yes. |
| LEVEL_TOO_LOW | A high may fall below the input threshold | 2 | warning | Yes. |
| PULLUP_TO_5V | A pull-up leads 5 V to a board pin | 0 | blocker | Yes. |
| SERIES_RESISTOR_MISSING | An LED can draw more than the pin's design limit | 0 | blocker | Yes (12 mA design limit from the profile; datasheet source limit is 40 mA, so this is conservative, and says "can damage"). |
| LED_TOO_DIM | The LED may be too dim at worst case | 2 | warning | Yes. |
| LOAD_NEEDS_DRIVER | A load draws more than a pin should give | 1 | blocker | Yes. |
| FLYBACK_MISSING | A coil with no diode | 1 | blocker | Yes, normal practice. |
| BULK_CAP_MISSING | A servo-type load has too little capacitance across its supply | 2 | warning | Fixed. Was a blocker. Good practice that IGOR adds on its own (the fix is applied by `acceptFixes`), not a danger. |
| SURGE_ABOVE_BUDGET | A brief start-up or stall peak above the rail budget | 2 | warning | Yes. |
| RAIL_OVER_BUDGET | The parts on a rail together draw more than its budget, or one part's running current alone exceeds it | 1 | blocker, with a fix when another rail can carry the load | Fixed. A single load over the pin's budget (a servo on 3V3: 250 mA against 200 mA) used to be a warning only. |
| RESISTOR_OVERPOWER | A resistor dissipates more than its rating | 1 | blocker | Yes. |
| I2C_PINS | I2C wires not on the board's usual I2C pins | 2 | blocker (an input-only pin, no board pin, or a line split over several wires); info with no fix (any other pin that can be driven and read) | Fixed in round 2. IGOR's firmware sets the I2C pins from the plan (`Wire.begin(sda, scl, hz)` in `firmware/src/arduino_hal.cpp`, and the I2C commands in `docs/contracts/firmware-serial-protocol.md` carry `sda` and `scl`), so another pin works. |
| I2C_ADDRESS_CLASH | Two parts at one address | 2 | blocker | Yes. |
| I2C_PULLUPS_MISSING | No pull-up on a line | 2 | blocker (card says none), note (card says "varies") | Fixed. It blamed the AI for a missing pull-up on modules that usually have them; the card says `present: varies`. |
| I2C_PULLUPS_STRONG | Parallel pull-ups below 1500 ohm | 2 | warning | Yes. |
| ANALOG_OVER_RANGE | An analog signal can exceed the pin's maximum | 0 | blocker | Yes. |
| ADC_CLIPPING | Readings flatten near the ends | 3 | info | Yes. |
| UART_NOT_CROSSED, ONEWIRE_PULLUP_MISSING | TX to TX; 1-Wire without pull-up | 2 | blocker | Yes. |
| BRIDGE_NEEDS_AMPLIFIER, BRIDGE_MISWIRED | A load cell wired to the board, or to the wrong amplifier pin | 2 | blocker | Yes. |
| BRIDGE_SIGN_REVERSED | Signal wires swapped | 3 | info | Yes. |
| MARGIN_TIGHT | A passing worst case with little margin | 3 | info | Yes. |
| RECIPE_CONFLICT, RECIPE_FACT_UNKNOWN | Two part rules disagree; a fact was unknown | 2 | blocker / warning | Yes. |
| Recipe codes (buzzer, HX711) | Part-specific advice | 2 / 3 | per recipe | Yes (checked: buzzer active-low, HX711 10 SPS). |
| GATE_COVERAGE_GAP | No meter check covers a damaging fault | 2 | blocker | Yes. It fails closed on IGOR's own gap. |
| FIX_DID_NOT_CONVERGE, RULE_FAILED, PLAN_INVALID | Engine failures | 2 | blocker | Yes. |

## Changed in this pass

1. A load over its supply pin's budget is a blocker with a fix (RAIL_OVER_BUDGET, per part; budget from the board profile, current from the card's `current_ma.max`). The fix moves the power wire to a rail that can carry it (the card's recommended rail first, never above the card's top voltage, never beyond that rail's budget with the other parts' typical currents). If no rail can, the finding has no fix and says a separate supply is needed.
2. STRAPPING_PIN compares direction per pin. The profile's `strapping.must_be_at_boot` was already present for D2, D5, D12 and D15; a `source` string was added to each (ESP32 Series Datasheet, Espressif, Strapping Pins section; not re-read in this pass).
3. BULK_CAP_MISSING is a warning that the fixes apply.
4. I2C_PULLUPS_MISSING is a note when the card says `varies`, with no automatic fix.
5. SUPPLY_MARGINAL follows the card's `regulates_own_supply` and fires only when the card minimum is above the rail minimum; a rail that never reaches the card minimum is a blocker.
6. Problems are ordered by harm; `harmRank`, `HARM_ORDER`, `HARM_RANK` and `harmLabel` are exported from `src/rules`.
7. Fix sentences no longer print the reference of a part that does not exist yet (capacitor, diode, transistor); the double full stop after an address-select text and the "SW1 pin one side" wording are gone.
8. The example `blink-button` is titled "LED on while the button is held" (the plan never blinked).
9. (Round 2) STRAPPING_PIN severity follows the consequence recorded for each pin in the board profile (`strapping.consequence`, with `strapping.source`): D12 will-not-boot is a blocker, D2 cannot-upload is a warning, D5 and D15 cosmetic are info or nothing. The check is numeric. A resistor against the weak internal pull is a divider on the profile's supply and typical internal resistance, read against the profile's input thresholds: 10k to ground on D5 pulls it low (info), 1M does not (nothing); 10k to 3V3 on D12 is a blocker, 1M is nothing. An LED in series is treated as a full pull whichever way it faces and whatever its resistor, because an LED conducts and sits near its own forward drop instead of holding a level against a 45k pull. A pin with no consequence recorded is a warning that says it has not been confirmed.
10. (Round 2) POWER_FROM_GPIO compares the card's worst-case supply current with the profile's per-pin limit: over it is a blocker, under it a warning (rank 2, will not work reliably) that explains the sag and reset risk. The fix is unchanged.
11. (Round 2) Every message that cites a current limit says whose it is. The profile marks each limit with an origin (`gpio_electrical.limit_origins`, and `external_budget_origin` on each rail): `igor-design-limit` or `datasheet`, with a source. Messages read "IGOR keeps each pin under 12 mA" and "IGOR's 200 mA budget for 3V3" for a design limit, and "the datasheet limit for a pin is ..." only where the origin is `datasheet`. The helpers are in `src/rules/limits.ts`.
12. (Round 2) I2C_PINS is info with no fix when the wire is on a pin that can be driven and read but is not the usual I2C pin, and still a blocker for an input-only pin, a wire that reaches no board pin, or a line split over several wires.

## Still open

1. SURGE_ABOVE_BUDGET stays a warning for a servo on VIN (700 mA stall peak against a 250 mA budget). That is the honest reading of the profile and the card, and the capacitor is the mitigation; a stalled servo on USB power can still brown out the board.
2. The 12 mA per-pin limit, the 100 mA all-pins limit and the 200 mA and 250 mA rail budgets are IGOR design limits (origin `igor-design-limit` in the profile), not datasheet figures. The AMS1117 and USB figures the profile cites (800 mA, 500 mA) are there but not used as a ceiling for a short peak.
3. `regulates_own_supply` is set from each card's own text and sources (GY-521: ProtoSupplies and Earth People Technology pages cited on the card; soil sensor and SSD1306: the card's own note that some modules have a regulator and some do not). None of it is verified.
4. The strapping `source` and `consequence` entries came from the profile's own earlier text. The datasheet section was not re-read in this pass (no web access was used, as instructed), so the lines are "consistent with the profile", not "confirmed". The profile says so in each `source`.
5. The numeric strapping check uses typical internal pull resistances (45 kohm from the profile). The datasheet gives a range, so a resistor near the crossover (about 15 kohm to ground on D5, about 15 kohm to 3V3 on D12) may fall either side on a real chip. IGOR treats the typical figure as the line; nothing was measured.
6. An LED on a strapping pin is counted as a full pull. For a blue or white LED (higher forward drop) at the tiny current the internal pull gives, the pin might still read high on D5 or D15; the result there is info only, so the over-caution costs a note, not a block.
7. The I2C advice relies on `Wire.begin` taking the pins from the plan. I read the firmware and contract text only; the sketch export under `src/bridge` was not run on hardware with non-default pins.

## Verdicts after round 2 (every example plan, then `tests/fixtures/paste-parking-sensor.txt`)

Findings are in harm order, as `checkPlan` returns them; "after fixes" is the result of `acceptFixes`. Only the two plans that used to carry a strapping finding changed since round 1; the others are identical.

| Plan | Buildable as written | Findings in harm order | After accepting all fixes |
|---|---|---|---|
| blink-button | no | 0 SERIES_RESISTOR_MISSING (blocker, fix) | buildable, nothing left |
| dual-mpu6050 | no | 2 I2C_ADDRESS_CLASH (blocker, fix) | buildable, nothing left |
| loadcell-scale | yes | 3 HX711_RATE_INFO; 3 I2C_PULLUPS_MISSING (info: check whether your module has pull-ups) | same two notes |
| plant-alarm | yes | 3 ADC_CLIPPING; 3 BUZZER_ACTIVE_LOW; 3 SUPPLY_MARGINAL (info) | same three notes |
| servo-pot-vin | no | 0 ANALOG_OVER_RANGE (blocker, fix); 2 BULK_CAP_MISSING (warning, fix); 2 SUPPLY_MARGINAL (warning, servo wants 4.8 V, VIN can drop to 4.3 V); 2 SURGE_ABOVE_BUDGET (warning) | buildable; SUPPLY_MARGINAL and SURGE_ABOVE_BUDGET remain as warnings |
| servo-pot | yes | 2 BULK_CAP_MISSING; 2 SUPPLY_MARGINAL; 2 SURGE_ABOVE_BUDGET (all warnings) | the two warnings without a fix remain |
| ultrasonic-distance | yes | 2 SUPPLY_MARGINAL (warning, HC-SR04 wants 4.5 V, VIN can drop to 4.3 V); 3 MARGIN_TIGHT (0.757 mV) | same |
| ultrasonic-no-divider | no | 0 LEVEL_5V_ON_3V3 (blocker, fix: divider); 2 SUPPLY_MARGINAL (warning) | buildable; SUPPLY_MARGINAL warning and MARGIN_TIGHT note |
| weather-station | no | 2 VARIANT_UNCONFIRMED (blocker, no fix; the user must say which OLED header order they have) | unchanged: still waiting on the user |
| B-mistakes (scratch plan with several mistakes) | no | 0 LEVEL_5V_ON_3V3; 0 SERIES_RESISTOR_MISSING; 1 RAIL_OVER_BUDGET (servo, 250 mA against IGOR's 200 mA budget for 3V3, fix: move to VIN); 2 SUPPLY_MARGINAL (blocker, servo on 3V3); 2 BULK_CAP_MISSING; 2 SUPPLY_MARGINAL (HC-SR04); 2 SURGE_ABOVE_BUDGET | buildable; two SUPPLY_MARGINAL and SURGE_ABOVE_BUDGET warnings and a MARGIN_TIGHT note remain. The soft STRAPPING_PIN warning from round 1 is gone: it was on the trigger wire to D5, whose recorded consequence is cosmetic (both plans wire the trigger to D5). |
| paste-parking-sensor | no | the same seven lines as B-mistakes (the servo is on 3V3 in both): 0 LEVEL_5V_ON_3V3; 0 SERIES_RESISTOR_MISSING; 1 RAIL_OVER_BUDGET; 2 SUPPLY_MARGINAL (blocker); 2 BULK_CAP_MISSING; 2 SUPPLY_MARGINAL (HC-SR04, warning); 2 SURGE_ABOVE_BUDGET | same as B-mistakes |
