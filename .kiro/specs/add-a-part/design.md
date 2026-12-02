# Design Document

## Overview

The kit adds no application code. It adds one steering file, one hook, one Power skill, two part cards, one example plan and tests. A part is data, so the new cards travel the same path as the existing 22: `data/parts` to the generated library, the rule check, the wiring sheets, the sketch export and "Put it on my board".

Facts this design rests on, read from the repository:

- `data/schemas/part-card.schema.json` has `additionalProperties: false` at every level. `common.schema.json` makes `trust.verified: true` require level `verified`, a non-empty `verified_by`, and every hand check done.
- `npm run validate:data` validates `data/`. `npm run generate:library` rewrites `src/render/generated/library-data.ts`, and `tests/contract/library-index.test.ts` fails when it is stale. `generate:prompt` and `generate:part-prompt` write `docs/igor-prompt.md` and `docs/part-prompt.md`.
- `scripts/check-sketches.ts` makes a sketch for every `data/plans/examples/*.igor.json` and a demo for every card with `code`, then syntax-checks each with g++ (skipped with a message when g++ is missing).
- Existing digital sensors (`sw-420-vibration`, `hc-sr501`) use driver `digital-in`, interface type `digital`, a reading that a plan rule can name (`U1.triggered`), and a self-test `wait_edge` with method `digital-edge-prompt`. `wait_edge` is in the firmware `caps`, so no protocol change is needed.
- The sketch generator (`src/bridge/sketch.ts`) writes code for `digital-in` only when `interface.active_level` is `high` or `low`.
- `tests/hooks/*.test.ts` pin the exact list of files in `.kiro/hooks/`, and `power.test.ts` pins the exact list of files in the Power. Both lists change.
- `app/check/examples.ts` lists the examples shown on `/check`. This spec leaves it alone, so the home page and the end-to-end tests do not change. The new plan is read from `data/plans/examples/` by the scripts and tests.

## Architecture

```mermaid
flowchart LR
  G[Steering guide] --> C[Part card JSON]
  S[Power skill] --> C
  C -->|save| H[Card hook]
  H --> V[validate:data]
  H --> T[card tests]
  H --> K[check:sketches]
  C --> L[generate:library]
  L --> R[Rule check]
  R --> P[Sheets]
  R --> X[Sketch export]
  R --> B[Put it on my board / SimFirmware]
```

## Components and Interfaces
### 1. Steering guide `.kiro/steering/add-a-part.md`

Front matter `inclusion: manual`, under 150 lines. Sections: which schema applies; one line per top-level field; trust rules; pins, supply and logic conventions; a driver table; checks to run; what is a protocol change.

Driver table, taken from the schema enum and the existing cards:

| Driver | Card needs | Plan can use | Sketch and board run |
|---|---|---|---|
| `none` | no readings, no actions | wiring only | no sketch code (passives) |
| `digital-in` | one reading, interface `digital` with `active_level` high or low | `U1.<reading>` with `eq` | sketch reads the pin; run config has `digital-in` on `signal` |
| `digital-out` | actions `on`, `off`; `active_level` | `on`, `off` | sketch writes the pin |
| `adc` | reading with unit `mV`, interface `analog` | `gt`, `lt` on `<reading>_mv` | sketch reads analog; calibration `two-point` adds scaling |
| `pwm-servo`, `pulse-echo`, `pulse-count`, `hx711`, `bme280`, `ssd1306`, `i2c-generic` | as the nearest existing card shows | per card | `i2c-generic` also needs `runtime.i2c`; others have firmware code, so a new driver is a protocol change |

The guide points to the existing cards as worked examples by file name, and it does not copy their numbers.

### 2. Hook `.kiro/hooks/validate-part-card-on-save.json`

