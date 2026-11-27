import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  formatValue,
  parseValue,
  type ComponentUnit,
  type ComponentValue,
} from "../../src/parts/value/value-codec";

import { fcParams } from "./helpers/fc-config";

// Seed comes from IGOR_PBT_SEED so a CI failure can be replayed.
const params = fcParams();

const MICRO_SIGN = "\u00b5";
const OHM_SIGN = "\u2126";
const GREEK_OMEGA = "\u03a9";

/** Exponent range of a representable value, per unit. */
const EXPONENT_RANGE: Readonly<Record<ComponentUnit, readonly [number, number]>> = {
  ohm: [-2, 8],
  farad: [-12, -3],
  henry: [-9, 0],
};

/** Value = mantissa (1 to 999) times 10^exponent, built like the codec builds it. */
function arbComponentValue(): fc.Arbitrary<ComponentValue> {
  return fc
    .constantFrom<ComponentUnit>("ohm", "farad", "henry")
    .chain((unit) => {
      const [lo, hi] = EXPONENT_RANGE[unit];
      return fc.tuple(fc.integer({ min: 1, max: 999 }), fc.integer({ min: lo, max: hi })).map(
        ([mantissa, exponent]): ComponentValue => ({
          unit,
          value: exponent >= 0 ? mantissa * 10 ** exponent : mantissa / 10 ** -exponent,
        }),
      );
    });
}

const arbWhitespace = fc.constantFrom("", "", " ");

/** Texts of the forms the spec lists; only those the codec accepts are kept. */
const arbAcceptedValueText: fc.Arbitrary<string> = fc
  .record({
    int: fc.integer({ min: 0, max: 999 }),
    frac: fc.option(fc.integer({ min: 0, max: 99 }).map(String), { nil: undefined }),
    letter: fc.constantFrom("R", "k", "K", "M", "m", "p", "n", "u", MICRO_SIGN, ""),
    symbol: fc.constantFrom("", OHM_SIGN, GREEK_OMEGA, "F", "H"),
    decimalLetter: fc.boolean(),
    ws1: arbWhitespace,
    ws2: arbWhitespace,
  })
  .map(({ int, frac, letter, symbol, decimalLetter, ws1, ws2 }) => {
    const number =
      frac === undefined
        ? String(int)
        : decimalLetter
          ? `${int}${letter}${frac}`
          : `${int}.${frac}`;
    const body = frac !== undefined && decimalLetter ? number : `${number}${ws1}${letter}`;
    return `${body}${ws2}${symbol}`;
  })
  .filter((text) => parseValue(text).ok);

describe("value codec round trip", () => {
  // Feature: parts-and-schemas, Property 13: Value parsing and formatting round-trip
  // Validates: Requirements 7.10
  it("parsing the formatted text of a value returns the same value", () => {
    fc.assert(
      fc.property(arbComponentValue(), (original) => {
        const text = formatValue(original);
        const parsed = parseValue(text);
        expect(parsed.ok).toBe(true);
        if (parsed.ok) {
          expect(parsed.value.unit).toBe(original.unit);
          expect(parsed.value.value).toBe(original.value);
        }
      }),
      params,
    );
  });

  // Feature: parts-and-schemas, Property 13: Value parsing and formatting round-trip
  // Validates: Requirements 7.11
  it("formatting an accepted text is stable and idempotent", () => {
    fc.assert(
      fc.property(arbAcceptedValueText, (input) => {
        const first = parseValue(input);
        expect(first.ok).toBe(true);
        if (!first.ok) return;
        const canonical = formatValue(first.value);
        const second = parseValue(canonical);
        expect(second.ok).toBe(true);
        if (!second.ok) return;
        expect(second.value).toEqual(first.value);
        expect(formatValue(second.value)).toBe(canonical);
      }),
      params,
    );
  });
});
