/** Reference designators for parts the person adds. Cosmetic: they only have to be unique. */
import type { IGORPartCard, Library } from "../parts";
import type { PartChoice } from "./types";

/** Prefix by what the part is, read from its card's own kind (not from its id). */
const BY_KIND: Readonly<Record<string, string>> = {
  led: "LED",
  buzzer: "BZ",
  resistor: "R",
  capacitor: "C",
  potentiometer: "RV",
  bridge: "LC",
};

const BY_CATEGORY: Readonly<Record<string, string>> = {
  sensor: "U",
  amplifier: "U",
  display: "DS",
  actuator: "M",
  input: "SW",
  indicator: "LED",
  passive: "X",
};

export function refPrefix(card: IGORPartCard): string {
  const iface = card.interface as { type: string; load_kind?: string; passive_kind?: string };
  const kind = iface.type === "load" ? iface.load_kind : iface.type === "passive" ? iface.passive_kind : undefined;
  if (kind !== undefined && BY_KIND[kind] !== undefined) return BY_KIND[kind];
  return BY_CATEGORY[card.identity.category] ?? "U";
}

/** The first free ref for a new part: LED1, then LED2, and so on. Null when the card is unknown or 99 are used. */
export function nextRef(parts: readonly PartChoice[], library: Library, partId: string): string | null {
  const card = library.partCards.get(partId)?.card;
  if (card === undefined) return null;
  const prefix = refPrefix(card);
  const used = new Set(parts.map((p) => p.ref));
  for (let n = 1; n <= 99; n++) if (!used.has(`${prefix}${String(n)}`)) return `${prefix}${String(n)}`;
  return null;
}
