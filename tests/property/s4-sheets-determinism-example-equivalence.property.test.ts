// Feature: mcp-sheets, Property 4: Determinism and example equivalence (S4)
// **Validates: Requirements 1.4, 8.1**
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { EXAMPLES } from "../../app/check/examples";
import { TOOLS } from "../../src/connect/registry";
import { defaultProfile, library, makeCtx, TEST_SITE_BASE } from "../helpers/connect-fixtures";
import { arbValidInput } from "./arbitraries/mcp-inputs";
import { fcParams } from "./helpers/fc-config";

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
});