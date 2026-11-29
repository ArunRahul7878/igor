/**
 * Reads the `PIN_<REF>_<PIN>` constants of an exported `igor_pins.h` back
 * (spec firmware-and-bridge task 6.1). Written apart from the generator
 * (`src/bridge/sketch.ts`) and importing nothing from `src/bridge`, so a bug in
 * the generator cannot hide itself.
 *
 * There is one constant scanner in this module: spec 8's `parsePinConstants`
 * (`./pin-sync`, used by `pin_sync_check`). Because that name is already the
 * public spec 8 function with its own signature, the spec 6 shape is exported as
 * `readPinConstants`, built on the same scanner (deviation recorded in
 * docs/kiro-log.md). A `#define PIN_...` whose name or value does not fit is an
 * issue, never a guess. Pure.
 */
import { parsePinConstants } from "./pin-sync";

export type ParsedPins =
  | { ok: true; pins: { ref: string; pin: string; gpio: number; label: string | null }[] }
  | { ok: false; issues: { line: number; text: string }[] };

const NAME = /^PIN_([A-Z]{1,3}[0-9]{1,2})_([A-Za-z0-9_]+)$/;
const DECIMAL = /^[0-9]{1,3}$/;
const LABEL = /\/\/\s*(\S(?:.*\S)?)\s*$/;

export function readPinConstants(text: string): ParsedPins {
  const lines = text.split(/\r?\n/);
  const pins: { ref: string; pin: string; gpio: number; label: string | null }[] = [];
  const issues: { line: number; text: string }[] = [];
  const seen = new Set<number>();
  for (const c of parsePinConstants(text, "arduino")) {
    if (!c.name.startsWith("PIN_")) continue;
    seen.add(c.line);
    const m = NAME.exec(c.name);
    if (m === null || c.pin === null || !DECIMAL.test(c.raw)) {
      issues.push({ line: c.line, text: lines[c.line - 1] ?? "" });
      continue;
    }
    const label = LABEL.exec(lines[c.line - 1] ?? "")?.[1] ?? null;
    pins.push({ ref: m[1]!, pin: m[2]!, gpio: c.pin, label });
  }
  // A PIN_ define the scanner could not read at all is an issue too.
  lines.forEach((l, i) => {
    if (/^\s*#\s*define\s+PIN_/.test(l) && !seen.has(i + 1)) issues.push({ line: i + 1, text: l });
  });
  issues.sort((a, b) => a.line - b.line);
  return issues.length > 0 ? { ok: false, issues } : { ok: true, pins };
}
