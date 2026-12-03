import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createSchemaValidator, loadLibrary } from "../parts";
import type { IGORPlan, NamedDocument, SchemaSources } from "../parts";
import { acceptFixes, buildNetlist, resolvePlan } from "../rules";
import type { RuleContext } from "../rules";
import { behaviourOptions, describeRule, draftPlan, makePlan, nextRef, partNames, removePart, speak, valueWords } from "./index";
import type { Choices, PartChoice, RuleChoice } from "./index";
import { readdirSync } from "node:fs";

const DATA = join(__dirname, "..", "..", "data");
const json = (f: string): unknown => JSON.parse(readFileSync(f, "utf8"));
const dir = (d: string): NamedDocument[] =>
  readdirSync(join(DATA, d))
    .filter((n) => n.endsWith(".json"))
    .sort()
    .map((fileName) => ({ fileName, json: json(join(DATA, d, fileName)) }));
const schema = (n: string): object => json(join(DATA, "schemas", `${n}.schema.json`)) as object;
const schemas: SchemaSources = {
  common: schema("common"),
  partCard: schema("part-card"),
  boardProfile: schema("board-profile"),
  recipe: schema("recipe"),
  igorPlan: schema("igor-plan"),
  buildGuide: schema("build-guide"),
};
const library = loadLibrary({ schemas, boardProfiles: dir("boards"), partCards: dir("parts"), recipes: dir("recipes") }).library;
const context: RuleContext = { library, validator: createSchemaValidator(schemas) };
const BOARD = "esp32-devkit-v1-30pin";
const example = (id: string): IGORPlan => json(join(DATA, "plans", "examples", `${id}.igor.json`)) as IGORPlan;

const led: PartChoice = { ref: "LED1", part: "led-5mm", variant: "red" };
const button: PartChoice = { ref: "SW1", part: "push-button", variant: "four-leg" };
const empty: Choices = { parts: [], stock: [], rules: [], shows: [] };

/**
 * A netlist as text that does not depend on which GPIO the draft chose or on the numbering
 * of parts the fixes added: every part pin is `card:value.pin` (a value as people read it, so 2k2 and
 * 2.2k are one value), every board GPIO is `gpio`.
 */
function shape(plan: IGORPlan): string[] {
  const resolved = resolvePlan(plan, library).resolved;
  if (resolved === null) throw new Error("plan does not resolve");
  const name = (key: string): string => {
    if (key.startsWith("rail:")) return key;
    if (key.startsWith("board:")) return "gpio";
    const [ref, pin] = key.slice(5).split(".");
    const p = plan.parts.find((x) => x.ref === ref);
    return `${p?.part ?? "?"}${p?.value === undefined ? "" : `:${valueWords(p.value)}`}.${pin}`;
  };
  return buildNetlist(resolved)
    .nets.filter((n) => n.members.length > 1)
    .map((n) => n.members.map(name).sort().join(" "))
    .sort();
}

const fixed = (plan: IGORPlan): IGORPlan => acceptFixes(plan, context).plan;

describe("behaviour options come from the cards", () => {
  it("offers readings, actions and ideas for a button and an LED, and says them in words", () => {
    const o = behaviourOptions([led, button], library);
    expect(o.readings.map((r) => `${r.ref}.${r.reading}`)).toEqual(["SW1.pressed"]);
    expect(o.actions.map((a) => `${a.ref}.${a.action}`)).toEqual(["LED1.on", "LED1.off", "LED1.blink"]);
    expect(o.actions[2].params.map((p) => p.key)).toEqual(["count", "off_ms", "on_ms"]);
    expect(o.ideas[0].text).toBe("When button is pressed, LED on, otherwise LED off.");
    expect(o.silent).toEqual([]);
  });

  it("reads a range and a unit from the card text", () => {
    const o = behaviourOptions([{ ref: "U1", part: "hc-sr04", variant: "hc-sr04-5v" }], library);
    const d = o.readings[0];
    expect([d.reading, d.unit, d.min, d.max, d.kind]).toEqual(["distance_cm", "cm", 2, 400, "number"]);
    expect(d.label).toBe("distance");
  });

  it("offers display sentences only for a display card, and nothing for a part with no readings or actions", () => {
    const bme: PartChoice = { ref: "U1", part: "bme280", variant: "gy-6pin-3v3" };
    const oled: PartChoice = { ref: "DS1", part: "ssd1306-oled-i2c", variant: "vcc-gnd-scl-sda" };
    const o = behaviourOptions([bme, oled], library);
    expect(o.displays.map((d) => d.ref)).toEqual(["DS1"]);
    expect(o.ideas.some((i) => i.show !== undefined)).toBe(true);
    expect(behaviourOptions([bme], library).ideas).toEqual([]);
    const loadCell = behaviourOptions([{ ref: "LC1", part: "load-cell-4wire", variant: "bar-1k" }], library);
    expect(loadCell.silent.map((s) => s.ref)).toEqual(["LC1"]);
    expect(loadCell.readings).toEqual([]);
  });

  it("describes a rule in the same words the pickers use", () => {
    const rule: RuleChoice = { id: "r1", ref: "SW1", reading: "pressed", op: "eq", value: 1, then: [{ target: "LED1", action: "blink", params: { on_ms: 300, off_ms: 300, count: 0 } }] };
    expect(describeRule(rule, [led, button], library)).toBe("When button is pressed, LED blink (count 0, off 300, on 300).");
    expect(describeRule({ ...rule, reading: "nope" }, [led, button], library)).toBeNull();
  });

  it("names two parts of one kind apart, and keeps refs when one goes", () => {
    const two: PartChoice[] = [led, { ...led, ref: "LED2" }];
    expect([...partNames(two, library).values()]).toEqual(["LED 1", "LED 2"]);
    expect(nextRef(two, library, "led-5mm")).toBe("LED3");
    expect(nextRef([], library, "push-button")).toBe("SW1");
    expect(nextRef([], library, "not-a-card")).toBeNull();
  });
});

