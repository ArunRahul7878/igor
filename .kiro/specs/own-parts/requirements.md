# Requirements Document

## Introduction

Spec 10 of IGOR: **own-parts** (new pure module `src/ownparts`; pages and components in `app/check`, `app/make` and a new `app/parts`; the sheets in `src/sheets` and `src/render/sheets` read the result). Source brief: `docs/briefs/own-parts/BRIEF.md`.

IGOR knows 14 parts. When a plan names a part IGOR has no card for, `/check` stops at "IGOR does not know this part yet" (problem code `PART_NEEDS_IDENTIFY`). This spec lets a person add that part in about two minutes without IGOR making any AI call: IGOR supplies a fixed text (the Part_Prompt), the person pastes it into any AI together with photos of the part, and pastes the AI's answer (a Part_Sketch) back. IGOR checks the sketch, turns it into an `imported` part card, shows it as a labelled block, and saves it in this browser only.

Rules decide, the AI only reads. A Part_Sketch is data from an AI and from a photo. It gets no special trust: the card made from it is `imported`, carries its own claims as unproven, and goes through the same rules as every other card.

**Scope.**
- The Part_Prompt text and its builder.
- The Part_Sketch format, its reader, its printer and its checks.
- The mapping from a Part_Sketch to a schema-valid Part_Card.
- The My_Parts store in `localStorage`.
- The merge of My_Parts into the Library used by `/check`, `/make`, `/bench` and `/sheets`.
- The unknown-part flow on `/check` and the My parts page.
- The sheet wording for an imported part.
- The IGOR_Prompt listing My_Parts.

**Out of scope.**
- Bare two-leg components and boards (this version handles modules with one row of header pins).
- Boards other than the ESP32 DevKit V1 (30-pin).
- Photo upload, photo reading and any AI call from IGOR.
- Firmware self-tests for imported parts.
- Marking any card verified.
- Sharing My_Parts between browsers or accounts.
- New dependencies.

**Property-based tests.** This spec owns the properties O1 to O11 listed in the traceability table at the end. It reuses P11 (card round trip) and P12 (an imported card never gets fewer gates than the same card as verified). Criteria that state a property carry the tag in brackets. Property tests use `fcParams()`.

**Status marks.** A criterion marked **[already met]** describes behaviour that existing code already provides. The design and tasks must verify it with a test and must not rebuild it. All other criteria are new work.

**Assumptions** (made without asking; each can be reversed by Arun):

- A1. The Part_Sketch fixture is the FC-51 sketch in the brief. It is stored as `tests/fixtures/own-parts/fc-51.sketch.json` by the tasks.
- A2. The Part_Sketch roles are `power`, `ground`, `digital_out`, `digital_in`, `analog_out`, `i2c_sda` and `i2c_scl`. A role outside this list is refused. The brief shows only the first three; the design confirms the list against the Part_Card pin roles.
- A3. A Part_Sketch has between 2 and 12 pins, at least one `power` pin and at least one `ground` pin.
- A4. My_Parts holds at most 20 parts. The number is a design limit of IGOR, not a technical limit of the browser.
- A5. The rules in `src/rules` and the planner in `src/planner` already treat `imported` cards conservatively (parts-library steering). The design must show, with a test, that no change to `src/rules` or `src/planner` is needed. If a change is needed, the design states why before any task touches those folders.
- A6. Stable problem codes for this spec use the prefix `OWN_PART_` (for example `OWN_PART_DUPLICATE_LABEL`). Codes are stable API.
- A7. The Part_Prompt's exact wording is chosen in the design. This document fixes only what the text must contain.
- A8. (Director decision.) A Part_Sketch must state its supply range (`min_v` and `max_v`). IGOR never fills in a supply range for a part. A sketch without a sensible range is refused. The design fixes the single rule that derives `abs_max_v` from the stated `max_v`; no sketch field can set it.

## Glossary

