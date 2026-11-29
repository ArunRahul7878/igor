/**
 * Resistor colour bands from a value and tolerance. Pure.
 * Four bands for 2 significant digits (5 % and 10 % parts), five bands for 1 % and 2 %.
 */

export type BandColour =
  | "black" | "brown" | "red" | "orange" | "yellow" | "green"
  | "blue" | "violet" | "grey" | "white" | "gold" | "silver";

const DIGITS: BandColour[] = [
  "black", "brown", "red", "orange", "yellow", "green", "blue", "violet", "grey", "white",
];

const TOLERANCE_BAND: Record<number, BandColour> = {
  1: "brown",
  2: "red",
  5: "gold",
  10: "silver",
};

/** Paint for each band on the drawing. */
export const BAND_HEX: Record<BandColour, string> = {
  black: "#1b1b1b",
  brown: "#7a4a24",
  red: "#c8302a",
  orange: "#e5781f",
  yellow: "#e9c925",
  green: "#2f8f46",
  blue: "#2c63c4",
  violet: "#7b4cc0",
  grey: "#8a8a8a",
  white: "#f2f2f2",
  gold: "#c9a227",
  silver: "#b8bcc2",
};

/**
 * Bands for `ohms` at `tolerancePct`. Returns null when the value cannot be
 * shown in bands (zero, negative, not finite, or more precision than the bands hold).
 */
export function resistorBands(ohms: number, tolerancePct: number): BandColour[] | null {
  if (!Number.isFinite(ohms) || ohms <= 0) return null;
  const tolBand = TOLERANCE_BAND[tolerancePct];
  if (tolBand === undefined) return null;
  const digits = tolerancePct <= 2 ? 3 : 2;
  const exponent = Math.floor(Math.log10(ohms) + 1e-9) - (digits - 1);
  const significand = Math.round(ohms / 10 ** exponent);
  if (significand >= 10 ** digits) return null;
  if (Math.abs(significand * 10 ** exponent - ohms) > ohms * 1e-9) return null;
  const multiplier = exponent;
  const multiplierBand: BandColour | undefined =
    multiplier === -1 ? "gold" : multiplier === -2 ? "silver" : DIGITS[multiplier];
  if (multiplierBand === undefined) return null;
  const s = String(significand).padStart(digits, "0");
  return [...s].map((d) => DIGITS[Number(d)]).concat([multiplierBand, tolBand]);
}
