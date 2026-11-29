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
