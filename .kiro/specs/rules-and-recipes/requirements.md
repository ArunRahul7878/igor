# Requirements Document

## Introduction

Spec 2 of IGOR: **rules and recipes** (`src/rules`, `data/recipes`).

This module takes a wiring plan and the parts library and decides, without any AI, whether the plan is electrically safe and buildable. It lists every problem with a fix, analyses voltages and currents at worst-case tolerances, applies data-driven recipes for the few parts that are genuinely special, and states which meter checks ("gates") the build must contain so that no damaging mistake reaches power-on.

It is the core of the product promise: *rules decide; the AI only reads and talks.*

**In scope:** plan resolution against cards and the board profile; netlist; scope refusals; pin legality; supply, level and current rules; the generic interface rules (I2C, analog, digital and pulse, loads, UART, 1-Wire, power, passive hosting); worst-case tolerance analysis; the recipe engine; conservative handling of unverified cards; gate requirements; problems, fixes and revisions.

**Out of scope (other specs):** schemas and library loading (spec 1); automatic pin assignment for "describe your idea", breadboard layout, stages, steps and concrete probe positions (spec 3); the DC solver and fault injection that prove gate coverage end to end (spec 5); firmware (spec 6); parsing pasted text (spec 7).

**Property-based tests.** The build plan (section 8) lists fourteen properties, P1 to P14. This spec owns P3, P4 and the legality half of P8, shares P12 with the planner, and supplies the data that P5, P6, P9 and P13 depend on. Acceptance criteria that state a property say so in brackets, and the table at the end traces all fourteen.

## Glossary

- **Plan**: a document valid against `igor-plan.schema.json` (type `IGORPlan` in `src/parts`): parts, pin-to-pin connections, optional behaviour.
- **Library**: the `Library` object returned by `loadLibrary` in `src/parts`: schema-valid Cards, Board_Profiles and Recipes indexed by id. Spec 1 owns its validity; this spec never reloads it.
- **Card**: a part card (`IGORPartCard`). **Board_Profile**: a board profile (`IGORBoardProfile`). **Recipe**: a recipe (`IGORRecipe`).
- **Rule_Context**: the input of a check besides the Plan: the Library and the `SchemaValidator` from `src/parts`, passed in by the caller.
- **Part_Instance**: one entry in a Plan's `parts`, with its Card and chosen variant.
- **Endpoint**: one end of a connection: a Part_Instance pin or a board pin.
- **Net**: a set of Endpoints that are electrically the same node. **Netlist**: all Nets of a Plan.
- **Rail**: an entry of the Board_Profile's `power.rails`. It is named by its `provides` value (`3V3`, `5V`, `GND`) and reached through a header pin whose label may differ (the `5V` Rail is the `VIN` header pin on the ESP32 DevKit V1).
- **Board_Pin**: a header pin of the Board_Profile with a GPIO number.
- **Toleranced_Quantity**: a value with a minimum and a maximum: a Rail voltage, a resistor value, a forward voltage, an output-high level.
- **Corner**: one choice of minimum or maximum for every Toleranced_Quantity that a constraint depends on.
- **Safety_Constraint**: a limit whose violation can damage a part: a pin's absolute maximum voltage, a current limit, a supply maximum.
- **Function_Constraint**: a limit whose violation makes the circuit not work but damages nothing: a logic threshold, a minimum supply, a dim LED.
- **Problem**: one finding, with a stable code, a severity, a location, a message and an optional Fix.
- **Blocker**: a Problem with severity `blocker`. A Plan with any Blocker cannot be built. **Warning** and **Info** are the other severities.
- **Fix**: a list of patch operations on a Plan that removes a Problem.
- **Check_Result**: the output of a check: Netlist, Problems, supply assignment, worst-case report, runtime options, Gate_Requirements.
- **Gate_Requirement**: a statement that a certain measurement, in a certain phase, with a certain expected interval, must be part of the build. It carries the fields of the `meterCheck` definition in `common.schema.json` (`id`, `title`, `mode`, `red`, `black`, `expect`, `why`, `protects_against`, `if_fail`, probe points written as `pin:`, `board:`, `ref:`), plus the ref it belongs to, the id of the rule or Recipe that raised it, and `requires_reading`. Phases: `part-alone`, `unpowered`, `powered`, `self-test`. Concrete probe positions on a breadboard are spec 3.
- **Fault_Class**: a kind of single wiring mistake: `supply-short`, `reversed-supply`, `wrong-rail`, `wrong-row`, `missing-wire`, `missing-component`, `wrong-value`, `reversed-polarity`, `broken-part`, `wrong-variant`.
- **Damage_Fault**: a single fault of any Fault_Class that, if power were applied, would violate a Safety_Constraint.
- **Verified_Card**: a Card with `trust.level` `verified`. **Imported_Card**: a Card with `trust.level` `imported`.
- **Rule_Engine**: the component that produces a Check_Result from a Plan and a Library.
- **Worst_Case_Analyzer**: the part of the Rule_Engine that evaluates constraints over Corners.
- **Recipe_Engine**: the part of the Rule_Engine that evaluates and applies Recipes.

## Requirements

### Requirement 1: Deterministic, self-contained checking

**User Story:** As a maker, I want the same plan to always get the same verdict, so that I can trust a result I did not understand in detail.

#### Acceptance Criteria

1. THE Rule_Engine SHALL produce a Check_Result from a Plan and a Rule_Context using no network access, no clock, no random source, no file access and no AI call.
2. WHEN the Rule_Engine checks the same Plan against the same Library twice, THE Rule_Engine SHALL return Check_Results that are deeply equal, including the order of Problems and Gate_Requirements.
3. WHEN the entries of a Plan's `parts` or `connections` are reordered, or the `from` and `to` of any connection are exchanged, THE Rule_Engine SHALL return the same Netlist and the same set of Problems. [supports P13]
4. THE Rule_Engine SHALL take every pin class, pin role, voltage limit, current limit and rail budget from the Board_Profile named by the Plan, and no such value from constants in code.
5. WHEN a Card's `id` and every reference to it in the Plan and Library are renamed consistently, THE Rule_Engine SHALL return a Check_Result that differs only in that id. [no part-specific code]
6. IF any rule fails with an internal error, THEN THE Rule_Engine SHALL add a Blocker with code `RULE_FAILED` naming the rule, and SHALL NOT report the Plan as buildable.
7. THE Rule_Engine SHALL complete the check of a Plan with 24 parts and 120 connections within 200 ms, measured as the median of five runs in Node on the development laptop.