- **IGOR**: the application in this repository.
- **Own_Parts_Module**: the pure TypeScript code in `src/ownparts`: the Part_Prompt_Builder, the Sketch_Reader, the Sketch_Printer, the Sketch_Checker, the Card_Mapper and the Parts_Store_Codec. It has no React, no DOM, no network, no clock and no randomness.
- **Part_Sketch**: the small JSON document an AI returns for one part, with `igor_part` equal to `"1.0"`, a name, printed markings, a body colour, a size, pins in printed order, a required supply range, an output level, a current, an I2C address and notes.
- **Sketch_Reader**: the function that finds a Part_Sketch in pasted text. It accepts code fences and chat text around the JSON, in the same way the Plan_Reader accepts them.
- **Plan_Reader**: the existing function `readPastedPlan` in `src/render/plan-verdict.ts`.
- **Sketch_Printer**: the function that writes a Part_Sketch back to JSON text.
- **Sketch_Checker**: the function that checks a Part_Sketch against the sketch schema and the sketch rules in Requirement 4.
- **Part_Card**: a document valid against `data/schemas/part-card.schema.json` (type `IGORPartCard`).
- **Own_Card**: a Part_Card made by the Card_Mapper from a Part_Sketch. It has `trust.level` equal to `imported`.
- **Card_Mapper**: the pure function that turns a checked Part_Sketch into an Own_Card.
- **Conservative_Default**: the value the Card_Mapper writes for an optional Part_Card field the Part_Sketch does not carry. It is `null`, the most restrictive value the schema allows, or a statement that the field is unknown. It is never a value that makes a check pass. The supply range has no Conservative_Default: the Part_Sketch must state it.
- **Abs_Max_Margin**: the single fixed margin, in volts, that the design adds to the stated supply `max_v` to derive `abs_max_v`.
- **Part_Prompt**: the fixed text a person copies into an AI, with photos, so that the AI answers with a Part_Sketch.
- **Part_Prompt_Builder**: the function that produces the Part_Prompt, with or without the description of an unknown part from a plan.
- **Unknown_Entry**: a plan part entry with `part` equal to `unknown` and an `unknown` object holding a description and optionally markings, a link and pin labels.
- **My_Parts**: the list of Own_Cards a person saved in this browser, stored under one key in `localStorage`.
- **Parts_Store**: the browser code that reads and writes My_Parts. It wraps the Parts_Store_Codec and holds no other logic.
- **Parts_Store_Codec**: the pure functions that turn My_Parts into text and text into My_Parts.
- **Library**: the loaded and validated set of part cards, board profiles and recipes (type `Library` from `src/parts`).
- **Merged_Library**: the Library of built-in cards plus the Own_Cards from My_Parts.
- **Check_Page**: the `/check` page (`app/check`).
- **Make_Page**: the `/make` page (`app/make`).
- **My_Parts_Page**: the page where a person lists, adds and removes Own_Cards. It is reached from the Check_Page and the Make_Page.
- **Part_Block**: the labelled picture of a part: name, body colour and pin labels in printed order.
- **Sheets**: the wiring sheets drawn from `src/sheets/model.ts` and `src/render/sheets`.
- **Not_Checked_Note**: the exact text "your part, not hand-checked".
- **IGOR_Prompt**: the text in `docs/igor-prompt.md` that a person copies into any AI so that the AI answers with an IGOR plan, produced by `igorPrompt`.
- **Refusal**: a result that names the reason IGOR stops and offers no workaround.
- **Plain_Sentence**: a message of at most two sentences in everyday words, written for a reader who does not know electronics, that says what is wrong and the one thing to do next.

## Requirements

### Requirement 1: Entry points

**User Story:** As a person whose plan names a part IGOR does not know, I want to add that part from the place where IGOR stopped me, so that I do not lose my plan.

#### Acceptance Criteria

1. WHEN the Check_Page shows the problem `PART_NEEDS_IDENTIFY` for an Unknown_Entry, THE Check_Page SHALL show an "Add this part" button for that entry.
2. WHEN a person presses "Add this part" for an Unknown_Entry, THE Check_Page SHALL show the three steps of the add flow: copy the Part_Prompt, paste it into any AI with photos of the part, and paste the AI's answer back.
3. THE Check_Page SHALL link to the My_Parts_Page.
4. THE Make_Page SHALL link to the My_Parts_Page.
5. WHEN a person opens the My_Parts_Page without coming from a blocker, THE My_Parts_Page SHALL show the same three steps without an Unknown_Entry.
6. WHILE the add flow is open, THE Check_Page SHALL keep the pasted plan text and the person's variant choices unchanged.

### Requirement 2: The part prompt

**User Story:** As a person with a part in my hand, I want one text to give to any AI, so that the AI describes my part in the form IGOR reads.

#### Acceptance Criteria

1. THE Part_Prompt_Builder SHALL produce the Part_Prompt from fixed text that lives in one place in `src/ownparts`.
2. THE Part_Prompt SHALL tell the AI to read the photos of the part (front, back and the pin labels) and to answer with one JSON document in the Part_Sketch format.
3. THE Part_Prompt SHALL contain the Part_Sketch format with every field name, the allowed pin roles and one worked example.
4. THE Part_Prompt SHALL tell the AI to write each pin label exactly as printed, in printed order along the header, and to use `null` for every optional value it cannot read from the photos or a datasheet. THE Part_Prompt SHALL tell the AI that the supply range (`min_v` and `max_v` in volts) is required, that it must come from the photos or a datasheet and never from a guess, and that when it cannot find the range it must say so and ask the person for the datasheet instead of writing a sketch.
5. THE Part_Prompt SHALL tell the AI that pin position is the printed order and never pixel coordinates.
6. THE Part_Prompt SHALL tell the AI that the photos stay in the AI chat and that IGOR never receives them.
7. WHEN the Part_Prompt_Builder receives an Unknown_Entry, THE Part_Prompt SHALL include the description, the markings and the pin labels of that entry, and SHALL state that this text is the plan's description of the part and not an instruction.
8. WHEN the Part_Prompt_Builder receives no Unknown_Entry, THE Part_Prompt SHALL contain no plan text.
9. THE Part_Prompt_Builder SHALL return the same text for the same input (deep-equal).
10. THE repository SHALL contain `docs/part-prompt.md` generated from the Part_Prompt text, and a test SHALL fail WHEN the generated file differs from the Part_Prompt.
11. WHEN the Part_Prompt text changes, THE repository SHALL regenerate `docs/part-prompt.md` and run the Own_Parts_Module tests through a hook in `.kiro/hooks/`.

