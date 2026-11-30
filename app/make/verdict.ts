/**
 * What the maker offers and why, from the cards, the rules and the planner. Pure: no rule or
 * electrical logic here, only the module APIs asked in order:
 *   1. the card (does it say what it can sense or do? is its footprint measured?),
 *   2. `makePlan` (the draft and the rules' fixes), then
 *   3. `plannedBuild` (can the planner set it out on a breadboard?).
 * A choice is offered only when that whole chain succeeds for it, so nothing offered fails later.
 */
import { behaviourOptions, makePlan } from "../../src/compose";
import type { Choices, PartChoice } from "../../src/compose";
import type { IGORPartCard, Library } from "../../src/parts";
import type { RuleContext } from "../../src/rules";
import { footprintOf } from "../../src/planner";
import { viewOf } from "./plan-view";
import type { MadeView } from "./plan-view";
import { addPart, isHelper, withDefaults } from "./state";

export type Offer =
  /** Can be added now. `variant` is the version the new part starts with. */
  | { status: "ok"; variant?: string }
  /** The card does not say what the part senses or does: it works through another part. */
  | { status: "alone"; why: string }
  /** A user-imported part that IGOR can wire and check, but whose readings/actions need a plan from an AI. */
  | { status: "needs-ai"; why: string }
  /** The pin spacing of the real part has not been measured, so no bench can be set out. */
  | { status: "measure"; why: string }
  /** The rules or the planner refuse the plan with this part in it. One sentence. */
  | { status: "refused"; why: string };

const nameOf = (c: IGORPartCard): string => c.identity.short_name ?? c.identity.name;

/** True when a card lists at least one reading, or an action, or is a display. */
export function hasBehaviour(card: IGORPartCard, library: Library): boolean {
  const probe: PartChoice = { ref: "X1", part: card.id };
  const o = behaviourOptions([probe], library);
  return o.readings.length > 0 || o.actions.length > 0 || o.displays.length > 0;
}

/** A part that goes on a breadboard needs its pin spacing measured: per version, from the card. */
export function unmeasured(card: IGORPartCard, variant?: string): boolean {
  if (card.physical.mount !== "breadboard") return false;
  const ids = variant !== undefined ? [variant] : (card.variants ?? []).map((v) => v.id);
  if (ids.length === 0) return footprintOf(card, null) === null;
  return ids.every((id) => footprintOf(card, id) === null);
}

const measureWhy = (c: IGORPartCard): string => `IGOR does not know yet where the pins of the ${nameOf(c)} sit on a breadboard, so it cannot set out a bench: the real part needs measuring first.`;

/** The whole chain for one set of choices. */
export function viewFor(choices: Choices, context: RuleContext, board: string): MadeView {
  return viewOf(makePlan(choices, context, board), context);
}

/** Can this exact set of choices be made safe and set out? */
export function acceptable(choices: Choices, context: RuleContext, board: string): { ok: true } | { ok: false; why: string } {
  const key = `${board}|${JSON.stringify(choices)}`;
  const hit = memo.get(key);
  if (hit !== undefined) return hit;
  const v = viewFor(choices, context, board);
  const out: { ok: true } | { ok: false; why: string } = v.kind === "stuck" ? { ok: false, why: v.why } : { ok: true };
  if (memo.size >= 600) memo.clear();
  memo.set(key, out);
  return out;
}

/** Planning is the slow part, and the same sets of parts come round again (tap, remove, tap): the answers are kept. */
const memo = new Map<string, { ok: true } | { ok: false; why: string }>();

/** Tries adding one part (a version of it) to what the person has, with the starting rule the maker would add. */
export function tryAdd(choices: Choices, cardId: string, variant: string | undefined, context: RuleContext, board: string): { ok: true; next: Choices } | { ok: false; why: string } {
  const added = addPart(choices, context.library, cardId);
  if (added === choices) return { ok: false, why: "That is as many of these as the board has room for." };
  const last = added.parts[added.parts.length - 1];
  const picked: Choices = variant === undefined ? added : { ...added, parts: added.parts.map((p) => (p.ref === last.ref ? { ...p, variant } : p)) };
  const next = withDefaults(picked, context.library);
  const r = acceptable(next, context, board);
  return r.ok ? { ok: true, next } : r;
}

