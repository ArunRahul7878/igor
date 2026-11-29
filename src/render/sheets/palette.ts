/**
 * Palette, typography, and part-drawing colour helpers for printable wiring sheets.
 * Matches docs/briefs/sheets/reference/sample_layout.py.
 */
import { parseValue } from "../../parts";
import { BAND_HEX, resistorBands } from "../breadboard/resistor-bands";

export const SHEET_INK = "#1d1d1f";
export const SHEET_MUTED = "#6b7280";
export const SHEET_SUB = "#374151";
export const SHEET_HALO = "#ffd43b";
export const SHEET_HALO_STROKE = "#b58900";

export const SHEET_FONT_SANS =
  "var(--font-plex-sans), Inter, 'Helvetica Neue', Helvetica, Arial, sans-serif";
export const SHEET_FONT_MONO =
  "var(--font-plex-mono), 'IBM Plex Mono', 'DejaVu Sans Mono', Menlo, Consolas, monospace";

export const WIRE_HEX: Readonly<Record<string, string>> = {
  orange: "#e8891c",
  black: "#1d1d1f",
  yellow: "#e3b505",
  blue: "#2b6fd6",
  white: "#ffffff",
  green: "#2f9e44",
  red: "#e03131",
  purple: "#7b4cc0",
  violet: "#7b4cc0",
  grey: "#6b7280",
  gray: "#6b7280",
  brown: "#8b5a2b",
  pink: "#d6336c",
  cyan: "#0ca678",
};

export function wireHex(colour: string): string {
  return WIRE_HEX[colour.toLowerCase()] ?? "#2b6fd6";
}

export function isLightWire(colour: string): boolean {
  const c = colour.toLowerCase();
  return c === "yellow" || c === "white";
}

export function isWhiteWire(colour: string): boolean {
  return colour.toLowerCase() === "white";
}

export function ledPalette(variant?: string): { fill: string; stroke: string } {
  const v = (variant ?? "").toLowerCase();
  if (v.includes("green")) return { fill: "#51cf66", stroke: "#2b8a3e" };
  if (v.includes("yellow") || v.includes("amber")) return { fill: "#ffd43b", stroke: "#b58900" };
  if (v.includes("blue")) return { fill: "#4dabf7", stroke: "#1864ab" };
  if (v.includes("white")) return { fill: "#f8f9fa", stroke: "#868e96" };
  return { fill: "#ff6b6b", stroke: "#c92a2a" };
}

/** Up to 4 colour bands (5% tolerance coding) for a resistor value string such as "220R" or "10k". */
export function resistorBandHexes(rawValue?: string): string[] {
  if (rawValue === undefined || rawValue.trim() === "") {
    return ["#c8302a", "#c8302a", "#7a4a24"];
  }
  const parsed = parseValue(rawValue);
  if (!parsed.ok || parsed.value.unit !== "ohm") {
    return ["#c8302a", "#c8302a", "#7a4a24"];
  }
  const bands = resistorBands(parsed.value.value, 5);
  if (bands === null) {
    return ["#c8302a", "#c8302a", "#7a4a24"];
  }
  // Show the 3 value bands (matching the crisp reference drawing) + optional tolerance band
  return bands.slice(0, 3).map((b) => BAND_HEX[b]);
}
