import fc from "fast-check";
import { describe, expect, it } from "vitest";

import { parseValue } from "../../src/parts/value/value-codec";
import type { ComponentUnit } from "../../src/parts/value/value-codec";
import { fcParams } from "./helpers/fc-config";


interface Multiplier {
  letter: string;
  exponent: number;
}

const OHM_MULTIPLIERS: readonly Multiplier[] = [
  { letter: "", exponent: 0 },
  { letter: "R", exponent: 0 },
  { letter: "k", exponent: 3 },
  { letter: "K", exponent: 3 },
  { letter: "M", exponent: 6 },
  { letter: "m", exponent: -3 },
];

const FARAD_MULTIPLIERS: readonly Multiplier[] = [
  { letter: "", exponent: 0 },
  { letter: "p", exponent: -12 },
  { letter: "n", exponent: -9 },
  { letter: "u", exponent: -6 },
  { letter: "\u00b5", exponent: -6 },
  { letter: "\u03bc", exponent: -6 },
  { letter: "m", exponent: -3 },
];

/** Decimal text of mantissa * 10^k, written without an exponent. */
function decimalText(mantissa: number, k: number): string {
  const digits = String(mantissa);
  if (k >= 0) return digits + "0".repeat(k);
  const pos = digits.length + k;
  if (pos > 0) return `${digits.slice(0, pos)}.${digits.slice(pos)}`;
  return `0.${"0".repeat(-pos)}${digits}`;
}

/** All texts that denote mantissa * 10^exponent for the given unit. */
function notations(
  mantissa: number,
  exponent: number,
  unit: ComponentUnit,
  multipliers: readonly Multiplier[],
  spaced: boolean,
): string[] {
  const symbols = unit === "ohm" ? ["", "\u03a9", "\u2126"] : ["F"];
  const texts: string[] = [];
  for (const { letter, exponent: scale } of multipliers) {
    const decimal = decimalText(mantissa, exponent - scale);
    const forms = [`${decimal}${letter}`];
    const dot = decimal.indexOf(".");
    // The multiplier letter in place of the decimal point ("4k7", "2u2").
    if (letter !== "" && dot >= 0) {
      forms.push(`${decimal.slice(0, dot)}${letter}${decimal.slice(dot + 1)}`);
    }
    for (const form of forms) {
      for (const symbol of symbols) {
        if (unit === "farad" && symbol === "" ) continue;
        texts.push(`${form}${symbol}`);
        if (spaced) {
          const letterAt = letter === "" ? -1 : form.indexOf(letter);
          texts.push(letterAt > 0 ? `${form.slice(0, letterAt)} ${form.slice(letterAt)} ${symbol}` : `${form} ${symbol}`);
        }
      }
    }
  }
  return texts;
}

const arbCase = fc.record({
  mantissa: fc.integer({ min: 1, max: 999 }),
  unit: fc.constantFrom<ComponentUnit>("ohm", "farad"),
  exponent: fc.integer({ min: -2, max: 8 }),
  spaced: fc.boolean(),
});

describe("Value_Codec notation equality", () => {
  // Feature: parts-and-schemas, Property 15: Equal values parse to ===-equal numbers regardless of notation
  // **Validates: Requirements 7.1, 7.2, 7.3, 7.4, 7.12**
  it("parses every notation of one quantity to the same === number", () => {
    fc.assert(
      fc.property(arbCase, ({ mantissa, unit, exponent, spaced }) => {
        // Farads are written around pF..uF, ohms around mR..MR.
        const base = unit === "farad" ? exponent - 10 : exponent;
        const multipliers = unit === "farad" ? FARAD_MULTIPLIERS : OHM_MULTIPLIERS;
        // Oracle: correctly rounded decimal-to-double conversion by the runtime.
        const expected = Number(`${mantissa}e${base}`);
        const texts = notations(mantissa, base, unit, multipliers, spaced);
        expect(texts.length).toBeGreaterThan(1);
        for (const text of texts) {
          const result = parseValue(text);
          expect(result.ok, `"${text}" should parse`).toBe(true);
          if (result.ok) {
            expect(result.value.unit, text).toBe(unit);
            expect(result.value.value === expected, `"${text}" -> ${result.value.value}, expected ${expected}`).toBe(true);
          }
        }
      }),
      fcParams(),
    );
  });

  it("reads 4k7, 4.7k and 4700 as the same number", () => {
    const values = ["4k7", "4.7k", "4700", "4.7 kΩ", "0.0047M"].map((t) => parseValue(t));
    for (const v of values) {
      expect(v.ok && v.value.value === 4700).toBe(true);
    }
  });
});
