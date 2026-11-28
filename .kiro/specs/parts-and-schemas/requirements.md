# Requirements Document

## Introduction

Spec 1 of IGOR is the parts library: the pure TypeScript module `src/parts` and the JSON Schemas in `data/schemas`. The module loads part cards, board profiles and recipes from JSON, validates them against their schemas, enforces library integrity rules that the schemas cannot express, looks parts up, resolves pin names, parses component values, and writes canonical JSON so that save and reload never change a document.

The JSON Schemas in `data/schemas` and the data files in `data/` already exist and are the source of truth. This spec adds two optional fields to the part card schema (`hazard` and `off_at_power_up`) and migrates the existing cards. The module follows `.kiro/steering/parts-library.md`, `structure.md` and `tech.md`. The module is pure: it performs no file, network, clock or random-number access, and it imports nothing from the rest of `src/`.

The spec covers correctness properties P10 and P11 from `.kiro/steering/testing.md`, plus three further properties on value parsing, pin resolution and trust.

## Glossary

- **Parts_Module**: The pure TypeScript module in `src/parts` that this spec defines.
- **Library**: An in-memory collection of Part_Cards, Board_Profiles and Recipes, each keyed by id, together with the file name each document was loaded from.
- **Loader**: The component of the Parts_Module that turns a set of named JSON documents into a Library.
- **Part_Card**: A JSON document that conforms to `data/schemas/part-card.schema.json` and describes one part.
- **Board_Profile**: A JSON document that conforms to `data/schemas/board-profile.schema.json` and describes one development board.
- **Recipe**: A JSON document that conforms to `data/schemas/recipe.schema.json` and describes special behaviour for one or more parts.
- **Plan**: A JSON document that conforms to `data/schemas/igor-plan.schema.json` and carries the intent of a build.
- **Schema_Validator**: The component of the Parts_Module that validates a document against a JSON Schema using Ajv with the 2020-12 draft.
- **Schema_Issue**: A record of one validation failure containing the file name, the JSON path (JSON Pointer) of the failing location, the schema keyword that failed and a message.
- **Integrity_Checker**: The component of the Parts_Module that runs the named integrity checks on a Library.
- **Integrity_Check**: One named, independently reportable rule from the list in Requirement 3 and Requirement 4.
- **Integrity_Issue**: A record of one Integrity_Check failure containing the check name, the file name, the JSON path and a message.
- **Firmware_Commands**: The exported constant `FIRMWARE_COMMANDS` that lists every command name defined in `docs/contracts/firmware-serial-protocol.md`.
- **Part_Finder**: The component of the Parts_Module that looks up Part_Cards by id, alias or marking text.
- **Pin_Resolver**: The component of the Parts_Module that maps a pin name written in a Plan to a pin id of a Part_Card.
- **Pin_List**: The list of pins in effect for a Part_Card and a variant. For a variant that has a `pins` field the Pin_List is that field; otherwise the Pin_List is the `pins` field of the Part_Card.
- **Value_Codec**: The component of the Parts_Module that parses and formats component values.
- **Component_Value**: A number paired with a unit, with the unit one of ohm, farad, henry.
- **Canonical_Serializer**: The component of the Parts_Module that writes a document as canonical JSON.
- **Canonical_JSON**: JSON text with object keys in a stable order, two-space indentation, `\n` line endings and one trailing newline.
- **Hazard_Marker**: The optional `hazard` field of a Part_Card, with value `mains`, `lithium-cell` or `charger`.
- **Off_At_Power_Up_Flag**: The optional boolean `off_at_power_up` field of a Part_Card for loads that must stay off during reset.
- **Verified_Card**: A Part_Card whose `trust.verified` is true.
- **Hand_Check**: One entry of `trust.hand_checks` on a document.
- **Generated_Types**: The TypeScript types in `src/parts/generated`, produced from the schemas by json-schema-to-typescript.

## Requirements

### Requirement 1: Load a Library from JSON

**User Story:** As a developer of IGOR modules, I want to load part cards, board profiles and recipes from JSON into one Library, so that the rules, planner and renderer read one validated source of data.

