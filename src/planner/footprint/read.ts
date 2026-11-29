/**
 * Footprint facts (spec planner, Requirement 3). Pure.
 *
 * A part's footprint comes from its card: `physical.footprint` describes the
 * default variant only; any other variant must carry its own `footprint`
 * (reconciliation 003c, defect 4: a variant with other legs or another pin order
 * must never be placed with the default's holes). Nothing is guessed.
 */
import type { IGORBoardProfile, IGORPartCard } from "../../parts";
import type { ResolvedPart } from "../../rules";
import { compareText, plannerBlocker } from "../types";
import type { Footprint, PlannerProblem, UnverifiedFact } from "../types";

export const FOOTPRINT_RULE = "footprint";

/** `variant.footprint` for a non-default variant, the card's for the default; null when absent. */
export function footprintOf(card: IGORPartCard, variantId: string | null): Footprint | null {
  const variants = card.variants ?? [];
  const byDefault = variants.find((v) => v.default === true);
  if (variantId === null || variants.length === 0 || variantId === byDefault?.id) {
    return card.physical.footprint ?? null;
  }
  return variants.find((v) => v.id === variantId)?.footprint ?? null;
}

/** The card path the footprint of this variant lives at (for hand-check `affects`). */
function footprintPath(card: IGORPartCard, variantId: string | null): string {
  const byDefault = (card.variants ?? []).find((v) => v.default === true);
  if (variantId === null || variantId === byDefault?.id || (card.variants ?? []).length === 0) return "physical.footprint";
  return `variants[${variantId}].footprint`;
}

/** Problems with a footprint against the pins it must place; empty when it is usable. */
function footprintGaps(footprint: Footprint, part: ResolvedPart): string[] {
  const gaps: string[] = [];
  const pinIds = new Set(part.pins.map((p) => p.id));
  const placed = new Set(footprint.pins.map((p) => p.pin_id));
  for (const id of pinIds) if (!placed.has(id)) gaps.push(`pin ${id} has no hole`);
  for (const id of placed) if (!pinIds.has(id)) gaps.push(`pin ${id} is not a pin of this part`);
  const anchor = footprint.pins.find((p) => p.pin_id === footprint.anchor_pin && p.d_column === 0 && p.d_half === "same");
  if (anchor === undefined) gaps.push(`anchor pin ${footprint.anchor_pin} has no leg at offset 0`);
  const seen = new Set<string>();
  for (const p of footprint.pins) {
    const key = `${p.d_column}:${p.d_half === "same" ? "t" : p.d_half}`;
    if (seen.has(key)) gaps.push(`two legs share column offset ${p.d_column}, half ${p.d_half}`);
    seen.add(key);
  }
  return gaps.sort(compareText);
}

/**
 * Requirement 3.1-3.3. A part with mount `breadboard` needs a usable footprint
 * (`FOOTPRINT_UNKNOWN` otherwise). A `flying-leads` or `off-board` part gets
 * `footprint: null`: the layout gives it one lead terminal per lead.
 */
export function requireFootprint(part: ResolvedPart): { footprint: Footprint | null } | { blocker: PlannerProblem } {
  const card = part.card;
  if (card === null) {
    return {
      blocker: plannerBlocker("FOOTPRINT_UNKNOWN", FOOTPRINT_RULE, {
        refs: [part.ref],
        message: `${part.ref} has no part card, so IGOR does not know which holes its pins go in.`,
        reason: `Part ${part.ref} resolved to no card.`,
      }),
    };
  }
  if (card.physical.mount !== "breadboard") return { footprint: null };
  const footprint = footprintOf(card, part.variantId);
  const where = footprintPath(card, part.variantId);
  if (footprint === null) {
    return {
      blocker: plannerBlocker("FOOTPRINT_UNKNOWN", FOOTPRINT_RULE, {
        refs: [part.ref],
        message: `IGOR does not know yet where the pins of the ${card.identity.name} sit on a breadboard, so it cannot draw a safe build for this plan; someone needs to measure the real part first.`,
        reason: `Card ${card.id} has no ${where}.`,
      }),
    };
  }
  const gaps = footprintGaps(footprint, part);
  if (gaps.length > 0) {
    return {
      blocker: plannerBlocker("FOOTPRINT_UNKNOWN", FOOTPRINT_RULE, {
        refs: [part.ref],
        message: `The footprint of ${card.identity.name} (${part.ref}) does not match its pins, so IGOR will not guess a layout.`,
        reason: `Card ${card.id} ${where}: ${gaps.join("; ")}.`,
      }),
    };
  }
  return { footprint };
}

function openChecks(
  checks: readonly { id: string; affects?: string[]; done: boolean }[],
  matches: (path: string) => boolean,
): string[] {
  return checks
    .filter((h) => !h.done && (h.affects ?? []).some(matches))
    .map((h) => h.id)
    .sort(compareText);
}

/**
 * Requirement 3.6: when a part's footprint is `ai-draft`, the card id and the open
 * hand checks that affect that footprint. Reads `affects`; never writes trust (3.7).
 */
export function collectUnverifiedFacts(
  card: IGORPartCard,
  variantId: string | null,
  footprint: Footprint | null,
): UnverifiedFact[] {
  if (footprint === null || footprint.origin !== "ai-draft") return [];
  const path = footprintPath(card, variantId);
  return [{ source_id: card.id, hand_check_ids: openChecks(card.trust.hand_checks, (a) => a === path || a.startsWith(`${path}.`)) }];
}

/**
 * Requirement 3.6 for the board: when the breadboard grid or mount is `ai-draft`,
 * the board id and the open hand checks that affect either.
 */
export function collectBoardFacts(board: IGORBoardProfile): UnverifiedFact[] {
  const bb = board.physical.breadboard;
  const draft = bb.grid?.origin === "ai-draft" || bb.mount?.origin === "ai-draft";
  if (!draft) return [];
  const ids = openChecks(board.trust.hand_checks, (a) => a.startsWith("physical.breadboard.grid") || a.startsWith("physical.breadboard.mount"));
  return [{ source_id: board.id, hand_check_ids: ids }];
}

/** Several fact lists merged: one entry per source id, hand-check ids unique and sorted. */
export function mergeFacts(lists: readonly UnverifiedFact[][]): UnverifiedFact[] {
  const by = new Map<string, Set<string>>();
  for (const list of lists) {
    for (const f of list) {
      const set = by.get(f.source_id) ?? new Set<string>();
      for (const id of f.hand_check_ids) set.add(id);
      by.set(f.source_id, set);
    }
  }
  return [...by.entries()]
    .sort((a, b) => compareText(a[0], b[0]))
    .map(([source_id, ids]) => ({ source_id, hand_check_ids: [...ids].sort(compareText) }));
}
