/** Shared inputs for the wiring-sheets property tests (spec wiring-sheets, W1 to W7). */
import fc from "fast-check";
import { expect } from "vitest";
import type { IGORPlan } from "../../../src/parts";
import { arbAnyPlan } from "../arbitraries/mcp-inputs";
import { pagePipeline } from "./sheets-oracle";

type Pipeline = ReturnType<typeof pagePipeline>;

export type CheckedPack = {
  /** The plan as drawn (an example plan or a generated one). */
  plan: IGORPlan;
  /** The Checked_Plan: the plan after default versions and IGOR's fixes. */
  checked: Pipeline["verdict"]["plan"];
  /** The Sheet_Pack, or null when the plan is refused or blocked. */
  pack: Pipeline["pack"];
};

/** A plan from `arbAnyPlan` (examples and generated plans), run through the sheets page pipeline. */
export const arbCheckedPack: fc.Arbitrary<CheckedPack> = arbAnyPlan.map((plan) => {
  const { verdict, pack } = pagePipeline(plan);
  return { plan, checked: verdict.plan, pack };
});

/** Counts the packs a property saw, so a property cannot pass on zero packs. */
export function makePackCounter() {
  let count = 0;
  return {
    seen(pack: Pipeline["pack"]): void {
      if (pack !== null) count += 1;
    },
    expectSome(): void {
      expect(count, "the property checked no pack at all").toBeGreaterThan(0);
    },
  };
}
