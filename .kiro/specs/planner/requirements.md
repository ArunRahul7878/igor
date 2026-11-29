# Requirements Document

## Introduction

The Planner is the module `src/planner`. It takes an IGOR Plan that passed the rule check of `src/rules` with no Blocker, and produces a Build_Guide: a deterministic JSON document that a person can follow one wire at a time. The Build_Guide holds the final board pin of every connection, a two-breadboard layout, a wire list, stages with steps, gates with expected readings, and the single faults each gate catches.

The Planner draws nothing (spec 4), solves no circuit and simulates no meter (spec 5), talks to no firmware (spec 6) and calls no AI. It is pure TypeScript. It imports only the public entries of `src/parts` and `src/rules`.

This spec owns property tests P1, P2, P5, P6, P9 and P12 (gate level), the final-assignment re-assertion of P8, and determinism. They follow `.kiro/steering/testing.md`. The electrical rules in `.kiro/steering/electrical-safety.md` apply to every requirement: fail closed, USB unplugged before any wire moves, no powered gate before the unpowered gates of its stage.

Facts read from the code of spec 2 (`src/rules`) that this spec builds on:

- `checkPlan(plan, context)` returns `CheckResult` with `buildable`, `problems`, `netlist`, `gates` (`GateRequirement[]`), `supply`, `runtime`.
- A gate has a phase (`part-alone`, `unpowered`, `powered`, `self-test`), a probe on each side (`pin:`, `board:`, `ref:`, `body:`), an expected reading, and optionally `order_before`, the id of another gate.
- Plans already name a board pin in every board connection. The pin chooser (`chooseBoardPin`) and the pin legality test (`pinLegalityFor`) exist in `src/rules` but are not yet exported from its public entry.
- The rules' naive meter (`evaluateGate`, `Nets`, `readingMatches`, `readingDisjoint`, `buildCircuit`, `buildFaults`) exists inside `src/rules/gates` but is not yet exported from its public entry.
- Part cards do not yet say which breadboard holes a part's pins occupy. The board profile does not yet say how many columns a breadboard has.
- `data/plans/examples/weather-station.igor.json` is not buildable today: the rule check reports `VARIANT_UNCONFIRMED` for DS1.

## Glossary