#### Acceptance Criteria

1. WHEN the Loader receives a set of named JSON documents grouped as part cards, board profiles and recipes, THE Loader SHALL return a Library that contains each document keyed by its `id` together with its file name.
2. THE Loader SHALL receive documents as already-parsed JSON values with their file names.
3. WHEN the Loader receives a document, THE Schema_Validator SHALL validate the document against the schema for its group (part card, board profile or recipe) with `common.schema.json` references resolved.
4. IF a document fails schema validation, THEN THE Schema_Validator SHALL report one Schema_Issue for each failing location, and each Schema_Issue SHALL contain the file name and the JSON path.
5. IF several documents fail schema validation, THEN THE Loader SHALL report the Schema_Issues of all documents in one result and SHALL NOT stop at the first failing document.
6. THE Loader SHALL list the Schema_Issues in a deterministic order, sorted by file name, then by JSON path, then by schema keyword.
7. WHEN the Loader receives the same documents in a different order, THE Loader SHALL return a Library and a list of issues that are deep-equal to the result for the original order.
8. THE Loader SHALL return a result that states whether the Library is valid, where valid means that there are no Schema_Issues and no Integrity_Issues.
9. THE Parts_Module SHALL take every TypeScript type for Part_Cards, Board_Profiles, Recipes and Plans from the Generated_Types.
10. THE Parts_Module SHALL contain no hand-written type that duplicates a Generated_Type.
11. THE Parts_Module SHALL provide an npm script that regenerates the Generated_Types from the schemas in `data/schemas`.
12. THE Parts_Module SHALL perform no React, DOM, Node-only API, network, clock or random-number access.
13. THE Parts_Module SHALL import nothing from any other folder in `src/`.
14. THE Parts_Module SHALL perform no file access.
15. IF no document fails schema validation, THEN THE Schema_Validator SHALL report no Schema_Issue.

### Requirement 2: Library identity and defaults of Part_Cards

**User Story:** As a part-library maintainer, I want file names, ids and variants checked, so that a card can always be found and a wiring step never uses an ambiguous variant.

#### Acceptance Criteria

1. THE Integrity_Checker SHALL provide the Integrity_Check `card-id-matches-file-name`, which requires that the `id` of each Part_Card equals the file name of the Part_Card without the `.json` extension.
2. THE Integrity_Checker SHALL provide the Integrity_Check `ids-unique`, which requires that no two Part_Cards share an `id`, no two Board_Profiles share an `id` and no two Recipes share an `id`.
3. THE Integrity_Checker SHALL provide the Integrity_Check `single-default-variant`, which requires that a Part_Card with a non-empty `variants` list has exactly one variant with `default` set to true.
4. THE Integrity_Checker SHALL provide the Integrity_Check `variant-pin-order-permutation`, which requires that each variant `pin_order` contains every pin id of the Part_Card exactly once and contains no other id.
5. THE Integrity_Checker SHALL provide the Integrity_Check `variant-ids-unique`, which requires that the variant ids within one Part_Card are distinct.
6. THE Integrity_Checker SHALL provide the Integrity_Check `pin-ids-unique`, which requires that the pin ids within one Pin_List are distinct.
7. IF a Part_Card has no `variants` field or an empty `variants` list, THEN THE Integrity_Checker SHALL treat the Part_Card as having one implicit default variant and SHALL report no Integrity_Issue for `single-default-variant`.

### Requirement 3: Cross-reference integrity of Part_Cards and Recipes

**User Story:** As a part-library maintainer, I want every reference between cards, variants, recipes and the firmware protocol checked, so that a typo in a data file fails at validation instead of on a user's desk.

#### Acceptance Criteria