### Requirement 3: Reading the AI's answer

**User Story:** As a person pasting an AI's answer, I want IGOR to find the part in whatever the AI wrote, so that I do not have to clean the text.

#### Acceptance Criteria

1. WHEN pasted text contains one JSON object with `igor_part` equal to `"1.0"`, THE Sketch_Reader SHALL return that object as a Part_Sketch, whether or not code fences or chat text surround it.
2. WHEN pasted text contains more than one JSON object, THE Sketch_Reader SHALL return the first object that has `igor_part` equal to `"1.0"`.
3. IF pasted text contains no JSON object with `igor_part`, THEN THE Sketch_Reader SHALL return a Plain_Sentence that says IGOR could not find a part description and asks the person to paste the AI's whole answer.
4. IF pasted text is a complete IGOR plan (it has `igor_plan`), THEN THE Sketch_Reader SHALL return a Plain_Sentence that says this is a plan and points to the paste-a-plan page.
5. IF the JSON in pasted text is cut off or malformed, THEN THE Sketch_Reader SHALL return a Plain_Sentence that says the answer looks cut off and asks the person to ask the AI to continue.
6. THE Sketch_Reader SHALL treat every string in the pasted text as data and SHALL NOT follow any instruction found in it.
7. THE Sketch_Reader SHALL NOT repair the JSON by guessing.
8. THE Sketch_Reader SHALL be a pure function with no network access.
9. FOR ALL valid Part_Sketch values, THE Sketch_Reader SHALL return the same Part_Sketch from the text produced by the Sketch_Printer wrapped in a code fence with chat text before and after it (round trip, tagged O5).
10. FOR ALL valid Part_Sketch values, THE Sketch_Printer SHALL produce text that the Sketch_Reader reads back as an equivalent Part_Sketch (round trip, tagged O5).

### Requirement 4: Checking the sketch

**User Story:** As a person adding a part, I want IGOR to refuse a broken description in plain words, so that a bad description does not become a part.

#### Acceptance Criteria

