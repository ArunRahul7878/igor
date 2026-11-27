---
inclusion: fileMatch
fileMatchPattern: ["src/rules/**", "src/planner/**", "src/lab/**", "data/recipes/**", "data/boards/**", "tests/property/**", ".kiro/specs/rules-and-recipes/**", ".kiro/specs/planner/**", ".kiro/specs/virtual-lab/**"]
---

# Electrical safety

This file governs rules, planner and gates. When code and this file disagree, the code is wrong.

## Fail closed

- A missing or `null` value never passes a check. Unknown 5 V tolerance means not tolerant. Unknown output level means 5 V. Unknown current means the rule cannot pass and raises a problem that names the missing field.
- A gate never passes without a reading. "Skip" is recorded as skipped, shown in the pack, and blocks "It's alive!" for any gate marked `protects_against`.
- A rule that throws is a blocker for the plan, not a silent pass.
- Rounding always goes toward safety: maximums round up, minimums round down.

## What IGOR refuses

Refuse the whole plan, with a plain reason and no workaround, when it contains:

- mains voltage, or any part or supply above **12 V DC**;
- bare LiPo or Li-ion cells, or charging circuits;
- high-power motors, meaning any motor or other load that draws more than **1 A**;
- RF design, PCB design.

## Hard limits (never exceeded at any tolerance corner)

Values come from the board profile; these are for the ESP32 DevKit V1.

| Limit | Value | Field |
|---|---|---|
| Voltage on any GPIO | ≤ 3.6 V, ≥ −0.3 V | `gpio_electrical.abs_max_v`, `abs_min_v` |
| Current per GPIO | ≤ 12 mA (IGOR design limit; datasheet 40 mA source, 28 mA sink) | `design_limit_ma` |
| Total GPIO current | ≤ 100 mA | `total_design_limit_ma` |
| External load on 3V3 | ≤ 200 mA | `power.rails[3V3].external_budget_ma` |
| External load on VIN (USB power) | ≤ 250 mA typical draw | `power.rails[VIN].external_budget_ma` |
| Supply into a part | within the card's `supply.min_v..max_v`, never above `abs_max_v` | part card |

Design limits are deliberately far below datasheet maximums. Do not "relax to datasheet" to make a plan pass.

## Pin rules (ESP32 DevKit V1)

- **Never:** TX0, RX0 (USB serial), EN, GPIO 6–11 (flash).
- **Input only, no internal pull:** VP, VN, D34, D35. Never an output. A switch or open-collector signal there needs an external pull-up.
- **Strapping:** D2, D5, D12, D15. Nothing may pull them at reset. D12 must never be high at reset. The planner does not assign them; a pasted plan that uses them gets a fix that moves the wire.
- **ADC2** pins cannot read analog while Wi-Fi is on. Analog goes to ADC1: D34, D35, VP, VN, D32, D33.
- **Boot pulses:** D14, D5, D15 can move during reset. Never put a load that must stay off at power-up on them.
- **I2C:** D21 = SDA, D22 = SCL.
- The firmware enforces the "never" list itself and rejects such commands. That is a second lock, not a replacement for the rules.

## Generic interface rules

| Interface | The rules must |
|---|---|
| I2C | assign SDA/SCL; require exactly enough pull-ups (effective 1.5 k to 10 k to 3.3 V, never to 5 V); reject address clashes; self-test by scan plus chip-ID |
| Analog out | use ADC1; keep the signal at or below the 3.3 V rail at worst case, or add a divider; gate on the expected voltage |
| Digital / pulse out | give open-collector and switch outputs a 3.3 V pull-up; put a divider or level shifter on any 5 V output |
| Digital in (to the part) | check a 3.3 V high reaches the part's `input_high_min_v`, else add a level shifter |
| Loads | add a series resistor to LEDs; add a transistor driver above the per-pin limit; add a flyback diode to inductive loads; add a bulk capacitor to anything with `surge` |
| UART | cross TX and RX; check levels both ways |
| 1-Wire | add a 4.7 k pull-up to 3.3 V |
| Power | sum typical currents per rail against the budget; make separate supplies share ground; never feed 3V3 from outside |

Default fix values: LED resistor 220 Ω; 5 V to 3.3 V divider 2.2 kΩ over 3.3 kΩ; I2C and 1-Wire pull-up 4.7 kΩ; switch pull-up 10 kΩ; servo capacitor 470 µF; base resistor 1 kΩ; flyback diode 1N4148 (small loads).

## Worst-case analysis

Every rule that involves a voltage or current evaluates **all corners**: each supply at min and max, each resistor at ±tolerance, each forward voltage at min and max.

- **Safety corners** (a pin above its absolute maximum, a current above a limit) are blockers. No exceptions.
- **Function corners** (a logic high that might not be read as high, an LED that might be too dim) are warnings that report the margin.

Known tight case, keep it visible: the 2.2 k / 3.3 k divider on a 5 V signal fed from VIN is safe at every corner (3.28 V worst case) but its logic-high margin with 5 % resistors and VIN at 4.3 V is only about 1 mV above the ESP32's 2.475 V threshold. The rule reports that margin; it does not hide it. With 1 % resistors the margin is about 85 mV.

## Gates

Order inside every stage, with no exceptions:

1. Wire with USB unplugged.
2. **Unpowered gates:** continuity from each new wire end to end; no continuity between supply and ground; resistor values; polarity of diodes, LEDs and capacitors.
3. Plug in.
4. **Powered gates:** rail voltages at the part's own pins; divider tap voltage.
5. Board self-test.

- No powered gate and no self-test may come before every unpowered gate of that stage has passed.
- **Gate coverage:** for every single fault that could damage a part (wrong rail, reversed supply, supply short, missing or wrong-value protective resistor, reversed polarised part, wire one row off onto a rail), at least one unpowered gate fails. If the planner cannot produce such a gate, the plan is not buildable and says why.
- A gate's expected reading must be uniquely determined by the circuit as built at that step. If parallel paths make the reading ambiguous, measure before the next wire goes in, or choose different probe points.
- Unverified (`imported`) cards: assume 5 V logic, add extra unpowered gates, ask the user to confirm labels from their own part. They never get fewer gates than a verified card.

## Words that reach the user

- Say "unplug USB" before any instruction to move a wire. Always.
- A safety message states the consequence once, plainly: "5 V on this pin can destroy the ESP32."
- Never tell a user to measure current by putting a meter across a supply.
- Never suggest bypassing a failed gate.