1. THE Integrity_Checker SHALL provide the Integrity_Check `probe-point-pins-exist`, which requires that every probe point of the form `pin:<id>` in a `red` or `black` field of a `checks.meter` entry names a pin id in the Pin_List of the Part_Card or in the Pin_List of one of the variants of the Part_Card.
2. THE Integrity_Checker SHALL provide the Integrity_Check `expect-by-variant-keys-exist`, which requires that every key of `expect_by_variant` in a `checks.meter` entry is the id of a variant of the Part_Card.
3. THE Integrity_Checker SHALL provide the Integrity_Check `card-recipes-exist`, which requires that every recipe id listed in the `recipes` field of a Part_Card or of one of its variants is the id of a Recipe in the Library.
4. THE Integrity_Checker SHALL provide the Integrity_Check `recipe-targets-exist`, which requires that every part id in `applies_to.parts` of a Recipe is the id of a Part_Card in the Library, and that every variant id in `applies_to.variants` is the id of a variant of at least one Part_Card listed in `applies_to.parts`.
5. THE Integrity_Checker SHALL provide the Integrity_Check `hosts-pin-map-valid`, which requires that every value of every `hosts[].pin_map` is a pin id in the Pin_List of the Part_Card.
6. THE Integrity_Checker SHALL provide the Integrity_Check `self-test-command-known`, which requires that the `command` of every non-null `checks.self_test` is an element of the Firmware_Commands.
7. THE Parts_Module SHALL export the Firmware_Commands as a single constant in one source file.
8. THE Parts_Module SHALL include a test that compares the Firmware_Commands with the command names in the table of commands in `docs/contracts/firmware-serial-protocol.md`, so that the two lists cannot differ unnoticed.
9. THE Integrity_Checker SHALL provide the Integrity_Check `identify-tree-reference`, which reports no Integrity_Issue for an `identify_tree` id, because identification trees are loaded by a later spec.
10. THE Integrity_Checker SHALL provide the Integrity_Check `lookalike-parts-exist`, which requires that every `lookalikes[].part` id of a Part_Card is the id of a Part_Card in the Library.
11. IF an Integrity_Check finds a violation, THEN THE Integrity_Checker SHALL report an Integrity_Issue that names the check, the file name, the JSON path of the offending value and the offending value.

### Requirement 4: Board profile integrity

**User Story:** As a part-library maintainer, I want the board profile checked against its own pin table and against the rules of the ESP32, so that the planner never hands out a pin that can damage the board or fail at boot.

#### Acceptance Criteria

1. THE Integrity_Checker SHALL provide the Integrity_Check `headers-match-pin-table`, which requires that, for each header, the list `headers[].pins` equals the labels of the entries in `pins` whose `header` is that header, ordered by `position`, and that the `position` values of those entries are 1 to n without gaps or repeats.
2. THE Integrity_Checker SHALL provide the Integrity_Check `gpio-unique`, which requires that no non-null `gpio` number appears in more than one entry of `pins`.
3. THE Integrity_Checker SHALL provide the Integrity_Check `pin-labels-unique`, which requires that no label appears in more than one entry of `pins`, except that a label may repeat when every entry sharing it has `kind` equal to `ground` (boards print GND once per header). Amended in task 5.4 after the real ESP32 DevKit V1 profile, which has two GND pins.
4. THE Integrity_Checker SHALL provide the Integrity_Check `flash-gpio-not-on-header`, which requires that no GPIO listed in `mcu.flash_gpio` is the `gpio` of an entry of `pins`.
5. THE Integrity_Checker SHALL provide the Integrity_Check `strapping-never-safe`, which requires that every entry of `pins` whose `gpio` is listed in `mcu.strapping_gpio` has a `class` other than `safe`.
6. THE Integrity_Checker SHALL provide the Integrity_Check `input-only-roles`, which requires that an entry of `pins` with `input_only` true has none of the roles `digital-out`, `pwm-out`, `clock-out`, `i2c-sda`, `i2c-scl`, `uart-tx`, `onewire` or `digital-in-pullup`.
7. THE Integrity_Checker SHALL provide the Integrity_Check `assignment-order-safe`, which requires that every label in `planner.assignment_order` is the label of an entry of `pins` with `class` equal to `safe`.
8. THE Integrity_Checker SHALL provide the Integrity_Check `analog-pins-adc1`, which requires that every label in `planner.analog_pins` is the label of an entry of `pins` whose `adc` is non-null and whose `adc.unit` is 1.
9. THE Integrity_Checker SHALL provide the Integrity_Check `board-references-exist`, which requires that every pin label named in `buses`, `onboard[].pin`, `planner.rules[].pins` and `power.rails[].pin` is the label of an entry of `pins`.
10. WHEN a Board_Profile is loaded, THE Integrity_Checker SHALL run each Integrity_Check of this requirement on that Board_Profile and SHALL report an Integrity_Issue for every violation found.