- **Planner**: The module `src/planner` and its public function `planBuild`.
- **Rule_Check**: The function `checkPlan` of `src/rules`.
- **Plan**: A document that validates against `igor-plan.schema.json`.
- **Library**: The loaded parts library (`Library` of `src/parts`).
- **Build_Guide**: The JSON document the Planner returns, validated by `build-guide.schema.json`.
- **Planner_Result**: Either `{ ok: true, guide }` or `{ ok: false, problems, codes }`. A failed result carries no guide.
- **Planner_Problem**: A problem with the shape of the `Problem` type of `src/rules`, a stable `UPPER_SNAKE` code, and `rule` set to `planner:<id>`.
- **Assignment**: The record that ties one board endpoint of a Plan connection to one physical board header pin.
- **Header_Pin**: One physical pin of the board, identified by its header (`left` or `right`) and its position, with its label exactly as printed.
- **Breadboard**: One solderless breadboard in the model. The Planner uses the number given by the board profile (`breadboards_needed`) and names them `A` and `B`.
- **Hole**: One socket on a Breadboard. A main Hole is addressed by Breadboard, column, half (`t` for rows a to e, `b` for rows f to j) and row. A rail Hole is addressed by Breadboard, rail name and index.
- **Strip**: The set of Holes that a breadboard connects inside itself: the five Holes of one column half, or all Holes of one rail.
- **Footprint**: The data on a part card (or its variant) that says which Hole, relative to an anchor, each pin of the part occupies. A Footprint carries an `origin` of `ai-draft` or `measured`.
- **Placement**: The anchor, rotation and resulting Holes of one part in the layout.
- **Wire**: One jumper from one Hole to another Hole, with a colour and a length class.
- **Feeder_Wire**: A Wire from a Header_Pin to a rail Strip of a Breadboard. A Feeder_Wire belongs to no plan connection.
- **Module**: One non-passive part together with the passive parts whose pins connect only to that part, to board pins, or to rails. A passive that touches several Modules joins the Module with the lowest part ref.
- **Stage**: An ordered group of steps. Stage `S0` is the power rails. Every other Stage is one Module. A Stage can have a Sub_Stage.
- **Sub_Stage**: A Stage that holds one Held_Back_Wire. It follows its parent Stage and has its own plug-in step.
- **Step**: One instruction in a Stage. Step kinds are `unplug`, `confirm-labels`, `place-part`, `place-wire`, `gate`, `plug-in` and `stage-done`.
- **Gate**: A concrete meter check or board self-test in the Build_Guide, built from one `GateRequirement` of the Rule_Check.
- **Held_Back_Wire**: A Wire that the Planner places in a Sub_Stage because a powered or self-test Gate must come before it (an `order_before` link from such a Gate to a wire Gate).
- **As_Built_Circuit**: The circuit made of every part placed and every Wire placed up to a given Step, expressed in the node keys of the Rule_Check netlist (`board:<label>`, `rail:<provides>`, `part:<ref>.<pinId>`) through Strips.
- **Fault**: One single mistake applied to the As_Built_Circuit: a Wire end one column off, a Wire end across the centre gap, a missing Wire, two Wires swapped, a part rotated 180 degrees, or a supply Feeder_Wire on the wrong rail.
- **Damaging_Fault**: A Fault after which the faulted circuit has at least one of: two different supply or ground rails joined; a part pin with role `power` or `ground` joined to a rail other than the one it joins in the As_Built_Circuit; a GPIO board pin or a part signal pin joined to a supply rail it does not join in the As_Built_Circuit; a polarised part reversed; a resistor with a leg that no longer reaches its net.
- **Fault_Signature**: For one Gate, the ordered list of Faults that make that Gate's reading leave its expected interval.
- **Naive_Meter**: The evaluation of `evaluateGate` of `src/rules` on a circuit. It decides continuity, isolation, diode direction, and resistance across probes joined by direct resistors only. It answers `undecided` for every other case.
- **Planner_Support_API**: The additive exports of `src/rules/index.ts` that the Planner needs: `resolvePlan`, `buildNetlist`, `chooseBoardPin`, `pinLegalityFor`, `Nets`, `evaluateGate`, `probeNode`, `labelNode`, `readingMatches`, `readingDisjoint`, `readProbes`, and the types `Circuit`, `Reading`, `ResolvedPlan`.
- **Canonical_Serializer**: `serializeDocument` of `src/parts`.

## Requirements

### Requirement 1: Planner entry point and refusal

**User Story:** As a builder, I want the Planner to accept only plans the rules approved, so that no guide is ever written for an unsafe plan.

#### Acceptance Criteria

1. THE Planner SHALL expose `planBuild(plan, context)` where `context` has the type `RuleContext` of `src/rules`, and SHALL return a Planner_Result.
2. WHEN `planBuild` is called, THE Planner SHALL call the Rule_Check on the given Plan and SHALL NOT trust any value that the caller supplies about the Plan having passed.
3. IF the Rule_Check result has at least one Problem with severity `blocker`, THEN THE Planner SHALL return `{ ok: false }` with a Planner_Problem of code `RULES_BLOCKED` that lists every blocker of the Rule_Check, and SHALL return no Build_Guide.
4. IF any Planner_Problem of severity `blocker` arises during planning, THEN THE Planner SHALL return `{ ok: false }` with all such problems and SHALL return no Build_Guide and no partial guide.
5. WHEN the Rule_Check result has only warnings and infos, THE Planner SHALL plan the build and SHALL copy those warnings and infos into the `notes` of the Build_Guide.
6. IF a function inside the Planner throws, THEN THE Planner SHALL return `{ ok: false }` with a blocker of code `PLANNER_FAILED` that names the function, and SHALL NOT return a guide.
7. WHEN the Plan is `data/plans/examples/weather-station.igor.json` as stored, THE Planner SHALL return `{ ok: false }` with the code `RULES_BLOCKED` and the Rule_Check problem `VARIANT_UNCONFIRMED` for DS1, and SHALL return no Build_Guide.

### Requirement 2: Pin assignment

**User Story:** As a builder, I want every connection tied to a real header pin, so that I know exactly which pin of the board each wire goes to.

#### Acceptance Criteria

