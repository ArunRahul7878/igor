/**
 * Part cards carried in a plan link (built by a Claude agent on 4 December 2026, outside any Kiro spec). Decides,
 * for each unknown part of a plan opened from a link, whether the link offers a card for it. Pure.
 *
 * Safety rules:
 * - A card whose id, name or alias is already in the site's library is never offered: a link cannot replace or
 *   shadow a library part.
 * - A card is offered only for an unknown part of this plan whose part id is the card's id. Any other card is
 *   ignored.
 * - An offered card is not the card from the link. It is the own part `ownCardFromLinkedCard` makes, through the
 *   same sketch check and card mapper as a part added by hand, and it is used only after the person clicks.
 */
import { ownCardFromLinkedCard } from "../../src/ownparts";
import type { IGORPartCard, IGORPlan, Library, SchemaValidator } from "../../src/parts";

/** What the link's `parts` value gave, as /check holds it. */
export type LinkPartsState =
  | { kind: "loading" }
  | { kind: "unreadable"; sentence: string }
  | { kind: "read"; cards: ReadonlyArray<Record<string, unknown>> };

export type LinkCardOffer =
  | { ok: true; card: IGORPartCard }
  | { ok: false; reason: string };

export const PARTS_UNREADABLE_SENTENCE =
  "The part data in this link could not be read, so IGOR checked the plan without it.";
export const NO_INFLATE_SENTENCE =
  "This browser cannot open the part data in this link, so IGOR checked the plan without it.";
const IN_LIBRARY_REASON = "IGOR's library already has a part with that name, so a link cannot bring a card for it.";

const fold = (s: string): string => s.trim().toLowerCase();

/** Every id, name and alias in `library`, folded. */
export function libraryNames(library: Library): Set<string> {
  const names = new Set<string>();
  for (const [id, entry] of library.partCards) {
    names.add(fold(id));
    const identity = entry.card.identity;
    if (typeof identity?.name === "string") names.add(fold(identity.name));
    for (const a of identity?.aliases ?? []) if (typeof a === "string") names.add(fold(a));
  }
  return names;
}

/** True when the carried card's id, name or any alias is already in the library. */
export function shadowsLibrary(card: Record<string, unknown>, names: ReadonlySet<string>): boolean {
  const own: string[] = [];
  if (typeof card.id === "string") own.push(card.id);
  const identity = card.identity;
  if (typeof identity === "object" && identity !== null && !Array.isArray(identity)) {
    const { name, aliases } = identity as { name?: unknown; aliases?: unknown };
    if (typeof name === "string") own.push(name);
    if (Array.isArray(aliases)) for (const a of aliases) if (typeof a === "string") own.push(a);
  }
  return own.some((s) => names.has(fold(s)));
}

/**
 * The offer for each of `unknownRefs` that the link has a card for. A ref with no matching card is left out.
 * `library` is the library the plan was checked with (the site's library plus the person's own parts). `takenIds`
 * are the ids a new own part must avoid, the same set the "Add this part" box passes (the built-in ids).
 */
export function linkCardOffers(
  plan: IGORPlan,
  unknownRefs: readonly string[],
  cards: ReadonlyArray<Record<string, unknown>>,
  library: Library,
  validator: SchemaValidator,
  draftedOn: string,
  takenIds: ReadonlySet<string>,
): Map<string, LinkCardOffer> {
  const offers = new Map<string, LinkCardOffer>();
  if (cards.length === 0) return offers;
  const names = libraryNames(library);
  for (const ref of unknownRefs) {
    const entry = plan.parts.find((p) => p.ref === ref);
    if (entry === undefined || typeof entry.part !== "string" || library.partCards.has(entry.part)) continue;
    const card = cards.find((c) => c.id === entry.part);
    if (card === undefined) continue;
    if (shadowsLibrary(card, names)) {
      offers.set(ref, { ok: false, reason: IN_LIBRARY_REASON });
      continue;
    }
    // The pin names this plan wires on the part: a pin the card marks not connected must not be one of them.
    const wired = new Set<string>();
    for (const c of plan.connections ?? []) {
      for (const ep of [c.from, c.to]) if (typeof ep === "string" && ep.startsWith(`${ref}.`)) wired.add(ep.slice(ref.length + 1).trim().toLowerCase());
    }
    const made = ownCardFromLinkedCard(card, { validator, draftedOn, takenIds, wired });
    offers.set(ref, made.ok ? { ok: true, card: made.card } : { ok: false, reason: made.reason });
  }
  return offers;
}

/** The consent sentence shown in the unknown part's box. Fixed wording: no text from the link is shown in it. */
export const LINK_CARD_SENTENCE =
  "This link brings a card for it. The card was made outside IGOR and is not hand-checked. IGOR will treat it as your own part.";
