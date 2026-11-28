/**
 * Conservative card view. Rules read a card's logic levels only through this view.
 *
 * - `imported` cards: the claimed `output_high_max_v` and `tolerant_5v` are ignored.
 *   Every output can reach the maximum of the rail that powers the card, and no
 *   input tolerates 5 V.
 * - `verified` and `community-tested` cards: claimed values are used, but a null
 *   `tolerant_5v` means not tolerant and a null `output_high_max_v` means the
 *   supplying rail's maximum (fail closed).
 *
 * Pure. The view never sets or changes trust.
 */
import type { IGORPartCard } from "../parts";
import { interval } from "./interval";
import type { Interval } from "./interval";

/** The part of a board rail the view needs. */
export interface RailRange {
  min_v: number;
  max_v: number;
}

export interface CardView {
  card: IGORPartCard;
  /** True when level claims must be ignored (trust level `imported`). */
  imported: boolean;
  /** True when the user must confirm pin labels first (`imported` or `community-tested`). */
  needsLabelConfirmation: boolean;
  /**
   * Voltage interval an output can reach when the card is powered from `rail`.
   * null when the card has no logic outputs (family `none`).
   */
  outputHighMaxV(rail: RailRange): Interval | null;
  /** Always false for imported cards and for a null claim. */
  tolerant5v(): boolean;
  /** Card fields whose null value was replaced by a conservative substitute (for DATA_ASSUMED). */
  assumedFields(): string[];
}

export function cardView(card: IGORPartCard): CardView {
  const level = card.trust.level;
  const imported = level === "imported";
  const logic = card.electrical.logic;

  return {
    card,
    imported,
    needsLabelConfirmation: imported || level === "community-tested",

    outputHighMaxV(rail: RailRange): Interval | null {
      if (logic.family === "none") return null;
      const claimed = logic.output_high_max_v;
      if (imported || claimed === null || claimed === undefined) {
        return interval(rail.min_v, rail.max_v);
      }
      // A claim never lowers the worst case below what the rail can deliver
      // when the output follows the supply.
      const high = logic.family === "follows-supply" ? Math.max(claimed, rail.max_v) : claimed;
      return interval(Math.min(rail.min_v, high), high);
    },

    tolerant5v(): boolean {
      if (imported) return false;
      return logic.tolerant_5v === true;
    },

    assumedFields(): string[] {
      if (imported) return [];
      const out: string[] = [];
      if (logic.family !== "none" && (logic.output_high_max_v === null || logic.output_high_max_v === undefined)) {
        out.push("electrical.logic.output_high_max_v");
      }
      if (logic.tolerant_5v === null) out.push("electrical.logic.tolerant_5v");
      return out;
    },
  };
}