### Requirement 5: Look up parts by id, alias and marking

**User Story:** As a developer of the plan parser and the identification flow, I want to find parts by id, alias or printed marking and receive every match, so that the caller can ask the user when more than one part fits.

#### Acceptance Criteria

1. WHEN the Part_Finder receives a part id, THE Part_Finder SHALL return the Part_Card of the Library whose `id` equals the given id, or an empty result when none matches.
2. WHEN the Part_Finder receives alias text, THE Part_Finder SHALL return every Part_Card whose `identity.name`, `id` or any entry of `identity.aliases` equals the alias text after case-folding and after trimming and collapsing whitespace.
3. WHEN the Part_Finder receives marking text, THE Part_Finder SHALL return every Part_Card that has an entry in `identity.markings` whose `text` equals the marking text after case-folding and after trimming and collapsing whitespace.
4. WHEN more than one Part_Card matches a lookup, THE Part_Finder SHALL return all matching Part_Cards ordered by `id`, and SHALL NOT choose between them.
5. WHEN no Part_Card matches a lookup, THE Part_Finder SHALL return an empty list and SHALL NOT raise an error.
6. THE Part_Finder SHALL return, for each match, the reason for the match, which is one of `id`, `name`, `alias` or `marking`.
7. THE Part_Finder SHALL return the same result for the same Library and the same query, in the same order.
8. WHEN the Part_Finder receives a query that is empty after trimming, THE Part_Finder SHALL return an empty list.
9. WHEN more than one match reason applies to one Part_Card for one query, THE Part_Finder SHALL return exactly one reason for that Part_Card, chosen by the priority `id`, then `name`, then `alias`, then `marking`, with the highest-priority applicable reason winning.

### Requirement 6: Resolve pin names to pin ids

**User Story:** As a developer of the plan parser, I want a pin name written in a plan resolved to a pin id of a card and variant, so that "Vcc", "VCC" and "vcc" all mean the same pin and a wrong pin is never chosen silently.

#### Acceptance Criteria

1. WHEN the Pin_Resolver receives a Part_Card, a variant id and a pin name, THE Pin_Resolver SHALL search the Pin_List of that variant.
2. WHERE the variant has a `pins` field, THE Pin_Resolver SHALL search the `pins` field of the variant and SHALL NOT search the `pins` field of the Part_Card.
3. WHEN the Pin_Resolver receives no variant id, THE Pin_Resolver SHALL search the Pin_List of the default variant.
4. WHEN the pin name equals the `id` of a pin in the Pin_List, ignoring letter case, THE Pin_Resolver SHALL return that pin id.
5. WHEN the pin name equals the `label` of a pin in the Pin_List, ignoring letter case, THE Pin_Resolver SHALL return the id of that pin.
6. WHEN the pin name equals an entry of `label_variants` of a pin in the Pin_List, ignoring letter case, THE Pin_Resolver SHALL return the id of that pin.
7. WHEN the pin name matches pins by more than one of `id`, `label` and `label_variants`, THE Pin_Resolver SHALL prefer an `id` match, then a `label` match, then a `label_variants` match.
8. IF the pin name matches more than one distinct pin at the same preference level, THEN THE Pin_Resolver SHALL return an ambiguous result that lists every matching pin id and SHALL NOT choose one.
9. IF the pin name matches no pin, THEN THE Pin_Resolver SHALL return a not-found result that lists the valid pin ids of the Pin_List.
10. IF the variant id is not a variant of the Part_Card, THEN THE Pin_Resolver SHALL return an unknown-variant result that lists the valid variant ids.
11. THE Pin_Resolver SHALL trim leading and trailing whitespace from the pin name before matching.

### Requirement 7: Parse and format component values

