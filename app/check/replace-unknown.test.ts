import { describe, expect, it } from "vitest";
import { loadRealLibrary } from "../../tests/property/helpers/real-library";
import type { IGORPartCard, IGORPlan } from "../../src/parts";
import { mapSketchToCard, mergeLibrary } from "../../src/ownparts";
import { checkPlan } from "../../src/rules";
import { sheetPack } from "../../src/sheets/model";
import {
  replaceUnknownEntry,
  replaceUnknownWithRemap,
  unknownEntryInputFor,
} from "./replace-unknown";

const samplePlan = {
  igor_plan: "1.0",
  title: "Two unknowns",
  board: "esp32-devkit-v1-30pin",
  power: { source: "usb" },
  parts: [
    {
      ref: "U1",
      part: "unknown",
      name: "IR sensor",
      value: "3v3",
      params: { mode: "digital" },
      unknown: {
        description: "Small blue IR sensor",
        markings: ["FC-51"],
        pins: ["VCC", "GND", "OUT"],
      },
    },
    {
      ref: "U2",
      part: "unknown",
      name: "Other sensor",
      unknown: {
        description: "Another unknown board",
      },
    },
    {
      ref: "LED1",
      part: "led-5mm",
      variant: "red",
    },
  ],
  connections: [
    { from: "U1.VCC", to: "board.3V3" },
    { from: "U1.GND", to: "board.GND" },
    { from: "U1.OUT", to: "board.D27" },
  ],
} as unknown as IGORPlan;