### Requirement 2: Resolving the plan against the library

**User Story:** As a maker pasting a plan from an AI, I want every part and pin in it matched to real part data, so that nothing is checked against a guess.

#### Acceptance Criteria

1. IF the input is not valid against the plan schema when checked with the Rule_Context's `SchemaValidator`, THEN THE Rule_Engine SHALL return a single Blocker with code `PLAN_INVALID` giving the failing path of the first `SchemaIssue`, and SHALL run no other rule.
2. IF a Plan names a Board_Profile that is not in the Library, THEN THE Rule_Engine SHALL return a Blocker with code `BOARD_UNKNOWN`.
3. IF a Part_Instance has `part` equal to `unknown` or names a Card that is not in the Library, THEN THE Rule_Engine SHALL add a Blocker with code `PART_NEEDS_IDENTIFY` that offers identification or import, and SHALL NOT describe the part as unsupported.
4. WHEN a Card has variants that differ in `pins` or `pin_order` and the Part_Instance names no variant, THE Rule_Engine SHALL add a Blocker with code `VARIANT_UNCONFIRMED` listing each variant's `how_to_tell`.
5. WHEN an Endpoint names a pin by the pin's `id`, its `label` or a value in its `label_variants`, in any letter case, THE Rule_Engine SHALL resolve it with `resolvePin` from `src/parts` to that pin's `id`.
6. IF `resolvePin` returns `not-found` for an Endpoint, or the Endpoint names a ref that is not in `parts`, THEN THE Rule_Engine SHALL add a Blocker with code `ENDPOINT_UNKNOWN` naming the Endpoint and listing the valid pin ids.
7. IF `resolvePin` returns `ambiguous` for an Endpoint, THEN THE Rule_Engine SHALL add a Blocker with code `ENDPOINT_AMBIGUOUS` listing the candidate pin ids.
8. IF a Part_Instance names a variant id that the Card does not have, THEN THE Rule_Engine SHALL add a Blocker with code `VARIANT_UNKNOWN` listing the valid variant ids.
9. IF a pin with `required` true on any Part_Instance appears in no connection, THEN THE Rule_Engine SHALL add a Blocker with code `PIN_UNCONNECTED`, with a Fix when the pin's role is `power` or `ground`.
10. IF a Part_Instance whose Card has `value_required` true carries no `value`, or carries a `value` that `parseValue` from `src/parts` rejects, THEN THE Rule_Engine SHALL add a Blocker with code `VALUE_MISSING`.
11. IF two Part_Instances share a `ref`, THEN THE Rule_Engine SHALL add a Blocker with code `REF_DUPLICATE`.

### Requirement 3: Netlist

**User Story:** As a developer of the planner and the Virtual Lab, I want one canonical netlist per plan, so that every later stage works from the same circuit.

#### Acceptance Criteria

1. THE Rule_Engine SHALL place two Endpoints in the same Net if and only if a chain of connections joins them.
2. THE Rule_Engine SHALL treat every ground pin of the Board_Profile as one Net and SHALL treat each supply Rail (`3V3`, `5V`) as its own Net, whatever header pin label reaches it.
3. THE Rule_Engine SHALL keep the two pins of a two-terminal passive part in different Nets unless a connection joins them directly.
4. THE Rule_Engine SHALL classify every Net as ground, 3.3 V supply, 5 V supply, or signal.
5. THE Rule_Engine SHALL give each Net a name that depends only on the Endpoints it contains, so that equal circuits produce equal Netlists. [supports P13]
6. IF both pins of a passive part are in the same Net, THEN THE Rule_Engine SHALL add a Warning with code `PART_BYPASSED`.

### Requirement 4: Refusals

**User Story:** As the operator of IGOR, I want dangerous projects refused clearly, so that nobody is guided into mains, high voltage or lithium hazards.

#### Acceptance Criteria

1. IF a Plan's `power.external_v` exceeds 12, or any Card in the Plan has a supply `min_v` above 12, THEN THE Rule_Engine SHALL return a Blocker with code `REFUSED_VOLTAGE`.
2. IF any Card in the Plan has `current_ma.typ`, `current_ma.max` or, for a `load` interface, `current_ma` above 1000, THEN THE Rule_Engine SHALL return a Blocker with code `REFUSED_HIGH_POWER`.
3. IF any Card in the Plan has a `hazard` field of `mains`, `lithium-cell` or `charger`, THEN THE Rule_Engine SHALL return a Blocker with code `REFUSED_HAZARD`.
4. WHEN the Rule_Engine returns a refusal Blocker, THE Rule_Engine SHALL give the reason in one plain sentence, SHALL offer no Fix, and SHALL return no Problem other than refusal Blockers.
5. WHEN a Plan triggers more than one refusal, THE Rule_Engine SHALL return one Blocker for each refusal code that applies, in the order `REFUSED_VOLTAGE`, `REFUSED_HIGH_POWER`, `REFUSED_HAZARD`.
6. IF a non-passive Card has both `current_ma.typ` and `current_ma.max` null and no `load` current, THEN THE Rule_Engine SHALL add a Blocker with code `DATA_MISSING` naming the Card, because the high-power refusal cannot be decided. [fails closed]

### Requirement 5: Pin legality [P8]

**User Story:** As a maker, I want IGOR to stop me using a pin that will prevent the board booting or flashing, so that I do not lose an evening to a board that seems dead.

#### Acceptance Criteria

