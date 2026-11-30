/**
 * Deterministic pin-id derivation shared by Sketch_Checker and Card_Mapper
 * (spec own-parts, Design §Card_Mapper pin-id rule, Requirements 4.6, 5.5).
 */

/**
 * Turns a printed pin label into its base pin id:
 * uppercase, replace runs of characters outside `[A-Za-z0-9+_-]` with `_`,
 * strip leading and trailing `_`.
 */
export function pinIdOf(label: string): string {
  return label
    .toUpperCase()
    .replace(/[^A-Za-z0-9+_-]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

/**
 * Assigns unique schema-valid pin ids (`^[A-Za-z0-9+_-]+$`) for a list of
 * labels in order. Empty results fall back to `"PIN"`; collisions get `_2`, `_3`, …
 */
export function assignPinIds(labels: readonly string[]): string[] {
  const used = new Set<string>();
  return labels.map((label) => {
    const base = pinIdOf(label) || "PIN";
    let candidate = base;
    let suffix = 2;
    while (used.has(candidate)) {
      candidate = `${base}_${suffix}`;
      suffix += 1;
    }
    used.add(candidate);
    return candidate;
  });
}
