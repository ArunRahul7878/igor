import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { serializeDocument } from "../../src/parts";
import type { IGORBuildGuide, IGORPlan } from "../../src/parts";
import { planBuild } from "../../src/planner";
import { acceptFixes, checkPlan } from "../../src/rules";
import { arbRulePlan } from "./arbitraries/rule-plan";
import { fcParams } from "./helpers/fc-config";
import { loadRealLibrary } from "./helpers/real-library";

// Feature: planner, Property 15: Determinism
// **Validates: Requirements 14.1, 14.2, 14.3, 14.5**
/**
 * Oracles: deep equality of two `planBuild` results; byte equality of two
 * canonical serializations and of serialize -> parse -> serialize; and, for the
 * plan with its `parts` and `connections` arrays reversed (same content), byte
 * equality of the serialized guide once each wire's `connection_index` is
 * replaced by its connection's endpoint text (14.3: the only position-derived
 * field). Plans with no extra part beyond the generator's base keep the suite in budget.
 */

const real = loadRealLibrary();
const context = { library: real.library, validator: real.validator };

function text(guide: IGORBuildGuide): string {
  const s = serializeDocument(guide, "build-guide");
  if (!s.ok) throw new Error("guide does not serialize");
  return s.text;
}

/** The guide with each wire's connection index as the connection's endpoint text. */
function byEndpoints(guide: IGORBuildGuide, plan: IGORPlan): string {
  return text({
    ...guide,
    wires: guide.wires.map((w) => {
      const c = w.connection_index === null ? null : plan.connections[w.connection_index];
      return { ...w, colour: w.colour, connection_index: null, stage_id: `${w.stage_id}|${c === null || c === undefined ? "feeder" : `${c.from}~${c.to}`}` };
    }),
  });
}

/** A generated plan the rules pass (after fixes), or null. */
function checkedPlan(generated: IGORPlan): IGORPlan | null {
  if (checkPlan(generated, context).buildable) return generated;
  const accepted = acceptFixes(generated, context);
  return accepted.result.buildable ? accepted.plan : null;
}

describe("planner P15: determinism", () => {
  it("same plan, same result; the guide serializes to the same bytes, also after a parse", () => {
    let guides = 0;
    fc.assert(
      fc.property(arbRulePlan(real.library, 0), (generated) => {
        const plan = checkedPlan(generated);
        if (plan === null) return;
        const a = planBuild(plan, context);
        const b = planBuild(plan, context);
        expect(b).toEqual(a);
        if (!a.ok || !b.ok) return;
        guides++;
        const t = text(a.guide);
        expect(text(b.guide)).toBe(t);
        expect(text(JSON.parse(t) as IGORBuildGuide)).toBe(t);
      }),
      fcParams(),
    );
    expect(guides).toBeGreaterThan(0);
  }, 60000);

  it("the order of parts and connections does not matter", () => {
    let guides = 0;
    fc.assert(
      fc.property(arbRulePlan(real.library, 0), (generated) => {
        const plan = checkedPlan(generated);
        if (plan === null) return;
        const a = planBuild(plan, context);
        if (!a.ok) return;
        guides++;
        const reordered = { ...plan, parts: [...plan.parts].reverse(), connections: [...plan.connections].reverse() } as IGORPlan;
        const c = planBuild(reordered, context);
        expect(c.ok, plan.title).toBe(true);
        if (c.ok) expect(byEndpoints(c.guide, reordered)).toBe(byEndpoints(a.guide, plan));
      }),
      fcParams(),
    );
    expect(guides).toBeGreaterThan(0);
  }, 60000);
});
