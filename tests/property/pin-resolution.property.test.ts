import fc from "fast-check";
import { describe, expect, it } from "vitest";

import type { IGORPartCard, Pin } from "../../src/parts/generated/part-card";
import { resolvePin } from "../../src/parts/pins/pin-resolver";
import { arbCard, arbPinName } from "./arbitraries";
import { fcParams } from "./helpers/fc-config";

interface Scope {
  variantId: string | null;
  pins: readonly Pin[];
}

/** Every variant scope of a card, plus the null (default) scope, with the pins that apply. */
function scopesOf(card: IGORPartCard): Scope[] {
  const variants = card.variants ?? [];
  let defaultPins: readonly Pin[] = card.pins;
  for (const v of variants) {
    if (v.default === true && v.pins !== undefined) {
      defaultPins = v.pins;
      break;
    }
  }
  const scopes: Scope[] = [{ variantId: null, pins: defaultPins }];
  for (const v of variants) {
    scopes.push({ variantId: v.id, pins: v.pins ?? card.pins });
  }
  return scopes;
}

/** Naive oracle: the first of id, label, label variant that matches anything decides. */
function oracleIds(pins: readonly Pin[], rawName: string): string[] {
  const want = rawName.replace(/^\s+/, "").replace(/\s+$/, "").toLowerCase();
  const tiers: Array<(p: Pin) => string[]> = [
    (p) => [p.id],
    (p) => [p.label],
    (p) => p.label_variants ?? [],
  ];
  for (const names of tiers) {
    const hits: string[] = [];
    for (const p of pins) {
      let hit = false;
      for (const n of names(p)) if (n.toLowerCase() === want) hit = true;
      if (hit && !hits.includes(p.id)) hits.push(p.id);
    }
    if (hits.length > 0) return hits;
  }
  return [];
}

/** A card, one of its scopes, one pin in that scope and a way of writing one of that pin's names. */
const arbCase = arbCard()
  .chain((card) => {
    const scopes = scopesOf(card);
    return fc.constantFrom(...scopes).chain((scope) =>
      fc.constantFrom(...scope.pins).chain((pin) =>
        arbPinName(pin).map((name) => ({ card, scope, pin, name })),
      ),
    );
  });

describe("pin resolution", () => {
  // Feature: parts-and-schemas, Property 10: Pin resolution finds the right pin for every name, in every case
  // **Validates: Requirements 6.1, 6.2, 6.3, 6.4, 6.5, 6.6, 6.7, 6.11, 12.1, 12.3, 12.4**
  it("finds the pin for any id, label or label variant in any case and padding", () => {
    let unambiguous = 0;
    fc.assert(
      fc.property(arbCase, ({ card, scope, pin, name }) => {
        const result = resolvePin(card, scope.variantId, name);
        const expected = oracleIds(scope.pins, name);
        expect(expected.length).toBeGreaterThan(0);
        if (expected.length === 1) {
          unambiguous += 1;
          expect(result).toEqual({ kind: "found", pinId: expected[0] });
        } else {
          expect(result.kind).toBe("ambiguous");
          if (result.kind === "ambiguous") expect([...result.pinIds].sort()).toEqual([...expected].sort());
        }
        // The pin the name was written for is always among the candidates.
        const candidates = result.kind === "found" ? [result.pinId] : result.kind === "ambiguous" ? result.pinIds : [];
        if (expected.includes(pin.id)) expect(candidates).toContain(pin.id);
      }),
      fcParams(),
    );
    expect(unambiguous).toBeGreaterThan(0);
  });
});