1. THE Rule_Engine SHALL return at least one Blocker for every Plan in which a Board_Pin is used in a role that is not listed in that pin's `roles` (code `PIN_ROLE_UNSUPPORTED`, unless `PIN_NOT_ANALOG` or `PIN_INPUT_ONLY` already names the cause, with a Fix that moves the wire), where the role asked of the Board_Pin is derived from the connected Card pin's `role` and `direction` by a mapping defined in the design. [P8]
2. IF a connection uses a Board_Pin whose class is `never`, THEN THE Rule_Engine SHALL add a Blocker with code `PIN_RESERVED` stating what the pin is reserved for, with a Fix that moves the wire.
3. IF a Plan refers to a GPIO in the Board_Profile's `flash_gpio`, or to a label the board does not have, THEN THE Rule_Engine SHALL add a Blocker with code `PIN_NOT_ON_BOARD`. [P8]
4. IF a Card pin that the board must drive is connected to a Board_Pin with `input_only` true, THEN THE Rule_Engine SHALL add a Blocker with code `PIN_INPUT_ONLY`, with a Fix that moves the wire. [P8]
5. IF a switch or open-collector output is connected to a Board_Pin with `internal_pull` false and the Net has no external pull-up, THEN THE Rule_Engine SHALL add a Blocker with code `PULLUP_MISSING`, with a Fix that adds a 10 kΩ resistor to the 3.3 V Rail or moves the wire.
6. IF a connection uses a Board_Pin that has a `strapping` entry, THEN THE Rule_Engine SHALL add a Problem with code `STRAPPING_PIN` stating the boot effect, with a Fix that moves the wire; the Problem SHALL be a Blocker when anything on that Net can drive or pull the Board_Pin while the board resets (an output, a pull-up or pull-down, a load to a Rail or to ground), and a Warning when the Board_Pin only drives a high-impedance input. [P8]
7. WHILE a Plan has `wifi` true, IF an analog output is connected to a Board_Pin on ADC unit 2, THEN THE Rule_Engine SHALL add a Blocker with code `ADC2_WITH_WIFI`, with a Fix that moves the wire to an ADC unit 1 pin. [P8]
8. WHILE a Plan has `wifi` false, WHEN an analog output is connected to a Board_Pin on ADC unit 2 and an ADC unit 1 pin is free, THE Rule_Engine SHALL add a Warning with code `ADC1_PREFERRED` with a Fix that moves the wire.
9. IF an analog output is connected to a Board_Pin with no ADC, THEN THE Rule_Engine SHALL add a Blocker with code `PIN_NOT_ANALOG`, with a Fix that moves the wire.
10. IF two signal pins that are not on a shared bus are connected to the same Board_Pin, THEN THE Rule_Engine SHALL add a Blocker with code `PIN_SHARED`.
11. IF a Card with `off_at_power_up` true is connected, directly or through a driver the rules added, to a Board_Pin with a non-null `boot_behaviour` or a `strapping` entry, THEN THE Rule_Engine SHALL add a Warning with code `BOOT_PULSE_PIN` with a Fix that moves the wire.
12. WHEN a Fix moves a wire to another Board_Pin, THE Rule_Engine SHALL choose the first pin in the Board_Profile's `assignment_order` (or `analog_pins` for analog) that is unused and satisfies every criterion of this requirement for that role.
13. IF no legal Board_Pin is free for a required move, THEN THE Rule_Engine SHALL add a Blocker with code `NO_PIN_AVAILABLE` and SHALL offer no Fix for that wire.

### Requirement 6: Supplies, shorts and ground [P3]

**User Story:** As a maker, I want every part powered from a rail it can live on, so that plugging in USB never destroys anything.

#### Acceptance Criteria

1. THE Rule_Engine SHALL return at least one Blocker for every Plan whose Netlist joins two different supply Rails, or a supply Rail and ground, in one Net. [P3]
2. IF the maximum voltage of the Rail feeding a Card's power pin exceeds the Card's supply `max_v` or `abs_max_v`, THEN THE Rule_Engine SHALL add a Blocker with code `SUPPLY_OVERVOLTAGE`, with a Fix that moves the pin to the Card's `recommended_rail` when that Rail is within range, and with no Fix otherwise. [P3]
3. IF the minimum voltage of the Rail feeding a Card's power pin is below the Card's supply `min_v`, THEN THE Rule_Engine SHALL add a Warning with code `SUPPLY_MARGINAL` stating both values.
4. IF a Card's power pin is connected to a Board_Pin that is not a Rail, THEN THE Rule_Engine SHALL add a Blocker with code `POWER_FROM_GPIO`, with a Fix that moves it to the Card's `recommended_rail`.
5. IF a Plan connects any supply output, other than through the board's own regulator, to the 3.3 V Rail, THEN THE Rule_Engine SHALL add a Blocker with code `RAIL_BACKFEED`.
6. IF a Part_Instance with a ground pin has that pin in a Net other than ground, THEN THE Rule_Engine SHALL add a Blocker with code `GROUND_MISSING`, with a Fix.
7. WHERE a Plan uses `external-vin` power, THE Rule_Engine SHALL add a Blocker with code `EXTERNAL_V_MISSING` when `power.external_v` is absent, and SHALL add a Blocker with code `EXTERNAL_V_OUT_OF_RANGE` when `power.external_v` lies outside the `as_input` range of the Board_Profile's 5 V Rail, or when that Rail has no `as_input` entry. [fails closed; the plan has no separate supply part, so ground is shared through the board]
8. WHEN a Card's outputs follow its supply, or its on-board pull-ups go to its supply, and the Card is powered from the 5 V Rail although its supply range includes 3.3 V, THE Rule_Engine SHALL add a Blocker with code `MOVE_TO_3V3` with a Fix that moves its power pin to the 3.3 V Rail.
9. IF a Part_Instance's power input pin is in the ground Net (a reversed supply), THEN THE Rule_Engine SHALL add a Blocker with code `SUPPLY_ON_GROUND`, with a Fix that moves the pin to the Card's `recommended_rail` when that Rail is within range. [P3, fails closed; a Damage_Fault of class `reversed-supply`]

### Requirement 7: Signal voltage levels [P3]

**User Story:** As a maker, I want IGOR to catch a 5 V signal heading into a 3.3 V pin, so that I do not kill the board with a part every tutorial says is fine.

#### Acceptance Criteria

