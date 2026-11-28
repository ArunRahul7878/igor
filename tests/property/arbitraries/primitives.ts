import fc from "fast-check";

/**
 * Small building blocks shared by the document arbitraries.
 * Every generator here produces values that satisfy the schemas in data/schemas.
 * Optional properties are left out (never set to undefined) so documents survive JSON.
 */

const LOWER_ALNUM = "abcdefghijklmnopqrstuvwxyz0123456789".split("");
const ASCII_ALNUM = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789".split("");
const UPPER_ALNUM = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789".split("");

/** Letters outside ASCII that have a simple one-to-one upper/lower case mapping. */
export const NON_ASCII_LETTERS: readonly string[] = ["é", "ü", "ñ", "å", "ö", "λ"];

// Built once: the document arbitraries call arbText() inside chains, and rebuilding
// these unit arbitraries on every sample dominated the generation time.
const TEXT_UNIT: fc.Arbitrary<string> = fc.oneof(
  { weight: 8, arbitrary: fc.constantFrom(...ASCII_ALNUM, " ", ".", ",", "-", "+", "_") },
  { weight: 1, arbitrary: fc.constantFrom(...NON_ASCII_LETTERS, "µ", "Ω", "→") },
);
const NON_EMPTY_TEXT_UNIT: fc.Arbitrary<string> = fc.oneof(
  { weight: 8, arbitrary: fc.constantFrom(...ASCII_ALNUM, ".", "-") },
  { weight: 1, arbitrary: fc.constantFrom(...NON_ASCII_LETTERS, "µ", "Ω") },
);
const textCache = new Map<number, fc.Arbitrary<string>>();
const nonEmptyTextCache = new Map<number, fc.Arbitrary<string>>();

/** Free text with a few non-ASCII characters. May be empty. */
export function arbText(maxLength = 20): fc.Arbitrary<string> {
  let arb = textCache.get(maxLength);
  if (arb === undefined) {
    arb = fc.string({ unit: TEXT_UNIT, maxLength });
    textCache.set(maxLength, arb);
  }
  return arb;
}

/** Free text with at least one character. */
export function arbNonEmptyText(maxLength = 20): fc.Arbitrary<string> {
  let arb = nonEmptyTextCache.get(maxLength);
  if (arb === undefined) {
    arb = fc.string({ unit: NON_EMPTY_TEXT_UNIT, minLength: 1, maxLength });
    nonEmptyTextCache.set(maxLength, arb);
  }
  return arb;
}

/** Lower-case kebab-case identifier, as in common.schema.json#/$defs/id. */
export const arbId: fc.Arbitrary<string> = fc
  .array(fc.string({ unit: fc.constantFrom(...LOWER_ALNUM), minLength: 1, maxLength: 6 }), {
    minLength: 1,
    maxLength: 3,
  })
  .map((segments) => segments.join("-"));

/** Identifier that is never the reserved plan part name "unknown". */
export const arbCardId: fc.Arbitrary<string> = arbId.filter((id) => id !== "unknown");

/** A finite number with at most one decimal digit; always survives a JSON round trip. */
export const arbNumber: fc.Arbitrary<number> = fc.integer({ min: 0, max: 5000 }).map((n) => n / 10);

export const arbNullableNumber: fc.Arbitrary<number | null> = fc.option(arbNumber, { nil: null });

/** Whole number in 0..N for counts. */
export function arbCount(max = 100): fc.Arbitrary<number> {
  return fc.integer({ min: 0, max });
}

/** One byte as upper-case hex, e.g. 0x3C. */
export const arbHexByte: fc.Arbitrary<string> = fc
  .integer({ min: 0, max: 255 })
  .map((n) => `0x${n.toString(16).toUpperCase().padStart(2, "0")}`);

/** Calendar date in YYYY-MM-DD form (day capped at 28 so every month is valid). */
export const arbDate: fc.Arbitrary<string> = fc
  .tuple(
    fc.integer({ min: 2020, max: 2035 }),
    fc.integer({ min: 1, max: 12 }),
    fc.integer({ min: 1, max: 28 }),
  )
  .map(([y, m, d]) => `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`);

/** An absolute http(s) URL. */
export const arbUrl: fc.Arbitrary<string> = fc
  .tuple(fc.constantFrom("http", "https"), fc.string({ unit: fc.constantFrom(...LOWER_ALNUM), minLength: 1, maxLength: 8 }))
  .map(([scheme, slug]) => `${scheme}://example.com/${slug}`);

/** Pin id: letters, digits, `+`, `-`, `_` (the pattern in part-card.schema.json). */
export const arbPinId: fc.Arbitrary<string> = fc.string({
  unit: fc.oneof(
    { weight: 6, arbitrary: fc.constantFrom(...ASCII_ALNUM) },
    { weight: 2, arbitrary: fc.constantFrom("+", "-", "_") },
  ),
  minLength: 1,
  maxLength: 6,
});

/** Printed label: no whitespace, may hold digits, `+`, `-`, `_` and non-ASCII letters. */
export const arbPinLabel: fc.Arbitrary<string> = fc.string({
  unit: fc.oneof(
    { weight: 6, arbitrary: fc.constantFrom(...ASCII_ALNUM) },
    { weight: 2, arbitrary: fc.constantFrom("+", "-", "_") },
    { weight: 1, arbitrary: fc.constantFrom(...NON_ASCII_LETTERS) },
  ),
  minLength: 1,
  maxLength: 6,
});

/** Reference designator, e.g. U1, SW12. */
export const arbRefPrefix: fc.Arbitrary<string> = fc.constantFrom("U", "R", "C", "D", "SW", "LED", "DS", "J");

/** Upper-case code such as BLOCK_5V. */
export const arbCode: fc.Arbitrary<string> = fc
  .tuple(
    fc.constantFrom(..."ABCDEFGHIJKLMNOPQRSTUVWXYZ".split("")),
    fc.string({ unit: fc.constantFrom(...UPPER_ALNUM, "_"), minLength: 1, maxLength: 10 }),
  )
  .map(([first, rest]) => `${first}${rest}`);

/** Unique array helper keyed on a string selector. */
export function uniqueBy<T>(
  item: fc.Arbitrary<T>,
  key: (value: T) => string,
  constraints: { minLength?: number; maxLength?: number } = {},
): fc.Arbitrary<T[]> {
  return fc.uniqueArray(item, { selector: key, ...constraints });
}

/** A JSON scalar (never null). */
export const arbScalar: fc.Arbitrary<string | number | boolean> = fc.oneof(
  arbText(10),
  arbNumber,
  fc.boolean(),
);

/** A small JSON object with safe, fixed key names. */
export const arbSmallObject: fc.Arbitrary<Record<string, string | number | boolean>> = fc.dictionary(
  fc.constantFrom("k_a", "k_b", "k_c"),
  arbScalar,
  { maxKeys: 3 },
);

/** Make a tuple type with at least `n` entries; the generators never produce fewer. */
export function atLeastTwo<T>(items: T[]): [T, T, ...T[]] {
  const [a, b, ...rest] = items;
  if (a === undefined || b === undefined) throw new Error("arbitrary produced fewer than two items");
  return [a, b, ...rest];
}

export function atLeastOne<T>(items: T[]): [T, ...T[]] {
  const [a, ...rest] = items;
  if (a === undefined) throw new Error("arbitrary produced no items");
  return [a, ...rest];
}
