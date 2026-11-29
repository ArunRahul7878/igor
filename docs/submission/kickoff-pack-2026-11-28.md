# IGOR kickoff pack

> **Historical record, kept unchanged below this note.** This was `README-kickoff.md` at the repo root. It describes what was drafted with Claude before the first Kiro session (steering, schemas, part data, the spec 2 draft, the protocol contract) and is part of the evidence for `kiro-usage.md`. Counts in it (ten or eleven cards, three example plans, 18 requirements) are as of 28 Nov and are out of date; see the root `README.md` for the current state.

Written 28 Nov 2026 from build plan v4. This folder is laid out as the repo root: open it in Kiro, or copy its contents into the new repo. It contains data, schemas, steering and documents only. No app code.

## What is here, in the order asked for

**1. Steering — `.kiro/steering/`**

| File | Loaded | Covers |
|---|---|---|
| `product.md` | always | What IGOR is, the flow, the judge path, refusals, "rules decide, AI only reads and talks" |
| `tech.md` | always | Stack, pure core modules, units, AI budget, hackathon constraints |
| `structure.md` | always | Repo layout, the nine specs, dependency direction, naming |
| `electrical-safety.md` | rules, planner, lab, recipes | Fail-closed, hard limits, pin rules, interface rules, worst case, gate order |
| `parts-library.md` | `data/**`, parts, ai | Card rules, trust levels, "nothing verified without `verified_by`", licences |
| `firmware-protocol.md` | firmware, bridge, contract | Protocol invariants; points to the contract |
| `testing.md` | tests, spec designs | The 14 properties, how to write them, hooks |

**2. Schemas and data — `data/`**

- `schemas/`: `part-card`, `board-profile`, `recipe`, `igor-plan`, plus `common` (shared trust, source, hand-check and meter-check definitions).
- `boards/esp32-devkit-v1-30pin.json`: the §6 profile, 30 pins, 12 hand checks.
- `parts/`: `hx711`, `load-cell-4wire`, `bme280`, `ssd1306-oled-i2c`, `hc-sr04`, `sg90`, `soil-moisture-capacitive`, `active-buzzer`, `push-button`, `led-5mm`. Every one is `verified: false` with datasheet links and hand checks.
- `parts/resistor.json`: an eleventh card, added so the example plans use only library parts.
- `recipes/`: `hx711` and `buzzer-module-low-trigger`, as worked examples of the recipe schema.

**3. Prompt and plans**

- `docs/igor-prompt.md`: the paste-into-any-AI prompt, what the parser must still tolerate, and Saturday's test list.
- `data/plans/examples/`: `plant-alarm`, `weather-station`, `ultrasonic-distance`.

**4. Spec 2** — `.kiro/specs/rules-and-recipes/requirements.md`: 18 requirements in EARS form, with all 14 properties traced.

**5. Firmware contract** — `docs/contracts/firmware-serial-protocol.md`: transport, frames, pin policy, every command, `count_pulses` in full, run-mode config, 22 contract tests.

## Checked before delivery

- Every data file validates against its schema (JSON Schema 2020-12).
- Cross-checks pass: card ids match file names; one default variant each; every probe point, variant, recipe and host pin resolves; every `self_test.command` exists in the protocol; board headers match the pin table; no strapping, flash or reserved pin is assignable.
- The three example plans use only library parts and legal pins, leave no required pin unconnected, and reference only readings and actions the cards define.
- Not checked: nothing here has touched real hardware. Electrical values are from datasheets. Source links for the library repositories and the resistor tutorial were written from memory; the rest came from a search on 28 Nov. Open each once.

## Decisions made that the plan left open

