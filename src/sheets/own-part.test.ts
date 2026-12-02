/**
 * Sheets wording and rendering tests for Own_Cards (spec own-parts, Task 8.1,
 * Requirement 11.1–11.6).
 */
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { loadRealLibrary } from "../../tests/property/helpers/real-library";
import type { IGORPartCard, IGORPlan } from "../parts";
import type { PartSketch } from "../ownparts";
import { mapSketchToCard, mergeLibrary } from "../ownparts";
import { sheetPageSvgElements } from "../render/sheets/svg-page";
import { layoutSheet } from "./layout";
import { sheetPack } from "./model";
import type { SheetPack } from "./model";

const ROOT = resolve(__dirname, "..", "..");
const fc51Sketch = JSON.parse(
  readFileSync(join(ROOT, "tests", "fixtures", "own-parts", "fc-51.sketch.json"), "utf8"),
) as PartSketch;

/** Every line a sheet pack prints, in every box and in the text for the coding AI. */
function printedText(pack: SheetPack): string {
  return [
    pack.verdictLine,
    ...pack.notes,
    ...pack.partsNeeded,
    ...pack.rules,
    ...pack.neverRules,
    ...pack.steps.flatMap((s) => [s.title, s.subLine, ...s.before, ...s.works]),
    ...pack.loadSketch,
    pack.aiText,
  ].join("\n");
}