1. THE Rule_Engine SHALL return at least one Blocker for every Plan in which any source on a Net can drive a pin on that Net above that pin's absolute maximum voltage. [P3]
2. WHEN the highest voltage a Card output can reach exceeds the Board_Profile's `abs_max_v` for a Board_Pin on its Net and the output is push-pull and one-directional, THE Rule_Engine SHALL add a Blocker with code `LEVEL_5V_ON_3V3` with a Fix that inserts a resistor divider of 2.2 kΩ from the output to the Board_Pin and 3.3 kΩ from the Board_Pin to ground.
3. WHEN that output is bidirectional or open-drain, THE Rule_Engine SHALL offer a Fix that adds a level-shifter part and SHALL NOT offer a resistor divider.
4. WHEN a Plan already contains a two-resistor divider between an output and a Board_Pin, THE Rule_Engine SHALL evaluate that divider with the Worst_Case_Analyzer, SHALL NOT add a second one, and SHALL add a Blocker with code `LEVEL_5V_ON_3V3` and no Fix when any Corner exceeds the Board_Pin's absolute maximum.
5. IF a Card's `output_high_max_v` is null, THEN THE Rule_Engine SHALL take the maximum voltage of the Rail that powers the Card as the output's highest level.
6. IF a Card's `tolerant_5v` is null, THEN THE Rule_Engine SHALL treat the Card's inputs as not 5 V tolerant.
7. IF two push-pull outputs are in the same Net, THEN THE Rule_Engine SHALL add a Blocker with code `OUTPUT_CONFLICT`. [P3]
8. WHEN a Board_Pin drives a Card input and the board's minimum output-high voltage is below the Card's `input_high_min_v`, THE Rule_Engine SHALL add a Warning with code `LEVEL_TOO_LOW` giving the margin, with a Fix that adds a level-shifter part.
9. IF an open-collector or switch output has a pull-up to any Rail whose `max_v` exceeds the Board_Profile's `gpio_electrical.abs_max_v` while a Board_Pin is on its Net, THEN THE Rule_Engine SHALL add a Blocker with code `PULLUP_TO_5V`, with a Fix that moves the pull-up to the 3.3 V Rail. [P3]

### Requirement 8: Currents, loads and power budget [P3]

**User Story:** As a maker, I want IGOR to add the resistor, driver or capacitor I did not know I needed, so that my LED, buzzer or servo works without overloading a pin or resetting the board.

#### Acceptance Criteria

1. THE Rule_Engine SHALL return at least one Blocker for every Plan in which the worst-case current through any Board_Pin exceeds the Board_Profile's `design_limit_ma`, or the sum through all Board_Pins exceeds `total_design_limit_ma`. [P3]
2. IF a Card with `needs_series_resistor` true has no resistor in series between its driving Net and a Rail or Board_Pin, THEN THE Rule_Engine SHALL add a Blocker with code `SERIES_RESISTOR_MISSING`, with a Fix that inserts one. [P3]
3. WHEN the Rule_Engine inserts or evaluates an LED series resistor, THE Rule_Engine SHALL size or check it using the highest driving voltage, the lowest forward voltage and the lowest resistor value, so that current stays within `design_limit_ma` at every Corner.
4. IF an LED's worst-case minimum current is below 1 mA, THEN THE Rule_Engine SHALL add a Warning with code `LED_TOO_DIM` giving the cause.
5. IF a Card's interface `drive` is `needs-driver`, or its current exceeds `design_limit_ma`, and it is connected directly to a Board_Pin, THEN THE Rule_Engine SHALL add a Blocker with code `LOAD_NEEDS_DRIVER`, with a Fix that adds a transistor and base resistor. [P3]
6. WHEN a load with `inductive` true is switched by a transistor, THE Rule_Engine SHALL require a flyback diode across the load and SHALL add a Blocker with code `FLYBACK_MISSING` with a Fix when there is none.
7. WHEN a Card has a `surge` entry, THE Rule_Engine SHALL require a capacitor of at least `bulk_cap_uf_min` between that part's supply and ground pins, and SHALL add a Blocker with code `BULK_CAP_MISSING` with a Fix when there is none.
8. WHEN a Card's `surge.peak_ma` exceeds the external budget of its Rail, THE Rule_Engine SHALL add a Warning with code `SURGE_ABOVE_BUDGET` advising light mechanical load or an external supply.
9. IF the sum of typical currents of all parts on a Rail exceeds that Rail's `external_budget_ma`, THEN THE Rule_Engine SHALL add a Blocker with code `RAIL_OVER_BUDGET` listing each part's share. [P3]
10. IF the worst-case power dissipated in any resistor exceeds its Card's `power_rating_w`, THEN THE Rule_Engine SHALL add a Blocker with code `RESISTOR_OVERPOWER`. [P3]
11. IF any current needed by a rule in this requirement is null on the Card, THEN THE Rule_Engine SHALL add a Blocker with code `DATA_MISSING` naming the Card and field.

### Requirement 9: I2C

**User Story:** As a maker, I want my I2C sensor and display to share a bus that actually works, so that "device not found" is caught before I start debugging code.

#### Acceptance Criteria

1. WHEN a Plan contains parts with an I2C interface, THE Rule_Engine SHALL require every SDA pin in one Net and every SCL pin in another, each on a Board_Pin with the matching role, and SHALL add a Blocker with code `I2C_PINS` with a Fix when they are not.
2. IF two I2C Part_Instances have the same address and neither Card offers another address, THEN THE Rule_Engine SHALL add a Blocker with code `I2C_ADDRESS_CLASH` with no Fix.
3. IF two I2C Part_Instances have the same default address and one Card offers another address, THEN THE Rule_Engine SHALL add a Blocker with code `I2C_ADDRESS_CLASH` with a Fix that assigns the other address and states the Card's `address_select` instruction.
4. THE Rule_Engine SHALL compute the effective pull-up resistance on SDA and on SCL from the Cards' `pullups_onboard` and any resistors in the Plan.
5. IF the effective pull-up on either line is absent, THEN THE Rule_Engine SHALL add a Blocker with code `I2C_PULLUPS_MISSING` with a Fix that adds 4.7 kΩ from each line to the 3.3 V Rail.
6. IF the effective pull-up on either line is below 1.5 kΩ at worst case, THEN THE Rule_Engine SHALL add a Warning with code `I2C_PULLUPS_STRONG`.
7. WHEN a Card's `pullups_onboard.present` is `varies` and no other source of pull-ups is certain, THE Rule_Engine SHALL add a `part-alone` Gate_Requirement that measures the pull-up and SHALL make the Fix of criterion 5 conditional on its reading.
8. IF any I2C pull-up goes to a Rail whose `max_v` exceeds the Board_Profile's `gpio_electrical.abs_max_v`, THEN THE Rule_Engine SHALL add a Blocker under Requirement 7 criterion 9. [P3]
9. THE Rule_Engine SHALL add a `self-test` Gate_Requirement for each I2C part that scans the bus and, where the Card has an `id_register`, reads it and expects one of the Card's values.

