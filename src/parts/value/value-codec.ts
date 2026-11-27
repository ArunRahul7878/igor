/**
 * Value_Codec: parse and format component values (ohm, farad, henry).
 * Pure: no I/O, no imports from other src folders.
 */

export type ComponentUnit = "ohm" | "farad" | "henry";

export interface ComponentValue {
  /** Value in the base unit (ohm, farad or henry). */
  value: number;
  unit: ComponentUnit;
}

export type ParseResult =
  | { ok: true; value: ComponentValue }
  | { ok: false; input: string; reason: string };

const MICRO_SIGN = "\u00b5";
const GREEK_MU = "\u03bc";
const OHM_SIGN = "\u2126";
const GREEK_OMEGA = "\u03a9";

const OHM_MULTIPLIERS: Readonly<Record<string, number>> = {
  R: 0,
  k: 3,
  K: 3,
  M: 6,
  m: -3,
};

const FARAD_MULTIPLIERS: Readonly<Record<string, number>> = {
  p: -12,
  n: -9,
  u: -6,
  [MICRO_SIGN]: -6,
  [GREEK_MU]: -6,
  m: -3,
};

const HENRY_MULTIPLIERS: Readonly<Record<string, number>> = {
  n: -9,
  u: -6,
  [MICRO_SIGN]: -6,
  [GREEK_MU]: -6,
  m: -3,
};

const MULTIPLIER_TABLES: Readonly<Record<ComponentUnit, Readonly<Record<string, number>>>> = {
  ohm: OHM_MULTIPLIERS,
  farad: FARAD_MULTIPLIERS,
  henry: HENRY_MULTIPLIERS,
};

/** Largest power of ten that a double represents exactly. */
const MAX_EXACT_POWER = 22;

function fail(input: string, reason: string): ParseResult {
  return { ok: false, input, reason };
}

function unitFromSymbol(symbol: string): ComponentUnit | null {
  if (symbol === OHM_SIGN || symbol === GREEK_OMEGA) return "ohm";
  if (symbol === "F") return "farad";
  if (symbol === "H") return "henry";
  return null;
}

/** Without a unit symbol the multiplier letter decides; `m` and no letter mean ohm. */
function unitFromLetter(letter: string): ComponentUnit | null {
  if (letter === "") return "ohm";
  if (letter in OHM_MULTIPLIERS && letter !== "m") return "ohm";
  if (letter in FARAD_MULTIPLIERS && letter !== "m") return "farad";
  if (letter === "m") return "ohm";
  return null;
}

/**
 * Single numeric path: digits and a power of ten are reduced to an integer of
 * at most 3 digits and an exponent, then scaled by an exact power of ten.
 */
function buildNumber(digits: string, exponent: number): number | null {
  const trimmedLeading = digits.replace(/^0+/, "");
  const trimmedBoth = trimmedLeading.replace(/0+$/, "");
  const exp10 = exponent + (trimmedLeading.length - trimmedBoth.length);
  const mantissa = Number(trimmedBoth);
  if (Math.abs(exp10) > MAX_EXACT_POWER) return null;
  const result = exp10 >= 0 ? mantissa * 10 ** exp10 : mantissa / 10 ** -exp10;
  return Number.isFinite(result) ? result : null;
}

export function parseValue(text: string): ParseResult {
  try {
    return parseValueUnsafe(text);
  } catch {
    return fail(String(text), "not a valid component value");
  }
}

