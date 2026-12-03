import { describe, expect, it } from "vitest";
import type { IGORBoardProfile, IGORPartCard, IGORPlan, Library } from "../parts";
import { readPinConstants } from "../connect";
import { mapSketchToCard, mergeLibrary } from "../ownparts";
import type { PartSketch } from "../ownparts";
import { planBuild } from "../planner";
import { acceptFixes } from "../rules";
import { buildableExamples, library, planAndGuide, profile, ruleContext } from "../../tests/helpers/bridge-guides";
import { examplePlan } from "../../tests/helpers/connect-fixtures";
import { pinMapOf } from "./pin-map";
import { runConfigFor } from "./run-config";
import { refIdentifier, sketchFor } from "./sketch";

const get = (n: string) => structuredClone(planAndGuide(n)!);

/** The .ino text of a sketch that must exist. */
function inoOf(plan: IGORPlan, guide: Parameters<typeof sketchFor>[1], lib: Library = library, board: IGORBoardProfile = profile): string {
  const r = sketchFor(plan, guide, lib, board);
  if (!r.ok) throw new Error(`no sketch: ${r.problems.map((p) => `${p.code} ${p.sentence}`).join(" | ")}`);
  return r.files[Object.keys(r.files).find((f) => f.endsWith(".ino"))!]!;
}
const exampleIno = (name: string): string => {
  const { plan, guide } = get(name);
  return inoOf(plan, guide);
};
/** The lines of `void setup() { ... }`, trimmed. */
const setupOf = (ino: string): string[] => {
  const lines = ino.split("\n");
  const from = lines.indexOf("void setup() {");
  return lines.slice(from + 1, lines.indexOf("}", from)).map((l) => l.trim());
};
const count = (text: string, needle: string): number => text.split(needle).length - 1;

function withCard(id: string, edit: (c: IGORPartCard) => void): Library {
  const cards = new Map(library.partCards);
  const entry = cards.get(id)!;
  const card = structuredClone(entry.card);
  edit(card);
  cards.set(id, { ...entry, card });
  return { ...library, partCards: cards };
}

