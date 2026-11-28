import type { IGORPartCard, Pin } from "../generated/part-card";

export type PinResolution =
  | { kind: "found"; pinId: string }
  | { kind: "ambiguous"; pinIds: string[] }
  | { kind: "not-found"; validPinIds: string[] }
  | { kind: "unknown-variant"; validVariantIds: string[] };

function fold(text: string): string {
  return text.toLowerCase();
}

function distinct(ids: string[]): string[] {
  return Array.from(new Set(ids));
}

/**
 * Resolves a pin name written in a plan to a pin id of the card and variant.
 * A null variant id means the default variant. Requirements 6.1 to 6.11.
 */
export function resolvePin(
  card: IGORPartCard,
  variantId: string | null,
  rawName: string,
): PinResolution {
  const name = fold(rawName.trim());
  const variants = card.variants ?? [];

  let pins: Pin[] = card.pins;
  if (variantId === null) {
    const def = variants.find((v) => v.default === true);
    if (def?.pins) pins = def.pins;
  } else {
    const variant = variants.find((v) => v.id === variantId);
    if (variant === undefined) {
      return {
        kind: "unknown-variant",
        validVariantIds: variants.map((v) => v.id),
      };
    }
    if (variant.pins) pins = variant.pins;
  }

  const levels: Array<(pin: Pin) => boolean> = [
    (pin) => fold(pin.id) === name,
    (pin) => fold(pin.label) === name,
    (pin) => (pin.label_variants ?? []).some((l) => fold(l) === name),
  ];

  for (const matches of levels) {
    const ids = distinct(pins.filter(matches).map((p) => p.id));
    if (ids.length === 1) return { kind: "found", pinId: ids[0] };
    if (ids.length > 1) return { kind: "ambiguous", pinIds: ids };
  }
  return { kind: "not-found", validPinIds: distinct(pins.map((p) => p.id)) };
}
