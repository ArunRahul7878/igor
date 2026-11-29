/**
 * Spec planner task 6.5: the sentence templates of Requirement 16 on
 * plant-alarm, and the "never measure current across a supply" and "never skip
 * a check" invariants over every sentence of the plant-alarm guide.
 * Validates: Requirements 16.1, 16.2, 16.3, 16.4, 16.5.
 */
import { describe, expect, it } from "vitest";
import { buildablePlan, examplePlan, realContext } from "../../tests/property/helpers/example-plans";
import type { IGORBuildGuide } from "../parts";
import { planBuild } from "./entry";
import { holeWords, shortName } from "./words";

const context = realContext();

function guideOf(stem: string): IGORBuildGuide {
  const r = planBuild(buildablePlan(examplePlan(stem), context), context);
  if (!r.ok) throw new Error(`${stem}: ${r.codes.join(", ")}`);
  return r.guide;
}

/** Every sentence of a guide that reaches the person. */
function sentences(g: IGORBuildGuide): string[] {
  return [
    ...g.stages.map((s) => s.title),
    ...g.stages.flatMap((s) => s.steps.flatMap((x) => ("text" in x ? [x.text] : []))),
    ...g.gates.flatMap((x) => [x.text ?? "", ...x.fault_signature.flatMap((f) => [f.sentence, f.fix])]),
  ];
}

describe("words", () => {
  const guide = guideOf("plant-alarm");

  it("names holes in the breadboard's printed terms and cuts card names to their head", () => {
    expect(holeWords({ breadboard: "A", column: 12, half: "t", row: "c" })).toBe("column 12, row c");
    expect(holeWords({ breadboard: "B", rail: "L+", index: 12 })).toBe("the + rail (red line) at column 12");
    expect(shortName("Resistor, through-hole, 1/4 W")).toBe("resistor");
    expect(shortName("Push button (tactile switch, 6 mm)")).toBe("push button");
    expect(shortName("LED, 5 mm (or 3 mm) through-hole")).toBe("LED");
  });

  it("titles module stages STEP n/N with the part names (16.1)", () => {
    const modules = guide.stages.filter((s) => s.kind === "module");
    modules.forEach((s, i) => expect(s.title).toMatch(new RegExp(`^STEP ${i + 1}/${modules.length} — `)));
    expect(modules.map((s) => s.title)).toContain("STEP 2/4 — LED + resistor");
  });

  it("says each wire's colour and both holes in one sentence (16.2)", () => {
    const steps = guide.stages.flatMap((s) => s.steps);
    for (const w of guide.wires) {
      const step = steps.find((x) => x.kind === "place-wire" && x.wire_id === w.id);
      if (step === undefined || !("text" in step)) throw new Error(`no step for ${w.id}`);
      expect(step.text).toContain(`${w.length_class} ${w.colour} wire`);
      expect(step.text).toContain(holeWords(w.from));
      expect(step.text).toContain(holeWords(w.to));
      expect(step.text.split(/\.\s/)).toHaveLength(1);
    }
    const led = steps.find((x) => x.kind === "place-part" && x.ref === "LED1");
    expect(led !== undefined && "text" in led ? led.text : "").toBe(
      "Push the LED into the left breadboard, its long leg (+) in column 16, row f and its short leg (-) in column 17, row f.",
    );
  });

  it("says the meter setting, both probes and the reading for each meter check (16.3)", () => {
    const g = guide.gates.find((x) => x.id === "gnd-cont:LED1.K:GND");
    expect(g?.text).toMatch(/^Set the meter to beep and touch the red probe to the LED's short leg \(-\) and the black probe to the board's GND pin: it should beep; /);
    const r = guide.gates.find((x) => x.id === "resistor:R1");
    expect(r?.text).toContain("it should read 209 Ω to 231 Ω");
    for (const x of guide.gates) expect(x.text, x.id).toBeDefined();
  });

  it("never asks to measure current across a supply, never says to skip a check, and says a skipped protecting check blocks the end (16.4, 16.5)", () => {
    for (const s of sentences(guide)) {
      expect(s, s).not.toMatch(/\b(amps?|current|mA)\b.*\b(supply|3V3|VIN|5V|rail)\b/i);
      expect(s, s).not.toMatch(/\bskip (this|the|it)\b|\byou can skip\b/i);
    }
    for (const g of guide.gates.filter((x) => x.protects_against !== null && x.protects_against.length > 0 && x.kind !== "label-confirm")) {
      expect(g.text, g.id).toContain("a skipped check blocks “It's alive!”");
    }
  });

  it("shows no ref, wire id or hole id in step texts and fault sentences", () => {
    const refs = ["BZ1", "LED1", "R1", "SW1", "U1"];
    for (const s of sentences(guide)) {
      for (const ref of refs) expect(s, s).not.toMatch(new RegExp(`\\b${ref}\\b`));
      expect(s, s).not.toMatch(/\bW\d{2}\b|\b[AB]\.[a-j]\d+\b|\b[AB]\.[LR][+-]\d+\b/);
    }
  });
});
