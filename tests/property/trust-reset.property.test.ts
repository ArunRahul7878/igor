import fc from "fast-check";
import { describe, expect, it } from "vitest";

import type { Trust } from "../../src/parts/generated/part-card";
import { resetToUnverified } from "../../src/parts/trust/reset";
import { arbTrust, asVerifiedInMemory } from "./arbitraries";
import { fcParams } from "./helpers/fc-config";

interface Doc {
  id: string;
  note: string;
  values: number[];
  trust: Trust;
}

/** A document with a generated trust block, either as generated or in the verified shape. */
const arbDoc: fc.Arbitrary<Doc> = fc
  .record({
    id: fc.string({ maxLength: 12 }),
    note: fc.string({ maxLength: 20 }),
    values: fc.array(fc.integer(), { maxLength: 4 }),
    trust: arbTrust,
    verified: fc.boolean(),
  })
  .map(({ verified, trust, ...rest }) => ({
    ...rest,
    trust: verified ? asVerifiedInMemory(trust) : trust,
  }));

/** Edited field names: some drawn from the document's own `affects` names, some random. */
function arbEditedFor(doc: Doc): fc.Arbitrary<string[]> {
  const known = doc.trust.hand_checks.flatMap((check) => check.affects ?? []);
  const pick: fc.Arbitrary<string> =
    known.length > 0
      ? fc.oneof(fc.constantFrom(...known), fc.string({ maxLength: 12 }))
      : fc.string({ maxLength: 12 });
  return fc.array(pick, { maxLength: 5 });
}

describe("trust reset", () => {
  it("reopens exactly the hand checks whose affects intersect the edited fields", () => {
    // Feature: parts-and-schemas, Property 23: Resetting to unverified reopens exactly the affected hand checks
    // **Validates: Requirements 10.10**
    fc.assert(
      fc.property(
        arbDoc.chain((doc) => arbEditedFor(doc).map((edited) => ({ doc, edited }))),
        ({ doc, edited }) => {
          const before = structuredClone(doc);
          const result = resetToUnverified(doc, edited);

          // Input is not mutated.
          expect(doc).toEqual(before);

          // Trust is moved away from verified.
          expect(result.trust.verified).toBe(false);
          expect(result.trust.level).not.toBe("verified");
          expect(result.trust.verified_by).toBeNull();
          expect(result.trust.verified_on).toBeNull();

          // Non-trust fields are identical.
          expect(result.id).toBe(before.id);
          expect(result.note).toBe(before.note);
          expect(result.values).toEqual(before.values);

          // Other trust fields are identical.
          const { level, verified, verified_by, verified_on, hand_checks, ...restBefore } = before.trust;
          void level; void verified; void verified_by; void verified_on; void hand_checks;
          const {
            level: l2,
            verified: v2,
            verified_by: b2,
            verified_on: o2,
            hand_checks: h2,
            ...restAfter
          } = result.trust;
          void l2; void v2; void b2; void o2; void h2;
          expect(restAfter).toEqual(restBefore);

          // Hand checks: simple filter oracle.
          expect(result.trust.hand_checks).toHaveLength(before.trust.hand_checks.length);
          before.trust.hand_checks.forEach((old, index) => {
            const now = result.trust.hand_checks[index];
            const affected = (old.affects ?? []).some((field) => edited.includes(field));
            if (affected) {
              expect(now).toEqual({ ...old, done: false, result: now.result });
              expect(now.done).toBe(false);
            } else {
              expect(now).toEqual(old);
            }
            // Nothing becomes done.
            if (now.done) expect(old.done).toBe(true);
          });
        },
      ),
      fcParams(),
    );
  });
});