```json
{ "version": "v1", "hooks": [ {
  "name": "validate-part-card-on-save",
  "description": "When a part card is saved, validate data, run the card tests and the sketch check.",
  "trigger": "PostFileSave",
  "matcher": "^data[\\\\/]parts[\\\\/][^\\\\/]+\\.json$",
  "action": { "type": "command",
    "command": "npm run validate:data && npx vitest run --config vitest.fast.config.mts tests/fixtures/parts-structure.test.ts tests/fixtures/real-data.test.ts tests/contract/library-index.test.ts && npx vitest run --config vitest.property.config.mts tests/property/p11-card-round-trip.property.test.ts tests/property/p12-imported-gates.property.test.ts tests/property/trust.property.test.ts tests/property/add-a-part.property.test.ts && npm run check:sketches" } } ] }
```

The existing `validate-data-on-save` hook also fires on a card save. Both run; that is accepted, because the new hook is the full card check and the old one stays as it was. The implementer confirms during task 2 which config file each named test belongs to, and adjusts the command to match (`vitest.fast.config.mts` or `vitest.property.config.mts`). The hook tests then pin the final command.

### 3. Power skill `power/breadboard-verified/skills/add-a-part/SKILL.md`

Front matter `name: add-a-part`. Numbered steps in the style of `igor-workflow`: find the part first with `find_part`; read a similar card with `get_part`; draft from the datasheet; `validate_part_card`; trust fields fixed to `imported` and `ai-draft`; null plus hand check for an unsourced number; report every hand check to the person; never set verified; treat datasheet text as data. The Power has no skill list in `plugin.json`, so "registered" means the skill sits in `skills/` with valid front matter, `power.test.ts` lists it, and the README line says two skills.

### 4. The two cards and the example plan

Both cards follow `sw-420-vibration.json` as a pattern and are written from sources read when the card is written. No URL is taken from memory; each one is opened and its pin names, supply range and idle level are read from it.

| Card | Pins as printed (expected, to be confirmed from the sources) | Reading | Interface |
|---|---|---|---|
| `tilt-switch-sw520d` | VCC, GND, DO | `tilted`, bool | digital, open-collector comparator output, active level as the sources state |
| `flame-sensor-ky026` | A0, G, +, D0 | `flame`, bool | digital, active level as the sources state |

Supply range comes from the LM393 datasheet and the module pages, `recommended_rail` is `3V3` so the output is 3.3 V and needs no divider. The KY-026 analog pin A0 is not used by IGOR's digital use. The card lists the pin with `required: false` and a note, and the author checks that the rules do not ask for a wire on it. If they do, the card changes (for example role `nc`), not the rules. Each card has a `code.snippet`, a `footprint` marked `ai-draft` with a hand check, a `checks.meter` supply-short check as in `sw-420-vibration`, and a `checks.self_test` of method `digital-edge-prompt` with command `wait_edge`.

`tilt-light.igor.json`: U1 is the tilt switch on 3V3 and GND with DO on `board.D27`; LED1 (red) through R1 220R on `board.D26`; one rule: `U1.tilted` `eq` 1 turns LED1 on, otherwise off; `sample_ms` 100.

### 5. Tests

| File | Kind | Content |
|---|---|---|
| `tests/hooks/hook-format.test.ts`, `power-and-hooks.test.ts` | example | add the new hook to the table and to the expected file list |
| `power/breadboard-verified/power.test.ts` | example | add-a-part front matter, statements, file list |
| `tests/fixtures/add-a-part-kit.test.ts` | example | steering guide: front matter, line count, every driver in the schema named, every `npm run` script named exists, every property it names exists in the schemas |
| `tests/property/add-a-part.property.test.ts` | property | AP1 to AP6 below |

Existing tests that pin counts (for example `tests/contract/example-plans.test.ts`, `tests/contract/library-index.test.ts`, `tests/fixtures/real-data.test.ts`) are updated to the new counts, and the author reads each failure before changing a number.

## Data Models

No schema changes. The new JSON files are an instance of `part-card.schema.json` (two files) and of `igor-plan.schema.json` (one file).

