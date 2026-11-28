import fc from "fast-check";
import type { Pin } from "../../../src/parts/generated/part-card";

const arbPadding = fc.constantFrom("", "", " ", "  ", "\t");

/** Rewrite each letter of `text` in a random case; other characters stay as they are. */
function arbCaseRewrite(text: string): fc.Arbitrary<string> {
  const chars = Array.from(text);
  return fc
    .array(fc.boolean(), { minLength: chars.length, maxLength: chars.length })
    .map((flags) => chars.map((ch, i) => (flags[i] ? ch.toUpperCase() : ch.toLowerCase())).join(""));
}

/**
 * A way a person or an AI might write one of the pin's names: its id, label or
 * any label variant, in any letter case, with optional whitespace padding.
 * Names may hold digits, `+`, `-`, `_` and non-ASCII letters.
 */
export function arbPinName(pin: Pin): fc.Arbitrary<string> {
  const names = [pin.id, pin.label, ...(pin.label_variants ?? [])];
  return fc
    .tuple(fc.constantFrom(...names), arbPadding, arbPadding)
    .chain(([name, before, after]) =>
      arbCaseRewrite(name).map((rewritten) => `${before}${rewritten}${after}`),
    );
}
