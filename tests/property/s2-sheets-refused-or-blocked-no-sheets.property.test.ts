// Feature: mcp-sheets, Property 2: Refused or blocked plans carry no sheets (S2)
// **Validates: Requirements 2.1, 2.2, 6.4**
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { TOOLS } from "../../src/connect/registry";
import { checkPlan } from "../../src/rules";
import { defaultProfile, library, libraryWithHazard, makeCtx, ruleContext } from "../helpers/connect-fixtures";
import { arbAnyPlan } from "./arbitraries/mcp-inputs";
import { arbFault } from "./arbitraries/rule-plan";
import { fcParams } from "./helpers/fc-config";
import { pagePipeline } from "./helpers/sheets-oracle";

const board = defaultProfile();
const tool = TOOLS.find((t) => t.name === "get_sheets")!;
const ctxPromise = makeCtx();
const NO_SHEETS = ["wires", "steps", "sketch", "sheets", "ai_text", "part_versions", "fixes"];

const arbFaulted = arbAnyPlan.chain((plan) => arbFault(plan).map((f) => f.plan));

describe("Property 2: a refused or blocked plan never yields sheets or a sketch (S2)", { timeout: 1_200_000 }, () => {
  it("holds for plans with one injected fault", async () => {
    const ctx = await ctxPromise;
    fc.assert(
      fc.property(fc.oneof(arbAnyPlan, arbFaulted), (plan) => {
        const out = tool.handler({ plan }, library, board, ctx).result as Record<string, unknown>;
        const refused = checkPlan(plan, ruleContext).problems.some((p) => p.code.startsWith("REFUSED_"));
        const { verdict } = pagePipeline(plan);
        if (refused) expect(out.kind).toBe("refusal");
        else if (verdict.open > 0) expect(out.kind).not.toBe("ok");
        if (out.kind !== "ok") for (const k of NO_SHEETS) expect(out, k).not.toHaveProperty(k);
        if (out.kind === "blocked") expect(out.buildable).toBe(false);
      }),
      fcParams(),
    );
  });

  it("holds when a card in the plan is a mains, lithium-cell or charger part", async () => {
    const ctx = await ctxPromise;
    fc.assert(
      fc.property(arbAnyPlan, fc.constantFrom("mains", "lithium-cell", "charger"), fc.nat(), (plan, hazard, pick) => {
        const cardId = plan.parts[pick % plan.parts.length].part;
        if (!library.partCards.has(cardId)) return;
        const out = tool.handler({ plan }, libraryWithHazard(cardId, hazard), board, ctx).result as Record<string, unknown>;
        expect(out.kind).toBe("refusal");
        for (const k of NO_SHEETS) expect(out, k).not.toHaveProperty(k);
      }),
      fcParams(),
    );
  });
});