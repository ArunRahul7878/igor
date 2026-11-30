import { describe, expect, it } from "vitest";
import type { IGORPlan } from "../../src/parts";
import { replaceUnknownEntry, unknownEntryInputFor } from "./replace-unknown";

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
});
