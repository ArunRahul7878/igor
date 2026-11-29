"use client";
/**
 * What each tile on the shelf can do for the parts the person has now. Planning takes a moment per
 * tile, so it runs one tile at a time between frames and never blocks a tap; a tap plans again on its
 * own, so the answer to a tap never depends on this hint.
 */
import { useEffect, useMemo, useState } from "react";
import type { Choices } from "../../src/compose";
import type { RuleContext } from "../../src/rules";
import { offerFor, staticOffer } from "./verdict";
import type { Offer } from "./verdict";
import { shelfCards } from "./state";

export function useOffers(choices: Choices, context: RuleContext, board: string): Map<string, Offer> {
  const library = context.library;
  const cards = useMemo(() => shelfCards(library), [library]);
  const key = choices.parts.map((p) => `${p.ref}:${p.part}:${p.variant ?? ""}`).join("|");
  const [done, setDone] = useState<{ key: string; offers: Map<string, Offer> }>({ key: "", offers: new Map() });

  useEffect(() => {
    let cancelled = false;
    const offers = new Map<string, Offer>();
    const queue = [...cards];
    const step = () => {
      if (cancelled) return;
      const card = queue.shift();
      if (card === undefined) return;
      offers.set(card.id, offerFor(card, choices, context, board));
      setDone({ key, offers: new Map(offers) });
      setTimeout(step, 0);
    };
    const t = setTimeout(step, 30);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
    // `choices` is read when the effect runs; the key says when the parts changed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, cards, context, board]);

  return useMemo(() => {
    const out = new Map<string, Offer>();
    for (const c of cards) {
      const fixed = staticOffer(c, library);
      if (fixed !== null) out.set(c.id, fixed);
      else {
        const planned = done.offers.get(c.id);
        if (planned !== undefined) out.set(c.id, planned);
      }
    }
    return out;
  }, [cards, library, done]);
}
