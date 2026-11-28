import fc from "fast-check";
import type { HandCheck, Source, Trust } from "../../../src/parts/generated/part-card";
import {
  arbDate,
  arbId,
  arbNonEmptyText,
  arbText,
  arbUrl,
  atLeastOne,
  uniqueBy,
} from "./primitives";

const arbSource: fc.Arbitrary<Source> = fc.record(
  {
    title: arbNonEmptyText(),
    url: arbUrl,
    kind: fc.constantFrom("datasheet", "vendor-page", "schematic", "library", "tutorial", "measurement", "photo"),
    accessed: arbDate,
    licence: arbText(),
    note: arbText(),
  },
  { requiredKeys: ["title", "url", "kind"] },
);

/** An open hand check, or a ticked one that carries a result. */
const arbHandCheck: fc.Arbitrary<HandCheck> = fc
  .record(
    {
      id: arbId,
      what: arbNonEmptyText(),
      how: arbNonEmptyText(),
      expect: arbText(),
      affects: fc.array(arbText(12), { maxLength: 3 }),
      safety: fc.boolean(),
      done: fc.boolean(),
      result: arbText(),
    },
    { requiredKeys: ["id", "what", "how", "done"] },
  )
  .map((check) => {
    // A ticked check carries a result; an open one has a null result.
    return { ...check, result: check.done ? (check.result ?? "measured") : null };
  });

/**
 * Trust blocks that are never verified: level community-tested or imported,
 * verified false, no verified_by, no verified_on. The verified shape is built
 * on purpose with `asVerifiedInMemory`, never generated.
 */
export const arbTrust: fc.Arbitrary<Trust> = fc
  .record(
    {
      level: fc.constantFrom("community-tested", "imported"),
      verified: fc.constant(false),
      verified_by: fc.constant(null),
      verified_on: fc.constant(null),
      origin: fc.constantFrom("igor-library", "ai-draft", "fritzing", "wippersnapper", "user-import"),
      drafted_by: arbText(),
      builds_passed: fc.integer({ min: 0, max: 20 }),
      sources: fc.array(arbSource, { minLength: 1, maxLength: 3 }).map(atLeastOne),
      hand_checks: uniqueBy(arbHandCheck, (check) => check.id, { maxLength: 3 }),
    },
    { requiredKeys: ["level", "verified", "verified_by", "verified_on", "origin", "builds_passed", "sources", "hand_checks"] },
  );

/**
 * Test-only helper: a copy of a trust block in the verified shape, built in memory.
 * Never write the result to data/.
 */
export function asVerifiedInMemory(trust: Trust): Trust {
  return {
    ...trust,
    level: "verified",
    verified: true,
    verified_by: "in-memory test fixture",
    verified_on: "2030-01-01",
    hand_checks: trust.hand_checks.map((check) => ({
      ...check,
      done: true,
      // A verified document's hand checks all carry a non-blank result (Requirement 10.4).
      result: typeof check.result === "string" && check.result.trim() !== "" ? check.result : "measured",
    })),
  };
}