**User Story:** As a developer of the plan parser, I want component values such as "220R", "2.2k", "4k7", "470uF" and "100nF" converted to numbers with units and back, so that plans carry exact values and a typo is reported instead of guessed.

#### Acceptance Criteria

1. WHEN the Value_Codec receives a resistor value written with an optional multiplier among `R`, `k`, `K`, `M` and `m` (for example "220R", "2.2k", "4k7", "1M", "0R47"), THE Value_Codec SHALL return a Component_Value in ohm.
2. WHEN the Value_Codec receives a capacitor value written with a multiplier among `p`, `n`, `u`, `µ` and `m`, followed by `F` (for example "470uF", "100nF", "22pF"), THE Value_Codec SHALL return a Component_Value in farad.
3. WHEN the Value_Codec receives a value that uses a multiplier letter in place of the decimal point (for example "4k7" or "2u2"), THE Value_Codec SHALL read the letter as the decimal point and as the multiplier.
4. WHEN the Value_Codec receives a value that carries an explicit unit symbol (for example "220Ω", "2.2kΩ" or "10 uF"), THE Value_Codec SHALL ignore whitespace between the number and the multiplier and SHALL return the same number and unit as for the form without whitespace.
5. WHEN the Value_Codec receives a Component_Value, THE Value_Codec SHALL format the value in one canonical text form, with the shortest multiplier that gives a mantissa of at least 1 and below 1000, and with the multiplier letter in place of the decimal point for resistors.
6. THE Value_Codec SHALL format an ohm value below 1000 with the suffix `R`, a value from 1000 below 1000000 with `k`, and a value of 1000000 and above with `M`.
7. THE Value_Codec SHALL format a farad value with the suffix `pF`, `nF` or `uF` chosen by the same rule as in criterion 5.
8. IF the Value_Codec receives text that is not a valid value, THEN THE Value_Codec SHALL return a parse error that contains the input text and a reason, and SHALL NOT throw.
9. IF the Value_Codec receives a negative number, a zero number, a number that is not finite or a number with more than 3 significant digits of mantissa in the text, THEN THE Value_Codec SHALL return a parse error.
10. FOR ALL representable Component_Values x, parsing the formatted text of x SHALL produce a Component_Value equal to x (round-trip property).
11. FOR ALL valid value texts v, formatting the parsed v and then parsing the result SHALL produce a Component_Value equal to the parsed v, and formatting that value again SHALL produce the same text (canonical form is idempotent).
12. THE Value_Codec SHALL compute parsed numbers so that two different valid texts for the same value produce numbers that are equal with `===`.

### Requirement 8: Canonical serialisation

**User Story:** As a user and as a developer, I want plans, cards, board profiles and recipes written as canonical JSON, so that saving, loading and saving again gives byte-identical files and diffs stay small.

#### Acceptance Criteria

1. WHEN the Canonical_Serializer receives a Plan, a Part_Card, a Board_Profile or a Recipe, THE Canonical_Serializer SHALL return Canonical_JSON text.
2. THE Canonical_Serializer SHALL order the keys of each object by a fixed per-document-type key order, with the keys defined in the schema first in schema order and any remaining keys in ascending code-point order.
3. THE Canonical_Serializer SHALL keep the order of array elements unchanged.
4. THE Canonical_Serializer SHALL write numbers in the shortest form that parses back to the same number.
5. THE Canonical_Serializer SHALL write the text with two-space indentation, `\n` line endings and one trailing newline.
6. WHEN the Loader reads Canonical_JSON text produced by the Canonical_Serializer, THE Loader SHALL return a document that is deep-equal to the document that was serialised.
7. FOR ALL valid Plans, serialising, loading and serialising again SHALL produce text identical byte for byte to the first serialisation (property P10).
8. FOR ALL valid Part_Cards, Board_Profiles and Recipes, serialising, loading and serialising again SHALL produce text identical byte for byte to the first serialisation.
9. IF the Canonical_Serializer receives a value that is not valid JSON data (an `undefined`, a function, a `NaN`, an `Infinity` or a cyclic structure), THEN THE Canonical_Serializer SHALL return an error that names the JSON path of the value and SHALL NOT return text.
10. THE Canonical_Serializer SHALL NOT change the document it receives.

