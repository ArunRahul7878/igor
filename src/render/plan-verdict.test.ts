import { describe, expect, it } from "vitest";
import { loadRealLibrary } from "../../tests/property/helpers/real-library";
import { acceptFixes, checkPlan } from "../rules";
import type { IGORPlan } from "../parts";
import { EXAMPLES } from "../../app/check/examples";
import { extractPlanJson, planVerdict, readPastedPlan } from "./plan-verdict";

const real = loadRealLibrary();
const context = { library: real.library, validator: real.validator };
const blockers = (r: { problems: { severity: string }[] }) => r.problems.filter((p) => p.severity === "blocker").length;

describe("planVerdict on every example plan", () => {
  for (const ex of EXAMPLES) {
    it(`${ex.id}: the line matches the real check and fixes`, () => {
      const plan = ex.plan as IGORPlan;
      const check = checkPlan(plan, context);
      const offered = check.problems.some((p) => p.fix !== null);
      const after = offered ? acceptFixes(plan, context).result : check;
      const found = blockers(check);
      const open = blockers(after);
      const v = planVerdict(plan, context);

      expect(v.found).toBe(found);
      expect(v.open).toBe(open);
      expect(v.fixed).toBe(found - open);
      expect(v.accepted === null).toBe(!offered);
      expect(v.headline.split("\n")).toHaveLength(1);

      if (check.problems.some((p) => p.code.startsWith("REFUSED_"))) expect(v.tone).toBe("refused");
      else if (open > 0) {
        expect(v.tone).toBe("decide");
        expect(v.headline).toContain(`${open === 1 ? "1 thing needs" : `${open} things need`} your decision`);
      } else if (found > 0) {
        expect(v.tone).toBe("fixed");
        expect(v.headline).toMatch(new RegExp(`^IGOR found ${found} mistake`));
        expect(blockers(acceptFixes(plan, context).result)).toBe(0);
      } else {
        expect(v.tone).toBe("safe");
        expect(v.headline).toBe("IGOR found nothing dangerous");
      }
    });
  }

  it("covers at least the fixed, safe and decide lines across the examples", () => {
    const tones = new Set(EXAMPLES.map((ex) => planVerdict(ex.plan as IGORPlan, context).tone));
    expect(tones).toContain("fixed");
    expect(tones).toContain("safe");
    expect(tones).toContain("decide");
  });
});

describe("reading a pasted answer", () => {
  const blink = EXAMPLES.find((e) => e.id === "blink-button")!.plan;
  const json = JSON.stringify(blink, null, 2);

  it("takes the code block out of a whole AI reply", () => {
    const reply = `Here is your plan.\n\n\`\`\`json\n${json}\n\`\`\`\n\nPaste this plan into IGOR at https://x.example`;
    expect(JSON.parse(extractPlanJson(reply))).toEqual(blink);
    const r = readPastedPlan(reply, context.validator);
    expect(r.ok).toBe(true);
  });

  it("takes the braces when there is no code block", () => {
    expect(JSON.parse(extractPlanJson(`Sure! ${JSON.stringify(blink)} Enjoy.`))).toEqual(blink);
  });

  it("never throws on garbage, and says so in words", () => {
    for (const junk of ["", "   ", "hello", "{", "[1,2]", "null", "{\"a\":", "```\nnope\n```", "{}{}"]) {
      const r = readPastedPlan(junk, context.validator);
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.headline.length).toBeGreaterThan(0);
    }
  });

  it("lists at most three schema issues in plain words", () => {
    const r = readPastedPlan(JSON.stringify({ title: "x", parts: [{}] }), context.validator);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.issues.length).toBeGreaterThan(0);
    expect(r.issues.length).toBeLessThanOrEqual(3);
    for (const i of r.issues) expect(i).not.toMatch(/must have required property/);
  });
});
