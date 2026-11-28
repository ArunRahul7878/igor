import fc from "fast-check";
import { describe, expect, it } from "vitest";

import type { IGORPartCard, Pin } from "../../src/parts/generated/part-card";
import { resolvePin } from "../../src/parts/pins/pin-resolver";
import { arbCard } from "./arbitraries";
import { fcParams } from "./helpers/fc-config";

interface Scope {
  variantId: string | null;
}

/** The pin list a scope searches, taken from the given (cloned) card. */
function pinsOf(card: IGORPartCard, scope: Scope): Pin[] {
  const variants = card.variants ?? [];
  if (scope.variantId === null) {
    for (const v of variants) if (v.default === true && v.pins !== undefined) return v.pins;
    return card.pins;
  }
  for (const v of variants) if (v.id === scope.variantId) return v.pins ?? card.pins;
  return card.pins;
}

function scopesOf(card: IGORPartCard): Scope[] {
  const scopes: Scope[] = [{ variantId: null }];
  for (const v of card.variants ?? []) scopes.push({ variantId: v.id });
  return scopes;
}

function distinctIds(pins: readonly Pin[]): string[] {
  const out: string[] = [];
  for (const p of pins) if (!out.includes(p.id)) out.push(p.id);
  return out;
}

/** Every name any pin anywhere on the card answers to, lower-cased. */
function allNames(card: IGORPartCard): Set<string> {
  const lists: Pin[][] = [card.pins];
  for (const v of card.variants ?? []) if (v.pins !== undefined) lists.push(v.pins);
  const names = new Set<string>();
  for (const list of lists) {
    for (const p of list) {
      names.add(p.id.toLowerCase());
      names.add(p.label.toLowerCase());
      for (const l of p.label_variants ?? []) names.add(l.toLowerCase());
    }
  }
  return names;
}

/** Spellings of a token: case and surrounding whitespace vary, the letters do not. */
function arbSpelling(token: string): fc.Arbitrary<string> {
  return fc
    .tuple(
      fc.constantFrom((s: string) => s, (s: string) => s.toUpperCase(), (s: string) => s.toLowerCase()),
      fc.constantFrom("", " ", "\t", "  "),
      fc.constantFrom("", " ", "\n"),
    )
    .map(([f, lead, trail]) => `${lead}${f(token)}${trail}`);
}

const TOKEN_CHARS = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789".split("");

/** A token no pin on the card can match, whatever the tier. */
const arbFreshToken = (card: IGORPartCard): fc.Arbitrary<string> => {
  const taken = allNames(card);
  return fc
    .array(fc.constantFrom(...TOKEN_CHARS), { minLength: 1, maxLength: 8 })
    .map((chars) => `zz${chars.join("")}`)
    .filter((t) => !taken.has(t.toLowerCase()));
};

/**
 * One generated card feeds all three outcomes in a run, because card generation dominates the cost.
 * Each outcome has its own case: a scope, a fresh token, a spelling, a tier and the sharing pins.
 */
const arbCase = arbCard().chain((card) =>
  fc.constantFrom(...scopesOf(card)).chain((scope) => {
    const count = pinsOf(card, scope).length;
    return fc
      .tuple(
        arbFreshToken(card),
        fc.constantFrom<"label" | "label_variants">("label", "label_variants"),
        fc.uniqueArray(fc.integer({ min: 0, max: count - 1 }), { minLength: 0, maxLength: count }),
        fc
          .array(fc.constantFrom(...TOKEN_CHARS), { minLength: 1, maxLength: 8 })
          .map((chars) => `x-${chars.join("").toLowerCase()}`),
        fc.constantFrom(...card.pins),
      )
      .chain(([token, tier, indices, unknownSuffix, anyPin]) =>
        arbSpelling(token).map((spelling) => ({
          card,
          scope,
          token,
          tier,
          indices,
          spelling,
          unknownVariantId: unknownSuffix,
          anyPin,
        })),
      );
  }),
);

describe("pin resolution, ambiguity and not-found", () => {
  // Feature: parts-and-schemas, Property 12: Pin resolution reports ambiguity and not-found correctly
  // **Validates: Requirements 6.8, 6.9, 6.10**
  it("reports ambiguous, not-found and unknown-variant with exactly the right ids", () => {
    let ambiguousRuns = 0;
    fc.assert(
      fc.property(arbCase, (c) => {
        const { card, scope, token, tier, indices, spelling } = c;

        // 6.9: a name that matches nothing lists every pin id of the pin list in use.
        const missing = resolvePin(card, scope.variantId, spelling);
        expect(missing.kind).toBe("not-found");
        if (missing.kind === "not-found") {
          expect([...missing.validPinIds].sort()).toEqual(distinctIds(pinsOf(card, scope)).sort());
        }

        // 6.10: an unknown variant id lists every variant id of the card.
        const known = (card.variants ?? []).map((v) => v.id);
        if (!known.includes(c.unknownVariantId)) {
          const unknown = resolvePin(card, c.unknownVariantId, c.anyPin.id);
          expect(unknown.kind).toBe("unknown-variant");
          if (unknown.kind === "unknown-variant") expect(unknown.validVariantIds).toEqual(known);
        }

        // 6.8: two or more pins sharing a name at one tier are all listed, and none is chosen.
        const clone = structuredClone(card);
        const pins = pinsOf(clone, scope);
        const sharers: string[] = [];
        for (const i of indices) {
          if (tier === "label") pins[i].label = token;
          else pins[i].label_variants = [...(pins[i].label_variants ?? []), token];
          if (!sharers.includes(pins[i].id)) sharers.push(pins[i].id);
        }
        const result = resolvePin(clone, scope.variantId, spelling);
        if (sharers.length >= 2) {
          ambiguousRuns += 1;
          expect(result.kind).toBe("ambiguous");
          if (result.kind === "ambiguous") expect([...result.pinIds].sort()).toEqual([...sharers].sort());
        } else if (sharers.length === 1) {
          expect(result).toEqual({ kind: "found", pinId: sharers[0] });
        } else {
          expect(result.kind).toBe("not-found");
        }
      }),
      fcParams(),
    );
    expect(ambiguousRuns).toBeGreaterThan(0);
  }, 60000);
});
