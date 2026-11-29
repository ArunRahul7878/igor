/** Plain-words helpers for values on parts. */
import { parseValue } from "../parts";

const trim = (n: number): string => String(Number(n.toPrecision(4)));

/** "220R" becomes "220 Ω", "2k2" becomes "2.2 kΩ", "470uF" becomes "470 µF". Unreadable text comes back unchanged. */
export function valueWords(text: string): string {
  const r = parseValue(text);
  if (!r.ok) return text;
  const { value, unit } = r.value;
  if (unit === "ohm") {
    if (value >= 1e6) return `${trim(value / 1e6)} MΩ`;
    if (value >= 1e3) return `${trim(value / 1e3)} kΩ`;
    return `${trim(value)} Ω`;
  }
  if (unit === "farad") {
    if (value >= 1e-3) return `${trim(value * 1e3)} mF`;
    if (value >= 1e-6) return `${trim(value * 1e6)} µF`;
    if (value >= 1e-9) return `${trim(value * 1e9)} nF`;
    return `${trim(value * 1e12)} pF`;
  }
  return text;
}

/** A number for ordering values of one kind, or null when the text is not a value. */
export function valueNumber(text: string): number | null {
  const r = parseValue(text);
  return r.ok ? r.value.value : null;
}

/** Replaces part refs in a rules sentence with the part's name: "LED1 can be too dim" becomes "The LED can be too dim". */
export function speak(text: string, parts: readonly { ref: string; name?: string }[]): string {
  let out = text;
  for (const p of [...parts].sort((a, b) => b.ref.length - a.ref.length)) {
    if (p.name === undefined) continue;
    const re = new RegExp(`(^|[^A-Za-z0-9_.])${p.ref}(?![A-Za-z0-9_])`, "g");
    out = out.replace(re, (_m, pre: string) => `${pre}the ${p.name?.toLowerCase() ?? p.ref}`);
  }
  return out.replace(/(^|[.!?]\s+)the /g, (_m, pre: string) => `${pre}The `);
}