1. WHEN a Plan connection has a board endpoint that is a GPIO pin, THE Planner SHALL record an Assignment from that endpoint to the Header_Pin with the same label.
2. WHEN a Plan connection has a board endpoint that is a rail (`3V3`, `VIN`, or `GND`), THE Planner SHALL record an Assignment to the Header_Pin of that rail on the header whose Breadboard holds the part at the other end of the connection.
3. WHEN a rail has Header_Pins on both headers, THE Planner SHALL choose the Header_Pin on the same Breadboard as the part, and SHALL choose the left header when the part is on neither.
4. THE Planner SHALL re-assert the pin legality of every GPIO Assignment with `pinLegalityFor` of the Planner_Support_API on the final assignment.
5. IF a GPIO Assignment fails the re-assertion of pin legality, THEN THE Planner SHALL return a blocker of code `PIN_ASSIGNMENT_ILLEGAL` that names the endpoint and the pin, and SHALL include in the problem the pin that `chooseBoardPin` of the Planner_Support_API proposes, or `null` when it proposes none.
6. THE Planner SHALL use `chooseBoardPin` of the Planner_Support_API for every pin proposal and SHALL contain no second pin chooser.
7. FOR ALL Build_Guides, no Assignment SHALL use TX0, RX0, EN or a GPIO listed in `mcu.flash_gpio`, SHALL use an input-only pin as an output, SHALL use an ADC2 pin for an analog signal when the Plan has `wifi` true, or SHALL give a strapping pin to a part that can drive or pull it.

### Requirement 3: Physical facts and Footprints

**User Story:** As a builder, I want the layout to rest on recorded facts about each part, so that the guide never invents where a pin goes.

#### Acceptance Criteria

1. THE Planner SHALL read the Hole of every pin of every part with mount `breadboard` from the Footprint of the part's card, or from the Footprint of the part's variant when the variant has one.
2. IF a part with mount `breadboard` has no Footprint, THEN THE Planner SHALL return a blocker of code `FOOTPRINT_UNKNOWN` that names the part card, and SHALL NOT guess a Footprint.
3. WHEN a part has mount `flying-leads` or `off-board`, THE Planner SHALL allocate one Hole in a free column Strip for each lead of the part, and SHALL record the allocation as a `lead-terminal` Placement.
4. THE Planner SHALL read the number of Breadboards, the number of columns of a Breadboard, the first column of the board's header block and the rail layout from the board profile.
5. IF the board profile has no breadboard grid, THEN THE Planner SHALL return a blocker of code `BOARD_GRID_UNKNOWN` and SHALL NOT assume a size.
6. WHEN a Footprint or a breadboard grid has `origin` `ai-draft`, THE Planner SHALL copy the card id (or board id) and the open hand-check ids that affect the Footprint into the `unverified_facts` list of the Build_Guide.
7. THE Planner SHALL NOT set `trust.verified`, SHALL NOT write `verified_by` and SHALL NOT change any hand check.

### Requirement 4: Breadboard layout

**User Story:** As a builder, I want a layout where no two nets touch, so that the board I wire matches the plan.

#### Acceptance Criteria

1. THE Planner SHALL place the DevKit across Breadboard A and Breadboard B, with the left header in Breadboard A and the right header in Breadboard B, one pin to a column, in reading order, in row e of half `t` of each Breadboard.
2. THE Planner SHALL place every other part, in Stage order, at the lowest column outside the header block, on the Breadboard that holds the most Header_Pins that the part connects to, with Breadboard A winning a tie.
3. WHEN a part placement would leave a Hole occupied by two pins, or a pin outside the Breadboard, THE Planner SHALL move to the next free column on the same Breadboard, then to the other Breadboard.
4. IF no free column fits a part on any Breadboard, THEN THE Planner SHALL return a blocker of code `LAYOUT_DOES_NOT_FIT` that names the part.
5. THE Planner SHALL give each Plan connection exactly one Wire, from a free Hole in the Strip of one endpoint to a free Hole in the Strip of the other endpoint.
6. WHEN an endpoint of a Plan connection is a rail, THE Planner SHALL end that Wire in a Hole of the rail Strip of the Breadboard that holds the part, and SHALL add one Feeder_Wire from the rail's Header_Pin Strip to that rail Strip for each Breadboard that uses the rail.
7. IF a Strip has no free Hole for a Wire, THEN THE Planner SHALL return a blocker of code `LAYOUT_NO_FREE_HOLE` that names the Strip.
8. FOR ALL Build_Guides and FOR ALL Strips, the endpoints of the Wires and the pins of the placements that lie in one Strip SHALL all belong to one net of the Rule_Check netlist.
9. FOR ALL Build_Guides, no Hole SHALL hold more than one pin or Wire end.