describe("replaceUnknownEntry", () => {
  it("replaces exactly one parts[] entry, removes unknown, keeps metadata, and leaves every other part and connection unchanged by reference", () => {
    const replaced = replaceUnknownEntry(samplePlan, "U1", "ir-obstacle-sensor");

    expect(replaced.parts[0]).toEqual({
      ref: "U1",
      part: "ir-obstacle-sensor",
      name: "IR sensor",
      value: "3v3",
      params: { mode: "digital" },
    });
    expect("unknown" in replaced.parts[0]).toBe(false);

    // Every other parts[] entry and the connections array are reference-equal.
    expect(replaced.parts[1]).toBe(samplePlan.parts[1]);
    expect(replaced.parts[2]).toBe(samplePlan.parts[2]);
    expect(replaced.connections).toBe(samplePlan.connections);
  });

  it("extracts UnknownEntryInput cleanly for unknown parts", () => {
    expect(unknownEntryInputFor(samplePlan, "U1")).toEqual({
      description: "Small blue IR sensor",
      markings: ["FC-51"],
      pins: ["VCC", "GND", "OUT"],
    });
    expect(unknownEntryInputFor(samplePlan, "LED1")).toBeUndefined();
  });

  it("remaps unknown U1 (VCC, GND, SIG) onto saved Water level sensor (+, -, S), carries behaviour over, and reaches sheets with no missing-pin findings (FIX-ROUND-3 item 1)", () => {
    const { library: baseLibrary, validator } = loadRealLibrary();
    const waterCard = mapSketchToCard({
      sketch: {
        igor_part: "1.0",
        name: "My water level sensor",
        printed: ["+ - S"],
        body_colour: "#c0392b",
        size_mm: { w: 20, h: 60 },
        pins: [
          { label: "+", role: "power" },
          { label: "-", role: "ground" },
          { label: "S", role: "analog_out" },
        ],
        supply: { min_v: 3.3, max_v: 5 },
        output_level: "follows_supply",
        current_ma: 20,
        i2c_address: null,
        notes: [],
      },
      draftedOn: "2026-12-01",
      takenIds: new Set(baseLibrary.partCards.keys()),
    });
    const library = mergeLibrary(baseLibrary, [waterCard], validator);
    const context = { library, validator };

    const aiPlan: IGORPlan = {
      igor_plan: "1.0",
      title: "Water level alert",
      board: "esp32-devkit-v1-30pin",
      power: { source: "usb" },
      wifi: false,
      parts: [
        {
          ref: "U1",
          part: "unknown",
          name: "Water level sensor",
          unknown: {
            description: "3-pin red water level sensor",
            pins: ["VCC", "GND", "SIG"],
          },
        },
        { ref: "LED1", part: "led-5mm", variant: "red", name: "Alert LED" },
        { ref: "R1", part: "resistor", value: "220R", name: "LED resistor" },
      ],
      connections: [
        { from: "U1.VCC", to: "board.3V3" },
        { from: "U1.GND", to: "board.GND" },
        { from: "U1.SIG", to: "board.D34" },
        { from: "board.D26", to: "R1.1" },
        { from: "R1.2", to: "LED1.A" },
        { from: "LED1.K", to: "board.GND" },
      ],
      behavior: {
        summary: "Light the LED when water is low.",
        sample_ms: 500,
        rules: [
          {
            when: { reading: "U1.water_level", op: "lt", value: 500 },
            then: [{ target: "LED1", action: "on" }],
            otherwise: [{ target: "LED1", action: "off" }],
          },
        ],
      },
    };

    const res = replaceUnknownWithRemap(aiPlan, "U1", waterCard.id, { library });
    expect(res.unmapped).toEqual([]);
    expect(res.pinMap).toEqual({ VCC: "+", GND: "-", SIG: "S" });
    expect(res.plan.connections.slice(0, 3)).toEqual([
      { from: "U1.+", to: "board.3V3" },
      { from: "U1.-", to: "board.GND" },
      { from: "U1.S", to: "board.D34" },
    ]);
    expect(res.plan.behavior?.rules?.[0]?.when).toEqual({
      reading: "U1.level_mv",
      op: "lt",
      value: 500,
    });

    const checked = checkPlan(res.plan, context);
    expect(checked.problems.filter((p) => p.code === "ENDPOINT_UNKNOWN")).toEqual([]);
    expect(checked.problems.filter((p) => p.severity === "blocker")).toEqual([]);
    expect(checked.buildable).toBe(true);

    const sheets = sheetPack("plan", res.plan, context);
    expect(sheets.ok).toBe(true);
  });

  it("matches multi-signal own cards by aliases and signal kind, and asks one plain question when ambiguous", () => {
    const { library: baseLibrary, validator } = loadRealLibrary();
    const dualCard = mapSketchToCard({
      sketch: {
        igor_part: "1.0",
        name: "Dual soil module",
        printed: ["VCC GND DO AO"],
        body_colour: "#1f4fa3",
        size_mm: { w: 20, h: 35 },
        pins: [
          { label: "VCC", role: "power" },
          { label: "GND", role: "ground" },
          { label: "DO", role: "digital_out" },
          { label: "AO", role: "analog_out" },
        ],
        supply: { min_v: 3.3, max_v: 5 },
        output_level: "follows_supply",
        current_ma: 15,
        i2c_address: null,
        notes: [],
      },
      draftedOn: "2026-12-01",
      takenIds: new Set(baseLibrary.partCards.keys()),
    });
    const library = mergeLibrary(baseLibrary, [dualCard], validator);

    // Distinct alias/kind names resolve automatically.
    const clearPlan: IGORPlan = {
      igor_plan: "1.0",
      title: "Dual outputs",
      board: "esp32-devkit-v1-30pin",
      power: { source: "usb" },
      parts: [
        { ref: "U1", part: "unknown", unknown: { description: "Dual sensor" } },
      ],
      connections: [
        { from: "U1.PWR", to: "board.3V3" },
        { from: "U1.GROUND", to: "board.GND" },
        { from: "U1.DOUT", to: "board.D27" },
        { from: "U1.ANALOG", to: "board.D34" },
      ],
    };
    const clearRes = replaceUnknownWithRemap(clearPlan, "U1", dualCard.id, { library });
    expect(clearRes.unmapped).toEqual([]);
    expect(clearRes.pinMap).toEqual({
      PWR: "VCC",
      GROUND: "GND",
      DOUT: "DO",
      ANALOG: "AO",
    });

    // Ambiguous signal name asks one plain question naming the pin and choices.
    const ambiguousPlan: IGORPlan = {
      ...clearPlan,
      connections: [
        { from: "U1.VCC", to: "board.3V3" },
        { from: "U1.GND", to: "board.GND" },
        { from: "U1.SIG", to: "board.D34" },
      ],
    };
    const ambRes = replaceUnknownWithRemap(ambiguousPlan, "U1", dualCard.id, { library });
    expect(ambRes.unmapped).toHaveLength(1);
    expect(ambRes.unmapped[0].oldPin).toBe("SIG");
    expect(ambRes.unmapped[0].choices.map((c) => c.label)).toEqual(["VCC", "GND", "DO", "AO"]);

    // Answering the question maps SIG cleanly with zero unmapped pins left.
    const answered = replaceUnknownWithRemap(ambiguousPlan, "U1", dualCard.id, {
      library,
      manualPinMap: { SIG: "AO" },
    });
    expect(answered.unmapped).toEqual([]);
    expect(answered.pinMap.SIG).toBe("AO");
  });

  it("carries a single-action rule over to the own card's sole action", () => {
    const singleActionCard: IGORPartCard = {
      ...loadRealLibrary().library.partCards.get("led-5mm")!.card,
      id: "pulse-beeper",
      identity: {
        name: "Pulse beeper",
        category: "actuator",
        summary: "Test single-action card",
        aliases: [],
        markings: [],
      },
      pins: [
        { id: "VCC", label: "VCC", role: "power", direction: "power", connects_to: "board", required: true },
        { id: "GND", label: "GND", role: "ground", direction: "power", connects_to: "board", required: true },
        { id: "IN", label: "IN", role: "digital-in", direction: "in", connects_to: "board", required: true },
      ],
      variants: undefined,
      runtime: {
        driver: "digital-out",
        readings: [],
        actions: [{ id: "pulse", description: "Send one pulse." }],
      },
    };
    const plan: IGORPlan = {
      igor_plan: "1.0",
      title: "Pulse on button",
      board: "esp32-devkit-v1-30pin",
      power: { source: "usb" },
      parts: [
        { ref: "SW1", part: "push-button" },
        { ref: "U1", part: "unknown", unknown: { description: "Pulse actuator" } },
      ],
      connections: [
        { from: "U1.V+", to: "board.3V3" },
        { from: "U1.V-", to: "board.GND" },
        { from: "U1.CTRL", to: "board.D26" },
        { from: "SW1.A", to: "board.D27" },
        { from: "SW1.B", to: "board.GND" },
      ],
      behavior: {
        summary: "Pulse when pressed.",
        rules: [
          {
            when: { reading: "SW1.pressed", op: "eq", value: 1 },
            then: [{ target: "U1", action: "activate" }],
          },
        ],
      },
    };
    const res = replaceUnknownWithRemap(plan, "U1", singleActionCard.id, { card: singleActionCard });
    expect(res.unmapped).toEqual([]);
    expect(res.plan.behavior?.rules?.[0]?.then[0].action).toBe("pulse");
  });
});
