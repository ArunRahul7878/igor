import { describe, expect, it } from "vitest";
import type { IGORPartCard, Library } from "../parts";
import { readPinConstants } from "../connect";
import { buildableExamples, library, planAndGuide, profile } from "../../tests/helpers/bridge-guides";
import { pinMapOf } from "./pin-map";
import { runConfigFor } from "./run-config";
import { sketchFor } from "./sketch";

const get = (n: string) => structuredClone(planAndGuide(n)!);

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
    expect(Object.keys(r.files).sort()).toEqual(["blink-with-a-button.ino", "igor_pins.h"]);
    const parsed = readPinConstants(r.files["igor_pins.h"]);
    const map = pinMapOf(guide, plan, library, profile);
    expect(parsed.ok && map.ok).toBe(true);
    if (!parsed.ok || !map.ok) return;
    expect(parsed.pins).toEqual(map.entries.map((e) => ({ ref: e.ref, pin: e.pin_id, gpio: e.gpio, label: e.label })));
    const run = runConfigFor(plan, guide, library, profile);
    expect(run.ok && run.expected.pins.map((p) => p.gpio).sort()).toEqual(parsed.pins.map((p) => p.gpio).sort());
    const ino = r.files["blink-with-a-button.ino"]!;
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
  it("plant-alarm: the buzzer card's code names a pin the module variant does not have, so no sketch (card gap)", () => {
    const { plan, guide } = get("plant-alarm");
    const r = sketchFor(plan, guide, library, profile);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.problems).toEqual([expect.objectContaining({ code: "SKETCH_PIN_UNKNOWN", card: "active-buzzer", pin: "POS", ref: "BZ1" })]);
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
      "plant-alarm": "SKETCH_PIN_UNKNOWN",
      "ultrasonic-distance": "SKETCH_RULE_UNSUPPORTED",
      "ultrasonic-no-divider": "SKETCH_RULE_UNSUPPORTED",
      "weather-station": "SKETCH_RULE_UNSUPPORTED",
    });
  });
});