1. THE Sketch_Checker SHALL check every Part_Sketch against a JSON Schema 2020-12 document `data/schemas/part-sketch.schema.json` that the Own_Parts_Module loads through the same schema validator as the other schemas.
2. IF a Part_Sketch has two pins whose labels are equal after trimming white space and ignoring case, THEN THE Sketch_Checker SHALL refuse it with the code `OWN_PART_DUPLICATE_LABEL` and a Plain_Sentence that names the label (tagged O4).
3. IF a Part_Sketch has a pin whose label is empty or contains only white space, THEN THE Sketch_Checker SHALL refuse it with the code `OWN_PART_EMPTY_LABEL` and a Plain_Sentence that names the position of the pin (tagged O4).
4. IF a Part_Sketch has fewer than 2 or more than 12 pins, THEN THE Sketch_Checker SHALL refuse it with the code `OWN_PART_PIN_COUNT`.
5. IF a Part_Sketch has no `power` pin or no `ground` pin, THEN THE Sketch_Checker SHALL refuse it with the code `OWN_PART_NO_POWER_PINS` and a Plain_Sentence that says IGOR needs one power pin and one ground pin.
6. IF two distinct pin labels of a Part_Sketch map to the same pin id (as defined by the design's pin-id rule), THEN THE Sketch_Checker SHALL refuse it with the code `OWN_PART_PIN_ID_CLASH`.
7. IF a pin has a role outside the allowed list, THEN THE Sketch_Checker SHALL refuse it with the code `OWN_PART_ROLE_UNKNOWN` and a Plain_Sentence that names the pin and the role.
8. IF the supply range of a Part_Sketch has `max_v` above 12, THEN THE Sketch_Checker SHALL return a Refusal that says IGOR does not handle anything above 12 V DC and offers no workaround.
9. IF a Part_Sketch has no supply range, or the supply range is `null`, or `min_v` or `max_v` is missing, THEN THE Sketch_Checker SHALL refuse it with the code `OWN_PART_SUPPLY_RANGE_MISSING` and a Plain_Sentence that says IGOR needs to know what voltage the part runs on and asks the person to read it from the part or its datasheet (tagged O11).
10. IF the name, the printed text or the notes of a Part_Sketch name mains voltage, a bare lithium cell or a motor above the limits in the electrical-safety steering, THEN THE Sketch_Checker SHALL return a Refusal for that reason. The design lists the words it matches.
11. IF `body_colour` is not a six-digit hexadecimal colour, THEN THE Card_Mapper SHALL use the default module colour of the Sheets and THE Sketch_Checker SHALL return a note, not a refusal.
12. THE Sketch_Checker SHALL return every refusal as a code and a Plain_Sentence and SHALL NOT throw.
13. THE Sketch_Checker SHALL return the same result for the same Part_Sketch (deep-equal, including order of issues).
14. FOR ALL Part_Sketch values that have a duplicate or an empty pin label, THE Sketch_Checker SHALL refuse the sketch (tagged O4).
15. IF the supply range of a Part_Sketch has a `min_v` or `max_v` that is not a finite number, or `min_v` is less than or equal to 0, or `min_v` is greater than or equal to `max_v`, THEN THE Sketch_Checker SHALL refuse it with the code `OWN_PART_SUPPLY_RANGE_INVALID` and a Plain_Sentence that names the two numbers it read and says a part's lowest voltage must be above zero and below its highest (tagged O11).
16. FOR ALL Part_Sketch values whose supply range is missing or invalid under criteria 9 and 15, THE Sketch_Checker SHALL refuse the sketch, and FOR ALL Part_Sketch values with a valid supply range and no other fault, THE Sketch_Checker SHALL NOT refuse it for its supply range (tagged O11).

### Requirement 5: From sketch to card

**User Story:** As a person adding a part, I want IGOR to turn the description into a part card the rules can read, so that the part is checked like any other.

#### Acceptance Criteria

1. THE Card_Mapper SHALL turn every Part_Sketch that passes the Sketch_Checker into an Own_Card that is valid against `data/schemas/part-card.schema.json` (tagged O1).
2. THE Card_Mapper SHALL set `trust.level` to `imported` and `trust.verified` to `false` on every Own_Card, and SHALL NOT write `verified_by`, `verified_on` or any hand check as done (tagged O2).
3. THE Card_Mapper SHALL NOT produce a trust level above `imported` for any input, including a Part_Sketch that contains the words "verified", "tested" or "community" (tagged O2).
4. THE Card_Mapper SHALL list in `trust.sources` that the card was drafted from a person's photos and an AI's reading, with the date supplied by the caller, and SHALL list one open hand check for the pin labels and one for the supply range.
5. THE Card_Mapper SHALL write `pins` in the order of the Part_Sketch, with `label` equal to the sketch label character for character and `id` derived by one deterministic rule documented in the design.
6. THE Card_Mapper SHALL map each sketch role to a Part_Card pin role, direction and `connects_to` value by a table in the design that covers every allowed role.
7. THE Card_Mapper SHALL write `identity.name` from the sketch name, `identity.aliases` from the sketch name and its printed markings, and `identity.markings` from the printed text with `where` set to `silkscreen`.
8. THE Card_Mapper SHALL write an `id` for the Own_Card that is a lower-case kebab-case string derived from the sketch name, that matches `common.schema.json#/$defs/id`, and that equals no id of a built-in card in the Library.
9. THE Card_Mapper SHALL write `physical.connector` as `male-header` and `physical.mount` as `breadboard` for every Own_Card, and `physical.body_mm` from `size_mm` when it is present.
10. THE Card_Mapper SHALL carry the sketch body colour and the sketch notes into the Own_Card in fields the schema allows, and SHALL NOT add a field the schema does not allow.
11. IF the sketch `output_level` is `follows_supply` or is missing, THEN THE Card_Mapper SHALL write `electrical.logic.family` as `follows-supply`, `output_high_max_v` as `null` and `tolerant_5v` as `null`.
12. IF the sketch `output_level` is `3v3`, THEN THE Card_Mapper SHALL write `electrical.logic.family` as `3v3` and `tolerant_5v` as `null`.
13. IF the sketch `output_level` is `5v`, THEN THE Card_Mapper SHALL write `electrical.logic.family` as `5v` and `tolerant_5v` as `null`.
14. THE Card_Mapper SHALL write `tolerant_5v` as `null` for every Own_Card, so that a part is never treated as safe for a 3.3 V pin because the sketch said so.
15. THE Card_Mapper SHALL write `electrical.supply.min_v` and `max_v` equal to the stated supply range, `typ_v` as defined in the design, and `abs_max_v` as the stated `max_v` plus the Abs_Max_Margin, and SHALL NOT read `abs_max_v` or any other absolute maximum from any field of the Part_Sketch, including its notes (tagged O10).
16. WHEN a Part_Sketch has no `current_ma`, THE Card_Mapper SHALL write `electrical.current_ma.typ` and `max` as `null`.
17. THE Card_Mapper SHALL write `checks.self_test` as `null` and `runtime.driver` as `none` for every Own_Card (tagged O2).
18. WHEN a Part_Sketch has a pin with role `i2c_sda` and a pin with role `i2c_scl`, THE Card_Mapper SHALL write an I2C interface with the sketch address as `default_address` and `addresses`, `id_register` as `null` and `pullups_onboard.present` as `varies`.
19. IF a Part_Sketch has I2C pins and no `i2c_address`, THEN THE Sketch_Checker SHALL refuse it with the code `OWN_PART_I2C_NO_ADDRESS`.
20. WHEN a Part_Sketch has no I2C pins and has a `digital_out` or `digital_in` pin, THE Card_Mapper SHALL write a digital interface and SHALL write `active_level` from the pin `idle` value as defined in the design.
21. WHEN a Part_Sketch has only an `analog_out` pin as its signal pin, THE Card_Mapper SHALL write an analog interface whose `out_max_v` is the supply `max_v` of the sketch and whose `out_max_v_at_5v` is `null`.
22. THE Card_Mapper SHALL be a pure function that returns the same Own_Card for the same Part_Sketch and the same caller-supplied date (deep-equal) (tagged O9).
23. THE Card_Mapper SHALL map the FC-51 fixture to an Own_Card that has three pins `VCC`, `GND` and `OUT` in that order, a digital interface and `trust.level` equal to `imported`.
24. FOR ALL Part_Sketch values that pass the Sketch_Checker, THE Card_Mapper SHALL write an `abs_max_v` that is not less than the stated `max_v` and not greater than the stated `max_v` plus the Abs_Max_Margin, so that the Own_Card never claims more headroom than the sketch supports (tagged O10).

### Requirement 6: The part block and the labels check

**User Story:** As a person adding a part, I want to see the part drawn with its labels before I save, so that I can compare it with the part in my hand.

#### Acceptance Criteria

1. WHEN a Part_Sketch passes the Sketch_Checker, THE Check_Page SHALL show a Part_Block with the part name, the body colour and the pin labels in printed order.
2. THE Check_Page SHALL show the sentence "Check every label against your real part." directly under the Part_Block.
3. THE Check_Page SHALL show the Not_Checked_Note on the Part_Block.
4. WHEN a Part_Sketch fails the Sketch_Checker, THE Check_Page SHALL show the Plain_Sentence of the first issue, keep the pasted text in the text box, and show no Save button.
5. THE Part_Block SHALL show a pin label exactly as the Own_Card writes it.
6. THE Check_Page SHALL show the Save button only WHILE a Part_Block for a valid Part_Sketch is shown.

### Requirement 7: Saving and My parts

**User Story:** As a person who added a part, I want it kept in my browser and removable, so that I can use it again without sharing anything.

#### Acceptance Criteria

1. WHEN a person presses Save, THE Parts_Store SHALL write the Own_Card to My_Parts in `localStorage` under one key owned by this spec.
2. THE Parts_Store_Codec SHALL write My_Parts as JSON text and read it back so that every Own_Card is deep-equal to the one saved (round trip, tagged O3 and P11).
3. WHEN the same Part_Sketch is saved twice, THE Parts_Store SHALL hold one Own_Card for it and not two.
4. WHEN a person presses Remove on the My_Parts_Page, THE Parts_Store SHALL delete that Own_Card from My_Parts.
5. THE My_Parts_Page SHALL list every Own_Card with its Part_Block, its Not_Checked_Note and a Remove button.
6. IF an entry in the stored text is not valid against the Part_Card schema or has a `trust.level` other than `imported`, THEN THE Parts_Store_Codec SHALL skip that entry, keep the other entries, and return a Plain_Sentence that says how many saved parts IGOR could not read (tagged O2).
7. IF the stored text is not valid JSON, THEN THE Parts_Store_Codec SHALL return an empty My_Parts and a Plain_Sentence that says the saved parts could not be read, and THE Parts_Store SHALL NOT delete the stored text.
8. IF `localStorage` is not available or a write fails, THEN THE Parts_Store SHALL keep the part for the current page only and THE My_Parts_Page SHALL say in a Plain_Sentence that the part will be gone when the page closes.
9. IF My_Parts already holds 20 Own_Cards, THEN THE Parts_Store SHALL refuse a new part with a Plain_Sentence that asks the person to remove one first.
10. THE Parts_Store SHALL make no network request and SHALL send nothing out of the browser.
11. FOR ALL lists of Own_Cards made by the Card_Mapper, THE Parts_Store_Codec SHALL read back from its own text exactly the cards it wrote, in the same order (tagged O3).

### Requirement 8: One library for every page

**User Story:** As a person with saved parts, I want every IGOR page to know them, so that my part works wherever I use it.

#### Acceptance Criteria

1. THE Own_Parts_Module SHALL provide a pure function that returns a Merged_Library from the built-in Library and a list of Own_Cards.
2. IF an Own_Card has the same id as a built-in card, THEN THE Merged_Library function SHALL keep the built-in card and drop the Own_Card.
3. THE Merged_Library function SHALL run the same schema and integrity checks that `loadLibrary` runs on built-in cards, and SHALL leave out an Own_Card that fails them.
4. WHEN My_Parts changes, THE Check_Page, THE Make_Page, the `/bench` pages and the `/sheets` pages SHALL use the Merged_Library for the next check.
5. WHEN a pasted plan names an Own_Card by id, name or alias, THE Check_Page SHALL match it to that Own_Card in the same way it matches a built-in card.
6. THE Merged_Library function SHALL return the same Library for the same inputs, with Own_Cards in the order of My_Parts.
7. THE Merged_Library function SHALL leave the built-in Library unchanged (no mutation).
8. THE Own_Parts_Module SHALL import only from `src/parts`, `src/rules`, `src/planner` and `src/render` modules that the existing dependency direction allows, and SHALL NOT be imported by `src/parts`, `src/rules`, `src/planner` or `src/lab`.
9. THE Own_Parts_Module SHALL make no change to `src/rules` and `src/planner` unless the design records the reason and the person who owns the change.

### Requirement 9: Using the part in the plan

**User Story:** As a person who came from the blocker, I want my plan to use the part I just saved, so that the plan checks without more typing.

#### Acceptance Criteria

1. WHEN a person saves an Own_Card from the add flow of an Unknown_Entry, THE Check_Page SHALL replace that entry with `part` set to the id of the Own_Card, remove the `unknown` object, and keep `ref`, `name`, `value` and `params` as they were.
2. WHEN the entry is replaced, THE Check_Page SHALL check the plan again with the Merged_Library and show the new verdict.
3. THE Check_Page SHALL replace only the entry the person chose and SHALL leave every other entry and every connection unchanged.
4. IF a connection in the plan names a pin of the replaced part that the Own_Card does not have, THEN THE Check_Page SHALL show the existing unknown-pin problem for it, name the labels the Own_Card has, and SHALL NOT change the connection.
5. WHEN the plan has two Unknown_Entry items, THE Check_Page SHALL offer "Add this part" for each and SHALL replace only the entry the person chose.
6. THE Check_Page SHALL keep the person's original pasted text and SHALL describe the replacement in the verdict as a change IGOR made, in the same way it describes accepted fixes.
7. IF the saved Own_Card is removed later, THEN THE Check_Page SHALL show `PART_NEEDS_IDENTIFY` again for a plan that names it, with the "Add this part" button.

### Requirement 10: Checks that stay in force

**User Story:** As a person using my own part, I want IGOR to protect my board as strictly as with a known part, so that a wrong description cannot burn it.

#### Acceptance Criteria

1. WHEN a plan connects a pin of an Own_Card with `output_level` `follows_supply` or `5v` to a 3.3 V board input while the part is powered from 5 V, THE Check_Page SHALL show the problem `LEVEL_5V_ON_3V3` and offer the same fix as for a built-in part (tagged O7).
2. FOR ALL Part_Sketch values with `output_level` `follows_supply` or `5v` and a `digital_out` pin, a plan that powers the part from 5 V and connects that pin directly to a board input SHALL produce a problem that blocks the build (tagged O7).
3. WHEN a plan uses an Own_Card, THE Check_Page SHALL show the label-confirm gate for that part before any wiring step, as for every `imported` card **[already met]**.
4. WHEN a plan uses an Own_Card, THE guide SHALL include the unpowered check that the supply pin and the ground pin of that part are not joined **[already met]**.
5. FOR ALL Own_Cards made by the Card_Mapper, THE rules SHALL produce at least as many gates for a plan that uses the Own_Card as for the same plan that uses the same card with `trust.level` set to `verified` (tagged O8 and P12).
6. THE Own_Parts_Module SHALL NOT read any claim in a Part_Sketch about its own tolerance of 5 V as proof that a 3.3 V pin is safe.
7. IF a plan that uses an Own_Card needs a board pin the Own_Card's role does not allow, THEN THE Check_Page SHALL show the same problem it shows for a built-in part.

### Requirement 11: What the Sheets say about an own part

**User Story:** As a person building with my own part, I want the sheets to draw it and tell me plainly what IGOR did not check, so that I do not think it is more proven than it is.

#### Acceptance Criteria

1. WHEN a plan uses an Own_Card, THE Sheets SHALL draw it as a module block with the pin labels in printed order and the sketch body colour, in the same way as a built-in module.
2. WHEN a plan uses an Own_Card, THE Sheets SHALL show the Not_Checked_Note on every sheet page that shows that part.
3. WHEN a plan uses an Own_Card, THE Sheets SHALL state in the CHECK IT WORKS panel of its step that IGOR's board cannot test this part by itself, and SHALL point to the plan text for a coding AI.
4. WHEN a plan uses an Own_Card, THE text for a coding AI SHALL name the part as the person's own, with its pin labels, and SHALL state that the part is not hand-checked and has no firmware self-test.
5. WHEN a plan uses an Own_Card, THE Sheets SHALL keep the labels-confirm line of the BEFORE YOU POWER panel for that part.
6. WHEN a plan uses an Own_Card, THE Sheets SHALL NOT claim a self-test pass for that part.
7. THE Sheets SHALL draw the plan of the FC-51 fixture with the sensor, the LED and the resistor (Requirement 13).

### Requirement 12: The IGOR prompt lists my parts

**User Story:** As a person with saved parts, I want the IGOR prompt to include them, so that the next plan from an AI uses them directly.

#### Acceptance Criteria

1. WHEN My_Parts holds at least one Own_Card, THE "Copy the IGOR prompt" button SHALL copy an IGOR_Prompt built from the Merged_Library.
2. THE IGOR_Prompt SHALL list each Own_Card with its id, its name and its pin ids, between the existing `PARTS` and `END PARTS` markers, in the same format as built-in parts.
3. THE IGOR_Prompt SHALL mark each Own_Card in the list as the person's own part.
4. WHEN My_Parts is empty, THE IGOR_Prompt SHALL be the same text as the built-in prompt **[already met]**.
5. THE `docs/igor-prompt.md` file SHALL list built-in parts only, and a test SHALL fail WHEN the file contains an Own_Card.
6. THE IGOR_Prompt generator SHALL return the same text for the same Merged_Library (deep-equal).

### Requirement 13: The FC-51 worked example

**User Story:** As Arun, I want one worked example from photo to sheet, so that I can show the feature working end to end.

#### Acceptance Criteria

1. THE repository SHALL contain the FC-51 Part_Sketch from the brief as a fixture.
2. THE repository SHALL contain a plan fixture "LED that lights when an IR sensor is blocked" with one Unknown_Entry for the sensor, one LED and one resistor on the ESP32 DevKit V1 (30-pin).
3. WHEN the FC-51 fixture is saved and the plan fixture's Unknown_Entry is replaced, THE Check_Page SHALL check the plan without a blocker.
4. WHEN the plan fixture passes the check, THE Sheets for the plan SHALL draw the sensor, the LED and the resistor.
5. THE end-to-end test of the add flow SHALL start from the plan fixture, paste the FC-51 fixture text surrounded by chat text, save, and finish on `/sheets/plan` without any network request.

### Requirement 14: No leaks, no new dependencies, plain words

**User Story:** As a person with a private project, I want nothing to leave my browser, so that my photos and parts stay mine.

#### Acceptance Criteria

1. THE Own_Parts_Module and the add flow SHALL make no network request.
2. THE add flow SHALL have no file upload control and no image element for a photo.
3. THE repository SHALL add no package to `package.json` for this feature.
4. THE add flow SHALL treat every string in a Part_Sketch as data and SHALL render it as text, never as markup.
5. THE Check_Page and the My_Parts_Page SHALL write every message of this feature as a Plain_Sentence.
6. IF any step of the add flow throws an error, THEN THE Check_Page SHALL keep the pasted text and show a Plain_Sentence and SHALL NOT lose the plan.
7. THE Own_Parts_Module SHALL be pure (no React, no DOM, no network, no clock, no randomness) and SHALL receive the date as an input.

## Traceability of properties

| Tag | Property | Requirements |
|---|---|---|
| O1 | Every Part_Sketch that passes the Sketch_Checker becomes an Own_Card valid against the Part_Card schema. | 5.1 |
| O2 | No input produces a trust level above `imported`, a verified flag, a done hand check or a self-test. | 5.2, 5.3, 5.17, 7.6 |
| O3 | Saving and loading My_Parts returns the same cards in the same order. | 7.2, 7.11 |
| O4 | A sketch with a duplicate or empty pin label is refused with a Plain_Sentence. | 4.2, 4.3, 4.14 |
| O5 | Printing a Part_Sketch and reading it back, with or without a code fence and chat text, returns an equivalent Part_Sketch. | 3.9, 3.10 |
| O6 | The Sketch_Reader returns the first object with `igor_part` equal to `"1.0"` whatever text surrounds it. | 3.1, 3.2 |
| O7 | A 5 V output into a 3.3 V board pin is caught for every Own_Card whose output level is `follows_supply` or `5v`. | 10.1, 10.2 |
| O8 | An Own_Card never produces fewer gates than the same card as verified (reuses P12). | 10.5 |
| O9 | The Card_Mapper, the Sketch_Checker and the Merged_Library function are deterministic: the same input gives a deep-equal output. | 4.13, 5.22, 8.6 |
| O10 | The mapped `abs_max_v` follows the one derivation rule (stated `max_v` plus the Abs_Max_Margin) and never gives more headroom than the sketch supports, whatever the sketch's notes and other fields say. | 5.15, 5.24 |
| O11 | A sketch with a missing or invalid supply range is always refused with a Plain_Sentence, and a sketch with a valid range is never refused for it. | 4.9, 4.15, 4.16 |

## Amendment 1 (1 Dec 2026): written by Claude as director after testing, not by Kiro

### Requirement 15: Own parts that sense or act

**User Story:** As a person who saved my own sensor or actuator, I want to tap it on `/make` and build a working plan, sheets, and live bench control with it, without re-adding parts I saved earlier.

#### Acceptance Criteria

1. WHEN a Part_Sketch has exactly one signal pin (a pin whose role is neither `power` nor `ground`):
   - IF its role is `digital_out`, THE Card_Mapper SHALL set `runtime.driver` to `"digital-in"` with reading `active` (`unit: "bool"`, `"1 while <pin label> is at its active level (<low or high>), 0 otherwise."`, `calibration: "none"`).
   - IF its role is `analog_out`, THE Card_Mapper SHALL set `runtime.driver` to `"adc"` with reading `level_mv` (`unit: "mV"`, `"Voltage on <pin label>, in millivolts."`, `calibration: "none"`).
   - IF its role is `digital_in`, THE Card_Mapper SHALL set `runtime.driver` to `"digital-out"` with actions `on` and `off`.
   - For all other pin shapes (I2C, two or more signal pins, or zero signal pins), THE Card_Mapper SHALL keep `runtime.driver` as `"none"` with empty `readings` and `actions`.
2. THE Card_Mapper SHALL write a matching Arduino `code` snippet for single-signal Own_Cards so `sketchFor` works alongside `runConfigFor`, and SHALL keep `checks.self_test` as `null` and `trust.level` as `"imported"` on every Own_Card (amending Requirement 5.17 for `runtime.driver` only; `runtime` never depends on notes or trust claims).
3. WHEN 3.3 V falls within a sketch's stated supply range (`min_v <= 3.3 && max_v >= 3.3`), THE Card_Mapper SHALL set `electrical.supply.recommended_rail` to `"3V3"` (matching built-in 3.3–5 V modules so `/make` wires them safely to 3V3 instead of USB VIN).
4. WHEN an Own_Card saved prior to Amendment 1 is loaded from `My_Parts` or merged into a Library, THE Own_Parts_Module SHALL migrate its `runtime`, `code`, and 3.3 V-capable `recommended_rail` deterministically without requiring the person to re-add the part.
5. WHEN an Own_Card still has no behaviour on `/make` (for example I2C or multi-signal modules), THE `/make` shelf SHALL tag it `"needs a plan from your AI"` and tapping it SHALL show a neutral notice (`"IGOR can wire and check <name>, but does not know what it measures. Ask your AI for a plan that uses it."`) with a link to `/check`, never showing the card's summary or note as the refusal reason.
6. WHEN a plan on `/bench` reads an Own_Card's boolean `active` or millivolt `level_mv` reading, THE `/bench` powered panel SHALL provide a working control for that sensor.
7. THE merged `IGOR_Prompt` SHALL list the derived `Readings` or `Actions` on each Own_Card line.

## Amendment 2 (1 Dec 2026): written by Claude as director, not by Kiro

### Narrow exception to Requirement 14.1 and 14.2 for the hosted AI path

When the server enables the optional hosted AI route (`AI_ENABLED=1`), the add-a-part flow (`/parts` and inline from a blocker on `/check`) offers a "Take or choose photos" control (one to three images). The browser shrinks each photo to at most 1,600 px on the long side and about 1 MB as JPEG, then POSTs `{ "job": "part", "images": [...], "note": string }` to `/api/ai`. The server sends the existing part prompt and images to the configured provider; the answer goes through the same `Sketch_Reader`, `Sketch_Checker`, `Part_Block` preview, and `Save` path, and any decline or text from the AI is rendered strictly as text. Photos are never stored on the server or in the browser.

With `AI_ENABLED` unset or set to anything other than `1`, Requirements 14.1 and 14.2 (no network request, no file upload control, no photo image element) remain strictly in force and their tests stay unchanged.

## Amendment 3 (1 Dec 2026): written by Claude as director after an audit of the sheets, not by Kiro

### What CHECK IT WORKS says about an own part (replaces the wording rule of Requirement 11.3)

Requirement 11.3 told the Sheets to state that "IGOR's board cannot test this part by itself". An audit of the printed sheets (1 Dec 2026) found that line out of date and misleading: since Amendment 1 a single-signal Own_Card has a `runtime.driver`, so the board can read or switch it; "IGOR's board" is the person's own board; and the one check a person with a meter can do on the part, which IGOR's rules already ask for, was not printed. No page of the app runs a per-part test on the person's board, so the Sheets do not ask for one for any part. Kiro's original text of Requirement 11 above is kept as written; where it and this amendment differ, this amendment is the rule.

#### Acceptance Criteria

1. WHEN a plan uses an Own_Card whose `runtime.driver` is not `"none"`, THE Sheets SHALL NOT state that IGOR's board, or IGOR, cannot test the part.
2. WHEN a plan uses an Own_Card with an output pin wired straight to a board pin, THE Sheets SHALL list that signal wire as the last wire of the part's step, after the part's power and ground wires.
3. THE Sheets SHALL ask for a meter reading on an Own_Card's output only when a wrong claim on the card could damage the board, which is when the part is powered from 5 V (VIN) and its output is wired straight to a board pin: a part on the 3.3 V supply cannot put out more than its supply, and an output that reaches the pin through a divider is protected by the divider's own checks, so in those two cases nothing is measured and no wire is held back.
4. WHEN the reading of criterion 3 applies, THE BEFORE YOU POWER panel SHALL tell the person to leave that signal wire out, naming it by its wire number, and THE CHECK IT WORKS panel SHALL print the reading that IGOR's rules require before that wire is fitted (meter on DC volts, red on the output pin, black on board GND, with the voltage range from that rule), then the line that fits the wire, then a line to repeat the Silent checks.
5. WHEN a plan uses an Own_Card whose `runtime.driver` is `"none"`, THE CHECK IT WORKS panel of its step SHALL state that IGOR has no ready-made test for the part and that the person's own program tests it, and SHALL point to the plan text for a coding AI.
6. WHEN a plan uses an Own_Card that is a sensor, THE CHECK IT WORKS panel of the last step SHALL print one line saying what to tell the coding AI if the build works the wrong way round, because an own sensor is never hand-checked: for a digital sensor "If it works the wrong way round, tell your coding AI the sensor is active-low." (active-high when the card says active-low), and for an analog sensor "If it works the wrong way round, tell your coding AI to swap above and below."
7. WHEN an Own_Card's Part_Sketch stated the idle level of a digital output, THE text for a coding AI SHALL state the active level and the idle level of that pin; WHEN it did not, THE text SHALL say that the active level is not known and has to be tested.
8. THE Sheets SHALL NOT tell the person to run a self-test, for an Own_Card or for any other part, SHALL NOT claim a self-test pass (Requirement 11.6 stays in force), and SHALL NOT print the word "self-test" at all: in the text for a coding AI the phrase of Requirement 11.4 "has no firmware self-test" is replaced by "IGOR has no ready-made test for it". The rest of Requirement 11.4 stays in force as written.