### Requirement 5: Wire list

**User Story:** As a builder, I want each wire to have a colour and a length, so that I can cut or pick the right jumper.

#### Acceptance Criteria

1. THE Planner SHALL give each Wire a stable id `W01`, `W02`, and so on, in Step order.
2. THE Planner SHALL give each Wire a colour from a fixed table by net role: 5 V red, 3V3 orange, ground black, I2C SDA blue, I2C SCL yellow, other signals from a fixed palette in order of the first use of the net.
3. THE Planner SHALL give each Wire one length class from `short`, `medium` and `long`, using the column distance and the Breadboard of its two Holes, and SHALL give a Wire between the two Breadboards the class `long`.
4. THE Planner SHALL record for each Wire the Plan connection index it implements, or `null` for a Feeder_Wire.
5. THE Planner SHALL print part pin names in Wire steps exactly as printed on the part (the card pin `label`).

### Requirement 6: Stages

**User Story:** As a builder, I want power first and then one module at a time, so that a fault is found in the stage that caused it.

#### Acceptance Criteria

1. THE Planner SHALL create Stage `S0` for the power rails, holding the Feeder_Wires of every used rail.
2. THE Planner SHALL create one Stage per Module after `S0`.
3. THE Planner SHALL order Module Stages so that a part that hosts another part (`hosts` of its card) comes before the hosted part, and SHALL order the rest by part ref in ascending code-unit order.
4. WHEN a Stage is built, THE Planner SHALL give it these Steps in order: one `unplug` step; one `confirm-labels` step and its part-alone Gates for each part with part-alone Gates; one `place-part` step for each part of the Module; one `place-wire` step for each Wire of the Module; the unpowered Gates; one `plug-in` step; the powered Gates; the self-test Gates; one `stage-done` step.
5. THE Planner SHALL put each Wire into the Stage whose Module owns the later-placed endpoint of its Plan connection, and SHALL put each Feeder_Wire into `S0`.
6. THE Planner SHALL write the `unplug` step text so that it begins with the words "Unplug USB".
7. THE Planner SHALL write the `plug-in` step text so that it tells the person to plug USB in only after every unpowered Gate of the Stage has a recorded reading.
8. WHEN a Stage has no powered Gate and no self-test Gate, THE Planner SHALL still emit its `plug-in` step and `stage-done` step.

### Requirement 7: Reading `order_before` across phases

**User Story:** As a builder, I want a measurement that must happen before a wire goes in to happen before that wire, so that an unchecked part cannot put 5 V on a board pin.

#### Acceptance Criteria

1. THE Planner SHALL read `order_before` of a Gate as "this Gate comes before the step that places the Wire of the target Gate", and SHALL NOT read it as an order between two Gates.
2. THE Planner SHALL find the Wire of a target Gate as the Plan connection whose two endpoints equal the two probe points of the target Gate.
3. WHEN the Gate with `order_before` has phase `part-alone` or `unpowered`, THE Planner SHALL place that Gate in the wiring steps of the same Stage, directly before the `place-wire` step of the target's Wire.
4. WHEN the Gate with `order_before` has phase `powered` or `self-test`, THE Planner SHALL move the target's Wire into a Sub_Stage that follows the Stage, and SHALL place the Gate in the powered Gates of the parent Stage.
5. THE Planner SHALL give a Sub_Stage the same step order as a Stage (Requirement 6.4), with the Held_Back_Wire as its only `place-wire` step.
6. THE Planner SHALL move into the Sub_Stage every unpowered Gate whose reading is decided only after the Held_Back_Wire is placed (Requirement 8.3).
7. IF the target Gate of an `order_before` link does not exist in the Rule_Check result, THEN THE Planner SHALL return a blocker of code `ORDER_TARGET_MISSING` that names both Gate ids.
8. IF the Wire of a target Gate cannot be found, THEN THE Planner SHALL return a blocker of code `ORDER_TARGET_NOT_A_WIRE` that names both Gate ids.
9. FOR ALL Stages and Sub_Stages, every powered Gate and every self-test Gate SHALL come after the `plug-in` step, and the `plug-in` step SHALL come after every part-alone and unpowered Gate of the same Stage or Sub_Stage.

### Requirement 8: Gates and where they sit

**User Story:** As a builder, I want each meter check placed at the first moment it can give a clear answer, so that I always measure something that means one thing.

