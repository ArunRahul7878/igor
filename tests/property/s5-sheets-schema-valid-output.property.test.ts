// Feature: mcp-sheets, Property 5: Output always validates against the published schema (S5)
// **Validates: Requirements 8.5**
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { compileToolSchemas } from "../../src/connect";
import { TOOLS } from "../../src/connect/registry";
import { LINK_LIMIT } from "../../src/connect/plan-link";
import { defaultProfile, examplePlan, library, makeCtx } from "../helpers/connect-fixtures";
import { arbGarbage, arbMutatedInput, arbValidInput } from "./arbitraries/mcp-inputs";
import { fcParams } from "./helpers/fc-config";
import { buildSheetsProvider } from "../../app/api/mcp/sheets-adapter";
import { contextWith, KNOCK_PLAN, SCRATCH_CARD } from "../helpers/link-parts-fixtures";
import type { IGORPartCard } from "../../src/parts";

const board = defaultProfile();
const tool = TOOLS.find((t) => t.name === "get_sheets")!;
const validate = compileToolSchemas().output.get("get_sheets")!;
const ctxPromise = makeCtx();
// The stdio shape: the link also carries local_url and local_note.
const localCtxPromise = makeCtx(library, { siteBase: "https://igor.test", localSiteBase: "http://localhost:3000" });
// The url-null shape: a plan too big for a link.
const bigPlan = { ...examplePlan("night-light"), notes: ["x".repeat(LINK_LIMIT)] };

describe("Property 5: get_sheets results match the published output schema (S5)", { timeout: 1_200_000 }, () => {
  it("holds for the three sheets shapes: plain link, link with local_url, and url null", async () => {
    for (const [ctx, input] of [
      [await ctxPromise, { example_id: "night-light" }],
      [await ctxPromise, { plan: examplePlan("night-light") }],
      [await localCtxPromise, { example_id: "night-light" }],
      [await localCtxPromise, { plan: examplePlan("night-light") }],
      [await ctxPromise, { plan: bigPlan }],
    ] as const) {
      const out = JSON.parse(JSON.stringify(tool.handler(input, library, board, ctx))) as { result: { kind: string } };
      expect(out.result.kind).toBe("ok");
      if (!validate(out)) throw new Error(JSON.stringify(validate.errors?.slice(0, 3)));
    }
  });

  // Link parts (Claude agent, 4 December 2026, outside any Kiro spec): the link that carries a card, with and
  // without the local link, and the plan-only link with parts_note when the card would make the link too long.
  it("holds for links that carry a card and for the parts_note fallback", async () => {
    let x = 7;
    const noise = Array.from({ length: 100_000 }, () => {
      x = (Math.imul(x, 1103515245) + 12345) & 0x7fffffff;
      return String.fromCharCode(97 + ((x >>> 16) % 26));
    }).join("");
    const big = { ...SCRATCH_CARD, notes: [noise] } as IGORPartCard;
    const seen = { carried: false, note: false };
    for (const card of [SCRATCH_CARD, big]) {
      const scratch = contextWith([card]);
      for (const local of [false, true]) {
        const ctx = { ...(await ctxPromise), sheets: buildSheetsProvider(scratch, { siteBase: "https://igor.test", ...(local ? { localSiteBase: "http://localhost:3000" } : {}) }) };
        const out = JSON.parse(JSON.stringify(tool.handler({ plan: KNOCK_PLAN }, scratch.library, defaultProfile(scratch.library), ctx))) as {
          result: { kind: string; sheets: { carried_parts: string[]; parts_note?: string } };
        };
        expect(out.result.kind).toBe("ok");
        if (!validate(out)) throw new Error(JSON.stringify(validate.errors?.slice(0, 3)));
        if (out.result.sheets.carried_parts.length > 0) seen.carried = true;
        if (out.result.sheets.parts_note !== undefined) seen.note = true;
      }
    }
    expect(seen).toEqual({ carried: true, note: true });
  });

  for (const [name, arb] of [
    ["valid inputs", arbValidInput("get_sheets")],
    ["garbage inputs", arbGarbage],
    ["near-valid inputs", arbMutatedInput("get_sheets")],
  ] as const) {
    it(`holds for ${name}`, async () => {
      const ctx = await ctxPromise;
      fc.assert(
        fc.property(arb, (input) => {
          let out: unknown;
          expect(() => {
            out = tool.handler(input, library, board, ctx);
          }).not.toThrow();
          const received = JSON.parse(JSON.stringify(out)) as unknown;
          if (!validate(received)) throw new Error(`output does not match its schema: ${JSON.stringify(validate.errors?.slice(0, 3))} for ${JSON.stringify(out).slice(0, 400)}`);
        }),
        fcParams(),
      );
    });
  }
});