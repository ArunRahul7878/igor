import { readFileSync } from "node:fs";
import { join } from "node:path";
import fc from "fast-check";
import { describe, expect, it } from "vitest";

import type { HandCheck, Trust } from "../../src/parts/generated/part-card";
import { verifiedHasDate, verifiedHasResults } from "../../src/parts/integrity/trust-checks";
import type { Library } from "../../src/parts/load/library";
import { loadLibrary } from "../../src/parts/load/loader";
import type { LoadInput, LoadResult } from "../../src/parts/load/loader";
import type { SchemaSources } from "../../src/parts/schema/validator";
import { resetToUnverified } from "../../src/parts/trust/reset";
import { arbBoard, arbCard, arbRecipe, asVerifiedInMemory } from "./arbitraries";
import { fcParams } from "./helpers/fc-config";

// Verified-shaped documents here exist in memory only. Nothing is written to data/.

const SCHEMA_DIR = join(process.cwd(), "data", "schemas");

function readSchema(name: string): object {
  return JSON.parse(readFileSync(join(SCHEMA_DIR, `${name}.schema.json`), "utf8")) as object;
}

const SCHEMAS: SchemaSources = {
  common: readSchema("common"),
  partCard: readSchema("part-card"),
  boardProfile: readSchema("board-profile"),
  recipe: readSchema("recipe"),
  igorPlan: readSchema("igor-plan"),
};

type Kind = "card" | "board" | "recipe";
type Mutation =
  | "complete"
  | "level-not-verified"
  | "verified-by-missing"
  | "verified-by-null"
  | "verified-by-empty"
  | "check-not-done"
  | "date-null"
  | "date-missing"
  | "result-missing"
  | "result-null"
  | "result-empty"
  | "result-blank";

/** Which layer must reject the mutation: the schema (10.1 to 10.3), or an integrity check (10.4, 10.5). */
const SCHEMA_MUTATIONS: readonly Mutation[] = [
  "level-not-verified",
  "verified-by-missing",
  "verified-by-null",
  "verified-by-empty",
  "check-not-done",
  "date-null",
  "date-missing",
];

interface Doc {
  id: string;
  trust: Trust;
}

const EXTRA_CHECK: HandCheck = {
  id: "extra-check",
  what: "Confirm the part",
  how: "Measure it",
  done: true,
  result: "measured",
};

interface Scenario {
  kind: Kind;
  doc: Doc;
  mutation: Mutation;
  index: number;
  level: "community-tested" | "imported";
}

const arbKindDoc: fc.Arbitrary<{ kind: Kind; doc: Doc }> = fc.oneof(
  arbCard().map((doc) => ({ kind: "card" as const, doc: doc as Doc })),
  arbBoard().map((doc) => ({ kind: "board" as const, doc: doc as Doc })),
  arbRecipe().map((doc) => ({ kind: "recipe" as const, doc: doc as Doc })),
);

const arbMutation: fc.Arbitrary<Mutation> = fc.constantFrom<Mutation>(
  "complete",
  "level-not-verified",
  "verified-by-missing",
  "verified-by-null",
  "verified-by-empty",
  "check-not-done",
  "date-null",
  "date-missing",
  "result-missing",
  "result-null",
  "result-empty",
  "result-blank",
);

const arbScenario: fc.Arbitrary<Scenario> = fc
  .record({
    kd: arbKindDoc,
    mutation: arbMutation,
    index: fc.nat(100),
    level: fc.constantFrom<"community-tested" | "imported">("community-tested", "imported"),
  })
  .map(({ kd, mutation, index, level }) => ({ ...kd, mutation, index, level }));

interface Built {
  /** Typed document, used to run integrity checks directly. */
  doc: Doc;
  /** JSON form, used for the loader (may lack keys that the type requires). */
  json: Record<string, unknown>;
  /** Index of the hand check that was mutated, when the mutation targets one. */
  checkIndex: number;
}

