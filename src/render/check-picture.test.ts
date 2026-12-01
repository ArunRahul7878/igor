import { describe, expect, it } from "vitest";
import { loadRealLibrary } from "../../tests/property/helpers/real-library";
import type { IGORPlan } from "../parts";
import { EXAMPLES } from "../../app/check/examples";
import { checkPicture } from "./check-picture";
import { planVerdict } from "./plan-verdict";

const real = loadRealLibrary();
const context = { library: real.library, validator: real.validator };
const BANNED = /\b(faults?|nets?|gates?)\b/i;

describe("checkPicture on every example", () => {
  for (const ex of EXAMPLES) {
    it(`${ex.id}: one plain headline, marks tied to real parts`, () => {
      const plan = ex.plan as IGORPlan;
      const v = planVerdict(plan, context);
      const pic = checkPicture(plan, v, context);
      // A plan that was safe but got a warning-level fix reads as "fixed" (amber), never as untouched.
      expect(pic.tone).toBe(v.tone === "safe" && /more reliable/.test(pic.headline) ? "fixed" : v.tone);
      expect(pic.headline).not.toMatch(BANNED);
      expect(pic.headline.length).toBeLessThan(200);
      if (v.tone === "safe" && !/more reliable/.test(pic.headline)) expect(pic.headline).toMatch(/^(This plan is safe as written\.|IGOR found nothing it can fix, but one thing is still open\.)$/);
      if (pic.marks.length > 0) expect(pic.headline).not.toMatch(/nothing it can fix/);
      if (v.tone === "fixed") expect(pic.headline).toMatch(/^(The AI's plan had .*IGOR fixed (it|all \d+)\.|This plan was safe\. IGOR made it more reliable.*\.)( One thing is still open\.)?$/);
      if (v.tone === "decide" || v.tone === "refused") expect(pic.build.state).toBe("none");
      const refs = new Set(v.plan.parts.map((p) => p.ref));
      for (const m of pic.marks) {
        expect(m.refs.length).toBeGreaterThan(0);
        for (const r of m.refs) expect(refs.has(r)).toBe(true);
        expect(m.what.length).toBeGreaterThan(0);
        expect(`${m.chip} ${m.what} ${m.why ?? ""}`).not.toMatch(BANNED);
      }
      if (v.tone === "fixed" && pic.build.state === "ready") expect(pic.marks.length).toBeGreaterThan(0);
    });
  }
});

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { readPastedPlan } from "./plan-verdict";

describe("a plan with several mistakes leads with the worst", () => {
  const text = readFileSync(join(__dirname, "..", "..", "tests", "fixtures", "paste-parking-sensor.txt"), "utf8");
  it("names a mistake that can damage the board, not the least important one", () => {
    const read = readPastedPlan(text, context.validator);
    expect(read.ok).toBe(true);
    if (!read.ok) return;
    const v = planVerdict(read.plan, context);
    const pic = checkPicture(read.plan, v, context);
    expect(pic.headline).toMatch(/mistakes\. The worst: /);
    expect(pic.headline).not.toMatch(/capacitor/);
    expect(pic.headline).toMatch(/5 V signal goes to a 3\.3 V pin|LED has no resistor/);
  });
});

describe("warning-level fixes are improvements, not mistakes", () => {
  it("a servo plan that was safe: IGOR added a capacitor and says so, never 'nothing it can fix'", () => {
    const plan = EXAMPLES.find((e) => e.id === "servo-pot")!.plan as IGORPlan;
    const v = planVerdict(plan, context);
    const pic = checkPicture(plan, v, context);
    expect(pic.headline).toMatch(/^This plan was safe\. IGOR made it more reliable: added a capacitor\./);
    expect(pic.headline).not.toMatch(/nothing it can fix|mistake/);
  });
});

describe("open explanations are said once each, with the parts they apply to", () => {
  const unknown = (ref: string, name: string) => ({ ref, part: "unknown", name, unknown: { description: `${name} board` } });
  const twoUnknown = {
    igor_plan: "1.0",
    title: "Two parts IGOR does not know",
    board: "esp32-devkit-v1-30pin",
    power: { source: "usb" },
    wifi: false,
    parts: [unknown("U1", "IR obstacle sensor"), unknown("U2", "Rain sensor")],
    connections: [
      { from: "U1.VCC", to: "board.3V3" },
      { from: "U1.GND", to: "board.GND" },
      { from: "U2.VCC", to: "board.3V3" },
      { from: "U2.GND", to: "board.GND" },
    ],
  } as unknown as IGORPlan;
  const SENTENCE = "IGOR does not know this part yet. A part IGOR has no data for cannot be checked, so a wrong wire could go unnoticed.";

  it("two unknown parts: one explanation, followed by both parts", () => {
    const verdict = planVerdict(twoUnknown, context);
    expect(verdict.check.problems.filter((p) => p.code === "PART_NEEDS_IDENTIFY").length).toBe(2);
    const picture = checkPicture(twoUnknown, verdict, context);
    expect(picture.open).toEqual([SENTENCE]);
    expect(picture.openItems).toEqual([
      { text: SENTENCE, parts: ["IR obstacle sensor (U1)", "Rain sensor (U2)"], count: 2 },
    ]);
    expect(picture.openMore).toBe(0);
  });

  it("three unknown parts and nothing else: still one explanation and no 'and more'", () => {
    const three = {
      ...twoUnknown,
      parts: [...twoUnknown.parts, unknown("U3", "Gas sensor")],
      connections: [...twoUnknown.connections, { from: "U3.VCC", to: "board.3V3" }, { from: "U3.GND", to: "board.GND" }],
    } as unknown as IGORPlan;
    const picture = checkPicture(three, planVerdict(three, context), context);
    expect(picture.open).toEqual([SENTENCE]);
    expect(picture.openItems[0].parts).toEqual(["IR obstacle sensor (U1)", "Rain sensor (U2)", "Gas sensor (U3)"]);
    expect(picture.openItems[0].count).toBe(3);
    expect(picture.openMore).toBe(0);
  });

  it("no example or plan here ever repeats an explanation in its open list", () => {
    for (const ex of EXAMPLES) {
      const plan = ex.plan as IGORPlan;
      const picture = checkPicture(plan, planVerdict(plan, context), context);
      expect(new Set(picture.open).size, ex.id).toBe(picture.open.length);
      expect(picture.openItems.map((i) => i.text), ex.id).toEqual(picture.open);
    }
  });
});
