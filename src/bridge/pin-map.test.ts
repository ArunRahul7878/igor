import { describe, expect, it } from "vitest";
import { planAndGuide, library, profile } from "../../tests/helpers/bridge-guides";
import type { PlanAndGuide } from "../../tests/helpers/bridge-guides";
import { pinMapOf } from "./pin-map";

function get(name: string): PlanAndGuide {
  const g = planAndGuide(name);
  if (g === null) throw new Error(`${name} has no guide`);
  return structuredClone(g);
}

describe("pinMapOf", () => {
  it("follows a series LED resistor to the board pin (plant-alarm LED1 through R1)", () => {
    const { plan, guide } = get("plant-alarm");
    const r = pinMapOf(guide, plan, library, profile);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.entries).toEqual([
      { ref: "U1", pin_id: "AOUT", role: "analog-out", label: "D34", gpio: 34, header: "left" },
      { ref: "BZ1", pin_id: "IO", role: "digital-in", label: "D25", gpio: 25, header: "left" },
      { ref: "LED1", pin_id: "A", role: "anode", label: "D26", gpio: 26, header: "left" },
      { ref: "SW1", pin_id: "A", role: "terminal", label: "D27", gpio: 27, header: "left" },
    ]);
    expect(r.entries.some((e) => e.ref === "R1")).toBe(false);
  });
  it("follows the HC-SR04 echo line through its divider (ultrasonic-no-divider after fixes)", () => {
    const { plan, guide } = get("ultrasonic-no-divider");
    const r = pinMapOf(guide, plan, library, profile);
    expect(r.ok && r.entries.find((e) => e.ref === "U1" && e.pin_id === "Echo")).toMatchObject({ label: "D19", gpio: 19 });
    expect(plan.parts.filter((p) => p.part === "resistor").length).toBeGreaterThanOrEqual(2);
  });
  it("a missing wire gives PIN_MAP_MISSING naming the ref and pin", () => {
    const { plan, guide } = get("plant-alarm");
    guide.wires = guide.wires.filter((w) => w.net !== "board:D26");
    const r = pinMapOf(guide, plan, library, profile);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.problems).toEqual([expect.objectContaining({ code: "PIN_MAP_MISSING", ref: "LED1", pin: "A" })]);
  });
  it("two board pins on one net gives PIN_MAP_AMBIGUOUS", () => {
    const { plan, guide } = get("plant-alarm");
    const d26 = guide.wires.find((w) => w.net === "board:D26")!;
    const d27 = guide.wires.find((w) => w.net === "board:D27")!;
    guide.wires.push({ ...d26, id: "WX", from: d26.to, to: d27.from, net: "board:D26" });
    const r = pinMapOf(guide, plan, library, profile);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.problems.map((p) => p.code)).toContain("PIN_MAP_AMBIGUOUS");
    expect(r.problems.every((p) => p.code === "PIN_MAP_AMBIGUOUS")).toBe(true);
  });
  it("is deep-equal on repeat calls", () => {
    const { plan, guide } = get("weather-station");
    expect(pinMapOf(guide, plan, library, profile)).toEqual(pinMapOf(structuredClone(guide), structuredClone(plan), library, profile));
  });
});