/** Builds the verified-shaped document and applies the mutation. */
function build(s: Scenario): Built {
  const verified = asVerifiedInMemory(s.doc.trust);
  const hand_checks = verified.hand_checks.length > 0 ? verified.hand_checks : [{ ...EXTRA_CHECK }];
  const checkIndex = s.index % hand_checks.length;
  let trust: Trust = { ...verified, hand_checks };
  const omit: string[] = [];

  const withCheck = (patch: (check: HandCheck) => HandCheck): Trust => ({
    ...trust,
    hand_checks: trust.hand_checks.map((check, i) => (i === checkIndex ? patch(check) : check)),
  });
  const withoutResult = (check: HandCheck): HandCheck => {
    const { result: _drop, ...rest } = check;
    void _drop;
    return rest;
  };

  switch (s.mutation) {
    case "complete":
      break;
    case "level-not-verified":
      trust = { ...trust, level: s.level };
      break;
    case "verified-by-missing":
      omit.push("verified_by");
      break;
    case "verified-by-null":
      trust = { ...trust, verified_by: null };
      break;
    case "verified-by-empty":
      trust = { ...trust, verified_by: "" };
      break;
    case "check-not-done":
      trust = withCheck((check) => ({ ...check, done: false }));
      break;
    case "date-null":
      trust = { ...trust, verified_on: null };
      break;
    case "date-missing":
      omit.push("verified_on");
      break;
    case "result-missing":
      trust = withCheck(withoutResult);
      break;
    case "result-null":
      trust = withCheck((check) => ({ ...check, result: null }));
      break;
    case "result-empty":
      trust = withCheck((check) => ({ ...check, result: "" }));
      break;
    case "result-blank":
      trust = withCheck((check) => ({ ...check, result: " \t " }));
      break;
  }

  const doc: Doc = { ...s.doc, trust };
  const json = JSON.parse(JSON.stringify(doc)) as Record<string, unknown>;
  const jsonTrust = json.trust as Record<string, unknown>;
  for (const key of omit) delete jsonTrust[key];
  return { doc, json, checkIndex };
}

function inputFor(kind: Kind, fileName: string, json: unknown): LoadInput {
  const named = [{ fileName, json }];
  return {
    schemas: SCHEMAS,
    partCards: kind === "card" ? named : [],
    boardProfiles: kind === "board" ? named : [],
    recipes: kind === "recipe" ? named : [],
  };
}

function indexed(result: LoadResult, kind: Kind): number {
  const library = result.library;
  return kind === "card"
    ? library.partCards.size
    : kind === "board"
      ? library.boardProfiles.size
      : library.recipes.size;
}

/** A library holding the typed document, for running one integrity check directly. */
function libraryOf(kind: Kind, fileName: string, doc: Doc): Library {
  const empty: Library = {
    partCards: new Map(),
    boardProfiles: new Map(),
    recipes: new Map(),
    duplicates: [],
  };
  // The checks read only `trust`, so the typed trust-bearing document stands in for each kind.
  switch (kind) {
    case "card":
      return { ...empty, partCards: new Map([[doc.id, { fileName, card: doc as never }]]) };
    case "board":
      return { ...empty, boardProfiles: new Map([[doc.id, { fileName, board: doc as never }]]) };
    case "recipe":
      return { ...empty, recipes: new Map([[doc.id, { fileName, recipe: doc as never }]]) };
  }
}

const TRUST_CHECK_NAMES = ["verified-has-results", "verified-has-date"];