describe("draftPlan writes the naive plan", () => {
  it("wires supply, ground and signals and adds no protection part", () => {
    const { plan, unwired } = draftPlan({ ...empty, parts: [led, button] }, library, library.boardProfiles.get(BOARD)!.board);
    expect(unwired).toEqual([]);
    expect(plan?.parts.map((p) => p.ref)).toEqual(["LED1", "SW1"]);
    const text = plan?.connections.map((c) => `${c.from}>${c.to}`) ?? [];
    expect(text.filter((t) => t.endsWith("board.GND")).sort()).toEqual(["LED1.K>board.GND", "SW1.B>board.GND"]);
    expect(plan?.connections).toHaveLength(4);
  });

  it("wires a shared bus as one bus and a sensor to the rail its card recommends", () => {
    const bme: PartChoice = { ref: "U1", part: "bme280", variant: "gy-6pin-3v3" };
    const oled: PartChoice = { ref: "DS1", part: "ssd1306-oled-i2c", variant: "vcc-gnd-scl-sda" };
    const { plan } = draftPlan({ ...empty, parts: [bme, oled] }, library, library.boardProfiles.get(BOARD)!.board);
    const t = new Set(plan?.connections.map((c) => `${c.from}>${c.to}`));
    expect(t.has("U1.SDA>board.D21") && t.has("DS1.SDA>board.D21")).toBe(true);
    expect(t.has("U1.SCL>board.D22") && t.has("DS1.SCL>board.D22")).toBe(true);
    expect(t.has("U1.VCC>board.3V3")).toBe(true);
    const hc = draftPlan({ ...empty, parts: [{ ref: "U1", part: "hc-sr04", variant: "hc-sr04-5v" }] }, library, library.boardProfiles.get(BOARD)!.board);
    expect(hc.plan?.connections.some((c) => c.from === "U1.VCC" && c.to === "board.VIN")).toBe(true);
  });

  it("gives no plan, and says why, when nothing can be wired", () => {
    const r = draftPlan({ ...empty, parts: [{ ref: "R1", part: "resistor", value: "220R" }] }, library, library.boardProfiles.get(BOARD)!.board);
    expect(r.plan).toBeNull();
    expect(r.unwired.length).toBeGreaterThan(0);
  });

  it("drops a rule that names a part the person removed", () => {
    const rule: RuleChoice = { id: "r1", ref: "SW1", reading: "pressed", op: "eq", value: 1, then: [{ target: "LED1", action: "on" }] };
    const c: Choices = { ...empty, parts: [led, button], rules: [rule] };
    expect(draftPlan(c, library, library.boardProfiles.get(BOARD)!.board).plan?.behavior?.rules).toHaveLength(1);
    const without = removePart(c, "LED1");
    expect(without.rules).toEqual([]);
    expect(without.parts.map((p) => p.ref)).toEqual(["SW1"]);
  });
});

