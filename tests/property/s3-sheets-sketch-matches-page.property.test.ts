// Feature: mcp-sheets, Property 3: The sketch is byte-identical to the Download the sketch button (S3)
// **Validates: Requirements 6.3** (pins in a generated sketch match the plan: P14)
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { TOOLS } from "../../src/connect/registry";
import { defaultProfile, library, makeCtx } from "../helpers/connect-fixtures";
import { arbAnyPlan } from "./arbitraries/mcp-inputs";
import { fcParams } from "./helpers/fc-config";
import { pagePipeline } from "./helpers/sheets-oracle";

const board = defaultProfile();
const tool = TOOLS.find((t) => t.name === "get_sheets")!;
const ctxPromise = makeCtx();

describe("Property 3: the tool's sketch is what the download button gives (S3)", { timeout: 1_200_000 }, () => {
  it("holds", async () => {
    const ctx = await ctxPromise;
    let withSketch = 0;
    fc.assert(
      fc.property(arbAnyPlan, (plan) => {
        const out = tool.handler({ plan }, library, board, ctx).result as { kind: string; sketch?: { ok: boolean; file_name?: string; text?: string; reason?: string } };
        if (out.kind !== "ok") return;
        const button = pagePipeline(plan).pack!.sketch;
        if (button.ok) {
          withSketch++;
          expect(out.sketch).toEqual({ ok: true, file_name: button.fileName, text: button.text, needs_numbers: button.needsNumbers });
          expect(Buffer.from(out.sketch!.text!, "utf8").equals(Buffer.from(button.text, "utf8"))).toBe(true);
        } else {
          expect(out.sketch).toEqual({ ok: false, reason: button.reason });
        }
      }),
      fcParams(),
    );
    expect(withSketch).toBeGreaterThan(0);
  });
});