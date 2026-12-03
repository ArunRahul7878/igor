// Feature: mcp-sheets, Property L1: Plan-link round trip
// **Validates: Requirements 13.6, 22.2**
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { deflateRawSync } from "node:zlib";
import { decodePlanLink, encodePlanLink, LINK_LIMIT } from "../../src/connect/plan-link";
import { decodePartsLink, encodePartsLink, PARTS_PARAM, PLAN_PARAM, splitPlanLinkHash, streamInflateRaw } from "../../src/connect/parts-link";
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

  // Link parts (Claude agent, 4 December 2026, outside any Kiro spec): a link that also carries cards gives back
  // the same plan and the same cards, and its plan text is the plan-only link's text.
  it("a link with &parts= gives back the plan and the cards", { timeout: 300_000 }, async () => {
    await fc.assert(
      fc.asyncProperty(arbLinkablePlan, fc.array(arbCard(), { minLength: 1, maxLength: 2 }), async (plan, cards) => {
        const p = encodePlanLink(plan);
        const c = encodePartsLink(cards, (b) => deflateRawSync(b));
        expect(p.ok && c.ok).toBe(true);
        if (!p.ok || !c.ok) return;
        const split = splitPlanLinkHash(`${PLAN_PARAM}${p.text}${PARTS_PARAM}${c.text}`);
        expect(split).toEqual({ plan: p.text, parts: c.text });
        const decoded = decodePlanLink(split!.plan);
        expect(decoded.ok && decoded.plan).toEqual(plan);
        expect(await decodePartsLink(split!.parts, streamInflateRaw)).toEqual({ ok: true, cards: JSON.parse(JSON.stringify(cards)) });
      }),
      fcParams(),
    );
  });
});