### Requirement 9: Property P11, every Part_Card is valid and stable

**User Story:** As a part-library maintainer, I want every real card checked and every schema-valid card, generated at random, to survive save and reload, so that no card in the library can corrupt on a round trip.

#### Acceptance Criteria

1. WHEN the test suite runs, THE Parts_Module tests SHALL load every file in `data/parts` and SHALL require that each file passes the Part_Card schema.
2. WHEN the test suite runs, THE Parts_Module tests SHALL require that the Library loaded from `data/boards`, `data/parts` and `data/recipes` has no Schema_Issue and no Integrity_Issue.
3. WHEN the test suite runs, THE Parts_Module tests SHALL generate Part_Cards that are valid under the Part_Card schema with a fast-check arbitrary, and SHALL NOT limit the inputs to the cards in `data/parts`.
4. FOR ALL generated valid Part_Cards, serialising, loading and serialising again SHALL produce text identical byte for byte to the first serialisation (property P11).
5. THE generator for Part_Cards SHALL produce cards that include `null` unknowns, each trust level, each interface type, variants with `pin_order` and variants with `pins`, and optional fields both present and absent.
6. THE property tests for P10 and P11 SHALL each run at least 500 generated cases in a local run.
7. IF a property test finds a counterexample, THEN THE test suite SHALL report the seed and the shrunk input.

### Requirement 10: Trust rules are enforced

**User Story:** As the owner of the parts library, I want the trust rules enforced in code as well as in the schema, so that nothing is ever shown as verified without a named person and finished hand checks.

#### Acceptance Criteria

1. THE Schema_Validator SHALL reject a Part_Card, Board_Profile or Recipe whose `trust.verified` is true and whose `trust.level` is not `verified`.
2. THE Schema_Validator SHALL reject a document whose `trust.verified` is true and whose `trust.verified_by` is null, missing or empty.
3. THE Schema_Validator SHALL reject a document whose `trust.verified` is true and which has a Hand_Check whose `done` is not true.
4. THE Integrity_Checker SHALL provide the Integrity_Check `verified-has-results`, which requires that every Hand_Check of a Verified_Card has a non-empty `result`.
5. THE Integrity_Checker SHALL provide the Integrity_Check `verified-has-date`, which requires that a Verified_Card has a non-null `verified_on`.
6. THE Integrity_Checker SHALL provide the Integrity_Check `unverified-hand-checks-open`, which is a named Integrity_Check that can be invoked on a document.
7. FOR ALL generated documents with `trust.verified` true, THE Loader SHALL report a validation failure unless `trust.level` is `verified`, `trust.verified_by` is non-empty and every Hand_Check has `done` true (trust property).
8. THE Parts_Module SHALL NOT include any function that sets `trust.verified` to true, writes `trust.verified_by` or sets a Hand_Check `done` to true on a document.
9. WHEN the test suite runs, THE Parts_Module tests SHALL require that no file in `data/parts`, `data/boards` or `data/recipes` has `trust.verified` true, unless the same file has a non-empty `verified_by` and every Hand_Check done.
10. THE Parts_Module SHALL provide a function that resets a document to `level` `imported`, `verified` false, `verified_by` null and `verified_on` null and reopens the Hand_Checks whose `affects` list names an edited field.
11. WHEN the Integrity_Check `unverified-hand-checks-open` runs on a document whose `trust.verified` is false and which has a Hand_Check with `done` true and no `result`, THE Integrity_Checker SHALL report a warning Integrity_Issue for that Hand_Check.

### Requirement 11: Extend the Part_Card schema with `hazard` and `off_at_power_up`

**User Story:** As the author of the safety rules, I want cards to carry a hazard marker and an off-at-power-up flag, so that later specs can refuse mains, lithium-cell and charger parts and can hold loads off during reset.

#### Acceptance Criteria