function parseValueUnsafe(input: string): ParseResult {
  if (typeof input !== "string") return fail(String(input), "input is not text");
  const compact = input.replace(/\s+/gu, "");
  if (compact === "") return fail(input, "empty value");
  if (compact.startsWith("-")) return fail(input, "negative values are not allowed");

  const symbolMatch = /^(.*?)([\u03a9\u2126FH])?$/u.exec(compact);
  const core = symbolMatch?.[1] ?? compact;
  const symbol = symbolMatch?.[2] ?? "";

  const coreMatch = /^(\d*)(?:\.(\d+))?([A-Za-z\u00b5\u03bc]?)(\d*)$/u.exec(core);
  if (coreMatch === null) return fail(input, "not a valid component value");
  const intDigits = coreMatch[1] ?? "";
  const fracDigits = coreMatch[2];
  const letter = coreMatch[3] ?? "";
  const afterDigits = coreMatch[4] ?? "";

  if (intDigits === "" && fracDigits === undefined) return fail(input, "no number found");
  if (afterDigits !== "") {
    if (letter === "" || fracDigits !== undefined || intDigits === "") {
      return fail(input, "not a valid component value");
    }
  }

  const unit = symbol !== "" ? unitFromSymbol(symbol) : unitFromLetter(letter);
  if (unit === null) return fail(input, `unknown multiplier "${letter}"`);

  let multiplierExp = 0;
  if (letter !== "") {
    const exp = MULTIPLIER_TABLES[unit][letter];
    if (exp === undefined) return fail(input, `multiplier "${letter}" does not fit the unit`);
    multiplierExp = exp;
  }

  const fraction = afterDigits !== "" ? afterDigits : (fracDigits ?? "");
  const digits = intDigits + fraction;

  const significant = digits.replace(/^0+/, "").replace(/0+$/, "");
  if (significant === "") return fail(input, "zero is not allowed");
  if (significant.length > 3) return fail(input, "more than 3 significant digits");

  const value = buildNumber(digits, multiplierExp - fraction.length);
  if (value === null || value <= 0) return fail(input, "value out of range");
  return { ok: true, value: { value, unit } };
}

interface Decimal {
  /** Significant digits without trailing zeros, 1 to 3 characters. */
  digits: string;
  /** Power of ten of the first digit. */
  exponent: number;
}

function toDecimal(value: number): Decimal {
  const [mantissa = "", exponentText = "0"] = value.toExponential(2).split("e");
  const digits = mantissa.replace(".", "").replace(/0+$/, "") || "0";
  return { digits, exponent: Number(exponentText) };
}

/** Writes `digits` with the point after `pos` digits (pos may be <= 0 or > length). */
function placeDigits(digits: string, pos: number, point: string): string {
  if (pos >= digits.length) return digits + "0".repeat(pos - digits.length);
  if (pos > 0) return digits.slice(0, pos) + point + digits.slice(pos);
  return "0" + point + "0".repeat(-pos) + digits;
}

/**
 * Formats a value in canonical text form. Ohms use `R`/`k`/`M` as the decimal
 * point, farads use `pF`/`nF`/`uF`, henries use `nH`/`uH`/`mH`/`H`.
 * Throws RangeError for a value that is not finite and positive.
 */
export function formatValue(componentValue: ComponentValue): string {
  const { value, unit } = componentValue;
  if (!Number.isFinite(value) || value <= 0) {
    throw new RangeError("value must be finite and greater than zero");
  }
  const { digits, exponent } = toDecimal(value);

  if (unit === "ohm") {
    const scale = exponent >= 6 ? 6 : exponent >= 3 ? 3 : 0;
    const letter = scale === 6 ? "M" : scale === 3 ? "k" : "R";
    const pos = exponent - scale + 1;
    if (pos >= digits.length) return placeDigits(digits, pos, letter) + letter;
    if (pos > 0) return digits.slice(0, pos) + letter + digits.slice(pos);
    return "0" + letter + "0".repeat(-pos) + digits;
  }

  const scale =
    unit === "farad"
      ? exponent >= -6
        ? -6
        : exponent >= -9
          ? -9
          : -12
      : exponent >= 0
        ? 0
        : exponent >= -3
          ? -3
          : exponent >= -6
            ? -6
            : -9;
  const prefix = scale === -3 ? "m" : scale === -6 ? "u" : scale === -9 ? "n" : scale === -12 ? "p" : "";
  const suffix = unit === "farad" ? "F" : "H";
  return placeDigits(digits, exponent - scale + 1, ".") + prefix + suffix;
}