### Requirement 10: Analog signals

**User Story:** As a maker, I want my analog sensor on a pin that can read it and at a voltage that is safe, so that the reading means something.

#### Acceptance Criteria

1. WHEN a Card has an analog output, THE Rule_Engine SHALL require it on an ADC-capable Board_Pin under Requirement 5.
2. IF the highest output voltage of an analog Card, at the Rail it is powered from and at worst case, exceeds the maximum voltage of the board's 3.3 V Rail, THEN THE Rule_Engine SHALL add a Blocker with code `ANALOG_OVER_RANGE`, with a Fix that moves the Card to the 3.3 V Rail when its supply range allows, and otherwise inserts a divider checked at every Corner. [P3, P4]
3. IF `out_max_v_at_5v` is null and the Card is powered from the 5 V Rail, THEN THE Rule_Engine SHALL take the Rail's maximum voltage as the output's highest level.
4. WHEN an analog Card's output range extends outside the Board_Profile's usable ADC range, THE Rule_Engine SHALL add an Info with code `ADC_CLIPPING` and SHALL widen the expected interval of any Gate_Requirement on that reading accordingly.
5. THE Rule_Engine SHALL add a `powered` Gate_Requirement for each analog output using the Card's meter check, and a `self-test` Gate_Requirement using the Card's self-test.

### Requirement 11: Digital, pulse, UART and 1-Wire signals

**User Story:** As a maker, I want each kind of signal wired the way its interface needs, so that I do not have to know what open-collector or TX-to-RX means.

#### Acceptance Criteria

1. WHEN a Card output has `output_type` `open-collector` or `switch-to-gnd`, THE Rule_Engine SHALL require exactly one pull-up source to the 3.3 V Rail on its Net: the Board_Pin's internal pull-up where `internal_pull` is true, or one external resistor.
2. WHEN a Card has a pulse interface, THE Rule_Engine SHALL apply Requirement 7 to its pulse output and SHALL add the Card's `self_test` as a `self-test` Gate_Requirement under Requirement 16 criterion 12.
3. WHEN a Card has a UART interface, THE Rule_Engine SHALL require its transmit pin on a Board_Pin with role `uart-rx` and its receive pin on a Board_Pin with role `uart-tx`, and SHALL add a Blocker with code `UART_NOT_CROSSED` with a Fix that exchanges them when they are reversed.
4. IF a UART Card is connected to a UART that the Board_Profile marks `reserved`, THEN THE Rule_Engine SHALL add a Blocker under Requirement 5 criterion 2.
5. WHEN a Card has a 1-Wire interface, THE Rule_Engine SHALL require one 4.7 kΩ pull-up from its data Net to the 3.3 V Rail and SHALL add a Blocker with code `ONEWIRE_PULLUP_MISSING` with a Fix when there is none.
6. WHEN a Card has a `pwm-in` pin, THE Rule_Engine SHALL require it on a Board_Pin with role `pwm-out` and SHALL apply Requirement 7 criterion 8 to it.

### Requirement 12: Passive parts hosted by another part

**User Story:** As a maker building a scale, I want my load cell wired to the amplifier the right way round, so that the reading is not stuck at maximum.

#### Acceptance Criteria

1. WHEN a Card with a passive bridge interface is in a Plan, THE Rule_Engine SHALL require each of its pins in the same Net as the pin of a hosting Part_Instance given by that host Card's `hosts.pin_map` for the pin's role.
2. IF a bridge pin is connected to a Board_Pin or a Rail, THEN THE Rule_Engine SHALL add a Blocker with code `BRIDGE_NEEDS_AMPLIFIER`.
3. IF a Plan contains a bridge and no part that hosts bridges, THEN THE Rule_Engine SHALL add a Blocker with code `BRIDGE_NEEDS_AMPLIFIER` naming the amplifier Cards in the Library.
4. IF the two signal pins of a bridge are exchanged with each other, THEN THE Rule_Engine SHALL add an Info with code `BRIDGE_SIGN_REVERSED` and SHALL NOT block.
5. IF an excitation pin and a signal pin of a bridge are exchanged, THEN THE Rule_Engine SHALL add a Blocker with code `BRIDGE_MISWIRED` with a Fix.
6. THE Rule_Engine SHALL add the hosted Card's `part-alone` meter checks as Gate_Requirements that must pass before the hosted part is wired.

### Requirement 13: Worst-case tolerance analysis [P4]

**User Story:** As a maker with cheap 5 % resistors and a weak USB port, I want every protective value checked at the worst combination of tolerances, so that "it worked on the bench" is not the standard.

#### Acceptance Criteria

1. THE Rule_Engine SHALL return at least one Blocker for every Plan in which, at any Corner, the voltage on any Board_Pin or any Card pin exceeds that pin's absolute maximum. [P4]
2. THE Worst_Case_Analyzer SHALL evaluate each Safety_Constraint and each Function_Constraint at every Corner of the Toleranced_Quantities it depends on.
3. THE Worst_Case_Analyzer SHALL report, for each constraint, an interval that contains the value obtained at every Corner by direct calculation. [P4: sound against a brute-force oracle]
4. THE Worst_Case_Analyzer SHALL take Rail ranges from the Board_Profile, resistor tolerance from the resistor Card and its chosen variant, and forward voltages and output levels from the Cards, and SHALL never substitute a typical value for a minimum or maximum.
5. IF a tolerance needed for a constraint is not available, THEN THE Worst_Case_Analyzer SHALL use ±10 % for a resistor and the full supply range for a voltage, and SHALL add an Info with code `DATA_ASSUMED` naming the field and the value assumed.
6. IF a Safety_Constraint is violated at any Corner, THEN THE Rule_Engine SHALL add a Blocker naming the Corner and the worst value.
7. IF a Function_Constraint is violated at any Corner, THEN THE Rule_Engine SHALL add a Warning giving the margin in millivolts or milliamps.
8. WHEN a Function_Constraint holds at every Corner with a margin below 100 mV or 10 %, THE Rule_Engine SHALL add an Info with code `MARGIN_TIGHT` giving the margin and the change that would widen it.
9. THE Rule_Engine SHALL NOT offer any Fix whose inserted components violate a Safety_Constraint at any Corner. [P4]
10. THE Check_Result SHALL contain, for every analysed constraint, the worst value, the limit, the margin and the Corner, for display to the user.

