/**
 * Types of src/compose: what a person picks (parts, rules) and what IGOR drafts from it.
 * Pure data. No rule or electrical logic.
 */
import type { IGORPlan } from "../parts";

/** How a reading is compared with a number in a rule. */
export type Cmp = "lt" | "le" | "gt" | "ge" | "eq" | "ne";

/** One part the person has. `ref` is stable: removing another part never renames it. */
export interface PartChoice {
  ref: string;
  /** Part card id. */
  part: string;
  /** Variant id, when the person said which one looks like theirs. */
  variant?: string;
  /** For a passive: 220R, 4.7k. */
  value?: string;
}

/** A spare part the person has in a drawer, for the fixes IGOR may add (a resistor, a capacitor). */
export interface StockChoice {
  part: string;
  variant?: string;
  value?: string;
}

/** One thing a part is told to do. `params` hold numbers only. */
export interface ActionPick {
  target: string;
  action: string;
  params?: Record<string, number>;
}

/**
 * "When <reading> <op> <value> then <actions>, otherwise <actions>".
 * `otherwise` undefined or null means nothing happens when the condition is false.
 */
export interface RuleChoice {
  id: string;
  /** Part ref of the part that senses. */
  ref: string;
  /** Reading id from that part's card. */
  reading: string;
  op: Cmp;
  value: number;
  for_ms?: number;
  then: ActionPick[];
  otherwise?: ActionPick[] | null;
}

/** "Always show these readings on this display". */
export interface ShowChoice {
  id: string;
  /** Part ref of the display. */
  target: string;
  readings: { ref: string; reading: string }[];
}

export interface Choices {
  parts: PartChoice[];
  stock: StockChoice[];
  rules: RuleChoice[];
  shows: ShowChoice[];
}

/** A card pin the draft could not wire, and why, in plain words. */
export interface Unwired {
  ref: string;
  pin: string;
  why: string;
  /** The part cannot work without this wire. False for a helper part IGOR adds itself. */
  blocking: boolean;
}

export interface Draft {
  /**
   * The honest naive plan: supply, ground, signals and behaviour. No protection parts.
   * Null when nothing could be wired (a plan needs at least one connection); `unwired` says why.
   */
  plan: IGORPlan | null;
  unwired: Unwired[];
  /** Rules and displays left out because they name a part, reading or action that does not exist. */
  dropped: string[];
}