1. THE Part_Card schema SHALL define an optional field `hazard` whose value is one of `mains`, `lithium-cell` and `charger`.
2. THE Part_Card schema SHALL define an optional boolean field `off_at_power_up`.
3. THE Part_Card schema SHALL keep every property, requirement and constraint other than `hazard` and `off_at_power_up` unchanged, so that every Part_Card that was valid before the addition of those two fields remains valid.
4. IF a Part_Card has a `hazard` value other than `mains`, `lithium-cell` or `charger`, THEN THE Schema_Validator SHALL report a Schema_Issue with the path `/hazard`.
5. IF a Part_Card has an `off_at_power_up` value that is not a boolean, THEN THE Schema_Validator SHALL report a Schema_Issue with the path `/off_at_power_up`.
6. WHEN the schema change is applied, THE migration SHALL set `off_at_power_up` to true on each existing Part_Card whose `interface.type` is `load` and whose `interface.drive` is `module-has-driver` or `needs-driver`, and SHALL leave `off_at_power_up` absent on every other Part_Card.
7. THE migration SHALL leave `hazard` absent on every existing Part_Card, because none of the existing parts is a mains, lithium-cell or charger part.
8. THE migration SHALL leave `trust` unchanged on every existing Part_Card.
9. THE migration SHALL write each migrated Part_Card as Canonical_JSON.
10. WHEN the migration has run, THE Parts_Module tests SHALL require that every file in `data/parts` passes the Part_Card schema.
11. WHEN the schema change is applied, THE Generated_Types SHALL be regenerated so that they contain the two new fields.
12. THE migration SHALL be runnable a second time and SHALL leave every file byte-identical on the second run.

### Requirement 12: Pin resolution property

**User Story:** As a developer of the plan parser, I want pin resolution proven for every label in every letter case, so that a plan never connects to the wrong pin.

#### Acceptance Criteria

1. FOR ALL valid Part_Cards, for ALL variants of the Part_Card, for ALL pins in the Pin_List of that variant, for ALL labels and `label_variants` of that pin, and for ALL letter-case rewritings of that name, THE Pin_Resolver SHALL return the id of that pin or an ambiguous result that includes the id of that pin (pin resolution property).
2. FOR ALL pairs of pins in one Pin_List with no overlapping names ignoring letter case, THE Pin_Resolver SHALL return, for a name of one pin, that pin and never the other pin.
3. THE pin resolution property test SHALL run at least 500 generated cases in a local run.
4. THE pin resolution property test SHALL use generators that include pin names with digits, `+`, `-`, `_` and non-ASCII letters.

### Requirement 13: Repository integration and checkpoint commands

**User Story:** As the project owner, I want the module wired into the repository tooling and committed in small steps, so that the checkpoint in `docs/briefs/README.md` passes on a clean clone.

#### Acceptance Criteria

1. THE Parts_Module SHALL export its public functions and constants from `src/parts/index.ts`.
2. THE `npm run validate:data` script SHALL load all files under `data/boards`, `data/parts` and `data/recipes` through the Loader and SHALL print every Schema_Issue and Integrity_Issue with the file name and JSON path.
3. IF a data file has a Schema_Issue or an Integrity_Issue, THEN THE `npm run validate:data` script SHALL exit with a non-zero exit code.
4. IF a Part_Card has a probe point `pin:<id>` that names no pin, or two variants with `default` true, or `trust.verified` true without `verified_by`, THEN THE `npm run validate:data` script SHALL exit with a non-zero exit code and SHALL print a message that names the file, the JSON path and the failed check.
5. THE test suite SHALL include one test file per property, named `p10-...` and `p11-...` under `tests/property`, together with the value, pin-resolution and trust property tests.
6. THE test suite SHALL include one example test for each Integrity_Check, containing one passing case and one failing case.
7. THE tests in `tests/property` for P10 and P11 SHALL use `arbPlan` and `arbCard` generators in `tests/property/arbitraries`.
8. WHEN a task group of this spec is finished and `npm run validate:data`, `npm run typecheck` and `npm run lint` all pass for that task group, THE developer SHALL commit the work with a message in the form `type(module): what changed [spec parts-and-schemas task n]` and SHALL push the commit to `origin main`.
9. THE Parts_Module SHALL be free of `any` types and SHALL pass `npm run typecheck` and `npm run lint`.
