import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { BOARD_CHECKS } from "../../src/parts/integrity/board-checks";
import { CARD_CHECKS } from "../../src/parts/integrity/card-checks";
import type { IntegrityCheck } from "../../src/parts/integrity/index";
import type { IntegrityIssue } from "../../src/parts/schema/issues";
import {
  arbFixture,
  arbMutation,
  buildLibrary,
  MUTATED_CHECKS,
  type Fixture,
  type Mutation,
} from "./arbitraries";
import { fcParams } from "./helpers/fc-config";

// Feature: parts-and-schemas, Property 5: Each named integrity check fires exactly on its violation and reports a well-formed issue
// **Validates: Requirements 2.1, 2.2, 2.3, 2.4, 2.5, 2.6, 2.7, 3.1, 3.2, 3.3, 3.4, 3.5, 3.6, 3.10, 3.11, 4.1, 4.2, 4.3, 4.4, 4.5, 4.6, 4.7, 4.8, 4.9**
//
// Oracle: every mutation records the file, JSON Pointer and value it broke, so the
// test compares the check's issue with that record and never recomputes the rule.
// `identify-tree-reference` never reports (requirement 3.9), so it has no violation
// to generate here; Property 6 covers it.

const params = fcParams();

const NEVER_FIRES = "identify-tree-reference";
const CARD_NAMES = CARD_CHECKS.map((check) => check.name).filter((name) => name !== NEVER_FIRES);
const BOARD_NAMES = BOARD_CHECKS.map((check) => check.name);

function findCheck(checks: readonly IntegrityCheck[], name: string): IntegrityCheck {
  const found = checks.find((check) => check.name === name);
  if (found === undefined) throw new Error(`unknown check ${name}`);
  return found;
}

function expectWellFormed(issue: IntegrityIssue, name: string): void {
  expect(issue.check).toBe(name);
  expect(issue.file.length).toBeGreaterThan(0);
  expect(issue.path.startsWith("/")).toBe(true);
  expect(issue.message.length).toBeGreaterThan(0);
  expect(issue.severity).toBe("error");
  expect("value" in issue).toBe(true);
}

function expectFiresOnViolation(checks: readonly IntegrityCheck[], mutation: Mutation): void {
  const check = findCheck(checks, mutation.check);
  const issues = check.run(buildLibrary(mutation.fixture));
  for (const issue of issues) expectWellFormed(issue, mutation.check);
  const { file, path, value } = mutation.expected;
  const matching = issues.filter((issue) => issue.file === file && issue.path === path);
  expect(matching).toHaveLength(1);
  expect(matching[0]?.value).toEqual(value);
  if (mutation.exact) expect(issues).toHaveLength(1);
}

/** A base fixture and one mutation of it for each named check. */
function arbCase(names: readonly string[]): fc.Arbitrary<{ base: Fixture; mutations: Mutation[] }> {
  return arbFixture().chain((base) =>
    fc
      .tuple(...names.map((name) => arbMutation(base, name)))
      .map((mutations) => ({ base, mutations })),
  );
}

describe("Property 5: Each named integrity check fires exactly on its violation", () => {
  it("covers every check that can report", () => {
    expect([...MUTATED_CHECKS].sort()).toEqual([...CARD_NAMES, ...BOARD_NAMES].sort());
  });

  // One generated fixture feeds both families, which keeps the run time down.
  it("each check is silent on a valid fixture and reports one well-formed issue on its violation", () => {
    fc.assert(
      fc.property(arbCase([...CARD_NAMES, ...BOARD_NAMES]), ({ base, mutations }) => {
        const library = buildLibrary(base);
        for (const check of [...CARD_CHECKS, ...BOARD_CHECKS]) {
          expect(check.run(library)).toEqual([]);
        }
        for (const mutation of mutations) {
          const family = CARD_NAMES.includes(mutation.check) ? CARD_CHECKS : BOARD_CHECKS;
          expectFiresOnViolation(family, mutation);
        }
        // A ground label repeated on a second header is allowed.
        const ground = base.board.pins.find((pin) => pin.kind === "ground");
        if (ground === undefined) throw new Error("generated board has no ground pin");
        const withSecondGround = structuredClone(base);
        withSecondGround.board.pins.push({ ...ground });
        const labels = findCheck(BOARD_CHECKS, "pin-labels-unique");
        expect(labels.run(buildLibrary(withSecondGround))).toEqual([]);
      }),
      params,
    );
  });
});
