"use client";
/**
 * Shared handoff helper for sending a blocker-free plan straight to /sheets/plan
 * (FIX-ROUND-2 item 1). Stores the fixed plan under GUIDE_PLAN_KEY (for /bench/plan
 * and backwards compatibility) and the pre-fix plan + defaults under SHEET_HANDOFF_KEY.
 */
import type { IGORPlan } from "../../src/parts";
import { GUIDE_PLAN_KEY, SHEET_HANDOFF_KEY } from "../../src/render/build-link";
import type { SheetHandoff } from "../../src/render/build-link";
import { planVerdict } from "../../src/render/plan-verdict";
import { resolveDefaultVariants } from "../../src/render/variant-choice";
import type { RuleContext } from "../../src/rules";
import { sheetPack } from "../../src/sheets/model";

export function saveSheetHandoff(
  fixedPlan: IGORPlan,
  handoff: SheetHandoff,
): void {
  try {
    sessionStorage.setItem(GUIDE_PLAN_KEY, JSON.stringify(fixedPlan));
    sessionStorage.setItem(SHEET_HANDOFF_KEY, JSON.stringify(handoff));
  } catch {
    // storage off: /sheets/plan handles missing plan gracefully
  }
}

export function navigateToSheets(onNavigate?: () => void): void {
  if (onNavigate !== undefined) {
    onNavigate();
    return;
  }
  if (
    typeof window !== "undefined" &&
    typeof navigator !== "undefined" &&
    !/jsdom/i.test(navigator.userAgent) &&
    typeof window.location?.assign === "function"
  ) {
    window.location.assign("/sheets/plan");
  }
}

export function tryOpenSheetsForPlan(
  rawPlan: IGORPlan,
  context: RuleContext,
  replacements: Array<{ ref: string; cardId: string; cardName: string }>,
  onNavigate?: () => void,
): { navigated: true; fixedPlan: IGORPlan } | { navigated: false } {
  const { plan: withDefaults, defaults } = resolveDefaultVariants(rawPlan, context);
  const verdict = planVerdict(withDefaults, context);
  if (verdict.open > 0 || verdict.tone === "refused") {
    return { navigated: false };
  }
  const packed = sheetPack("plan", verdict.plan, context);
  if (!packed.ok) {
    return { navigated: false };
  }
  const defaultVariants: Record<string, string> = {};
  for (const d of defaults) defaultVariants[d.ref] = d.variantId;
  saveSheetHandoff(verdict.plan, { rawPlan, defaultVariants, replacements });
  navigateToSheets(onNavigate);
  return { navigated: true, fixedPlan: verdict.plan };
}
