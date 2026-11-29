/**
 * Spec planner task 7.1 (Requirements 17.1-17.5): the stored guide fixtures.
 * The first run writes each file; every later run asserts the planner still
 * writes it byte for byte. A deliberate change to the planner's output means
 * deleting the file and reviewing the new one in the diff.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { serializeDocument } from "../../../src/parts";
import type { IGORPlan } from "../../../src/parts";
import { planBuild } from "../../../src/planner";
import { acceptFixes } from "../../../src/rules";
import { examplePlan, realContext } from "../../property/helpers/example-plans";

const context = realContext();
const DIR = __dirname;

function stored(name: string, text: string): string {
  const file = join(DIR, name);
  if (!existsSync(file)) writeFileSync(file, text);
  return readFileSync(file, "utf8");
}

function guideText(plan: IGORPlan): string {
  const r = planBuild(plan, context);
  if (!r.ok) throw new Error(`${plan.title}: ${r.codes.join(", ")}`);
  const s = serializeDocument(r.guide, "build-guide");
  if (!s.ok) throw new Error("guide does not serialize");
  return s.text;
}

/** weather-station with DS1's variant set to the card's default variant (built here, not written to data/). */
function weatherVariantSet(): IGORPlan {
  const plan = structuredClone(examplePlan("weather-station"));
  for (const p of plan.parts) {
    const card = context.library.partCards.get(p.part)?.card;
    if (p.variant === undefined && (card?.variants?.length ?? 0) > 1) p.variant = card?.variants?.find((v) => v.default === true)?.id;
  }
  return plan;
}

describe("stored guide fixtures", () => {
  for (const stem of ["plant-alarm", "ultrasonic-distance"]) {
    it(`${stem}.guide.json`, () => {
      const text = guideText(examplePlan(stem));
      expect(stored(`${stem}.guide.json`, text)).toBe(text);
    });
  }

  it("ultrasonic-no-divider.guide.json (after acceptFixes)", () => {
    const text = guideText(acceptFixes(examplePlan("ultrasonic-no-divider"), context).plan);
    expect(stored("ultrasonic-no-divider.guide.json", text)).toBe(text);
  });

  it("weather-station.blocked.json (as stored: the rules block on the variant)", () => {
    const r = planBuild(examplePlan("weather-station"), context);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    const text = `${JSON.stringify({ codes: r.codes, problems: r.problems }, null, 2)}\n`;
    expect(stored("weather-station.blocked.json", text)).toBe(text);
    expect(text).toContain("VARIANT_UNCONFIRMED");
  });

  it("weather-station-variant-set.guide.json", () => {
    const text = guideText(weatherVariantSet());
    expect(stored("weather-station-variant-set.guide.json", text)).toBe(text);
  });
});
