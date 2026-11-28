import fc from "fast-check";
import {
  parseValue,
  type ComponentUnit,
  type ComponentValue,
} from "../../../src/parts/value/value-codec";

const MICRO_SIGN = "\u00b5";
const OHM_SIGN = "\u2126";
const GREEK_OMEGA = "\u03a9";

/** Exponent range of a representable value, per unit. */
const EXPONENT_RANGE: Readonly<Record<ComponentUnit, readonly [number, number]>> = {
  ohm: [-2, 8],
  farad: [-12, -3],
  henry: [-9, 0],
};

/** Value = mantissa (1 to 999) times 10^exponent, built the way the codec builds it. */
export function arbComponentValue(
  units: readonly ComponentUnit[] = ["ohm", "farad", "henry"],
): fc.Arbitrary<ComponentValue> {
  return fc.constantFrom(...units).chain((unit) => {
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

/** Texts in the notations the spec lists; only texts the codec accepts are kept. */
export function arbValueText(): fc.Arbitrary<string> {
  return fc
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
        frac === undefined ? String(int) : decimalLetter ? `${int}${letter}${frac}` : `${int}.${frac}`;
      const body = frac !== undefined && decimalLetter ? number : `${number}${ws1}${letter}`;
      return `${body}${ws2}${symbol}`;
    })
    .filter((text) => parseValue(text).ok);
}