describe("Property 21: Trust", () => {
  // Feature: parts-and-schemas, Property 21: Trust, a card is never accepted as verified without a name and finished checks
  // **Validates: Requirements 10.1, 10.2, 10.3, 10.4, 10.5, 10.7**
  it("rejects every verified document lacking a name, finished checks, a date or results, and accepts the complete one", () => {
    fc.assert(
      fc.property(arbScenario, (s) => {
        const fileName = `${s.kind}-0.json`;
        const built = build(s);
        const result = loadLibrary(inputFor(s.kind, fileName, built.json));
        const trustIssues = result.integrityIssues.filter((issue) => TRUST_CHECK_NAMES.includes(issue.check));

        if (s.mutation === "complete") {
          expect(result.schemaIssues).toEqual([]);
          expect(trustIssues).toEqual([]);
          expect(indexed(result, s.kind)).toBe(1);
          expect(verifiedHasResults.run(libraryOf(s.kind, fileName, built.doc))).toEqual([]);
          expect(verifiedHasDate.run(libraryOf(s.kind, fileName, built.doc))).toEqual([]);
          return;
        }

        // Every mutated verified document is reported as a failure by the loader.
        expect(result.valid).toBe(false);

        if (SCHEMA_MUTATIONS.includes(s.mutation)) {
          // 10.1, 10.2, 10.3 and the missing date: the schema rejects, so the document is not indexed.
          expect(result.schemaIssues.some((i) => i.file === fileName && i.path.startsWith("/trust"))).toBe(true);
          expect(indexed(result, s.kind)).toBe(0);
          if (s.mutation === "date-null") {
            // 10.5: the integrity check also names the missing date when it is run on the document.
            const issues = verifiedHasDate.run(libraryOf(s.kind, fileName, built.doc));
            expect(issues.map((i) => i.path)).toEqual(["/trust/verified_on"]);
            expect(issues[0].severity).toBe("error");
          }
          return;
        }

        // 10.4: results are an integrity matter. The schema accepts the document and the check rejects it.
        expect(result.schemaIssues).toEqual([]);
        const expectedPath = `/trust/hand_checks/${built.checkIndex}/result`;
        expect(
          trustIssues.some(
            (i) => i.check === "verified-has-results" && i.file === fileName && i.path === expectedPath,
          ),
        ).toBe(true);
        const direct = verifiedHasResults.run(libraryOf(s.kind, fileName, built.doc));
        expect(direct.map((i) => i.path)).toEqual([expectedPath]);
      }),
      fcParams(),
    );
  });

  it("never yields verified true from an unverified document", () => {
    fc.assert(
      fc.property(arbKindDoc, fc.array(fc.string({ maxLength: 8 }), { maxLength: 4 }), ({ kind, doc }, edited) => {
        // Generated documents are never verified.
        expect(doc.trust.verified).toBe(false);
        expect(doc.trust.verified_by).toBeNull();

        // The loader indexes them unchanged: still unverified, nobody named.
        const fileName = `${kind}-0.json`;
        const json = JSON.parse(JSON.stringify(doc)) as unknown;
        const result = loadLibrary(inputFor(kind, fileName, json));
        const trusts: Trust[] = [
          ...[...result.library.partCards.values()].map((e) => e.card.trust),
          ...[...result.library.boardProfiles.values()].map((e) => e.board.trust),
          ...[...result.library.recipes.values()].map((e) => e.recipe.trust),
        ];
        for (const trust of trusts) {
          expect(trust.verified).toBe(false);
          expect(trust.verified_by).toBeNull();
          expect(trust.level).not.toBe("verified");
        }

        // Reset never moves towards verified and never ticks a hand check.
        const reset = resetToUnverified(doc, edited);
        expect(reset.trust.verified).toBe(false);
        expect(reset.trust.verified_by).toBeNull();
        expect(reset.trust.verified_on).toBeNull();
        expect(reset.trust.level).not.toBe("verified");
        reset.trust.hand_checks.forEach((check, i) => {
          if (check.done) expect(doc.trust.hand_checks[i].done).toBe(true);
        });

        // A verified document that is reset is accepted as unverified, never as verified.
        const resetVerified = resetToUnverified({ ...doc, trust: asVerifiedInMemory(doc.trust) }, edited);
        expect(resetVerified.trust.verified).toBe(false);
        expect(resetVerified.trust.verified_by).toBeNull();
      }),
      fcParams(),
    );
  });
});
