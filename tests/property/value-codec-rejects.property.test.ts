import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { parseValue } from "../../src/parts/value/value-codec";
import { fcParams } from "./helpers/fc-config";

// Feature: parts-and-schemas, Property 14: Value parsing never throws and rejects invalid or out-of-range text
// **Validates: Requirements 7.8, 7.9**

const params = fcParams();
const seed = params.seed;

/** A rejection keeps the original text and gives a reason. */
function expectRejected(text: string): void {
  let result: ReturnType<typeof parseValue> | undefined;
  expect(() => {
    result = parseValue(text);
  }).not.toThrow();
  expect(result).toBeDefined();
  if (result === undefined || result.ok) {
    throw new Error(`expected rejection of ${JSON.stringify(text)}, got ${JSON.stringify(result)} (seed ${String(seed)})`);
  }
  expect(result.input).toBe(text);
  expect(result.reason.length).toBeGreaterThan(0);
}

const digit = fc.constantFrom(..."0123456789".split(""));
const nonZeroDigit = fc.constantFrom(..."123456789".split(""));
const ohmSuffix = fc.constantFrom("", "R", "k", "K", "M", "\u03a9", "kΩ", "MΩ");
const anySuffix = fc.constantFrom("", "R", "k", "M", "p", "n", "u", "\u00b5", "m", "F", "pF", "nF", "uF", "\u03a9");
const spaces = fc.constantFrom("", " ", "  ", "\t");

/** 1 to 3 significant digits, valid on its own. */
const smallMantissa = fc.integer({ min: 1, max: 999 }).map(String);

/** 4 to 8 digits, first and last non-zero, so it has more than 3 significant digits. */
const longMantissa = fc
  .tuple(nonZeroDigit, fc.array(digit, { minLength: 2, maxLength: 6 }), nonZeroDigit)
  .map(([first, middle, last]) => first + middle.join("") + last);

describe("Property 14: Value parsing never throws and rejects invalid or out-of-range text", () => {
  it("never throws on arbitrary text and always returns a well-formed result", () => {
    fc.assert(
      fc.property(fc.oneof(fc.string(), fc.string({ unit: "binary" }), fc.string({ unit: "grapheme" })), (text) => {
        const result = parseValue(text);
        if (result.ok) {
          expect(Number.isFinite(result.value.value)).toBe(true);
          expect(result.value.value).toBeGreaterThan(0);
        } else {
          expect(result.input).toBe(text);
          expect(result.reason.length).toBeGreaterThan(0);
        }
      }),
      params,
    );
  });

  it("rejects empty and whitespace-only text", () => {
    fc.assert(
      fc.property(fc.array(fc.constantFrom(" ", "\t", "\n", "\u00a0"), { maxLength: 6 }).map((a) => a.join("")), (text) => {
        expectRejected(text);
      }),
      params,
    );
  });

  it("rejects negative values", () => {
    fc.assert(
      fc.property(spaces, smallMantissa, ohmSuffix, (pad, mantissa, suffix) => {
        expectRejected(`${pad}-${mantissa}${suffix}`);
        expectRejected(`-${pad}${mantissa}${suffix}`);
      }),
      params,
    );
  });

  it("rejects zero in any notation", () => {
    const zeroRun = fc.integer({ min: 1, max: 3 }).map((n) => "0".repeat(n));
    fc.assert(
      fc.property(zeroRun, zeroRun, anySuffix, fc.boolean(), (a, b, suffix, useDot) => {
        const body = useDot ? `${a}.${b}` : a;
        expectRejected(`${body}${suffix}`);
        expectRejected(`${a}${suffix || "k"}${b}`);
      }),
      params,
    );
  });

  it("rejects non-finite tokens", () => {
    const token = fc.constantFrom("NaN", "nan", "Infinity", "-Infinity", "+Infinity", "inf", "-inf", "INF", "1/0", "1e999");
    fc.assert(
      fc.property(token, ohmSuffix, (t, suffix) => {
        expectRejected(t);
        expectRejected(`${t}${suffix}`);
      }),
      params,
    );
  });

  it("rejects mantissas with more than 3 significant digits", () => {
    fc.assert(
      fc.property(
        longMantissa,
        fc.integer({ min: 1, max: 7 }),
        ohmSuffix,
        fc.constantFrom("plain", "point", "letter"),
        (mantissa, cut, suffix, form) => {
          const at = Math.min(cut, mantissa.length - 1);
          const head = mantissa.slice(0, at);
          const tail = mantissa.slice(at);
          if (form === "plain") expectRejected(`${mantissa}${suffix}`);
          else if (form === "point") expectRejected(`${head}.${tail}${suffix}`);
          else expectRejected(`${head}k${tail}`);
        },
      ),
      params,
    );
  });

  it("rejects text with a valid value followed by trailing garbage", () => {
    const garbage = fc.constantFrom("!", "?", "#", "x1", "kk", "k7k", "..", "--", "e", "ohms", "\u0000");
    fc.assert(
      fc.property(smallMantissa, ohmSuffix, garbage, (mantissa, suffix, junk) => {
        expectRejected(`${mantissa}${suffix}${junk}`);
      }),
      params,
    );
  });
});
