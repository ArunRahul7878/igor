// Feature: mcp-sheets, Property L4: A link exactly when sheets
// **Validates: Requirements 15.1, 15.2, 15.3, 15.5, 22.5**
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { EXAMPLES } from "../../app/check/examples";
import { encodePlanLink, LINK_LIMIT } from "../../src/connect/plan-link";
import { TOOLS } from "../../src/connect/registry";
import type { IGORPlan } from "../../src/parts";
import { defaultProfile, examplePlan, library, libraryWithHazard, makeCtx, TEST_SITE_BASE } from "../helpers/connect-fixtures";
import { arbAnyPlan } from "./arbitraries/mcp-inputs";
import { arbFault } from "./arbitraries/rule-plan";
import { fcParams } from "./helpers/fc-config";

const board = defaultProfile();
const tool = TOOLS.find((t) => t.name === "get_sheets")!;
const ctxPromise = makeCtx();

type Out = { kind: string; sheets?: { url: string | null; reason?: string } } & Record<string, unknown>;

// Plans whose own link text is far below LINK_LIMIT, so a null url can only mean a real codec failure.
const small = (plan: IGORPlan) => Math.ceil((Buffer.byteLength(JSON.stringify(plan), "utf8") * 4) / 3) <= LINK_LIMIT / 2;
const arbSmallPlan = arbAnyPlan.filter(small);
const arbFaulted = arbAnyPlan.chain((plan) => arbFault(plan).map((f) => f.plan)).filter(small);

// An example plan padded past the link limit: the codec cannot carry it, the sheets still exist.
const arbOversize = fc
  .tuple(fc.constantFrom(...EXAMPLES.map((e) => e.id)), fc.integer({ min: LINK_LIMIT, max: LINK_LIMIT + 4000 }))
  .map(([id, n]) => ({ ...examplePlan(id), notes: ["x".repeat(n)] }) as IGORPlan);

function expectLinkExactlyWhenSheets(out: Out) {
  if (out.kind === "ok") {
    expect(out.sheets, "ok result carries a sheets view").toBeDefined();
    expect(typeof out.sheets!.url, "url is a string").toBe("string");
    expect(out.sheets!.url!.startsWith(TEST_SITE_BASE)).toBe(true);
  } else {
    expect(out, "no sheets on a non-ok result").not.toHaveProperty("sheets");
    expect(JSON.stringify(out)).not.toContain(TEST_SITE_BASE);
  }
}

describe("Property L4: a link exactly when sheets", { timeout: 1_200_000 }, () => {
  it("url is non-null exactly when the result is ok (valid, faulted and blocked plans)", async () => {
    const ctx = await ctxPromise;
    fc.assert(
      fc.property(fc.oneof(arbSmallPlan, arbFaulted), (plan) => {
        expectLinkExactlyWhenSheets(tool.handler({ plan }, library, board, ctx).result as Out);
      }),
      fcParams(),
    );
  });

  it("holds for example ids", async () => {
    const ctx = await ctxPromise;
    fc.assert(
      fc.property(fc.constantFrom(...EXAMPLES.map((e) => e.id)), (example_id) => {
        const out = tool.handler({ example_id }, library, board, ctx).result as Out;
        expect(out.kind).toBe("ok");
        expect(out.sheets!.url).toBe(`${TEST_SITE_BASE}/sheets/${example_id}`);
      }),
      fcParams(),
    );
  });

  it("holds for refused plans: no link", async () => {
    const ctx = await ctxPromise;
    fc.assert(
      fc.property(arbSmallPlan, fc.constantFrom("mains", "lithium-cell", "charger"), fc.nat(), (plan, hazard, pick) => {
        const cardId = plan.parts[pick % plan.parts.length].part;
        if (!library.partCards.has(cardId)) return;
        const out = tool.handler({ plan }, libraryWithHazard(cardId, hazard), board, ctx).result as Out;
        expect(out.kind).toBe("refusal");
        expectLinkExactlyWhenSheets(out);
      }),
      fcParams(),
    );
  });

  it("oversize plan: url is null with the codec reason, and the other ok fields are present", async () => {
    const ctx = await ctxPromise;
    fc.assert(
      fc.property(arbOversize, (plan) => {
        const codec = encodePlanLink(plan);
        expect(codec.ok).toBe(false);
        const out = tool.handler({ plan }, library, board, ctx).result as Out;
        expect(out.kind).toBe("ok");
        expect(out.sheets!.url).toBeNull();
        if (!codec.ok) expect(out.sheets!.reason).toBe(codec.reason);
        for (const k of ["verdict", "strip_line", "fixes", "part_versions", "steps", "wires", "ai_text", "sketch"]) {
          expect(out, k).toHaveProperty(k);
        }
        expect((out.steps as unknown[]).length).toBeGreaterThan(0);
        expect((out.wires as unknown[]).length).toBeGreaterThan(0);
      }),
      fcParams(),
    );
  });
});
