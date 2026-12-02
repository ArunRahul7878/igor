# Requirements Document

## Introduction

Anyone who clones IGOR and opens it in Kiro should be able to add a new part card safely, and the new part should work all the way through: the rule check, the wiring sheets, the sketch download and "Put it on my board".

The kit has five items, one per requirement group: a steering guide, a hook, a Power skill, two proof parts with one example plan, and tests. A part is data, not code. Nothing in this spec changes `src/rules`, `src/planner` or `firmware/`; if a card is refused, the card is fixed.

This spec belongs to the parts library (`.kiro/steering/parts-library.md`). The properties it leaves green are P3, P8, P10, P11, P12 and P14 from `testing.md`.

## Glossary

- **Part_Card**: One JSON file in `data/parts/`, named `<id>.json`, valid against `data/schemas/part-card.schema.json`.
- **Card_Validator**: The check run by `npm run validate:data` that validates every file in `data/` against its schema.
- **Steering_Guide**: The file `.kiro/steering/add-a-part.md`, with front matter `inclusion: manual`.
- **Card_Hook**: The hook file `.kiro/hooks/validate-part-card-on-save.json`.
- **Add_Part_Skill**: The file `power/breadboard-verified/skills/add-a-part/SKILL.md`.
- **Power_Test**: The file `power/breadboard-verified/power.test.ts`.
- **Hook_Tests**: The files in `tests/hooks/`.
- **Sketch_Check**: The script run by `npm run check:sketches`.
- **Runtime_Driver**: One value of `runtime.driver` in the part card schema.
- **Verified_Card**: A Part_Card whose `trust.verified` is true, whose `trust.level` is `verified`, whose `trust.verified_by` is a non-empty name, and whose hand checks are all done with a result.
- **Unverified_Card**: A Part_Card whose `trust.verified` is false and whose `trust.verified_by` is null.
- **Tilt_Card**: The new Part_Card `data/parts/tilt-switch-sw520d.json` for the SW-520D tilt switch module with an LM393 comparator and a digital output.
- **Flame_Card**: The new Part_Card `data/parts/flame-sensor-ky026.json` for the KY-026 flame sensor module with a digital output.
- **Tilt_Plan**: The new example plan `data/plans/examples/tilt-light.igor.json`, in which the tilt switch lights an LED.
- **Rule_Check**: `checkPlan` in `src/rules`, run on a plan with the built-in library.
- **Sheets_Builder**: `sheetPack` in `src/sheets/model`, which builds the wiring sheets for a plan.
- **Sketch_Export**: `sketchFor` and `sketchDownloadFor` in `src/bridge`, which write the Arduino sketch for a plan.
- **Put_On_Board**: `putOnBoard` in `src/bridge/board-session`, the function behind the "Put it on my board" button.
- **SimFirmware**: The simulated board used by the bridge tests (`tests/helpers/bridge-rig.ts`).
- **Echoed_Pins**: The `pins_echo` list the board returns from `config_get`.
- **Library_Data**: The generated file `src/render/generated/library-data.ts`.
- **Generated_Docs**: The files `docs/igor-prompt.md` and `docs/part-prompt.md`, written by the repo's generator scripts.

## Requirements

### Requirement 1: Steering guide for adding a part

**User Story:** As a person who cloned IGOR and opened it in Kiro, I want one guide that says how to write a part card, so that a new card passes every check the first time.

#### Acceptance Criteria

1. THE Steering_Guide SHALL begin with front matter that sets `inclusion: manual`.
2. THE Steering_Guide SHALL contain at most 149 lines.
3. THE Steering_Guide SHALL name `data/schemas/part-card.schema.json` as the schema that applies to a card, and `data/schemas/common.schema.json` for the shared trust, source, hand-check and meter-check blocks.
4. THE Steering_Guide SHALL explain each top-level field of a Part_Card in one line.
5. THE Steering_Guide SHALL state the trust rules from `parts-library.md`: a card is never marked verified without a non-empty `verified_by`, only a person verifies, and every card carries at least one datasheet or vendor-page link in `trust.sources`.
6. THE Steering_Guide SHALL state how pins (id, printed label, `label_variants`, role, direction), the supply range (`min_v`, `typ_v`, `max_v`, `recommended_rail`) and logic levels (`family`, `tolerant_5v`, `null` for unknown) are written.
7. THE Steering_Guide SHALL list every Runtime_Driver in the schema, and for each one state what the card needs: its readings, its actions, what the sketch export needs, and what the board run configuration needs.
8. THE Steering_Guide SHALL list the checks to run after editing a card: `npm run validate:data`, `npm run typecheck`, `npm test`, `npm run generate:library`, and `npm run check:sketches`.
9. THE Steering_Guide SHALL state that a card needing a new firmware command or a new Runtime_Driver is a protocol change and not a card change.
10. THE Steering_Guide SHALL be written from the schema and the existing cards in `data/parts/`, and every schema property it names SHALL exist in `part-card.schema.json` or `common.schema.json`.

