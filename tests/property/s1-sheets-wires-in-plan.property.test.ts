// Feature: mcp-sheets, Property 1: Wires reference real plan elements (S1)
// **Validates: Requirements 5.4**
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { TOOLS } from "../../src/connect/registry";
import type { IGORPlan } from "../../src/parts";
import { defaultProfile, library, makeCtx } from "../helpers/connect-fixtures";
import { arbAnyPlan } from "./arbitraries/mcp-inputs";
import { fcParams } from "./helpers/fc-config";
import { pagePipeline } from "./helpers/sheets-oracle";

const board = defaultProfile();
const tool = TOOLS.find((t) => t.name === "get_sheets")!;
const ctxPromise = makeCtx();

/** Oracle: a plain walk over the checked plan, its cards and the board header labels. */
function pinIdsOf(plan: IGORPlan, ref: string): Set<string> | null {
  const entry = plan.parts.find((p) => p.ref === ref);
  const card = entry === undefined ? undefined : library.partCards.get(entry.part)?.card;
  if (card === undefined) return null;
  return new Set([...card.pins, ...(card.variants ?? []).flatMap((v) => v.pins ?? [])].map((p) => p.id));
}
const headerLabels = new Set(board.headers.flatMap((h) => h.pins));

describe("Property 1: every wire in the sheets is in the checked plan (S1)", { timeout: 1_200_000 }, () => {
  it("holds", async () => {
    const ctx = await ctxPromise;
    fc.assert(
      fc.property(arbAnyPlan, (plan) => {
        const out = tool.handler({ plan }, library, board, ctx).result as { kind: string; wires?: Array<{ number: number; step: number; from: string; to: string; colour: string; jumper: string; net: string }> };
        if (out.kind !== "ok") return;
        const { verdict, pack } = pagePipeline(plan);
        expect(pack).not.toBeNull();
        // The tool's wires are the pack's wires.
        expect(out.wires).toEqual(pack!.wires.map((w) => ({ number: w.number, step: w.step, from: w.from, to: w.to, colour: w.colour, jumper: w.jumper, net: w.net })));
        const checked = verdict.plan;
        for (const w of pack!.wires) {
          expect(Number.isInteger(w.step) && w.step >= 1, `wire ${w.number} step`).toBe(true);
          for (const end of [w.fromEnd, w.toEnd]) {
            if (end.kind === "part") {
              const pins = pinIdsOf(checked, end.ref);
              expect(pins, `part ${end.ref} is in the checked plan`).not.toBeNull();
              expect(pins!.has(end.pinId), `${end.ref}.${end.pinId} is a pin of its card`).toBe(true);
            } else if (end.kind === "board") {
              expect(headerLabels.has(end.label), `board pin ${end.label}`).toBe(true);
            }
          }
        }
      }),
      fcParams(),
    );
  });
});