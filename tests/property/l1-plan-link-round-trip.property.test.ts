// Feature: mcp-sheets, Property L1: Plan-link round trip
// **Validates: Requirements 13.6, 22.2**
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { decodePlanLink, encodePlanLink, LINK_LIMIT } from "../../src/connect/plan-link";
import { arbBoard, arbCard, arbPlan } from "./arbitraries";
import { fcParams } from "./helpers/fc-config";

// Small libraries keep plans small. The generator's own bound drops any plan whose
// Link_Text would exceed LINK_LIMIT, so the assertion itself stays whole.
const arbLinkablePlan = fc
  .tuple(fc.array(arbCard(), { minLength: 1, maxLength: 2 }), fc.array(arbBoard(), { minLength: 1, maxLength: 1 }))
  .chain(([cards, boards]) => arbPlan({ cards, boards }))
  .filter((plan) => Math.ceil((Buffer.byteLength(JSON.stringify(plan), "utf8") * 4) / 3) <= LINK_LIMIT);

describe("Property L1: plan-link round trip", () => {
  it("decodePlanLink(encodePlanLink(plan)) equals the plan", { timeout: 120_000 }, () => {
    fc.assert(
      fc.property(arbLinkablePlan, (plan) => {
        const encoded = encodePlanLink(plan);
        expect(encoded.ok).toBe(true);
        if (!encoded.ok) return;
        const decoded = decodePlanLink(encoded.text);
        expect(decoded.ok).toBe(true);
        if (!decoded.ok) return;
        expect(decoded.plan).toEqual(plan);
      }),
      fcParams(),
    );
  });
});