describe("sketchFor", () => {
  it("blink-button: igor_pins.h matches the guide's pin map and runConfigFor's expected pins", () => {
    const { plan, guide } = get("blink-button");
    const r = sketchFor(plan, guide, library, profile);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(Object.keys(r.files).sort()).toEqual(["igor_pins.h", "led-on-while-the-button-is-held.ino"]);
    const parsed = readPinConstants(r.files["igor_pins.h"]);
    const map = pinMapOf(guide, plan, library, profile);
    expect(parsed.ok && map.ok).toBe(true);
    if (!parsed.ok || !map.ok) return;
    expect(parsed.pins).toEqual(map.entries.map((e) => ({ ref: e.ref, pin: e.pin_id, gpio: e.gpio, label: e.label })));
    const run = runConfigFor(plan, guide, library, profile);
    expect(run.ok && run.expected.pins.map((p) => p.gpio).sort()).toEqual(parsed.pins.map((p) => p.gpio).sort());
    const ino = r.files["led-on-while-the-button-is-held.ino"]!;
    expect(ino).toContain('#include "igor_pins.h"');
    expect(ino).toContain("pinMode(LED1_pin, OUTPUT);");
    expect(ino).toContain("digitalRead(PIN_SW1_A) == LOW");
    expect(ino).toContain("has not run on a real board");
    expect(ino).not.toMatch(/\{\{/);
  });
  it("the header carries the plan hash and every unverified card", () => {
    const { plan, guide } = get("blink-button");
    const r = sketchFor(plan, guide, library, profile);
    const run = runConfigFor(plan, guide, library, profile);
    expect(r.ok && run.ok && r.files["igor_pins.h"].includes(`plan_hash: ${run.config.plan_hash}`)).toBe(true);
    expect(r.ok && r.files["igor_pins.h"]).toContain("Unverified cards (their data is a draft; check each part by hand): led-5mm, push-button, resistor");
  });
  it("a card with code: null gives SKETCH_NO_CODE naming the card, and no files", () => {
    const { plan, guide } = get("blink-button");
    const lib = withCard("push-button", (c) => (c.code = null as never));
    expect(sketchFor(plan, guide, lib, profile)).toEqual({ ok: false, problems: [expect.objectContaining({ code: "SKETCH_NO_CODE", card: "push-button", ref: "SW1" })] });
  });
  it("plant-alarm: the buzzer module variant's own code names only its pins, so a sketch exists", () => {
    const { plan, guide } = get("plant-alarm");
    const r = sketchFor(plan, guide, library, profile);
    expect(r.ok).toBe(true);
  });
  it("each example plan: a sketch, or problems that name what is missing; deep-equal on repeat", () => {
    const outcome: Record<string, string> = {};
    for (const { name, plan, guide } of buildableExamples()) {
      const a = sketchFor(plan, guide, library, profile);
      expect(a).toEqual(sketchFor(structuredClone(plan), structuredClone(guide), library, profile));
      outcome[name] = a.ok ? "ok" : [...new Set(a.problems.map((p) => p.code))].join(",");
    }
    expect(outcome).toEqual({
      "blink-button": "ok",
      "dual-mpu6050": "ok",
      "motion-alarm": "ok",
      "night-light": "ok",
      "plant-alarm": "ok",
      "tilt-light": "ok",
      "ultrasonic-distance": "SKETCH_RULE_UNSUPPORTED",
      "ultrasonic-no-divider": "SKETCH_RULE_UNSUPPORTED",
      "water-level-alarm": "ok",
      "weather-station": "SKETCH_RULE_UNSUPPORTED",
    });
  });

  describe("the sketch compiles in the Arduino IDE (found by compiling with the ESP32 core)", () => {
    it("IgorOut is declared before the first function and the helpers name it as a struct", () => {
      const lines = exampleIno("plant-alarm").split("\n");
      const struct = lines.findIndex((l) => l.startsWith("struct IgorOut {"));
      const firstFunction = lines.findIndex((l) => /^\w[\w ]*\**\s+\**\w+\(.*\)\s*\{/.test(l));
      expect(struct).toBeGreaterThan(-1);
      expect(struct).toBeLessThan(firstFunction);
      // The IDE writes a prototype for each function above the first one: every IgorOut parameter must still parse there.
      for (const l of lines.filter((x) => /^\w.*\(.*IgorOut\*.*\)\s*\{/.test(x))) expect(l).toMatch(/\(struct IgorOut\* /);
    });
    it("no placeholder, no NaN and no delay() in any example sketch", () => {
      for (const { plan, guide } of buildableExamples()) {
        const r = sketchFor(plan, guide, library, profile);
        if (!r.ok) continue;
        const ino = r.files[Object.keys(r.files).find((f) => f.endsWith(".ino"))!]!;
        expect(ino).not.toMatch(/\{\{|NaN|undefined/);
        expect(ino.replace(/\/\/.*$/gm, "")).not.toMatch(/\bdelay\s*\(/);
      }
    });
    it("a ref the ESP32 core already uses as a name does not become a variable", () => {
      expect(["B1", "A0", "T1", "B10", "DAC1"].map(refIdentifier)).toEqual(["B1_part", "A0_part", "T1_part", "B10_part", "DAC1_part"]);
      expect(["U1", "LED1", "BZ1", "SW1", "M1"].map(refIdentifier)).toEqual(["U1", "LED1", "BZ1", "SW1", "M1"]);
      const { plan } = get("blink-button");
      const renamed = JSON.parse(JSON.stringify(plan).replaceAll("LED1", "B1")) as IGORPlan;
      const built = planBuild(renamed, ruleContext);
      expect(built.ok).toBe(true);
      if (!built.ok) return;
      const ino = inoOf(renamed, built.guide);
      expect(ino).toContain("const int B1_part_pin = PIN_B1_A;");
      expect(ino).toContain("IgorOut igor_out_B1 = { PIN_B1_A, true,");
    });
  });

  describe("outputs start inactive", () => {
    it("plant-alarm: the low-trigger buzzer gets HIGH in the output register before pinMode, before any other setup", () => {
      const ino = exampleIno("plant-alarm");
      expect(ino).toContain("#include <driver/gpio.h>");
      expect(ino).toContain("IgorOut igor_out_BZ1 = { PIN_BZ1_IO, false,");
      const begin = ino.slice(ino.indexOf("void igor_out_begin(struct IgorOut* o) {"), ino.indexOf("void igor_pattern("));
      expect(begin.indexOf("gpio_set_level((gpio_num_t)o->pin, o->activeHigh ? 0 : 1);")).toBeGreaterThan(-1);
      expect(begin.indexOf("gpio_set_level(")).toBeLessThan(begin.indexOf("pinMode(o->pin, OUTPUT);"));
      const setup = setupOf(ino);
      expect(setup.slice(0, 3)).toEqual(["igor_out_begin(&igor_out_BZ1);  // outputs off first, before anything else", "igor_out_begin(&igor_out_LED1);", "Serial.begin(115200);"]);
      // The card's own setup writes the off level on both sides of pinMode.
      const at = setup.indexOf("// BZ1");
      expect(setup.slice(at + 1, at + 4).map((l) => l.replace(/\s*\/\/.*$/, ""))).toEqual(["digitalWrite(BZ1_pin, HIGH);", "pinMode(BZ1_pin, OUTPUT);", "digitalWrite(BZ1_pin, HIGH);"]);
    });
    it("an output on a pin that can only read gives no sketch", () => {
      const { plan, guide } = get("blink-button");
      const board = structuredClone(profile);
      board.pins.find((p) => p.gpio === 26)!.input_only = true;
      const r = sketchFor(plan, guide, library, board);
      expect(r).toEqual({ ok: false, problems: [expect.objectContaining({ code: "SKETCH_RULE_UNSUPPORTED", ref: "LED1", field: "signal" })] });
    });
  });

  describe("Serial", () => {
    it("blink-button: 115200 baud, and one line per sample with the reading and the output", () => {
      const ino = exampleIno("blink-button");
      expect(setupOf(ino)).toContain("Serial.begin(115200);");
      expect(ino).toContain('Serial.print("SW1.pressed="); Serial.print(igor_v_SW1_pressed, 0);');
      expect(ino).toContain('Serial.print(" LED1="); Serial.print(igor_drive(&igor_out_LED1) ? "on" : "off");');
      expect(count(ino, "Serial.println();")).toBe(1);
      // The reading is taken once per sample: the rule and the Serial line use the same value.
      expect(count(ino, "digitalRead(PIN_SW1_A)")).toBe(1);
      expect(ino).toContain("int s = igor_cmp(igor_v_SW1_pressed, 1, IGOR_EQ);");
    });
  });

  describe("numbers the person sets for their own part", () => {
    it("every example sketch works as downloaded: no NAN to fill in, and nothing about a calibration", () => {
      for (const { name, plan, guide } of buildableExamples()) {
        const r = sketchFor(plan, guide, library, profile);
        if (!r.ok) continue;
        const ino = r.files[Object.keys(r.files).find((f) => f.endsWith(".ino"))!]!;
        expect(ino, name).not.toMatch(/= NAN\b|To calibrate|not calibrated/);
      }
    });
    it("night-light: the voltage threshold is a named number near the top, said to be the plan's starting value", () => {
      const ino = exampleIno("night-light");
      expect(ino).toContain("float RULE1_U1_light_mv = 2200;  // rule 1 acts when U1.light_mv is above this");
      expect(ino).toContain("int s = igor_held(igor_cmp(igor_v_U1_light_mv, RULE1_U1_light_mv, IGOR_GT), &igor_since_0, 2000UL);");
      const top = ino.slice(0, ino.indexOf("#include"));
      expect(top).toContain("// To adjust: RULE1_U1_light_mv (search for it) is the plan's starting value, not a measurement of your part. Watch U1.light_mv on the Serial Monitor and set the number for your part.");
      expect(ino).toContain("If the project acts the wrong way round, swap IGOR_LT and IGOR_GT in that rule in loop().");
      expect(ino).toContain('Serial.print("U1.light_mv="); Serial.print(igor_v_U1_light_mv, 0);');
      // A switch is not a number to adjust.
      expect(exampleIno("blink-button")).not.toMatch(/To adjust|RULE1_/);
    });
    it("two thresholds on one reading in one rule get two names", () => {
      const { plan, guide } = get("night-light");
      (plan.behavior!.rules as unknown as { when: unknown }[])[0]!.when = { all: [{ reading: "U1.light_mv", op: "gt", value: 500 }, { reading: "U1.light_mv", op: "lt", value: 2500.5 }] };
      const ino = inoOf(plan, guide);
      expect(ino).toContain("float RULE1_U1_light_mv = 500;  // rule 1 acts when U1.light_mv is above this");
      expect(ino).toContain("float RULE1_U1_light_mv_2 = 2500.5f;  // rule 1 acts when U1.light_mv is below this");
      expect(ino).toContain("int s = igor_and(igor_cmp(igor_v_U1_light_mv, RULE1_U1_light_mv, IGOR_GT), igor_cmp(igor_v_U1_light_mv, RULE1_U1_light_mv_2, IGOR_LT));");
      expect(count(ino, "analogReadMilliVolts(PIN_U1_S)")).toBe(1);
    });
    it("a plan that keeps a percent reading: the top says which numbers to measure, every sample prints the raw millivolts, setup says it is not calibrated", () => {
      const { plan, guide } = get("night-light");
      (plan.behavior!.rules as unknown as { when: unknown }[])[0]!.when = { reading: "U1.light_pct", op: "lt", value: 30, for_ms: 2000 };
      const ino = inoOf(plan, guide);
      const top = ino.slice(0, ino.indexOf("#include"));
      expect(top).toContain("// To calibrate: U1.light_pct is unknown, and its rules keep their outputs off, until you replace the four NAN at U1_light_pct_raw_lo with numbers you measure. Watch raw_mv on the Serial Monitor at two known points; the comment there says which number goes where.");
      expect(ino).toContain("float U1_light_pct_raw_lo = NAN, U1_light_pct_raw_hi = NAN, U1_light_pct_out_lo = NAN, U1_light_pct_out_hi = NAN;");
      expect(ino).toContain("float igor_raw_U1_light_pct = (float)analogReadMilliVolts(PIN_U1_S);");
      expect(ino).toContain("float igor_v_U1_light_pct = igor_map(igor_raw_U1_light_pct, U1_light_pct_raw_lo, U1_light_pct_raw_hi, U1_light_pct_out_lo, U1_light_pct_out_hi);");
      expect(ino).toContain('Serial.print(" raw_mv="); Serial.print(igor_raw_U1_light_pct, 0);');
      expect(setupOf(ino).some((l) => l.startsWith("if (isnan(U1_light_pct_raw_lo)") && l.includes("U1.light_pct is not calibrated yet"))).toBe(true);
      // An unknown reading keeps the rule's outputs off (C-08).
      expect(ino).toContain("if (s < 0) { igor_out_LED1.mode = 0; }  // unknown reading: outputs off");
    });
  });

  describe("an own part: analog water level sensor, low-trigger buzzer, LED", () => {
    const partSketch = {
      igor_part: "1.0",
      name: "Water level sensor",
      printed: ["S + -"],
      body_colour: "#9b2c2c",
      size_mm: { w: 62, h: 20 },
      pins: [
        { label: "S", role: "analog_out" },
        { label: "+", role: "power" },
        { label: "-", role: "ground" },
      ],
      supply: { min_v: 3.3, max_v: 5 },
      output_level: "follows_supply",
      current_ma: 20,
      i2c_address: null,
      notes: [],
    } as unknown as PartSketch;
    const card = mapSketchToCard({ sketch: partSketch, draftedOn: "2026-12-01", takenIds: new Set(library.partCards.keys()) });
    const lib = mergeLibrary(library, [card], ruleContext.validator);
    const plan = {
      igor_plan: "1.0",
      title: "Water level checker",
      board: "esp32-devkit-v1-30pin",
      power: { source: "usb" },
      wifi: false,
      parts: [
        { ref: "U1", part: card.id, name: "Water level sensor" },
        { ref: "BZ1", part: "active-buzzer", variant: "module-low-trigger", name: "Buzzer" },
        { ref: "LED1", part: "led-5mm", variant: "red", name: "Water LED" },
        { ref: "R1", part: "resistor", value: "220R", name: "LED resistor" },
      ],
      connections: [
        { from: "U1.+", to: "board.3V3" },
        { from: "U1.-", to: "board.GND" },
        { from: "U1.S", to: "board.D34" },
        { from: "BZ1.VCC", to: "board.3V3" },
        { from: "BZ1.GND", to: "board.GND" },
        { from: "board.D25", to: "BZ1.IO" },
        { from: "board.D26", to: "R1.1" },
        { from: "R1.2", to: "LED1.A" },
        { from: "LED1.K", to: "board.GND" },
      ],
      behavior: {
        summary: "Buzz when there is no water. Turn the LED on when water is detected.",
        sample_ms: 500,
        rules: [
          {
            when: { reading: "U1.level_mv", op: "gt", value: 1000 },
            then: [{ target: "LED1", action: "on" }, { target: "BZ1", action: "off" }],
            otherwise: [{ target: "LED1", action: "off" }, { target: "BZ1", action: "on" }],
          },
        ],
      },
    } as unknown as IGORPlan;
    it("reads millivolts with analogReadMilliVolts on the input-only pin, compares with the plan's threshold, and never drives or pulls that pin", () => {
      const built = planBuild(plan, { library: lib, validator: ruleContext.validator });
      expect(built.ok).toBe(true);
      if (!built.ok) return;
      const r = sketchFor(plan, built.guide, lib, profile);
      expect(r.ok).toBe(true);
      if (!r.ok) return;
      expect(r.files["igor_pins.h"]).toContain("#define PIN_U1_S 34  // D34");
      const ino = r.files["water-level-checker.ino"]!;
      expect(ino).toContain("float igor_v_U1_level_mv = (float)analogReadMilliVolts(PIN_U1_S);");
      expect(ino).toContain("float RULE1_U1_level_mv = 1000;  // rule 1 acts when U1.level_mv is above this");
      expect(ino).toContain("int s = igor_cmp(igor_v_U1_level_mv, RULE1_U1_level_mv, IGOR_GT);");
      expect(ino).not.toMatch(/analogRead\(/);
      expect(ino).not.toMatch(/pinMode\((U1_pin|PIN_U1_S)/);
      expect(ino).toContain('Serial.print("U1.level_mv="); Serial.print(igor_v_U1_level_mv, 0);');
      expect(ino).toContain('Serial.print(" BZ1="); Serial.print(igor_drive(&igor_out_BZ1) ? "on" : "off");');
      expect(ino).toContain('Serial.print(" LED1="); Serial.print(igor_drive(&igor_out_LED1) ? "on" : "off");');
      expect(setupOf(ino)[0]).toBe("igor_out_begin(&igor_out_BZ1);  // outputs off first, before anything else");
    });
  });

  describe("I2C", () => {
    it("dual-mpu6050: Wire.begin once on the drawing's pins, and the second board at the address its AD0 wire gives it", () => {
      const { plan, guide } = get("dual-mpu6050");
      const r = sketchFor(plan, guide, library, profile);
      expect(r.ok).toBe(true);
      if (!r.ok) return;
      expect(r.files["igor_pins.h"]).toContain("#define PIN_U1_SDA 21  // D21");
      expect(r.files["igor_pins.h"]).toContain("#define PIN_U1_SCL 22  // D22");
      const ino = r.files["two-motion-sensors.ino"]!;
      expect(ino).toContain("#include <Wire.h>");
      expect(count(ino, "Wire.begin(")).toBe(1);
      const setup = setupOf(ino);
      expect(setup.indexOf("Wire.begin(PIN_U1_SDA, PIN_U1_SCL);  // the I2C bus, once, for every I2C part")).toBeLessThan(setup.indexOf("// U1"));
      expect(ino).toContain("U1.begin(0x68, &Wire)");
      expect(ino).toContain("U2.begin(0x69, &Wire)");
      expect(ino).toContain("// Libraries to install first (Arduino IDE, Library Manager): Adafruit MPU6050, Adafruit Unified Sensor, Adafruit BusIO.");
    });
    it("a card whose code does not show its address cannot be moved to the other address: no sketch", () => {
      const { plan, guide } = get("dual-mpu6050");
      const lib = withCard("mpu6050-gy521", (c) => {
        (c.code!.snippet as { setup: string }).setup = "Wire.begin({{pin.SDA}}, {{pin.SCL}});\n{{ref}}.begin();";
      });
      expect(sketchFor(plan, guide, lib, profile)).toEqual({ ok: false, problems: [expect.objectContaining({ code: "SKETCH_NO_CODE", ref: "U2", card: "mpu6050-gy521" })] });
    });
  });

  describe("a button on a pin with no pull-up of its own (D34)", () => {
    const onD34 = (withResistor: boolean) => {
      const plan = structuredClone(examplePlan("blink-button"));
      for (const c of plan.connections) if (c.to === "board.D27") c.to = "board.D34";
      plan.parts.push({ ref: "R1", part: "resistor", value: "220R", name: "LED resistor" } as never);
      for (const c of plan.connections) if (c.to === "LED1.A") c.to = "R1.1";
      plan.connections.push({ from: "R1.2", to: "LED1.A" });
      if (withResistor) {
        plan.parts.push({ ref: "R2", part: "resistor", value: "10k", name: "Pull-up" } as never);
        plan.connections.push({ from: "R2.1", to: "board.3V3" }, { from: "R2.2", to: "SW1.A" });
      }
      return plan;
    };
    it("with the build's resistor to 3V3 the card's INPUT_PULLUP becomes INPUT", () => {
      const plan = onD34(true);
      const built = planBuild(plan, ruleContext);
      expect(built.ok).toBe(true);
      if (!built.ok) return;
      const r = sketchFor(plan, built.guide, library, profile);
      expect(r.ok).toBe(true);
      if (!r.ok) return;
      expect(r.files["igor_pins.h"]).toContain("#define PIN_SW1_A 34  // D34");
      const ino = r.files["led-on-while-the-button-is-held.ino"]!;
      expect(ino).toContain("pinMode(SW1_pin, INPUT);  // this pin has no pull-up of its own");
      expect(ino).not.toContain("INPUT_PULLUP");
    });
    it("the rules move a button with no resistor off D34, so its sketch keeps INPUT_PULLUP on a pin that has one", () => {
      const fixed = acceptFixes(onD34(false), ruleContext).plan;
      const built = planBuild(fixed, ruleContext);
      expect(built.ok).toBe(true);
      if (!built.ok) return;
      const r = sketchFor(fixed, built.guide, library, profile);
      expect(r.ok).toBe(true);
      if (!r.ok) return;
      expect(r.files["igor_pins.h"]).not.toMatch(/PIN_SW1_A 3[4-9]\b/);
      expect(r.files["led-on-while-the-button-is-held.ino"]).toContain("pinMode(SW1_pin, INPUT_PULLUP);");
    });
  });

  describe("action params", () => {
    const withAction = (action: string, params: Record<string, unknown> | undefined) => {
      const { plan, guide } = get("motion-alarm");
      const rule = (plan.behavior!.rules as unknown as { then: { target: string; action: string; params?: Record<string, unknown> }[] }[])[0]!;
      const cmd = rule.then.find((c) => c.target === "BZ1")!;
      cmd.action = action;
      if (params === undefined) delete cmd.params;
      else cmd.params = params;
      return sketchFor(plan, guide, library, profile);
    };
    it("a beep with no count repeats until told off; the pattern runs on millis(), not delay()", () => {
      const r = withAction("beep", { on_ms: 200, off_ms: 300 });
      expect(r.ok && r.files["motion-alarm.ino"]).toContain("igor_pattern(&igor_out_BZ1, 200, 300, 0);");
    });
    it("a beep with no times runs with IGOR's default ones (200 ms on, 800 ms off)", () => {
      // Changed on 3 Dec 2026: a beep without on_ms used to give no sketch; it now gets BEEP_DEFAULT_MS (blink-default.ts).
      const r = withAction("beep", undefined);
      expect(r.ok).toBe(true);
      expect(r.ok && r.files["motion-alarm.ino"]).toContain("igor_pattern(&igor_out_BZ1, 200, 800, 0);");
      const half = withAction("beep", { off_ms: 300 });
      expect(half.ok && half.files["motion-alarm.ino"]).toContain("igor_pattern(&igor_out_BZ1, 200, 300, 0);");
    });
    it("a fractional off_ms, a negative count or a mute with no time gives no sketch instead of code that does not compile", () => {
      for (const [action, params, name] of [
        ["beep", { on_ms: 200, off_ms: 0.5 }, "off_ms"],
        ["beep", { on_ms: 200, off_ms: 300, count: -1 }, "count"],
        ["mute", {}, "for_s"],
      ] as const) {
        const r = withAction(action, params as Record<string, unknown> | undefined);
        expect(r.ok).toBe(false);
        if (r.ok) continue;
        expect(r.problems).toEqual([expect.objectContaining({ code: "SKETCH_RULE_UNSUPPORTED", ref: "BZ1" })]);
        expect(r.problems[0]!.sentence).toContain(name);
      }
    });
    it("a blink with no times runs with IGOR's default ones, named at the top, on an active-low buzzer module too", () => {
      const r = withAction("blink", undefined);
      expect(r.ok).toBe(true);
      if (!r.ok) return;
      const ino = r.files["motion-alarm.ino"]!;
      expect(ino).toContain("const unsigned long RULE1_BZ1_BLINK_ON_MS = 500;  // rule 1: BZ1 blinks, milliseconds on (IGOR's default, the plan gives none)");
      expect(ino).toContain("const unsigned long RULE1_BZ1_BLINK_OFF_MS = 500;");
      expect(ino).toContain("igor_pattern(&igor_out_BZ1, RULE1_BZ1_BLINK_ON_MS, RULE1_BZ1_BLINK_OFF_MS, 0);");
      // Active-low: set inactive (HIGH) before pinMode, as for on and off.
      expect(ino).toMatch(/IgorOut igor_out_BZ1 = \{ PIN_BZ1_\w+, false,/);
      expect(setupOf(ino)[0]).toBe("igor_out_begin(&igor_out_BZ1);  // outputs off first, before anything else");
      expect(ino).toContain('Serial.print(" BZ1="); Serial.print(igor_word(&igor_out_BZ1, igor_drive(&igor_out_BZ1)));');
      // An output that never blinks keeps its on/off status line.
      expect(ino).toContain('Serial.print(" LED1="); Serial.print(igor_drive(&igor_out_LED1) ? "on" : "off");');
    });
    it("a blink keeps the plan's own times and count, and still refuses a wrong one", () => {
      const r = withAction("blink", { on_ms: 120, off_ms: 80, count: 4 });
      expect(r.ok && r.files["motion-alarm.ino"]).toContain("igor_pattern(&igor_out_BZ1, RULE1_BZ1_BLINK_ON_MS, RULE1_BZ1_BLINK_OFF_MS, 4);");
      expect(r.ok && r.files["motion-alarm.ino"]).toContain("RULE1_BZ1_BLINK_ON_MS = 120;  // rule 1: BZ1 blinks, milliseconds on (from the plan)");
      const bad = withAction("blink", { on_ms: 0.5 });
      expect(bad.ok).toBe(false);
      if (!bad.ok) expect(bad.problems[0]!.sentence).toContain("on_ms");
    });
    it("a sketch with no blink has no blink helper and no blink times", () => {
      const ino = exampleIno("water-level-alarm");
      expect(ino).not.toContain("igor_word");
      expect(ino).not.toContain("_BLINK_");
    });
    it("mute is written in whole milliseconds", () => {
      const r = withAction("mute", { for_s: 600 });
      expect(r.ok && r.files["motion-alarm.ino"]).toContain("igor_out_BZ1.muted_until = (millis() + 600000UL) | 1;");
    });
  });
});
