// Feature: mcp-sheets, Property 4: Determinism and example equivalence (S4)
// **Validates: Requirements 1.4, 8.1**
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { EXAMPLES } from "../../app/check/examples";
import { TOOLS } from "../../src/connect/registry";
import { defaultProfile, library, makeCtx, TEST_SITE_BASE } from "../helpers/connect-fixtures";
import { arbValidInput } from "./arbitraries/mcp-inputs";
import { fcParams } from "./helpers/fc-config";
import { buildSheetsProvider } from "../../app/api/mcp/sheets-adapter";
import { contextWith, KNOCK_PLAN, SCRATCH_CARD } from "../helpers/link-parts-fixtures";
import { arbFault } from "./arbitraries/rule-plan";

const board = defaultProfile();
const tool = TOOLS.find((t) => t.name === "get_sheets")!;
const ctxPromise = makeCtx();

describe("Property 4: same input, same output; an example id equals its plan (S4)", { timeout: 1_200_000 }, () => {
  it("gives the same result twice", async () => {
    const ctx = await ctxPromise;
    fc.assert(
      fc.property(arbValidInput("get_sheets"), (input) => {
        const a = tool.handler(input, library, board, ctx);
        const b = tool.handler(structuredClone(input), library, board, ctx);
        expect(JSON.stringify(a)).toBe(JSON.stringify(b));
        expect(a).toEqual(b);
      }),
      fcParams(),
    );
  });

  it("gives the same result for an example id and for that example's own plan", async () => {
    const ctx = await ctxPromise;
    fc.assert(
      fc.property(fc.constantFrom(...EXAMPLES), (example) => {
        // Requirement 15 supersedes 7: the link differs by input. Everything else must be equal.
        const byId = tool.handler({ example_id: example.id }, library, board, ctx);
        const byPlan = tool.handler({ plan: example.plan }, library, board, ctx);
        const split = (r: typeof byId): { rest: unknown; sheets: { url?: string | null } | undefined } => {
          const { sheets, ...rest } = r.result as unknown as { sheets?: { url?: string | null } };
          return { rest: { ...r, result: rest }, sheets };
        };
        const a = split(byId);
        const b = split(byPlan);
        expect(a.rest).toEqual(b.rest);
        if ((byId.result as { kind: string }).kind === "ok") {
          expect(a.sheets?.url).toBe(`${TEST_SITE_BASE}/sheets/${example.id}`);
          expect(b.sheets?.url?.startsWith(`${TEST_SITE_BASE}/check#plan=`)).toBe(true);
        } else {
          expect(a.sheets).toBeUndefined();
          expect(b.sheets).toBeUndefined();
        }
      }),
      { ...fcParams(), numRuns: 500 },
    );
  });

  // Link parts (Claude agent, 4 December 2026, outside any Kiro spec): a link that carries a card is deterministic too.
  it("gives the same result twice when the link carries a card", async () => {
    const scratch = contextWith([SCRATCH_CARD]);
    const ctx = { ...(await ctxPromise), sheets: buildSheetsProvider(scratch, { siteBase: TEST_SITE_BASE, localSiteBase: "http://localhost:3000" }) };
    const b = defaultProfile(scratch.library);
    fc.assert(
      fc.property(fc.oneof(fc.constant(KNOCK_PLAN), arbFault(KNOCK_PLAN, scratch.library).map((f) => f.plan)), (plan) => {
        const x = tool.handler({ plan }, scratch.library, b, ctx);
        const y = tool.handler(structuredClone({ plan }), scratch.library, b, ctx);
        expect(JSON.stringify(x)).toBe(JSON.stringify(y));
      }),
      fcParams(),
    );
  });
});