#### Acceptance Criteria

1. THE Planner SHALL build exactly one Gate in the Build_Guide for every `GateRequirement` of the Rule_Check, unless Requirement 9.5 omits it.
2. THE Planner SHALL replace every probe point of a Gate by the Hole of the matching pin or header pin, and SHALL keep the original probe text.
3. THE Planner SHALL place each part-alone Gate before the `place-part` step of its part.
4. THE Planner SHALL place each unpowered Gate (that has no `order_before`) directly after the first `place-wire` step at which the Naive_Meter, on the As_Built_Circuit of that step, gives a decided reading inside the Gate's expected interval.
5. WHEN a `GateRequirement` is the generic gate `board-short:<rail>`, THE Planner SHALL repeat that Gate in the unpowered Gates of every later Stage, with the id `board-short:<rail>@<stage id>`.
6. IF no `place-wire` step of the Stage gives such a reading for an unpowered Gate, THEN THE Planner SHALL return a blocker of code `GATE_NOT_DETERMINED` that names the Gate id and the Stage.
7. THE Planner SHALL place each powered Gate after the `plug-in` step of its Stage and SHALL place each self-test Gate after every powered Gate of that Stage.
8. THE Planner SHALL carry `requires_reading` unchanged from the `GateRequirement` onto the Gate.
9. THE Planner SHALL carry `if_fail` hints, `why` and `user_action` unchanged onto the Gate, and SHALL begin any `user_action` that moves a wire with "Unplug USB".

### Requirement 9: Expected readings are determined

**User Story:** As a builder, I want every expected reading to follow from the circuit I have built so far, so that a failing reading means something I can act on.

#### Acceptance Criteria

1. THE Planner SHALL give each Gate one `kind` from `continuity`, `isolation`, `resistance`, `diode`, `rail-voltage`, `bound`, `self-test` and `label-confirm`.
2. WHEN a Gate has `kind` `continuity`, `isolation`, `resistance` or `diode`, THE Planner SHALL check that the Naive_Meter on the As_Built_Circuit at the Gate's step gives a decided reading inside the Gate's expected interval.
3. WHEN a Gate has mode `dc-voltage` and both probes lie on nets that each hold a rail or ground in the As_Built_Circuit, THE Planner SHALL set `kind` to `rail-voltage` and SHALL set the expected interval to the difference of the board profile's rail intervals, rounded outward.
4. WHEN a Gate has mode `dc-voltage` and the rules supply an expected interval that is a safety limit or a card-declared output range, THE Planner SHALL set `kind` to `bound` and SHALL mark the Gate as a bound that the reading must stay inside.
5. IF a Gate would need a general circuit solver to give its expected reading, THEN THE Planner SHALL omit it from `gates` and SHALL list it in `omitted_gates` with the Gate id and the reason `NEEDS_SOLVER`.
6. FOR ALL Build_Guides, every Gate of kind `continuity`, `isolation`, `resistance` or `diode` SHALL have a reading, on the As_Built_Circuit at its step, that is decided and inside its expected interval.
7. FOR ALL Build_Guides, the Naive_Meter reading of a `resistance` Gate SHALL be the same whether it is computed on the As_Built_Circuit at the Gate's step or on that circuit with the Wires and parts of later steps removed.

### Requirement 10: Fault signatures

**User Story:** As a builder, I want a failed reading to point to the most likely mistake first, so that I fix the right wire.

#### Acceptance Criteria

1. THE Planner SHALL enumerate, for each Stage and Sub_Stage, these Faults: each Wire of the Stage removed; each end of each Wire moved one column to the left; each end moved one column to the right; each end moved across the centre gap to the other half of its column; each pair of Wires of the Stage with one end exchanged; each part of the Stage rotated 180 degrees; and, in `S0`, the 3V3 and VIN Feeder_Wires exchanged.
2. WHEN a Fault would put a Hole outside the Breadboard, THE Planner SHALL skip that Fault.
3. THE Planner SHALL build the faulted circuit of each Fault by changing a copy of the As_Built_Circuit and SHALL NOT change the As_Built_Circuit.
4. THE Planner SHALL put into the Fault_Signature of a Gate every Fault of the Gate's Stage or earlier Stages for which the Naive_Meter gives a decided reading outside the Gate's expected interval.
5. THE Planner SHALL order each Fault_Signature by a fixed rank of the Fault kind (missing Wire first, then one column off, then across the gap, then swapped Wires, then wrong rail, then rotated part), and then by Fault id in ascending code-unit order.
6. THE Planner SHALL write each Fault of a Fault_Signature as a plain sentence naming the part, the printed pin label and the Wire id, and SHALL begin the repair instruction with "Unplug USB".
7. WHEN a Gate has `kind` `self-test`, `label-confirm`, `bound` or `rail-voltage`, THE Planner SHALL give it an empty Fault_Signature.