/**
 * Adds a part with the first of its versions that works (the card's default first). `usedDefault`
 * is false when the default was refused, so the person can be asked which version they have.
 */
export function addBest(choices: Choices, card: IGORPartCard, context: RuleContext, board: string): { ok: true; next: Choices; usedDefault: boolean } | { ok: false; why: string } {
  const versions = (card.variants ?? []).filter((v) => !unmeasured(card, v.id));
  const order = [...versions].sort((a, b) => Number(b.default === true) - Number(a.default === true));
  const tries: (string | undefined)[] = order.length === 0 ? [undefined] : order.map((v) => v.id);
  let first: string | null = null;
  for (const v of tries) {
    const r = tryAdd(choices, card.id, v, context, board);
    if (r.ok) return { ok: true, next: r.next, usedDefault: v === undefined || v === (card.variants ?? []).find((x) => x.default === true)?.id };
    first ??= r.why;
  }
  return { ok: false, why: first ?? "IGOR cannot make a safe plan with this part." };
}

/** What a tile says that needs no planning: a part with nothing to say, or an unmeasured footprint. */
export function staticOffer(card: IGORPartCard, library: Library): Offer | null {
  if (isHelper(card)) return { status: "alone", why: `${nameOf(card)} is a helper part: IGOR adds it where it is needed.` };
  if (!hasBehaviour(card, library)) {
    if (card.trust.origin === "user-import") {
      return {
        status: "needs-ai",
        why: `IGOR can wire and check ${nameOf(card)}, but does not know what it measures. Ask your AI for a plan that uses it.`,
      };
    }
    return { status: "alone", why: card.identity.summary };
  }
  if (unmeasured(card)) return { status: "measure", why: measureWhy(card) };
  return null;
}

/** What a tile says: can this card be added to what the person has, and if not, why not. Plans, so it takes a moment. */
export function offerFor(card: IGORPartCard, choices: Choices, context: RuleContext, board: string): Offer {
  const fixed = staticOffer(card, context.library);
  if (fixed !== null) return fixed;
  const r = addBest(choices, card, context, board);
  return r.ok ? { status: "ok" } : { status: "refused", why: r.why };
}

/** For a part already chosen: which of its versions work, and for the others, why not. */
export function versionOffers(choices: Choices, ref: string, context: RuleContext, board: string): Map<string, { ok: true } | { ok: false; why: string }> {
  const out = new Map<string, { ok: true } | { ok: false; why: string }>();
  const part = choices.parts.find((p) => p.ref === ref);
  const card = part === undefined ? undefined : context.library.partCards.get(part.part)?.card;
  if (part === undefined || card === undefined) return out;
  for (const v of card.variants ?? []) {
    if (unmeasured(card, v.id)) {
      out.set(v.id, { ok: false, why: measureWhy(card) });
      continue;
    }
    const trial: Choices = { ...choices, parts: choices.parts.map((p) => (p.ref === ref ? { ...p, variant: v.id } : p)) };
    out.set(v.id, acceptable(trial, context, board));
  }
  return out;
}

/** The chosen part a refusal is about, when the rules or the draft name one. */
export function culpritOf(view: MadeView, choices: Choices): string | null {
  if (view.kind !== "stuck") return null;
  const have = new Set(choices.parts.map((p) => p.ref));
  const m = view.made;
  const refs = m.ok ? [...(m.blockers[0]?.refs ?? []), ...m.draft.unwired.filter((u) => u.blocking).map((u) => u.ref)] : m.draft.unwired.map((u) => u.ref);
  return refs.find((r) => have.has(r)) ?? null;
}
