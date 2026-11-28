import fc from "fast-check";
import { describe, expect, it } from "vitest";

import type { IGORPartCard, Pin } from "../../src/parts/generated/part-card";
import { resolvePin } from "../../src/parts/pins/pin-resolver";
import { arbCard } from "./arbitraries";
import { arbPinName } from "./arbitraries/pin-name";
import { fcParams } from "./helpers/fc-config";

/** Every name a pin answers to, lower-cased. */
function nameSet(pin: Pin): Set<string> {
  return new Set([pin.id, pin.label, ...(pin.label_variants ?? [])].map((n) => n.toLowerCase()));
}

function disjoint(a: Pin, b: Pin): boolean {
  const names = nameSet(a);
  for (const n of nameSet(b)) if (names.has(n)) return false;
  return true;
}

interface Scenario {
  card: IGORPartCard;
  variantId: string | null;
  pins: Pin[];
}

/** Each way of resolving on this card, with the pin list that way must search. */
function scenarios(card: IGORPartCard): Scenario[] {
  const variants = card.variants ?? [];
  const defaultVariant = variants.find((v) => v.default === true);
  const out: Scenario[] = [
    { card, variantId: null, pins: defaultVariant?.pins ?? card.pins },
  ];
  for (const v of variants) out.push({ card, variantId: v.id, pins: v.pins ?? card.pins });
  return out;
}

/** A scenario, two distinct pins with disjoint names, and a spelling of a name of each. */
function disjointPairs(pins: Pin[]): Array<[Pin, Pin]> {
  const pairs: Array<[Pin, Pin]> = [];
  for (const a of pins) {
    for (const b of pins) {
      if (a.id !== b.id && disjoint(a, b)) pairs.push([a, b]);
    }
  }
  return pairs;
}

const arbCase = arbCard()
  .chain((card) => fc.constantFrom(...scenarios(card)))
  .filter((scenario) => disjointPairs(scenario.pins).length > 0)
  .chain((scenario) =>
    fc
      .constantFrom(...disjointPairs(scenario.pins))
      .chain(([a, b]) =>
        fc.tuple(arbPinName(a), arbPinName(b)).map(([nameA, nameB]) => ({ scenario, a, b, nameA, nameB })),
      ),
  );

describe("pin resolution with disjoint names", () => {
  it("never confuses two pins whose names share nothing", () => {
    // Feature: parts-and-schemas, Property 11: Pin resolution never confuses two pins with disjoint names
    // **Validates: Requirements 12.2**
    fc.assert(
      fc.property(arbCase, ({ scenario, a, b, nameA, nameB }) => {
        const check = (name: string, own: Pin, other: Pin): void => {
          const result = resolvePin(scenario.card, scenario.variantId, name);
          const folded = name.trim().toLowerCase();
          const carriesName = (id: string): boolean => {
            const pin = scenario.pins.find((p) => p.id === id);
            return pin !== undefined && nameSet(pin).has(folded);
          };
          // The name is never matched to the other pin, and every pin returned really carries it.
          // A third pin may share the name and win on id before label, so `own` need not be returned.
          if (result.kind === "found") {
            expect(result.pinId).not.toBe(other.id);
            expect(carriesName(result.pinId)).toBe(true);
          } else {
            expect(result.kind).toBe("ambiguous");
            if (result.kind === "ambiguous") {
              expect(result.pinIds).not.toContain(other.id);
              expect(result.pinIds.every(carriesName)).toBe(true);
            }
          }
          // With no third pin sharing the name, the answer is exactly the pin it belongs to.
          const owners = scenario.pins.filter((p) => nameSet(p).has(folded)).map((p) => p.id);
          if (owners.length === 1) expect(result).toEqual({ kind: "found", pinId: own.id });
        };
        check(nameA, a, b);
        check(nameB, b, a);
      }),
      fcParams(),
    );
  }, 60000);
});