### Requirement 11: Gate coverage of damaging faults

**User Story:** As a builder, I want every mistake that could burn a part to be caught before I plug in, so that a wiring error never costs me a board.

#### Acceptance Criteria

1. THE Planner SHALL classify each Fault as damaging or not by the definition of Damaging_Fault, using only the node keys of the As_Built_Circuit and the faulted circuit.
2. FOR ALL Damaging_Faults of a Stage or Sub_Stage, THE Planner SHALL find at least one part-alone or unpowered Gate of that Stage, or an earlier Stage's repeated Gate, whose Fault_Signature holds that Fault.
3. IF a Damaging_Fault has no such Gate, THEN THE Planner SHALL add one unpowered `isolation` Gate that probes between a node that changed net in the faulted circuit and the rail it joins in the faulted circuit, WHEN the Naive_Meter gives a decided reading in the As_Built_Circuit that differs from the faulted reading.
4. IF a Damaging_Fault still has no Gate after Requirement 11.3, THEN THE Planner SHALL return a blocker of code `GUIDE_COVERAGE_GAP` that names the Fault and the Stage, and SHALL return no Build_Guide.
5. THE Planner SHALL mark every Gate that it adds under Requirement 11.3 with `source` `planner-isolation`.
6. THE Planner SHALL never count a powered Gate, a self-test Gate or a `label-confirm` Gate as protection against a Damaging_Fault.

### Requirement 12: Unverified parts

**User Story:** As a builder using a part nobody has checked yet, I want at least the checks a verified part would get, so that trusting a draft card never lowers my safety.

#### Acceptance Criteria

1. THE Planner SHALL add no Gate and remove no Gate on account of a card's trust level, because the Rule_Check decides which Gates a card needs.
2. FOR ALL Plans, the ids of the Gates of the Build_Guide made from a Library in which every card is `imported` SHALL include the ids of the Gates of the Build_Guide made from the same Library in which every card is `verified`.
3. FOR ALL Plans, the number of Gates of a Build_Guide made with `imported` cards SHALL be at least the number of Gates made with `verified` cards.
4. THE Planner SHALL put every `label-confirm` Gate of the Rule_Check in a `confirm-labels` step before the first `place-wire` step that uses the part.

### Requirement 13: Replay equals the plan

**User Story:** As a builder, I want the guide to build exactly the circuit that was checked, so that the circuit on my desk is the one IGOR approved.

#### Acceptance Criteria

1. THE Planner SHALL provide `replayGuide(guide, library)` that builds the netlist of the Build_Guide from its `place-part` and `place-wire` steps alone, on empty Breadboards, in Step order.
2. THE `replayGuide` function SHALL model the board's internal ties: every Header_Pin with the same `provides` value belongs to one net.
3. WHEN `planBuild` has built a Build_Guide, THE Planner SHALL replay it and SHALL compare the result with the netlist of the Rule_Check.
4. IF the replayed netlist differs from the netlist of the Rule_Check, THEN THE Planner SHALL return a blocker of code `REPLAY_MISMATCH` that lists the differing nets, and SHALL return no Build_Guide.
5. FOR ALL Plans with no Blocker, the replayed netlist of the Build_Guide SHALL have the same nets, with the same members, as the Rule_Check netlist of the same Plan, including every part added by accepted fixes.

### Requirement 14: Determinism and serialization

**User Story:** As a maintainer, I want the same plan to give the same guide every time, so that saved guides, tests and print pages never drift.

#### Acceptance Criteria

1. FOR ALL Plans and Libraries, calling `planBuild` twice SHALL give Planner_Results that are deep-equal, including the order of every array.
2. FOR ALL Plans and Libraries, the Build_Guide serialized with the Canonical_Serializer SHALL be byte-identical between two calls.
3. THE Planner SHALL give the same Build_Guide for a Plan whose `parts` and `connections` arrays are in a different order, except for Wire ids and Step order that depend on connection index, which SHALL be derived from endpoint text and not from array position.
4. THE Planner SHALL use no clock, no randomness, no network, no file access and no Node-only API.
5. FOR ALL valid Build_Guides, serializing, parsing and serializing again SHALL give the same bytes.