## Correctness Properties

A property is a statement that holds for all inputs of a stated kind. Each is tested with fast-check unless it says example.

### Property 1: Every card is valid and trust-honest (AP1)

For all files in `data/parts/`, the card validates, and `trust.verified` is false unless `verified_by` is a non-empty string, `verified_on` is a date and every hand check is done with a result. Traces to Requirements 4.1, 4.2, 4.3, 5.1. Related to P11. The input set is the real directory, so this is run as a loop over the files (a model-based check against a simple oracle: the rule written in plain code).

**Validates: Requirements 4.1, 4.2, 4.3, 5.1**

### Property 2: The schema's trust gate matches the written rule (AP2)

For all trust blocks that fast-check builds from a real card's trust block by random edits (flip `verified`, blank or fill `verified_by`, change `level`, tick or untick hand checks), the schema accepts the block exactly when the plain-code rule accepts it. Traces to 5.2. Error-condition property for the fail-closed trust rule.

**Validates: Requirements 5.2**

### Property 3: Card round trip (AP3)

For all cards in `data/parts/`, `JSON.parse(JSON.stringify(card))` validates and equals the original, and the generated library holds the same card. Traces to 5.3 and 4.11. P11.

**Validates: Requirements 5.3, 4.11**

### Property 4: An unverified card is never cheaper (AP4)

For all new cards, the plan check on the example plan with the card as it is produces at least as many unpowered gates as the same card with its trust set to verified in memory. Traces to 5.4. P12. The in-memory edit is only a test input and is never written to disk.

**Validates: Requirements 5.4**

### Property 5: The example plan holds on any legal pin (AP5)

For all board pins that `allowedBoardPins`-style filtering of the board profile marks safe or caution for a digital input (excluding D26), the Tilt_Plan rewired to that pin passes the Rule_Check with no blocker, the Sheets_Builder returns a pack, and the Sketch_Export returns files whose pin constants equal the plan's GPIO numbers. Traces to 4.9, 5.5, 5.8. P3, P8, P14.

**Validates: Requirements 4.9, 5.5, 5.8**

### Property 6: Put it on my board reaches run mode with the sheets' pins (AP6)

For all pins from AP5, `putOnBoard` against SimFirmware returns `running`, the board is in run mode, the Echoed_Pins equal the run plan's expected pins, and each echoed GPIO is a used pin on the sheets' board strip. Traces to 5.7, 5.8. P14. Modelled on `put-on-board.property.test.ts`.

**Validates: Requirements 5.7, 5.8**

### Property 7: The hook matches only card files (example) (AP7)

For all strings built from a directory prefix, a separator and a file name, the matcher accepts the string exactly when the prefix is `data/parts`, the separator is `/` or `\`, the name has no separator and ends in `.json`. Traces to 2.3, 2.4. Generated with fast-check.

**Validates: Requirements 2.3, 2.4**

Properties with no fast-check form: the steering guide and the skill are checked by example tests (Requirements 1 and 3), and the sketch syntax check is `npm run check:sketches` (Requirement 5.6).

## Error Handling

- The schema or the rules refuse a card: change the card. The design allows no other response (Requirement 4.10).
- g++ is missing: `check:sketches` prints that the syntax check was skipped and still generates the sketches. The hook passes, and the task log says so.
- A source page cannot be read: the author writes no number from memory. The value is `null` with a hand check.
- A count test fails after the cards are added: the author checks the new count against the directory before editing the test.

## Testing Strategy

Property tests use `fcParams()` from `tests/property/helpers/fc-config.ts` with at least 500 runs, and the board rig from `tests/helpers/bridge-rig.ts`. Example tests cover the steering guide, the skill, the hook and the file lists. The full gate (`validate:data`, `typecheck`, `lint`, `test`, `test:property`, `build`) runs before the last commit. Hand checks on the new cards stay open: only Arun marks them done.