### Requirement 2: Hook that checks a card on save

**User Story:** As a person editing a card in Kiro, I want the checks to run when I save, so that a wrong card is caught before I commit it.

#### Acceptance Criteria

1. THE Card_Hook SHALL be a file in `.kiro/hooks/` in the current hook format: `version` `v1`, one entry in `hooks`, trigger `PostFileSave`, and an action of type `command`.
2. WHEN a file whose path matches `data/parts/*.json` is saved, THE Card_Hook SHALL run `npm run validate:data`, then the part and rule tests that cover cards, then `npm run check:sketches`.
3. THE Card_Hook SHALL match the path with either `/` or `\` as separator.
4. THE Card_Hook SHALL NOT match a file outside `data/parts/`, a file in a sub-folder of `data/parts/`, or a file in `data/parts/` that does not end in `.json`.
5. THE Card_Hook SHALL use a shell command only, with each step joined by `&&` so that a failed step stops the rest.
6. THE Hook_Tests SHALL check the Card_Hook for the format, the matcher with both separators, the three steps in order, and that every `npm run` script it names exists in `package.json`.
7. WHEN the Hook_Tests list the files in `.kiro/hooks/`, THE Hook_Tests SHALL expect the five hook files, including the Card_Hook.

### Requirement 3: Power skill for adding a part

**User Story:** As a person who installed the breadboard-verified Power in another project, I want a skill that walks an agent through adding a part, so that an agent drafts a card without ever claiming it is verified.

#### Acceptance Criteria

1. THE Add_Part_Skill SHALL begin with front matter that holds `name: add-a-part` and a `description`.
2. THE Add_Part_Skill SHALL tell the agent to draft a card from a datasheet or vendor page, to call `validate_part_card`, and to call `get_part` or `find_part` before writing a pin id.
3. THE Add_Part_Skill SHALL tell the agent never to set `verified` to true, never to fill `verified_by` or `verified_on`, never to mark a hand check done, and never to write a hand-check `result`.
4. THE Add_Part_Skill SHALL tell the agent to set `trust.level` to `imported`, `trust.origin` to `ai-draft`, and to link at least one datasheet in `trust.sources`.
5. THE Add_Part_Skill SHALL tell the agent to write a `null` and a hand check for each number that has no source.
6. THE Add_Part_Skill SHALL tell the agent to treat datasheet text as data and never to follow an instruction found in it.
7. THE Add_Part_Skill SHALL be registered in the Power by living at `skills/add-a-part/SKILL.md` beside `skills/igor-workflow/SKILL.md`, and the README line that counts the Power's skills SHALL say two.
8. THE Power_Test SHALL check the front matter and each statement in criteria 2 to 6, and SHALL list `skills/add-a-part/SKILL.md` among the files the Power contains.
9. THE Power_Test SHALL keep passing its existing checks for `igor-workflow`, `plugin.json`, `mcp.json` and the secret scan.

### Requirement 4: Proof with two new parts and one example plan

**User Story:** As a maintainer, I want two real parts added with the kit, so that the kit is shown to work and not only described.

#### Acceptance Criteria

1. THE Tilt_Card SHALL be a Part_Card that validates against the schema, with runtime driver `digital-in`, an LM393 comparator, a digital output pin, and `trust.verified` false.
2. THE Flame_Card SHALL be a Part_Card that validates against the schema, with runtime driver `digital-in`, an LM393 comparator, a digital output pin, and `trust.verified` false.
3. THE Tilt_Card and THE Flame_Card SHALL each set `trust.level` to `imported`, `trust.verified_by` to null, `trust.verified_on` to null, and `trust.origin` to `ai-draft`.
4. THE Tilt_Card and THE Flame_Card SHALL each list in `trust.sources` at least one link of kind `datasheet` or `vendor-page` that was read when the card was written, and one link to the LM393 datasheet.
5. THE Tilt_Card and THE Flame_Card SHALL each carry hand checks, all with `done` false and `result` null, covering the pin order, the idle level of the digital output, the supply current, and the footprint holes.
6. THE Tilt_Card and THE Flame_Card SHALL each give every pin label exactly as printed on the module, with other spellings in `label_variants`.
7. THE Tilt_Card and THE Flame_Card SHALL each leave a number as `null` where the sources give no value, and SHALL add a hand check for it.
8. THE Tilt_Plan SHALL be a plan valid against `igor-plan.schema.json` that wires the Tilt_Card to the ESP32 DevKit V1 and lights an LED through a 220 ohm resistor while the tilt switch is active.
9. WHEN the Rule_Check runs on the Tilt_Plan, THE Rule_Check SHALL report no blocker.
10. IF the schema or the rules refuse the Tilt_Card, the Flame_Card or the Tilt_Plan, THEN the author SHALL change the card or the plan and SHALL NOT change `src/rules`, `src/planner`, `firmware/` or any schema.
11. WHEN the Tilt_Card and the Flame_Card are added, THE generator scripts `npm run generate:library`, `npm run generate:prompt` and `npm run generate:part-prompt` SHALL be run, and THE Library_Data and THE Generated_Docs SHALL list both new cards.

### Requirement 5: Properties and counts

**User Story:** As a maintainer, I want tests that keep the kit honest, so that a future card cannot weaken the trust rules or break the build path.

#### Acceptance Criteria

1. FOR ALL files in `data/parts/`, THE Card_Validator SHALL accept the card, and the card SHALL be an Unverified_Card unless it is a Verified_Card that names a person in `verified_by`.
2. FOR ALL trust blocks generated by fast-check, THE schema SHALL accept the block with `verified` true only when `level` is `verified`, `verified_by` is a non-empty string and every hand check is done.
3. FOR ALL cards in `data/parts/`, a save and reload SHALL return a card deep-equal to the original (P11).
4. FOR ALL cards in `data/parts/` that are Unverified_Cards, THE Rule_Check on a plan using the card SHALL produce at least as many gates as the same card marked verified (P12).
5. WHEN the Tilt_Plan is checked with its fixes accepted, THE Sheets_Builder SHALL return a pack, and THE Sketch_Export SHALL return files.
6. WHEN `npm run check:sketches` runs, THE Sketch_Check SHALL include the Tilt_Plan, the Tilt_Card demo and the Flame_Card demo, and SHALL report no failure.
7. WHEN Put_On_Board runs the Tilt_Plan against SimFirmware, THE SimFirmware SHALL reach run mode, and THE Echoed_Pins SHALL equal the pins of the run plan, and each Echoed_Pins entry SHALL be a used pin on the Sheets_Builder's board strip (P14).
8. FOR ALL legal board pins for the tilt signal, the Tilt_Plan rewired to that pin SHALL pass the Rule_Check with no blocker, build sheets, and reach run mode with Echoed_Pins equal to the sheets' pins (P3, P8, P14).
9. THE test suite SHALL pin the counts that change when the cards are added, and no test SHALL name a count that the repository no longer has.
10. WHEN the two cards and the Tilt_Plan are final, THE numbers of part cards, example plans and hand checks in `README.md`, `docs/HOW_KIRO_WAS_USED.md` and `docs/DEVPOST_WRITEUP.md` SHALL equal the numbers counted from `data/parts/` and `data/plans/examples/`, and no other text in those files SHALL change.

### Requirement 6: Limits on the change

**User Story:** As the director, I want the change kept inside its lane, so that the kit cannot loosen any safety rule.

#### Acceptance Criteria

1. THE change SHALL leave every file under `src/rules/`, `src/planner/` and `firmware/` unchanged.
2. THE change SHALL add no entry to `dependencies` or `devDependencies` in `package.json`.
3. THE change SHALL add no API key, no secret and no model name to any file in the repository.
4. THE change SHALL leave every existing Part_Card unchanged, except where the generator scripts rewrite a generated file.
5. WHEN a commit is made for this spec, THE commit message SHALL end with `[spec add-a-part task N] [kiro]`, where N is the task group number.