### Requirement 15: Schema, types and module boundary

**User Story:** As a maintainer, I want the guide's format to be one schema and the module to stay pure, so that the screen, print and lab layers can trust it.

#### Acceptance Criteria

1. THE Planner SHALL return only Build_Guides that validate against `data/schemas/build-guide.schema.json`.
2. THE schema file SHALL use JSON Schema 2020-12 with `additionalProperties: false` on every object.
3. THE repository SHALL generate the TypeScript types of the schema into `src/parts/generated/build-guide.ts` with `npm run generate:types`, and no file SHALL declare a hand-written duplicate of those types.
4. THE changes to `part-card.schema.json`, `board-profile.schema.json` and `common.schema.json` SHALL be additive: only new optional properties and new `$defs`, with no property removed, renamed, made required or narrowed.
5. THE `src/planner` module SHALL import only from `src/parts/index`, from `src/rules/index` and from inside `src/planner`.
6. THE `src/planner` module SHALL contain no comparison of a part id, card id or board id with a string literal.
7. THE `src/planner` module SHALL contain no electrical limit as a numeric literal; every voltage, current and resistance SHALL come from a card, the board profile or the Rule_Check result.
8. THE changes to `src/rules/index.ts` SHALL only add exports and SHALL NOT change any existing behaviour; the existing tests of `src/rules` SHALL pass unchanged.

### Requirement 16: Words that reach the user

**User Story:** As a beginner, I want short plain steps that say what to do and what I should see, so that I can follow them without knowing electronics.

#### Acceptance Criteria

1. THE Planner SHALL write every step title in the form "STEP n/N — <part name> + <part name>" for module Stages, where `n` is the Stage number and `N` the number of Stages.
2. THE Planner SHALL write each `place-wire` instruction as one sentence of the form "Connect <part name> <printed pin label> to <part name or board> <printed pin label> with a <colour> wire."
3. THE Planner SHALL write each Gate as a reading the person takes, stating the meter mode, the probe positions, the expected reading and what to do if it differs.
4. THE Planner SHALL never write an instruction that tells the person to measure current by placing a meter across a supply, and SHALL never write an instruction that tells the person to skip a Gate.
5. WHEN a Gate has `protects_against`, THE Planner SHALL carry a skip as `skipped` in the guide's reading rules, and the Build_Guide SHALL state that a skipped protecting Gate blocks "It's alive!".

### Requirement 17: Fixtures and the print command

**User Story:** As a reviewer, I want saved guides and a plain-text printout, so that I can read what the Planner produces without a browser.

#### Acceptance Criteria

1. THE repository SHALL store, for each of `plant-alarm.igor.json` and `ultrasonic-distance.igor.json`, the Build_Guide as a canonical JSON fixture under `tests/fixtures/guides/`.
2. THE repository SHALL store, for `ultrasonic-no-divider.igor.json`, the Build_Guide of the Plan after `acceptFixes` of `src/rules` as a fixture under `tests/fixtures/guides/`.
3. THE repository SHALL store, for `weather-station.igor.json` as stored, the blocked Planner_Result (codes and problem codes) as a fixture under `tests/fixtures/guides/`.
4. THE repository SHALL store, for a copy of `weather-station.igor.json` that sets DS1's `variant` to the card's default variant id, the Build_Guide as a fixture under `tests/fixtures/guides/`, and SHALL mark in the fixture file name that the variant was set for the test.
5. WHEN the fixtures are regenerated by a test run, THE test SHALL compare the new guide with the stored fixture byte for byte and SHALL fail on any difference.
6. THE repository SHALL provide `npm run guide:print -- <plan file>` that loads the library, runs `planBuild`, and prints the stages, steps and Gates as plain text.
7. IF `planBuild` returns `{ ok: false }`, THEN THE print command SHALL print each problem code and message and SHALL exit with a non-zero status.
8. THE print command SHALL print the Gates with their phase, probe text, expected reading and Fault_Signature, and the wire list with colours and length classes.

## Analyze Requirements decisions

Decisions are filled in after the analysis run, below.