### Requirement 14: Recipes

**User Story:** As the library maintainer, I want a genuinely special part handled by a small data file, so that adding or correcting it never needs a code change.

#### Acceptance Criteria

1. THE Recipe_Engine SHALL provide `validateRecipes(library)` that returns one error naming the Recipe for each of: an action `pin` or `new.<ref>.<pin>` endpoint that does not exist on the target Card, a `new.<ref>` endpoint used before the `add-component` that defines it, a `param.<name>` fact or value with no matching entry in the Recipe's `params`, a `when` fact outside the fact vocabulary defined in the design, and an `add-gate` probe point that names a pin the target Card does not have. Schema validity and unknown Card or variant targets are already reported by `loadLibrary` (spec 1) and are not repeated.
2. THE Recipe_Engine SHALL apply a Recipe to a Part_Instance if and only if the Part_Instance's Card is in the Recipe's `applies_to.parts`, its variant is in `applies_to.variants` when that list is present, and the Recipe's `when` condition is true.
3. THE Recipe_Engine SHALL apply Recipes after all generic rules, in ascending `priority` and then ascending `id`.
4. WHEN Recipes have been applied, THE Check_Result SHALL still contain every Problem that the generic rules raised. [recipes only tighten]
5. WHEN a Recipe action is `require-supply` and the Part_Instance is powered from a different Rail, THE Recipe_Engine SHALL add a Blocker with the action's `code` and `message` and a Fix that moves the power pin.
6. WHEN a Recipe action is `constrain-pin` and the connected Board_Pin does not satisfy the constraint, THE Recipe_Engine SHALL add a Blocker with the action's `code` and `message` and a Fix under Requirement 5 criterion 12.
7. WHEN a Recipe action is `add-component` and no equivalent component already joins the two Endpoints, THE Recipe_Engine SHALL add a Blocker with a Fix that inserts it; WHEN an equivalent component is present, THE Recipe_Engine SHALL add nothing.
8. WHEN a Recipe action is `add-gate`, THE Recipe_Engine SHALL add its gate as a Gate_Requirement for that Part_Instance.
9. WHEN a Recipe action is `set-runtime`, THE Recipe_Engine SHALL record the key and value in the Check_Result's runtime options for that Part_Instance.
10. WHEN a Recipe action is `ask-user`, THE Recipe_Engine SHALL add a Blocker that carries the question and options until the Plan's `params` contain an answer.
11. IF two Recipes applied to one Part_Instance require different Rails, or constraints that no Board_Pin satisfies together, THEN THE Recipe_Engine SHALL add a Blocker with code `RECIPE_CONFLICT` naming both Recipes, SHALL keep the individual action Blockers of both Recipes, and SHALL offer no Fix for the conflicting wire. [the analysis answer "replace" was rejected: it would remove Problems, against criterion 4]
12. IF a `when` condition refers to a fact that cannot be resolved, THEN THE Recipe_Engine SHALL evaluate the condition twice, once with each unresolved fact taken as true and once as false, SHALL apply the Recipe when either evaluation is true, and SHALL add a Warning with code `RECIPE_FACT_UNKNOWN`. [stricter than treating the fact as true, which `not` would invert]
13. THE Recipe_Engine SHALL expose `runRecipeTests(library)` that executes every entry of every Recipe's `tests` array against the facts in `given` and returns one failure per entry whose `fires`, `problem_codes`, `adds_components` or `adds_gates` differ from `expect`.
14. WHEN a Recipe is serialized with `serializeDocument` from `src/parts` and parsed again, THE parsed document SHALL be deeply equal to the original. [extends P11 to recipes]
15. WHERE the Library contains the `hx711` Recipe, THE Rule_Engine SHALL, for a Plan that powers an HX711 from the 5 V Rail, return a Blocker with code `HX711_SUPPLY_3V3` whose Fix moves it to the 3.3 V Rail.
16. WHEN a Card has a supply `min_v` above the 3V3 Rail's `max_v` and an open-collector or switch-to-ground output, THE Rule_Engine SHALL power it from the 5 V Rail and SHALL require its output pull-up on the 3.3 V Rail, using generic rules only and no Recipe. [the A3144 Hall switch case; tested with an in-memory Card because `data/parts` has none yet]
17. WHEN a Recipe action carries a `code` that a generic rule already raised for the same Part_Instance with identical Fix operations, THE Recipe_Engine SHALL keep both Problems and SHALL apply the shared Fix operations once. [HX711: `MOVE_TO_3V3` and `HX711_SUPPLY_3V3`]

### Requirement 15: Unverified cards are handled conservatively [P12]

**User Story:** As a maker using a part IGOR has only read about, I want extra checks instead of fewer, so that a wrong datasheet reading cannot cost me a board.

#### Acceptance Criteria