describe("sheets for an Own_Card (Requirement 11)", () => {
  const { library: baseLibrary, validator } = loadRealLibrary();
  const fc51Card = mapSketchToCard({
    sketch: fc51Sketch,
    draftedOn: "2026-11-30",
    takenIds: new Set(baseLibrary.partCards.keys()),
  });
  const mergedLibrary = mergeLibrary(baseLibrary, [fc51Card], validator);
  const context = { library: mergedLibrary, validator };

  const fc51Plan: IGORPlan = {
    igor_plan: "1.0",
    title: "LED that lights when an IR sensor is blocked",
    description: "An LED lights when the FC-51 IR obstacle sensor detects an object.",
    board: "esp32-devkit-v1-30pin",
    power: { source: "usb" },
    wifi: false,
    parts: [
      { ref: "U1", part: fc51Card.id, name: "IR obstacle sensor" },
      { ref: "LED1", part: "led-5mm", variant: "red", name: "Status LED" },
      { ref: "R1", part: "resistor", value: "220R", name: "LED resistor" },
    ],
    connections: [
      { from: "U1.VCC", to: "board.3V3" },
      { from: "U1.GND", to: "board.GND" },
      { from: "U1.OUT", to: "board.D27" },
      { from: "board.D26", to: "R1.1" },
      { from: "R1.2", to: "LED1.A" },
      { from: "LED1.K", to: "board.GND" },
    ],
  };

  it("draws the Own_Card module block with pins in printed order and carries sketch hex body colour (11.1)", () => {
    const res = sheetPack("fc51-test", fc51Plan, context);
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    const sensor = res.pack.parts.find((p) => p.ref === "U1");
    expect(sensor).toBeDefined();
    expect(sensor?.kind).toBe("module");
    expect(sensor?.pins.map((p) => p.label)).toEqual(["VCC", "GND", "OUT"]);
    expect(sensor?.bodyColor).toBe("#1f4fa3");

    // Also verify a distinct custom hex colour from a sketch carries through via card notes.
    const greenCard = mapSketchToCard({
      sketch: { ...fc51Sketch, name: "Green IR sensor", body_colour: "#1b6b3a" },
      draftedOn: "2026-11-30",
      takenIds: new Set(baseLibrary.partCards.keys()),
    });
    const greenCtx = { library: mergeLibrary(baseLibrary, [greenCard], validator), validator };
    const greenPlan: IGORPlan = {
      ...fc51Plan,
      parts: [
        { ref: "U1", part: greenCard.id, name: "Green IR sensor" },
        fc51Plan.parts[1],
        fc51Plan.parts[2],
      ],
    };
    const greenRes = sheetPack("green-test", greenPlan, greenCtx);
    expect(greenRes.ok).toBe(true);
    if (!greenRes.ok) return;
    expect(greenRes.pack.parts.find((p) => p.ref === "U1")?.bodyColor).toBe("#1b6b3a");
  });

  it("shows the Not_Checked_Note 'your part, not hand-checked' on every sheet page that shows the part (11.2)", () => {
    const res = sheetPack("fc51-test", fc51Plan, context);
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    const layout = layoutSheet(res.pack);
    const pages = sheetPageSvgElements(res.pack, layout);
    const svgStrings = pages.map((el) => renderToStaticMarkup(el));

    // Every page whose diagram renders module U1 must carry "your part, not hand-checked".
    const pagesShowingU1 = svgStrings.filter((svg) => svg.includes('data-module="U1"'));
    expect(pagesShowingU1.length).toBeGreaterThanOrEqual(2); // Page 1 overview + U1 step page
    for (const svg of pagesShowingU1) {
      expect(svg).toContain("your part, not hand-checked");
    }
    // No printed page of an own-part plan carries the word "self-test" (Amendment 3).
    for (const svg of svgStrings) {
      expect(svg.replace(/<[^>]+>/g, " ")).not.toMatch(/self[- ]test/i);
    }
  });

  it("asks for no reading from an Own_Card on the 3.3 V supply, points to the coding-AI text, and claims no self-test pass (11.3 as amended, 11.6)", () => {
    const res = sheetPack("fc51-test", fc51Plan, context);
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    const u1Step = res.pack.steps.find((s) => s.partRefs.includes("U1"));
    expect(u1Step).toBeDefined();
    const stepWires = res.pack.wires.filter((w) => w.step === u1Step!.number);
    // Power and ground first; the signal wire is the last wire of the step.
    expect(stepWires.map((w) => `${w.from} → ${w.to}`)).toEqual([
      "Board 3V3 → IR obstacle sensor VCC",
      "IR obstacle sensor GND → − rail",
      "Board D27 → IR obstacle sensor OUT",
    ]);
    // On 3.3 V the output cannot be above its supply: nothing is held back and nothing is measured.
    expect(u1Step!.before).toEqual([
      "USB unplugged while you move wires.",
      "Read the labels on your IR obstacle sensor: VCC GND OUT.",
      "Beep: IR obstacle sensor VCC ↔ board 3V3.",
      "Silent: board 3V3 ↔ − rail.",
    ]);
    expect(u1Step!.works).toEqual([
      "Plug in USB. The board's power light stays on and nothing gets warm.",
      "Load your program: press Put it on my board on IGOR's sheets page (a computer with Chrome or Edge). Or give the plan text on the last page to your coding AI.",
      // The card says "low" (the sketch gave the idle level), but an own sensor is never hand-checked.
      "If it works the wrong way round, tell your coding AI the sensor is active-high.",
    ]);
    const worksText = u1Step!.works.join(" ");
    // Amendment 3: a single-signal own part has a driver, so the board can read it. The old line was false.
    expect(worksText).not.toMatch(/cannot test this part by itself/i);
    expect(worksText).toMatch(/coding AI/i);
    expect(worksText).not.toMatch(/self-test|Meter on DC volts|Silent checks again/i);
  });

  /** An IR-sensor-like own part and the plan that wires it, for the three supply cases of Amendment 3. */
  const supplyCase = (name: string, sketchChange: Partial<PartSketch>, supplyPin: "3V3" | "VIN", editCard?: (card: IGORPartCard) => IGORPartCard) => {
    const mapped = mapSketchToCard({
      sketch: { ...fc51Sketch, name, ...sketchChange } as PartSketch,
      draftedOn: "2026-12-01",
      takenIds: new Set(baseLibrary.partCards.keys()),
    });
    const card = editCard !== undefined ? editCard(mapped) : mapped;
    const plan: IGORPlan = {
      ...fc51Plan,
      parts: [{ ref: "U1", part: card.id, name }, fc51Plan.parts[1], fc51Plan.parts[2]],
      connections: [{ from: "U1.VCC", to: `board.${supplyPin}` }, ...fc51Plan.connections.slice(1)],
    };
    const res = sheetPack(name, plan, { library: mergeLibrary(baseLibrary, [card], validator), validator });
    if (!res.ok) throw new Error(`${name}: ${res.message}`);
    const step = res.pack.steps.find((s) => s.partRefs.includes("U1"))!;
    return { pack: res.pack, step, wires: res.pack.wires.filter((w) => w.step === step.number) };
  };

  it("case 1, own part on 3.3 V: the output cannot exceed its supply, so no wire is held back and nothing is measured", () => {
    const { pack, step, wires } = supplyCase("Low volt sensor", {}, "3V3");
    expect(wires[wires.length - 1].to).toBe("low volt sensor OUT");
    expect([...step.before, ...step.works].join(" ")).not.toMatch(/Leave wire|Meter on DC volts|Silent checks again/);
    expect(step.works).toEqual([
      "Plug in USB. The board's power light stays on and nothing gets warm.",
      "Load your program: press Put it on my board on IGOR's sheets page (a computer with Chrome or Edge). Or give the plan text on the last page to your coding AI.",
      "If it works the wrong way round, tell your coding AI the sensor is active-high.",
    ]);
    expect(printedText(pack)).not.toMatch(/self[- ]test/i);
  });

  it("case 2, own part on 5 V behind the divider IGOR adds: the divider's proof lines are the protection, no reading", () => {
    // IGOR ignores an own card's claim about its output level: on VIN it always adds the divider.
    for (const level of ["follows_supply", "3v3"] as const) {
      const { pack, step } = supplyCase("Five volt sensor", { supply: { min_v: 4.5, max_v: 5.5 }, output_level: level }, "VIN");
      expect(pack.verdictLine, level).toContain("Add a 2.2 kΩ and 3.3 kΩ divider between the five volt sensor OUT and D27.");
      expect(step.before, level).toContain("Beep: 3.3 kΩ other leg ↔ board GND.");
      expect(step.before, level).toContain("Silent: five volt sensor OUT ↔ board D27. (The 2.2 kΩ resistor sits between them.)");
      expect(step.before[step.before.length - 1], level).toBe("Silent: board VIN ↔ − rail.");
      expect([...step.before, ...step.works].join(" "), level).not.toMatch(/Leave wire|Meter on DC volts|Silent checks again/);
      expect(printedText(pack), level).not.toMatch(/self[- ]test/i);
    }
  });

  it("case 3, own part on 5 V with its output straight on a board pin: the wire is held back and the reading is printed", () => {
    // The Card_Mapper cannot produce this today: IGOR's level rule puts a divider on every own output on VIN
    // (case 2). The case exists for an own card the rule does not see as a level source. Here the mapped card
    // is edited by hand so that its output pin has a role the level rule does not watch; the engine then lets
    // the wire through and still asks for the reading, which is the only thing left to protect the pin.
    const { pack, step, wires } = supplyCase(
      "Five volt sensor",
      { supply: { min_v: 4.5, max_v: 5.5 }, output_level: "3v3" },
      "VIN",
      (card) => ({ ...card, pins: card.pins.map((p) => (p.id === "OUT" ? { ...p, role: "spi-miso" } : p)) }) as IGORPartCard,
    );
    expect(wires.map((w) => `${w.number}. ${w.from} → ${w.to}`)).toEqual([
      "5. Board VIN → five volt sensor VCC",
      "6. five volt sensor GND → − rail",
      "7. Board D27 → five volt sensor OUT",
    ]);
    expect(step.before[1]).toBe("Leave wire 7 out for now: Board D27 → five volt sensor OUT.");
    expect(step.works.slice(0, 5)).toEqual([
      "Plug in USB. The board's power light stays on and nothing gets warm.",
      "Meter on DC volts: red on five volt sensor OUT, black on board GND. It must read 0 to 3.4 V.",
      "Unplug USB. If the reading was right, fit wire 7: Board D27 → five volt sensor OUT.",
      "Do the Silent checks again, then plug in USB.",
      "Load your program: press Put it on my board on IGOR's sheets page (a computer with Chrome or Edge). Or give the plan text on the last page to your coding AI.",
    ]);
    expect(printedText(pack)).not.toMatch(/self[- ]test/i);
  });

  it("says plainly that IGOR has no test for an Own_Card without a driver, and warns when a sensor's level is not known (11.3 as amended)", () => {
    // Two signal pins: the Card_Mapper gives such a part no driver.
    const twoSignalCard = mapSketchToCard({
      sketch: {
        ...fc51Sketch,
        name: "Sound sensor",
        printed: ["AO G + DO"],
        pins: [
          { label: "AO", role: "analog_out" },
          { label: "G", role: "ground" },
          { label: "+", role: "power" },
          { label: "DO", role: "digital_out" },
        ],
        notes: [],
      } as unknown as PartSketch,
      draftedOn: "2026-12-01",
      takenIds: new Set(baseLibrary.partCards.keys()),
    });
    expect(twoSignalCard.runtime.driver).toBe("none");
    const pinId = (label: string): string => twoSignalCard.pins.find((p) => p.label === label)!.id;
    const twoSignalPlan: IGORPlan = {
      ...fc51Plan,
      parts: [{ ref: "U1", part: twoSignalCard.id, name: "Sound sensor" }, fc51Plan.parts[1], fc51Plan.parts[2]],
      connections: [
        { from: `U1.${pinId("+")}`, to: "board.3V3" },
        { from: `U1.${pinId("G")}`, to: "board.GND" },
        { from: `U1.${pinId("DO")}`, to: "board.D27" },
        { from: `U1.${pinId("AO")}`, to: "board.D34" },
        ...fc51Plan.connections.slice(3),
      ],
    };
    const ctx = { library: mergeLibrary(baseLibrary, [twoSignalCard], validator), validator };
    const res = sheetPack("sound-test", twoSignalPlan, ctx);
    expect(res.ok, res.ok ? "" : res.message).toBe(true);
    if (!res.ok) return;
    const step = res.pack.steps.find((s) => s.partRefs.includes("U1"))!;
    expect(step.works).toContain("IGOR has no ready-made test for this part. Your own program tests it.");
    expect(step.works.join(" ")).not.toMatch(/IGOR's board|self-test/i);
    // On 3.3 V neither output is measured; both signal wires still come after power and ground.
    expect([...step.before, ...step.works].join(" ")).not.toMatch(/Meter on DC volts|Leave wire/);
    const stepWires = res.pack.wires.filter((w) => w.step === step.number);
    expect(stepWires.slice(-2).map((w) => w.net).sort()).toEqual(["board:D27", "board:D34"]);

    // A single digital output with no idle level in the sketch: the card says "high" by default.
    const unknownCard = mapSketchToCard({
      sketch: {
        ...fc51Sketch,
        name: "Mystery sensor",
        pins: fc51Sketch.pins.map((p) => ({ label: p.label, role: p.role })),
        notes: [],
      } as unknown as PartSketch,
      draftedOn: "2026-12-01",
      takenIds: new Set(baseLibrary.partCards.keys()),
    });
    const unknownRes = sheetPack(
      "mystery-test",
      { ...fc51Plan, parts: [{ ref: "U1", part: unknownCard.id, name: "Mystery sensor" }, fc51Plan.parts[1], fc51Plan.parts[2]] },
      { library: mergeLibrary(baseLibrary, [unknownCard], validator), validator },
    );
    expect(unknownRes.ok).toBe(true);
    if (!unknownRes.ok) return;
    const lastWorks = unknownRes.pack.steps[unknownRes.pack.steps.length - 1].works;
    expect(lastWorks).toContain("If it works the wrong way round, tell your coding AI the sensor is active-low.");
  });

  it("builds the water level checker with an own analog sensor and a low-trigger buzzer module, every line true", () => {
    const waterCard = mapSketchToCard({
      sketch: {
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
        notes: ["S gives a higher voltage the more of the striped area is under water."],
      } as unknown as PartSketch,
      draftedOn: "2026-12-01",
      takenIds: new Set(baseLibrary.partCards.keys()),
    });
    expect(waterCard.runtime.driver).toBe("adc");
    const pinId = (label: string): string => waterCard.pins.find((p) => p.label === label)!.id;
    const waterPlan = {
      igor_plan: "1.0",
      title: "Water level checker",
      board: "esp32-devkit-v1-30pin",
      power: { source: "usb" },
      wifi: false,
      parts: [
        { ref: "U1", part: waterCard.id, name: "Water level sensor" },
        { ref: "BZ1", part: "active-buzzer", variant: "module-low-trigger", name: "Buzzer" },
        { ref: "LED1", part: "led-5mm", variant: "red", name: "Water LED" },
        { ref: "R1", part: "resistor", value: "220R", name: "LED resistor" },
      ],
      connections: [
        { from: `U1.${pinId("+")}`, to: "board.3V3" },
        { from: `U1.${pinId("-")}`, to: "board.GND" },
        { from: `U1.${pinId("S")}`, to: "board.D34" },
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
            then: [
              { target: "LED1", action: "on" },
              { target: "BZ1", action: "off" },
            ],
            otherwise: [
              { target: "LED1", action: "off" },
              { target: "BZ1", action: "on" },
            ],
          },
        ],
      },
    } as unknown as IGORPlan;
    const res = sheetPack("water", waterPlan, { library: mergeLibrary(baseLibrary, [waterCard], validator), validator });
    expect(res.ok, res.ok ? "" : res.message).toBe(true);
    if (!res.ok) return;
    const { pack } = res;
    expect(pack.steps.map((s) => s.title)).toEqual(["Buzzer", "LED + resistor", "Water level sensor"]);

    // Every step: no test that cannot be run, and the supply check last before power.
    for (const step of pack.steps) {
      expect(step.works[0]).toBe("Plug in USB. The board's power light stays on and nothing gets warm.");
      expect(step.before[step.before.length - 1]).toBe("Silent: + rail ↔ − rail.");
      expect([...step.before, ...step.works].join(" ")).not.toMatch(/self-test|cannot test|IGOR's board/i);
    }
    expect(pack.steps[0].works).toEqual([
      "Plug in USB. The board's power light stays on and nothing gets warm.",
      "Unplug USB before the next step.",
    ]);
    // Step 3: power and ground first, the signal wire last.
    const sensorWires = pack.wires.filter((w) => w.step === 3).map((w) => `${w.number}. ${w.from} → ${w.to}`);
    expect(sensorWires).toEqual([
      '9. water level sensor pin "+" → + rail',
      '10. water level sensor pin "−" → − rail',
      "11. Board D34 → water level sensor S",
    ]);
    expect(pack.steps[2].before).toEqual([
      "USB unplugged while you move wires.",
      "Read the labels on your water level sensor: pins marked S, + and −.",
      'Beep: water level sensor pin "−" ↔ board GND.',
      "Silent: board D34 ↔ board 3V3.",
      "Silent: + rail ↔ − rail.",
    ]);
    // The sensor is on the 3.3 V rail, so nobody is asked to measure anything (Amendment 3).
    // IGOR can write the sketch for this plan (an own analog part read in millivolts), so the download comes first.
    expect(pack.sketch.ok).toBe(true);
    expect(pack.steps[2].works).toEqual([
      "Plug in USB. The board's power light stays on and nothing gets warm.",
      "Load your program: press Put it on my board on IGOR's sheets page (a computer with Chrome or Edge). Or press Download the sketch on IGOR's sheets page and upload it with Arduino IDE. Or give the plan text on the last page to your coding AI.",
      "LED on and buzzer off when the water level sensor level is above 1000 mV. Otherwise LED off and buzzer on.",
      "If it works the wrong way round, tell your coding AI to swap above and below.",
    ]);
    // No sheet says "self-test", in any box or in the text for the coding AI.
    expect(printedText(pack)).not.toMatch(/self[- ]test/i);

    // The text for the coding AI: without the active level the checker would buzz while there is water.
    const ai = pack.aiText.split("\n");
    expect(ai.find((l) => l.startsWith("BZ1 "))).toBe(
      "BZ1 buzzer (3-pin module, low-level trigger): 3.3V · I/O=GPIO25, active LOW: write LOW to beep, HIGH for silent; write HIGH first in setup()",
    );
    expect(ai.find((l) => l.startsWith("U1 "))).toContain("S=GPIO34 analog");
    expect(ai).toContain("  U1 note from its part sketch: S gives a higher voltage the more of the striped area is under water.");
    expect(ai).toContain("Behaviour: Buzz when there is no water. Turn the LED on when water is detected.");
    expect(ai).toContain("  LED1 on, BZ1 off when U1.level_mv > 1000, else LED1 off, BZ1 on.");
    expect(ai).toContain("  U1.level_mv (mV): Voltage on S, in millivolts.");
  });

  it("names the Own_Card in the coding-AI text as the person's own with pin labels, not hand-checked, with no ready-made test (11.4 as amended)", () => {
    const res = sheetPack("fc51-test", fc51Plan, context);
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    const ai = res.pack.aiText;
    expect(ai).toMatch(/your own part/i);
    expect(ai).toContain("VCC");
    expect(ai).toContain("GND");
    expect(ai).toContain("OUT");
    expect(ai).toMatch(/not hand-checked/i);
    // Amendment 3: the phrase "no firmware self-test" is replaced, so no sheet carries the word "self-test".
    expect(ai).toContain("IGOR has no ready-made test for it");
    expect(printedText(res.pack)).not.toMatch(/self[- ]test/i);
    expect(ai.split("\n").length).toBeLessThanOrEqual(12);
  });

  it("tells the coding AI the output level of an own digital part when the sketch gives it, and says so when it does not", () => {
    const res = sheetPack("fc51-test", fc51Plan, context);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    // The FC-51 sketch says OUT idles high, so the card's active level is low.
    expect(res.pack.aiText).toContain("OUT=GPIO27, OUT is LOW when active (idle HIGH)");
    expect(res.pack.aiText).toContain("U1 note from its part sketch: OUT goes low when something is in front of the sensor.");

    // The same part with no idle level in its sketch: the card then says "high" by default, which is not a known fact.
    const unknownCard = mapSketchToCard({
      sketch: {
        ...fc51Sketch,
        name: "Mystery sensor",
        pins: fc51Sketch.pins.map((p) => ({ label: p.label, role: p.role })),
        notes: [],
      } as unknown as PartSketch,
      draftedOn: "2026-12-01",
      takenIds: new Set(baseLibrary.partCards.keys()),
    });
    const unknownCtx = { library: mergeLibrary(baseLibrary, [unknownCard], validator), validator };
    const unknownPlan: IGORPlan = {
      ...fc51Plan,
      parts: [{ ref: "U1", part: unknownCard.id, name: "Mystery sensor" }, fc51Plan.parts[1], fc51Plan.parts[2]],
    };
    const unknownRes = sheetPack("mystery-test", unknownPlan, unknownCtx);
    expect(unknownRes.ok, unknownRes.ok ? "" : unknownRes.message).toBe(true);
    if (!unknownRes.ok) return;
    expect(unknownRes.pack.aiText).toContain("active level not known: test it");
    expect(unknownRes.pack.aiText).not.toMatch(/LOW when active|HIGH when active \(idle/);
  });

  it("keeps the labels-confirm line in BEFORE YOU POWER for the Own_Card (11.5)", () => {
    const res = sheetPack("fc51-test", fc51Plan, context);
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    const u1Step = res.pack.steps.find((s) => s.partRefs.includes("U1"));
    expect(u1Step).toBeDefined();
    expect(u1Step!.before.some((line) => /Read the labels on your .*VCC GND OUT/i.test(line))).toBe(true);
  });
});