1. **A tenth interface type, `passive`.** Section 5.2 lists nine. Load cells and resistors never talk to the board, so they needed a type. A host card (HX711) declares `hosts` with a pin map, which is how a load cell attaches without code.
2. **Draft cards are `trust.level: "imported"`.** That is the honest level for datasheet-drafted cards, and it means the rules treat all ten conservatively until you verify them. `verified: true` is rejected by the schema unless `verified_by`, `verified_on` and every hand check are filled.
3. **Plans carry intent only**: parts and pin-to-pin connections. Breadboard holes, wire colours, steps and gates are derived, never stored.
4. **Behaviour is a small declarative rule set** (`when` / `then` / `otherwise`, display lines), so one precompiled firmware can run any project. Anything richer goes through sketch export.
5. **IGOR design limits**, all in the board profile and all flagged for measurement: 12 mA per pin, 100 mA total GPIO, 200 mA external on 3V3, 250 mA external on VIN.
6. **"High-power motor" is defined as any load above 1 A.**
7. **Strapping pins**: a Blocker when anything on the net can pull the pin at reset, a Warning otherwise, always with a fix that moves the wire. The planner itself never assigns one.
8. **Protocol**: newline-delimited JSON at 115200; GPIO numbers on the wire; the firmware enforces its own pin policy; "no answer" is a result, not an error; `config_set` echoes the pin map for pin sync (P14).
9. **Stack** (in `tech.md`): Next.js + TypeScript, Ajv, Vitest + fast-check, Playwright, Tailwind plus print CSS, PlatformIO with Arduino-ESP32. Model ids come from env vars.

## Things found while writing that you should know

- **VIN is not 5 V.** On USB it is about 4.5 to 4.8 V after the board's diode. The HC-SR04 (4.5 V minimum) and SG90 (4.8 V nominal) sit at the bottom of their ranges. The profile carries 4.3 to 5.25 V; measure yours.
- **The locked 2.2 k / 3.3 k divider is safe but tight.** Worst case at the pin is 3.28 V (limit 3.6 V). With 5 % resistors and VIN at 4.3 V the logic-high level is 2.476 V against a 2.475 V threshold: 1 mV of margin on paper. With 1 % resistors it is about 84 mV. The requirements make the rule report this instead of hiding it. It will work in practice, and it is a ready-made, true worst-case example for the video and the Kiro log.
- **Two example-plan parts need cards that do not exist yet** if you choose differently: a bare buzzer needs an NPN transistor, base resistor and diode; the servo starter needs an electrolytic capacitor and a potentiometer. The plant alarm here uses the 3-pin buzzer module to avoid that.
- **Two schema additions are noted for spec 1**, at the end of the requirements file: a `hazard` marker on cards (for refusals) and a way to say a load must stay off at power-up.

## What only you can settle

None of these blocks Saturday's work.

1. **Which buzzer is on your desk**: bare two-leg, or the 3-pin module? The hero build assumes the module.
2. **The USB-serial chip marking** on your board (CP2102 or CH340). It sets the driver note and the Web Serial port filter.
3. **Your load cell's resistances.** The plan's "about 400 Ω" means the thrust-stand cell is the `bridge-350` variant, not the default 1 kΩ bar.
4. **The site address** that replaces `{{IGOR_URL}}` in the prompt.

## First hand-check session (about an hour, meter and vernier)

These are the checks marked `"safety": true`, in the order that unblocks the most:

1. Board: header labels against the profile; VIN and 3V3 voltages on USB; the diode between USB and VIN.
2. OLED: printed pin order (GND-first or VCC-first).
3. BME280: 6-pin or 4-pin variant; then chip ID once firmware exists (0x60, or 0x58 for a BMP280).
4. HC-SR04: marking (plain, P or +); Echo high level; divider tap voltage.
5. HX711: silkscreen order; DT never above 3.3 V on 3V3; E− to GND continuity.
6. Soil sensor: regulator fitted; output in air on 3V3.
7. Buzzer: current at 3.3 V and 5 V; module transistor type.
8. SG90: wire colours; stall current.
9. LED and resistors: current with 220 Ω; resistor tolerance band.

Record each `result` in the card and set `done: true`. When a card's checks are all done, set `level: "verified"`, `verified: true`, `verified_by` and `verified_on` yourself.