1. WHEN the Rule_Engine checks the same Plan twice, once with a given Card as an Imported_Card and once with the same Card as a Verified_Card, THE set of Gate_Requirements for the imported case SHALL contain every Gate_Requirement of the verified case. [P12]
2. WHILE a Card is an Imported_Card, THE Rule_Engine SHALL ignore its `output_high_max_v` and `tolerant_5v` values and SHALL assume each of its outputs can reach the maximum voltage of the Rail that powers it and that none of its inputs tolerates 5 V.
3. WHILE a Card is an Imported_Card, THE Rule_Engine SHALL add a `part-alone` Gate_Requirement in which the user confirms each pin label against the physical part before any wire is placed.
4. WHILE a Card is an Imported_Card with a supply, THE Rule_Engine SHALL add a `part-alone` Gate_Requirement that its supply and ground pins are not shorted.
5. WHILE a Card is an Imported_Card with an output connected to a Board_Pin, THE Rule_Engine SHALL add a `powered` Gate_Requirement that measures that output's voltage with the signal wire not yet connected, expecting at most 3.3 V, and SHALL order it before the signal wire.
6. WHILE a Card is an Imported_Card, THE Rule_Engine SHALL mark every Gate_Requirement that involves it as requiring a recorded reading.
7. WHEN any Problem or Fix depends on data from an Imported_Card, THE Rule_Engine SHALL say so in the Problem.
8. WHILE a Card has `trust.level` `community-tested`, THE Rule_Engine SHALL apply criterion 3 and SHALL otherwise treat it as a Verified_Card.

### Requirement 16: Gate requirements [supports P5, P6, P9]

**User Story:** As a maker, I want a meter check that catches each dangerous mistake before I plug in, so that the first power-on is boring.

#### Acceptance Criteria

1. THE Rule_Engine SHALL give every Gate_Requirement exactly one phase, a measurement between two electrical nodes, an expected interval or state, the Fault_Classes it protects against, and failure hints.
2. THE Rule_Engine SHALL NOT assign the phase `powered` or `self-test` to any Gate_Requirement that is counted as protection against a Damage_Fault. [supports P5]
3. FOR every connection from a part pin to a supply Rail, THE Rule_Engine SHALL add an `unpowered` Gate_Requirement of continuity from that pin to the intended Rail and an `unpowered` Gate_Requirement of no continuity from that pin to every other supply Rail. [wrong-rail, wrong-row, missing-wire]
4. FOR every Part_Instance with supply and ground pins, THE Rule_Engine SHALL add an `unpowered` Gate_Requirement of continuity from its ground pin to board ground and of no continuity between its supply pin and its ground pin. [reversed-supply, supply-short]
5. FOR every supply Rail used by a Plan, THE Rule_Engine SHALL add an `unpowered` Gate_Requirement of no continuity between that Rail and ground at the board, to be repeated at the end of every stage. [supply-short, wrong-row]
6. FOR every resistor that a rule requires or evaluates as protection, THE Rule_Engine SHALL add an `unpowered` Gate_Requirement of resistance with an expected interval from its value and tolerance. [missing-component, wrong-value]
7. FOR every divider, THE Rule_Engine SHALL add an `unpowered` Gate_Requirement of the resistance from the divider tap to ground, measured before the tap is wired to the Board_Pin. [missing-component, wrong-value]
8. FOR every polarised part, THE Rule_Engine SHALL add an `unpowered` Gate_Requirement that determines its orientation. [reversed-polarity]
9. FOR every signal connection to a Board_Pin, THE Rule_Engine SHALL add an `unpowered` Gate_Requirement of continuity end to end and of no continuity from that Board_Pin to any supply Rail. [wrong-row, missing-wire]
10. THE Rule_Engine SHALL compute, for each Gate_Requirement and each Fault_Class it claims, the interval the same measurement would give with that fault present, and SHALL claim the Fault_Class only when that interval does not overlap the expected interval. [supports P9]
11. IF, for any connection and any Damage_Fault that can occur at it, no `part-alone` or `unpowered` Gate_Requirement claims that Fault_Class, THEN THE Rule_Engine SHALL add a Blocker with code `GATE_COVERAGE_GAP` naming the connection and the fault. [supports P6]
12. THE Rule_Engine SHALL add one `self-test` Gate_Requirement for each Part_Instance whose Card has a `self_test`, carrying the Card's command, parameters, pass criteria and failure hints, SHALL always give it the phase `self-test`, and SHALL NOT count it as protection against any Damage_Fault.
13. WHEN the Card's `self_test` has `via_host` true, THE Rule_Engine SHALL attach that Gate_Requirement to the hosting Part_Instance's pins.

### Requirement 17: Problems, fixes and revisions

**User Story:** As a maker who does not know electronics, I want each problem explained in one line with a fix I can accept, so that I end with a correct plan without having to design anything.

#### Acceptance Criteria

1. THE Rule_Engine SHALL give every Problem a stable `code`, a severity, the Endpoints or refs concerned, a message, a reason, the id of the rule or Recipe that raised it, and either a Fix or none.
2. THE Rule_Engine SHALL write each message so that it names pins by their printed labels, states the consequence, and states the Fix, in at most two sentences.
3. THE Rule_Engine SHALL express every Fix as patch operations on the Plan from this set: move a connection end, add a part, add a connection, remove a connection, set a part's variant, value or parameter.
4. WHEN a Fix is applied to a schema-valid Plan, THE resulting Plan SHALL be schema-valid.
5. THE Rule_Engine SHALL NOT offer a Fix that removes a Part_Instance the user's Plan contained or that changes the Plan's `behavior`.
6. THE Rule_Engine SHALL NOT offer a Fix whose application produces a Blocker that was not present before.
7. WHEN every offered Fix has been applied and the Plan is checked again, at most three times over, THE Check_Result SHALL contain no Blocker that has a Fix.
8. IF Blockers with Fixes remain after three passes, THEN THE Rule_Engine SHALL add a Blocker with code `FIX_DID_NOT_CONVERGE`.
9. WHEN the Fixes of a Check_Result are applied to a Plan to which they were already applied, THE Plan SHALL NOT change.
10. WHEN the user accepts the Fixes of a Plan that has no `revision`, THE Rule_Engine SHALL return the fixed Plan with `revision.rev` equal to `A` and one `changes` entry per applied Fix.
11. WHEN a Plan with a `revision` is changed and accepted again, THE Rule_Engine SHALL set the next letter and SHALL set `based_on` to the previous one.
12. THE Rule_Engine SHALL report a Plan as buildable if and only if its Check_Result contains no Blocker.
13. WHEN two Fixes in one Check_Result contain an identical patch operation, THE Rule_Engine SHALL apply that operation once.
14. THE Rule_Engine SHALL give each default Fix value (LED resistor 220 Ω, divider 2.2 kΩ over 3.3 kΩ, pull-up 4.7 kΩ or 10 kΩ, servo capacitor 470 µF, base resistor 1 kΩ, flyback diode `1N4148`) from one table in `src/rules`, and SHALL offer the Fix only when the Worst_Case_Analyzer finds no Safety_Constraint violated at any Corner with that value, and SHALL otherwise leave the Blocker without a Fix and try no other value. [defaults come from `electrical-safety.md`; they are Fix choices, not limits]

