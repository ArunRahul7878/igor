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
| STRAPPING_PIN | The attached circuit pulls a boot-strapping pin against what the boot mode needs, or can drive it | 2 | blocker (conflict), warning (high-impedance input only), nothing (pull the boot mode wants) | Fixed. It used to call any LED to GND on D2 a blocker. D2 and D12 want low at reset, D5 and D15 want high; the rule now follows the path through resistors and LEDs and compares direction with `must_be_at_boot` per pin. |
| ADC2_WITH_WIFI | Analog read on ADC2 with Wi-Fi on | 2 | blocker | Yes. |
| ADC1_PREFERRED | A better ADC pin is free | 2 | warning | Yes. |
| PIN_SHARED | Two non-bus signals on one pin | 2 | blocker | Yes. |
| BOOT_PULSE_PIN | A load that must stay off on a pin that twitches at reset | 2 | warning | Yes. |
| SUPPLY_OVERVOLTAGE | A rail above the card's top voltage | 0 | blocker | Yes. |
| SUPPLY_MARGINAL | The card's stated minimum is above the rail's stated minimum | 2 | warning, note (module that sometimes has its own regulator), nothing (card says it regulates its own supply), blocker (the rail never reaches the minimum) | Fixed. It fired on every 3.3 V module with a regulator, and called a 4.8 V servo on 3V3 "barely enough". The new field `regulates_own_supply` on the card says which. |
| POWER_FROM_GPIO | A part powered from a signal pin | 0 | blocker | Overstated for a part that draws a few mA (see open item 3). The current budget rule covers the heavy case separately. |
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
| I2C_PINS | I2C wires not on pins with the I2C role | 2 | blocker | Overstated (open item 2): the ESP32 can route I2C to other pins in software. |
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

## Still open

1. SURGE_ABOVE_BUDGET stays a warning for a servo on VIN (700 mA stall peak against a 250 mA budget). That is the honest reading of the profile and the card, and the capacitor is the mitigation; a stalled servo on USB power can still brown out the board. A figure for the peak the USB path can give is not in the profile; it is missing, not invented.
2. I2C_PINS says an I2C wire must be on the pin with the I2C role. The ESP32 can route I2C to most output pins; the rule is true for IGOR's generated firmware only if that firmware sets the pins. Needs a decision from the owner of `src/bridge`.
3. POWER_FROM_GPIO is a blocker for any part, including a few-milliamp sensor within the 12 mA design limit. Conservative; the budget rules already catch the heavy case.
4. The 12 mA per-pin design limit and the 200 mA and 250 mA rail budgets are IGOR design limits in the board profile, not datasheet figures. The AMS1117 and USB figures the profile cites (800 mA, 500 mA) are there but not used as a ceiling for a short peak.
5. `regulates_own_supply` is set from each card's own text and sources (GY-521: ProtoSupplies and Earth People Technology pages cited on the card; soil sensor and SSD1306: the card's own note that some modules have a regulator and some do not). None of it is verified against a unit.
6. The strapping `source` strings name the datasheet section but the section was not re-read against the document in this pass.