describe("the same intent as the example plans, built from parts and sentences", () => {
  it("blink-button: same circuit after the rules' fixes, same behaviour", () => {
    const rule: RuleChoice = { id: "r1", ref: "SW1", reading: "pressed", op: "eq", value: 1, then: [{ target: "LED1", action: "on" }], otherwise: [{ target: "LED1", action: "off" }] };
    const made = makePlan({ ...empty, parts: [led, button], rules: [rule] }, context, BOARD);
    expect(made?.ok).toBe(true);
    if (made === null || !made.ok) return;
    // Equal. The example puts the LED on D26 and the button on D27; the draft's chooser takes the next free pins, so GPIO labels are not compared.
    expect(shape(made.plan)).toEqual(shape(fixed(example("blink-button"))));
    expect(made.plan.behavior?.rules).toEqual(example("blink-button").behavior?.rules);
    expect(made.blockers).toEqual([]);
    expect(made.added.map((a) => a.text)).toEqual(["a 220 Ω resistor (LED resistor)"]);
  });

  it("ultrasonic-distance: the divider and the LED resistor come from the rules", () => {
    const rule: RuleChoice = { id: "r1", ref: "U1", reading: "distance_cm", op: "lt", value: 20, then: [{ target: "LED1", action: "on" }], otherwise: [{ target: "LED1", action: "off" }] };
    const made = makePlan({ ...empty, parts: [{ ref: "U1", part: "hc-sr04", variant: "hc-sr04-5v" }, led], rules: [rule] }, context, BOARD);
    if (made === null || !made.ok) throw new Error("not planned");
    expect(shape(made.plan)).toEqual(shape(example("ultrasonic-distance")));
    expect(made.plan.behavior?.rules).toEqual(example("ultrasonic-distance").behavior?.rules);
    expect(made.added.map((a) => a.text)).toEqual([
      "a 2.2 kΩ resistor (Level divider, top)",
      "a 3.3 kΩ resistor (Level divider, bottom)",
      "a 220 Ω resistor (LED resistor)",
    ]);
    expect(made.blockers).toEqual([]);
  });

  it("plant-alarm: sensor, buzzer, LED and button with its two rules", () => {
    const parts: PartChoice[] = [
      { ref: "U1", part: "soil-moisture-capacitive", variant: "v1-2" },
      { ref: "BZ1", part: "active-buzzer", variant: "module-low-trigger" },
      led,
      button,
    ];
    const rules: RuleChoice[] = [
      {
        id: "r1",
        ref: "U1",
        reading: "moisture_pct",
        op: "lt",
        value: 30,
        for_ms: 10000,
        then: [
          { target: "LED1", action: "on" },
          { target: "BZ1", action: "beep", params: { on_ms: 200, off_ms: 1800, count: 0 } },
        ],
        otherwise: [
          { target: "LED1", action: "off" },
          { target: "BZ1", action: "off" },
        ],
      },
      { id: "r2", ref: "SW1", reading: "pressed", op: "eq", value: 1, then: [{ target: "BZ1", action: "mute", params: { for_s: 600 } }] },
    ];
    const made = makePlan({ ...empty, parts, rules }, context, BOARD);
    if (made === null || !made.ok) throw new Error("not planned");
    expect(shape(made.plan)).toEqual(shape(fixed(example("plant-alarm"))));
    // The actions and the button rule are the example's. The dry-soil condition is not: the draft uses the percent
    // reading (which needs a calibration), the example the sensor's voltage, so its sketch works as downloaded.
    // `sample_ms` differs too (the example reads every 2 s, the draft every 200 ms), and the summary text.
    const exampleRules = example("plant-alarm").behavior!.rules!;
    expect(made.plan.behavior?.rules?.[0]).toEqual({ ...exampleRules[0]!, when: { reading: "U1.moisture_pct", op: "lt", value: 30, for_ms: 10000 } });
    expect(exampleRules[0]!.when).toEqual({ reading: "U1.moisture_mv", op: "gt", value: 2000, for_ms: 10000 });
    expect(made.plan.behavior?.rules?.[1]).toEqual(exampleRules[1]);
    expect(made.blockers).toEqual([]);
  });

  it("a servo gets its bulk capacitor from the rules", () => {
    const made = makePlan({ ...empty, parts: [{ ref: "M1", part: "sg90", variant: "standard-180" }, { ref: "RV1", part: "potentiometer-10k" }] }, context, BOARD);
    if (made === null || !made.ok) throw new Error("not planned");
    expect(shape(made.plan)).toEqual(shape(fixed(example("servo-pot"))));
    expect(made.added.map((a) => a.text)).toEqual(["a 470 µF capacitor (Bulk capacitor)"]);
  });
});

describe("the person's spare parts", () => {
  const rule: RuleChoice = { id: "r1", ref: "SW1", reading: "pressed", op: "eq", value: 1, then: [{ target: "LED1", action: "on" }] };

  it("uses the resistor the person has when the rules still accept it", () => {
    // 220 Ω is what the rules want; a person who has only 270 Ω gets that, if the check passes.
    const made = makePlan({ ...empty, parts: [led, button], rules: [rule], stock: [{ part: "resistor", value: "270R" }] }, context, BOARD);
    if (made === null || !made.ok) throw new Error("not planned");
    expect(made.plan.parts.find((p) => p.ref === "R1")?.value).toBe("270R");
    expect(made.added[0].fromStock).toBe(true);
    expect(made.changes.join(" ")).toContain("270R");
  });

  it("says in the rules' own words why a resistor that is too big does not do, and still plans", () => {
    const made = makePlan({ ...empty, parts: [led, button], rules: [rule], stock: [{ part: "resistor", value: "10k" }] }, context, BOARD);
    if (made === null || !made.ok) throw new Error("not planned");
    expect(made.blockers).toEqual([]);
    expect(made.stockNotes.join(" ")).toMatch(/dim/);
  });
});

describe("words", () => {
  it("writes values and part names for people", () => {
    expect(valueWords("220R")).toBe("220 Ω");
    expect(valueWords("2k2")).toBe("2.2 kΩ");
    expect(valueWords("470uF")).toBe("470 µF");
    expect(speak("LED1 can be too dim. Move R1.", [{ ref: "LED1", name: "LED" }, { ref: "R1", name: "LED resistor" }])).toBe("The led can be too dim. Move the led resistor.");
  });
});