### Requirement 19: Module boundary and public interface

**User Story:** As a developer of the planner, the Virtual Lab and the MCP route, I want one small, pure entry point to the rules, so that every consumer gets the same answer.

#### Acceptance Criteria

1. THE Rule_Engine SHALL export `checkPlan(plan, context)`, `applyFixes(plan, result)`, `acceptFixes(plan, context)`, `validateRecipes(library)` and `runRecipeTests(library)` from `src/rules/index.ts`.
2. THE `src/rules` module SHALL import only from the public entry `src/parts/index.ts` and from within `src/rules`.
3. THE `src/rules` module SHALL contain no comparison of a Card id, Recipe id or Board_Profile id against a string literal.
4. THE `src/rules` module SHALL contain no numeric literal that is an electrical limit; each such value is read from a Card or the Board_Profile, and the Fix default table of Requirement 17 criterion 14 is the only table of electrical values.
5. WHEN `checkPlan` returns, THE Check_Result SHALL be JSON-serializable and SHALL contain no `undefined`, function or cyclic value.
6. THE Check_Result SHALL list the Problem codes it contains in a form the MCP `check_plan` tool can return without transformation.

### Requirement 18: Missing data fails closed

**User Story:** As the operator of IGOR, I want unknown values to make checks stricter, so that a gap in a part card can never become a silent pass.

#### Acceptance Criteria

1. THE Rule_Engine SHALL never treat a null or absent Card value as zero, as within limits, or as a pass.
2. IF a rule needs a Card value that is null and this document defines a conservative substitute for it, THEN THE Rule_Engine SHALL use the substitute and SHALL add an Info with code `DATA_ASSUMED` naming the field and the value assumed.
3. IF a rule needs a Card value that is null and no conservative substitute is defined, THEN THE Rule_Engine SHALL add a Blocker with code `DATA_MISSING` naming the Card and the field.
4. FOR any Plan and Library, replacing a non-null Card value with null SHALL NOT remove any Blocker from the Check_Result.

## Property traceability

| # | Property (build plan §8) | Where it lives | In this spec |
|---|---|---|---|
| P1 | No breadboard strip ever holds two different nets. | Spec 3 | Uses the Netlist of Requirement 3. |
| P2 | Replaying the steps reproduces the planned netlist exactly. | Spec 3 | Target netlist is Requirement 3. |
| P3 | The electrical rule check never passes a short, 5 V on a 3.3 V-only pin, or current over a limit. | **This spec** | 6.1, 6.2, 7.1, 7.7, 7.9, 8.1, 8.2, 8.5, 8.9, 8.10, 9.8, 10.2 |
| P4 | Across all tolerance corners, no pin exceeds its absolute maximum. | **This spec** | 13.1, 13.3, 13.9, 10.2 |
| P5 | No power-on gate comes before the continuity gates. | Spec 3 (ordering) | 16.2 fixes each gate's phase; 15.5 is the one ordered exception and is itself before the signal wire. |
| P6 | Every single damaging fault is caught by a gate before power-on. | Specs 3 and 5 (proved by fault injection) | 16.3 to 16.9 generate the gates; 16.11 blocks when coverage is missing. |
| P7 | Kirchhoff's current law in the solver. | Spec 5 | — |
| P8 | Pin planner never misuses strapping, input-only, ADC2-with-Wi-Fi or flash pins. | **This spec** (legality) and spec 3 (assignment) | 5.1, 5.3, 5.4, 5.6, 5.7, 5.12. Spec 3 adds: the planner's own assignments never use a strapping pin at all. |
| P9 | Each gate's expected reading is uniquely determined at its step. | Specs 3 and 5 | 16.10 only claims protection where faulted and expected intervals do not overlap. |
| P10 | Plan round-trip. | Spec 1 | 17.4 keeps fixed plans schema-valid. |
| P11 | Card schema validity and round-trip. | Spec 1 | 14.1 and 14.14 extend it to recipes. |
| P12 | An unverified card never gets fewer gates. | **This spec** and spec 3 | 15.1 |
| P13 | Pasted plan and IGOR-format plan give the identical netlist. | Specs 7 and 3 | 1.3, 3.5 make the netlist independent of order and naming. |
| P14 | Firmware pins always match the plan. | Specs 6 and 8 | 14.9 is the only place rules add firmware options; pins come from the plan alone. |

## Notes for design

- **Oracles.** Test P3 and P4 against oracles that are simpler than the implementation: a naive net walk for shorts and levels, and a brute-force loop over all Corners for voltages. Generators must inject faults (wrong rail, removed resistor, resistor ×10 and ÷10, 5 V output moved straight onto a pin, two outputs tied together) into otherwise valid plans.
- **A worked case to keep as a fixed test.** HC-SR04 Echo through 2.2 kΩ / 3.3 kΩ, fed from VIN at 4.3 to 5.25 V, 5 % resistors: the tap is 2.476 to 3.275 V. Safe at every Corner (limit 3.6 V). The logic-high margin is 1 mV above the ESP32's 2.475 V threshold, so 13.8 must report `MARGIN_TIGHT` and suggest 1 % resistors (margin about 84 mV). This is expected behaviour, not a bug.
- **Problem codes are API.** The UI, the MCP `check_plan` tool and tests all key on them. Add codes freely; never rename one.
- **Refusal data.** Spec 1 added `hazard` and `off_at_power_up` to the part card schema. Requirement 4 criterion 3 and Requirement 5 criterion 11 read them. No data in `data/` is edited by this spec.
- **Out of scope refusals.** RF design and PCB design cannot be detected from a Plan. Spec 7 refuses them at intake.
