/**
 * Random part selections from the real library, and random valid behaviours built from
 * `behaviourOptions` (so they use only readings and actions the cards declare).
 */
import fc from "fast-check";
import type { IGORPartCard, Library } from "../../../src/parts";
import { behaviourOptions, nextRef, pickOf, undoOf } from "../../../src/compose";
import type { Choices, PartChoice, RuleChoice, ShowChoice } from "../../../src/compose";

export interface Selection {
  /** Index into the sorted card list, and an index into the card's variants plus "none". */
  picks: { card: number; variant: number }[];
}

const OPS = ["lt", "le", "gt", "ge", "eq", "ne"] as const;

export interface RuleSeed {
  reading: number;
  action: number;
  op: number;
  frac: number;
  undo: boolean;
}

export interface ChoiceSeed {
  picks: { card: number; variant: number }[];
  rules: RuleSeed[];
  show: boolean;
}

export function arbChoiceSeed(maxParts: number, minParts = 1): fc.Arbitrary<ChoiceSeed> {
  return fc.record({
    picks: fc.array(fc.record({ card: fc.nat(60), variant: fc.nat(6) }), { minLength: minParts, maxLength: maxParts }),
    rules: fc.array(
      fc.record({ reading: fc.nat(30), action: fc.nat(30), op: fc.nat(5), frac: fc.double({ min: 0, max: 1, noNaN: true }), undo: fc.boolean() }),
      { maxLength: 3 },
    ),
    show: fc.boolean(),
  });
}

export function cardsOf(library: Library): IGORPartCard[] {
  return [...library.partCards.values()].map((e) => e.card).sort((a, b) => (a.id < b.id ? -1 : 1));
}

/** Turns a seed into choices. `skip` lets a test leave out cards (for example those with bridge pins). */
export function choicesFrom(seed: ChoiceSeed, library: Library, skip: (c: IGORPartCard) => boolean = () => false): Choices {
  const cards = cardsOf(library).filter((c) => !skip(c));
  const parts: PartChoice[] = [];
  for (const p of seed.picks) {
    const card = cards[p.card % cards.length];
    const ref = nextRef(parts, library, card.id);
    if (ref === null) continue;
    const variants = card.variants ?? [];
    const v = variants.length === 0 ? undefined : p.variant % (variants.length + 1) === variants.length ? undefined : variants[p.variant % (variants.length + 1)].id;
    parts.push({ ref, part: card.id, ...(v === undefined ? {} : { variant: v }) });
  }
  const opts = behaviourOptions(parts, library);
  const rules: RuleChoice[] = [];
  seed.rules.forEach((s, i) => {
    if (opts.readings.length === 0 || opts.actions.length === 0) return;
    const r = opts.readings[s.reading % opts.readings.length];
    const a = opts.actions[s.action % opts.actions.length];
    const lo = r.min ?? 0;
    const hi = r.max ?? 100;
    const undo = s.undo ? undoOf(a, opts.actions) : null;
    rules.push({
      id: `r${String(i + 1)}`,
      ref: r.ref,
      reading: r.reading,
      op: OPS[s.op % OPS.length],
      value: Math.round((lo + s.frac * (hi - lo)) * 10) / 10,
      then: [pickOf(a)],
      ...(undo === null ? {} : { otherwise: [pickOf(undo)] }),
    });
  });
  const shows: ShowChoice[] = [];
  if (seed.show && opts.displays.length > 0) {
    const readings = opts.readings.slice(0, 3).map((r) => ({ ref: r.ref, reading: r.reading }));
    if (readings.length > 0) shows.push({ id: "s1", target: opts.displays[0].ref, readings });
  }
  return { parts, stock: [], rules, shows };
}
