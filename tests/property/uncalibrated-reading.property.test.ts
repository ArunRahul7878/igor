/**
 * After IGOR's fixes, no plan is offered "Put it on my board" while a rule uses a
 * reading the board can never give a value (a reading that needs a calibration
 * the plan does not give, contract C-06). Example plans, the water-level fixture
 * with its rules moved to each calibrated reading of the same part, and plans
 * made from the compose arbitraries.
 */
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { EXAMPLES } from "../../app/check/examples";
import { baseContext } from "../../app/check/library";
import { runPlanFor } from "../../src/bridge/run-plan";
import { uncalibratedLeaves } from "../../src/bridge/uncalibrated";
import { makePlan } from "../../src/compose";
import type { IGORPlan } from "../../src/parts";
import { planVerdict } from "../../src/render/plan-verdict";
import waterLed from "../fixtures/water-level-led.igor.json";
import { arbChoiceSeed, choicesFrom } from "./arbitraries/compose";
import { fcParams } from "./helpers/fc-config";

const ctx = baseContext;
const lib = ctx.library;
const boardId = "esp32-devkit-v1-30pin";

/** The property: offered to the board means every rule reading can get a value. */
function holds(plan: IGORPlan): void {
  const fixed = planVerdict(plan, ctx).plan;
  const run = runPlanFor(fixed, ctx);
  if (run.ok) expect(uncalibratedLeaves(fixed, lib)).toEqual([]);
  else if (uncalibratedLeaves(fixed, lib).length > 0) expect(run.sentences[0]).toMatch(/never have a value/);
}

const SOURCES: IGORPlan[] = [...EXAMPLES.map((e) => e.plan as IGORPlan), waterLed as unknown as IGORPlan];

/** A rule leaf moved to another reading of the same part, with any op and value. */
const arbMoved = fc
  .record({ source: fc.nat(SOURCES.length - 1), pick: fc.nat(), op: fc.constantFrom("lt", "le", "gt", "ge", "eq", "ne"), value: fc.integer({ min: -10, max: 4000 }) })
  .map(({ source, pick, op, value }) => {
    const plan = structuredClone(SOURCES[source]!);
    const rules = plan.behavior?.rules ?? [];
    if (rules.length === 0) return plan;
    const rule = rules[pick % rules.length] as { when: { reading?: string } };
    const ref = typeof rule.when.reading === "string" ? rule.when.reading.split(".")[0]! : null;
    const part = plan.parts.find((p) => p.ref === ref)?.part;
    const readings = part === undefined ? [] : (lib.partCards.get(part)?.card.runtime.readings ?? []);
    if (readings.length === 0) return plan;
    const r = readings[pick % readings.length]!;
    rule.when = { reading: `${ref}.${r.id}`, op, value } as never;
    return plan;
  });

describe("no dead rule is offered to the board", () => {
  it("every example plan and the water-level fixture", () => {
    for (const plan of SOURCES) holds(plan);
  });

  it("example plans with a rule moved to any reading of the same part", () => {
    fc.assert(fc.property(arbMoved, (plan) => holds(plan)), fcParams());
  }, 300_000);

  it("plans made from the compose arbitraries", () => {
    fc.assert(
      fc.property(arbChoiceSeed(3), (seed) => {
        const made = makePlan(choicesFrom(seed, lib), ctx, boardId);
        if (made === null || !made.ok) return;
        holds(made.plan);
      }),
      fcParams(),
    );
  }, 600_000);
});
