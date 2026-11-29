/**
 * Plain-language text for every problem code, for a beginner. Words only: the
 * numbers, pins and parts shown next to these words come from the check result,
 * never from this table. A test fails when a code from src/rules/problems.ts
 * (or a code raised by a recipe in data/recipes) has no entry here.
 */
import type { ProblemCode } from "../rules/problems";

export interface ProblemText {
  /** A short title a beginner understands. */
  title: string;
  /** One sentence: what could go wrong if this is ignored. */
  why: string;
}

/** Codes raised by the recipes shipped in data/recipes. */
export type RecipeCode =
  | "BUZZER_ACTIVE_LOW"
  | "BUZZER_MODULE_3V3"
  | "BUZZER_MODULE_PIN"
  | "HX711_DT_PIN"
  | "HX711_RATE_INFO"
  | "HX711_SCK_PIN"
  | "HX711_SUPPLY_3V3";

const t = (title: string, why: string): ProblemText => ({ title, why });

export const PROBLEM_TEXT: Record<ProblemCode | RecipeCode, ProblemText> = {
  // Resolution
  PLAN_INVALID: t("The plan is not written correctly", "IGOR cannot check a plan it cannot read, so nothing below can be trusted."),
  BOARD_UNKNOWN: t("IGOR does not know this board", "Without the board's pin list IGOR cannot tell which pins are safe."),
  PART_NEEDS_IDENTIFY: t("IGOR does not know this part yet", "A part IGOR has no data for cannot be checked, so a wrong wire could go unnoticed."),
  VARIANT_UNCONFIRMED: t("Which version of this part do you have?", "This part is sold in versions with different pin order, and wiring the wrong one can swap power and ground."),
  VARIANT_UNKNOWN: t("The plan names a version that does not exist", "IGOR cannot tell which pin order the plan means, so the wiring could be wrong."),
  ENDPOINT_UNKNOWN: t("A wire goes to a pin that does not exist", "The wire has nowhere to land, so the circuit will not work as planned."),
  ENDPOINT_AMBIGUOUS: t("A wire could mean two different pins", "IGOR cannot tell which pin you mean, and the wrong one may damage the part."),
  PIN_UNCONNECTED: t("A pin that needs a wire has none", "The part will not work, or may behave randomly, with that pin left open."),
  VALUE_MISSING: t("A resistor or capacitor has no value", "Without a value IGOR cannot check the circuit, and a wrong one can burn out a part."),
  REF_DUPLICATE: t("Two parts share the same name", "Wires cannot be told apart when two parts are both called, say, R1."),
  // Netlist
  SUPPLY_SHORT: t("Power is wired straight to ground", "A direct short can overheat wires, reset the board or damage the USB port."),
  PART_BYPASSED: t("A part has both ends on the same point", "The part does nothing, so the circuit will not behave as you expect."),
  // Refusals
  REFUSED_VOLTAGE: t("Too much voltage for IGOR to guide", "Higher voltages can hurt you and the board, so IGOR will not guide this build."),
  REFUSED_HIGH_POWER: t("Too much power for IGOR to guide", "High-current builds can overheat wires and start fires, so IGOR will not guide this build."),
  REFUSED_HAZARD: t("This kind of build is not safe to guide", "The project involves a hazard IGOR will not walk a beginner through."),
  // Missing data
  DATA_MISSING: t("IGOR is missing a fact about a part", "Without it IGOR cannot check that part, so a problem could slip through."),
  DATA_ASSUMED: t("IGOR assumed a value", "IGOR checked the worst case with a guess, so the real part may behave a little differently."),
  // Pins
  PIN_RESERVED: t("This pin is used by the board itself", "Using it can stop the board from starting or from being programmed."),
  PIN_NOT_ON_BOARD: t("This pin is not on your board", "There is nothing to plug the wire into."),
  PIN_ROLE_UNSUPPORTED: t("This pin cannot do the job", "The part will not work on a pin that lacks the function it needs."),
  PIN_INPUT_ONLY: t("This pin can only listen, not send", "A part that needs a signal sent to it will never get one."),
  PULLUP_MISSING: t("A pull-up resistor is missing", "The pin has no steady resting level, so readings jump around."),
  STRAPPING_PIN: t("This pin is read at startup", "A wire on it can change how the board boots, or stop it from starting."),
  ADC2_WITH_WIFI: t("This analog pin stops working with Wi-Fi", "Readings fail or return nonsense whenever Wi-Fi is on."),
  ADC1_PREFERRED: t("A better analog pin is available", "Another pin gives steadier readings and avoids Wi-Fi trouble."),
  PIN_NOT_ANALOG: t("This pin cannot read analog values", "The reading will only ever be on or off, never a level."),
  PIN_SHARED: t("Two parts are using the same pin", "They will fight over it and neither will work reliably."),
  BOOT_PULSE_PIN: t("This pin twitches at power-up", "A part on it could switch on for a moment when the board resets."),
  NO_PIN_AVAILABLE: t("The board has no free pin for this", "There is no way to connect the part without reusing a pin."),
  // Supplies
  SUPPLY_OVERVOLTAGE: t("A part gets more voltage than it can take", "Over-voltage can destroy the part, sometimes in a puff of smoke."),
  SUPPLY_MARGINAL: t("Power is barely enough", "On a bad day the supply may sag below what the part needs, and it will act up."),
  POWER_FROM_GPIO: t("A part is powered from a signal pin", "Signal pins supply very little current, so the part will starve or the pin may be damaged."),
  RAIL_BACKFEED: t("Power is being pushed back into the board", "Feeding the 3.3 V pin from outside can damage the board."),
  GROUND_MISSING: t("A part has no ground connection", "Without ground the circuit has no return path, so nothing works properly."),
  EXTERNAL_V_MISSING: t("The outside power supply voltage is not stated", "IGOR cannot tell whether your parts will survive it."),
  EXTERNAL_V_OUT_OF_RANGE: t("The outside power supply is the wrong voltage", "Too high can destroy parts and too low makes them misbehave."),
  MOVE_TO_3V3: t("Power this part from 3.3 V instead", "On 5 V its signals reach the board at a voltage the ESP32 cannot safely take."),
  SUPPLY_ON_GROUND: t("A power pin is wired to ground", "That is a short circuit and can damage the board or the USB port."),
  // Levels
  LEVEL_5V_ON_3V3: t("A 5 V signal goes to a 3.3 V pin", "The ESP32 pins are not 5 V tolerant, so this can damage the board over time or at once."),
  OUTPUT_CONFLICT: t("Two outputs are wired together", "When one drives high and the other low they fight, which can damage both."),
  LEVEL_TOO_LOW: t("A signal may be too weak to count as high", "The board might miss the signal at the worst case, so readings could drop out."),
  PULLUP_TO_5V: t("A pull-up leads 5 V into a board pin", "5 V on a 3.3 V pin can destroy the ESP32."),
  // Loads and budgets
  SERIES_RESISTOR_MISSING: t("An LED has no resistor in series", "Too much current can burn out the LED or the pin driving it."),
  LED_TOO_DIM: t("The LED resistor is so large the LED will be dim", "The LED works but you may barely see it."),
  LOAD_NEEDS_DRIVER: t("This part needs more current than a pin can give", "A pin driving it directly can overheat or be damaged, and the part will not run properly."),
  FLYBACK_MISSING: t("A motor or coil has no protection diode", "When it switches off it kicks a voltage spike that can destroy the driver or the board."),
  BULK_CAP_MISSING: t("A power-smoothing capacitor is missing", "Sudden current demands can make the supply dip and reset the board."),
  SURGE_ABOVE_BUDGET: t("A brief current surge may exceed the supply", "The voltage can sag for a moment and the board may reset."),
  RAIL_OVER_BUDGET: t("Parts together draw more than the supply gives", "The voltage sags, parts misbehave and the board may reset or overheat."),
  RESISTOR_OVERPOWER: t("A resistor would get too hot", "It can burn, melt its neighbours or fail open."),
  // Interfaces
  I2C_PINS: t("The I2C wires are on the wrong pins", "The board cannot talk to the part, so it will not show up."),
  I2C_ADDRESS_CLASH: t("Two I2C parts answer at the same address", "The board cannot tell them apart, so one or both will not work."),
  I2C_PULLUPS_MISSING: t("The I2C lines have no pull-up resistors", "Without them the bus cannot go high and communication fails."),
  I2C_PULLUPS_STRONG: t("The I2C pull-ups are stronger than needed", "It usually still works, but it draws extra current and can slow the signal."),
  ANALOG_OVER_RANGE: t("An analog signal can go above what the pin reads", "Too high a voltage can damage the pin, and readings clip."),
  ADC_CLIPPING: t("Readings will flatten near the ends of the range", "The board cannot read the very top and bottom well, so small changes there are lost."),
  UART_NOT_CROSSED: t("Serial wires are not crossed", "TX must meet RX on the other side, otherwise neither device hears the other."),
  ONEWIRE_PULLUP_MISSING: t("A one-wire sensor has no pull-up resistor", "The data line cannot go high, so the sensor will not be found."),
  BRIDGE_NEEDS_AMPLIFIER: t("A load cell needs an amplifier", "Its signal is far too small for the board to read directly."),
  BRIDGE_SIGN_REVERSED: t("Load cell signal wires are swapped", "The reading goes down when you press; IGOR can flip the sign for you."),
  BRIDGE_MISWIRED: t("The load cell wires are in the wrong places", "The reading will be zero, stuck or wrong."),
  // Worst case
  MARGIN_TIGHT: t("It works on paper with almost no margin", "The signal clears the level the board needs by a hair in the worst case, so a small difference in real parts could break it; 1 % resistors widen the margin."),
  // Recipes
  RECIPE_CONFLICT: t("Two part rules disagree", "IGOR cannot satisfy both, so one of the fixes would break the other."),
  RECIPE_FACT_UNKNOWN: t("IGOR could not tell a fact about a part", "IGOR applied the safer rule for both answers, which may ask for more than you need."),
  // Gates and fixes
  GATE_COVERAGE_GAP: t("No meter check covers a possible fault", "Without a check before power-on, that fault could damage a part."),
  FIX_DID_NOT_CONVERGE: t("IGOR could not fix the plan automatically", "The suggested fixes kept creating new problems, so the plan needs a person's decision."),
  // Engine
  RULE_FAILED: t("A check stopped working", "IGOR could not finish checking, so treat the result as incomplete."),
  // Recipe-raised
  BUZZER_ACTIVE_LOW: t("This buzzer beeps when its pin goes LOW", "Code written the usual way round would sound it when it should be silent."),
  BUZZER_MODULE_3V3: t("Power the buzzer module from 3.3 V", "On 5 V a 3.3 V pin can never switch it fully off."),
  BUZZER_MODULE_PIN: t("The buzzer is on a pin that moves at boot", "It could beep at reset or stop the board from starting."),
  HX711_DT_PIN: t("The load cell amplifier data pin is on a boot-sensitive pin", "A level on it at power-up can stop the board from starting."),
  HX711_RATE_INFO: t("About ten readings a second", "That suits a scale, but it is too slow for fast measurements."),
  HX711_SCK_PIN: t("The load cell amplifier clock needs an ordinary output pin", "A clock stuck high for long makes the amplifier fall asleep."),
  HX711_SUPPLY_3V3: t("Power the load cell amplifier from 3.3 V", "On 5 V its data pin swings to 5 V, which the ESP32 cannot take."),
};

/** Text for a code, or null for a code with no entry (a recipe code added later). */
export function problemText(code: string): ProblemText | null {
  return (PROBLEM_TEXT as Record<string, ProblemText | undefined>)[code] ?? null;
}

/** Words in a `why` that mean the finding can break something, as opposed to making it not work. */
const DAMAGE_WORDS = /\b(damage[sd]?|destroy(ed)?|burn(s|ed)?( out)?|overheat(s|ed)?|smoke|fire|melt|hurt|spike|short circuit|kick)\b/i;

/** True when the table says this finding can damage a part or the board, not only stop the build working. */
export function canDamage(code: string): boolean {
  const why = problemText(code)?.why;
  return why !== undefined && DAMAGE_WORDS.test(why);
}
