import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { IGORPartCard, IGORPlan, Library } from "../../src/parts";
import { checkPlan } from "../../src/rules";
import type { GateRequirement } from "../../src/rules/types";
import { arbRulePlan } from "./arbitraries/rule-plan";
import { fcParams } from "./helpers/fc-config";
import { loadRealLibrary } from "./helpers/real-library";

// Feature: rules-and-recipes, Property 18: Phase invariants (data side of P5)
// **Validates: Requirements 16.2, 16.12**

const real = loadRealLibrary();

/** Oracle rank, written here and not taken from the runner. */
const RANK: Record<string, number> = { "part-alone": 0, unpowered: 1, powered: 2, "self-test": 3 };

/** In-memory copy of the library with every card the plan uses at the given trust level. */
function libraryAt(level: IGORPartCard["trust"]["level"]): Library {
  const partCards = new Map(real.library.partCards);
  for (const [id, entry] of real.library.partCards) {
    const copy = structuredClone(entry.card);
    copy.trust.level = level;
    partCards.set(id, { ...entry, card: copy });
  }
  return { ...real.library, partCards } as Library;
}

const importedLibrary = libraryAt("imported");

function gatesOf(plan: IGORPlan, library: Library): GateRequirement[] {
  return checkPlan(plan, { library, validator: real.validator }).gates;
}

function violations(gates: readonly GateRequirement[]): string[] {
  const out: string[] = [];
  const firstPowered = gates.findIndex((g) => (RANK[g.phase] ?? -1) >= 2);
  gates.forEach((g, i) => {
    if (RANK[g.phase] === undefined) out.push(`${g.id}: unknown phase ${g.phase}`);
    // P5: nothing powered or self-test before an unpowered-side gate.
    if (firstPowered !== -1 && (RANK[g.phase] ?? 0) <= 1 && i > firstPowered) {
      out.push(`${g.id} (${g.phase}) comes after powered gate ${gates[firstPowered]?.id}`);
    }
    // Part-alone first: no unpowered gate before a part-alone gate.
    const earlierUnpowered = gates.slice(0, i).find((e) => e.phase === "unpowered");
    if (g.phase === "part-alone" && earlierUnpowered !== undefined) {
      out.push(`${g.id} (part-alone) comes after unpowered gate ${earlierUnpowered.id}`);
    }
    // Protection is never claimed by powered or self-test gates.
    const claims = g.check.protects_against;
    if (RANK[g.phase] !== undefined && RANK[g.phase]! >= 2 && claims !== undefined && claims.length > 0) {
      out.push(`${g.id} (${g.phase}) claims protection: ${claims.join(",")}`);
    }
    // Self-test keeps its phase.
    if (g.selfTest !== undefined && g.phase !== "self-test") {
      out.push(`${g.id} carries a self-test command but phase is ${g.phase}`);
    }
    // order_before target exists. Its position is a planner (spec 3) concern: Requirement 15.5
    // asks for a powered gate before the signal wire's unpowered gate, which the phase sort cannot
    // satisfy in one flat list, so list position is not asserted here.
    if (g.order_before !== undefined && !gates.some((e) => e.id === g.order_before)) {
      out.push(`${g.id}: order_before ${g.order_before} not in gate list`);
    }
  });
  return out;
}

describe("Property 18 / P5: gate phases", () => {
  for (const [name, library] of [
    ["real cards", real.library],
    ["every card imported", importedLibrary],
  ] as const) {
    it(`phase order and protection claims hold (${name})`, () => {
      fc.assert(
        fc.property(arbRulePlan(real.library), (plan: IGORPlan) => {
          expect(violations(gatesOf(plan, library))).toEqual([]);
        }),
        fcParams(),
      );
    }, 60_000);
  }
});
