import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { IGORPlan } from "../../src/parts";
import { planBuild } from "../../src/planner";
import { acceptFixes, checkPlan } from "../../src/rules";
import { exampleRigs } from "../helpers/lab-rig";
import { arbRulePlan } from "./arbitraries/rule-plan";
import { realContext } from "./helpers/example-plans";
import { fcParams } from "./helpers/fc-config";

// Feature: virtual-lab, Property 10: no gate names a pin the placed variant lacks
// **Validates: Requirements 7.1, 14.1**
/**
 * For every gate of a guide (the example guides and the guides of generated plans), a probe node of
 * the form `part:REF.PIN` names a pin the placed variant of REF has: the variant's own pin list when
 * it has one, else the card's. Oracle written here from the plan and the cards; it shares no code with
 * src/lab, src/planner or src/rules.
 */

const context = realContext();

function missingPins(plan: IGORPlan, guide: { gates: { id: string; red_node: string | null; black_node: string | null }[] }): string[] {
  const out: string[] = [];
  for (const g of guide.gates) {
    for (const node of [g.red_node, g.black_node]) {
      const m = node === null ? null : /^part:([^.]+)\.(.+)$/.exec(node);
      if (m === null) continue;
      const part = plan.parts.find((p) => p.ref === m[1]);
      const card = part === undefined ? undefined : context.library.partCards.get(part.part)?.card;
      if (part === undefined || card === undefined) {
        out.push(`${g.id}: ${node} names no placed part`);
        continue;
      }
      const variant = card.variants?.find((v) => v.id === part.variant) ?? card.variants?.find((v) => v.default === true);
      const pins = variant?.pins ?? card.pins;
      if (!pins.some((p) => p.id === m[2])) out.push(`${g.id}: ${node} is not a pin of ${part.part}${variant === undefined ? "" : ` (${variant.id})`}`);
    }
  }
  return out;
}

describe("P10: no gate names a pin the placed variant lacks", () => {
  it("holds on every example guide", () => {
    for (const rig of exampleRigs()) expect(missingPins(rig.plan, rig.ctx.guide), rig.stem).toEqual([]);
  });

  it("holds on the guides of generated plans", () => {
    fc.assert(
      fc.property(arbRulePlan(context.library, 1), (generated) => {
        let plan = generated;
        if (!checkPlan(plan, context).buildable) {
          const accepted = acceptFixes(plan, context);
          if (!accepted.result.buildable) return;
          plan = accepted.plan;
        }
        const r = planBuild(plan, context);
        if (!r.ok) return;
        expect(missingPins(plan, r.guide)).toEqual([]);
      }),
      fcParams(),
    );
  }, 60000);

  it("a variant's own run code names only pins that variant has (all library cards)", () => {
    const bad: string[] = [];
    for (const { card } of context.library.partCards.values()) {
      for (const v of card.variants ?? []) {
        const code = v.code ?? card.code;
        const snippet = code === null || code === undefined ? "" : JSON.stringify(code);
        const pins = (v.pins ?? card.pins).map((p) => p.id);
        for (const m of snippet.matchAll(/\{\{pin\.([A-Za-z0-9_]+)\}\}/g)) if (!pins.includes(m[1]!)) bad.push(`${card.id}/${v.id}: ${m[1]}`);
      }
    }
    expect(bad).toEqual([]);
  });

  it("the ultrasonic card carries its datasheet scale", () => {
    expect((context.library.partCards.get("hc-sr04")?.card.interface as { us_per_unit?: number } | undefined)?.us_per_unit).toBe(58);
  });
});
