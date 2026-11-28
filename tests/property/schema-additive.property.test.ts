import Ajv2020 from "ajv/dist/2020";
import addFormats from "ajv-formats";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import common from "../../data/schemas/common.schema.json";
import partCardSchema from "../../data/schemas/part-card.schema.json";
import boardProfileSchema from "../../data/schemas/board-profile.schema.json";
import recipeSchema from "../../data/schemas/recipe.schema.json";
import igorPlanSchema from "../../data/schemas/igor-plan.schema.json";
import { loadLibrary } from "../../src/parts/load/loader";
import { arbCard } from "./arbitraries";
import { fcParams } from "./helpers/fc-config";

// Feature: parts-and-schemas, Property 24: Part card schema change is additive
// **Validates: Requirements 11.1, 11.2, 11.3, 11.4, 11.5**

const schemas = {
  common,
  partCard: partCardSchema,
  boardProfile: boardProfileSchema,
  recipe: recipeSchema,
  igorPlan: igorPlanSchema,
};

/**
 * Oracle for "valid before the addition": the same schema with the two new
 * properties removed from the top level and nothing else changed. Own Ajv
 * instance, not the one in src/parts.
 */
const OLD_ID = "https://nozzleandvernier.com/igor/schemas/part-card-before-addition.schema.json";
const oldSchema = structuredClone(partCardSchema) as Record<string, unknown>;
oldSchema.$id = OLD_ID;
const oldProps = oldSchema.properties as Record<string, unknown>;
delete oldProps.hazard;
delete oldProps.off_at_power_up;

const oracleAjv = new Ajv2020({ allErrors: true, strict: false });
addFormats(oracleAjv);
oracleAjv.addSchema(common);
oracleAjv.addSchema(oldSchema);
const validateBefore = oracleAjv.getSchema(OLD_ID);
if (!validateBefore) throw new Error("oracle cannot compile the before-addition schema");

const HAZARDS = ["mains", "lithium-cell", "charger"];

function loadCards(cards: unknown[]) {
  return loadLibrary({
    schemas,
    partCards: cards.map((json, i) => ({ fileName: `card-${i}.json`, json })),
    boardProfiles: [],
    recipes: [],
  });
}

function withoutNewFields(card: unknown): Record<string, unknown> {
  const copy = structuredClone(card) as Record<string, unknown>;
  delete copy.hazard;
  delete copy.off_at_power_up;
  return copy;
}

type Container = Record<string, unknown> | unknown[];

/** Every container position, root first. */
function containerPaths(root: unknown): Array<readonly (string | number)[]> {
  const out: Array<readonly (string | number)[]> = [];
  const visit = (value: unknown, path: readonly (string | number)[]): void => {
    if (typeof value !== "object" || value === null) return;
    out.push(path);
    if (Array.isArray(value)) value.forEach((item, i) => visit(item, [...path, i]));
    else for (const [key, item] of Object.entries(value)) visit(item, [...path, key]);
  };
  visit(root, []);
  return out;
}

const arbReplacement: fc.Arbitrary<unknown> = fc.constantFrom<unknown>(
  null,
  true,
  -1,
  1.5,
  "",
  "BAD value!",
  [],
  {},
  { unexpected: 1 },
);

/** One structural fault applied to a card that has no new fields. */
const arbFault: fc.Arbitrary<Fault> = fc.record({
  kind: fc.constantFrom<Fault["kind"]>("remove", "replace", "add-key"),
  where: fc.nat(1000),
  child: fc.nat(1000),
  replacement: arbReplacement,
});

interface Fault {
  kind: "remove" | "replace" | "add-key";
  where: number;
  child: number;
  replacement: unknown;
}

function applyFault(card: Record<string, unknown>, fault: Fault): unknown {
  const copy = structuredClone(card);
  const paths = containerPaths(copy);
  const path = paths[fault.where % paths.length];
  let container: unknown = copy;
  for (const key of path) container = (container as Record<string | number, unknown>)[key];
  const target = container as Container;
  if (fault.kind === "add-key") {
    if (Array.isArray(target)) target.push(fault.replacement);
    else target["zz_extra_key"] = fault.replacement;
    return copy;
  }
  if (Array.isArray(target)) {
    if (target.length === 0) return copy;
    const i = fault.child % target.length;
    if (fault.kind === "remove") target.splice(i, 1);
    else target[i] = fault.replacement;
    return copy;
  }
  const keys = Object.keys(target);
  if (keys.length === 0) return copy;
  const key = keys[fault.child % keys.length];
  if (fault.kind === "remove") delete target[key];
  else target[key] = fault.replacement;
  return copy;
}

/** Any JSON value that is not one of the three hazard names. */
const arbBadHazard: fc.Arbitrary<unknown> = fc.oneof(
  fc.string().filter((s) => !HAZARDS.includes(s)),
  fc.constantFrom("MAINS", "Mains", "mains ", "lithium_cell", "lithium", "battery", ""),
  fc.integer(),
  fc.double({ noNaN: true, noDefaultInfinity: true }),
  fc.boolean(),
  fc.constant(null),
  fc.array(fc.constantFrom(...HAZARDS), { maxLength: 2 }),
  fc.dictionary(fc.string({ maxLength: 4 }), fc.integer(), { maxKeys: 2 }),
);

/** Any JSON value that is not a boolean. */
const arbNonBoolean: fc.Arbitrary<unknown> = fc.oneof(
  fc.string(),
  fc.constantFrom("true", "false", "yes", "no", "0", "1"),
  fc.integer(),
  fc.double({ noNaN: true, noDefaultInfinity: true }),
  fc.constant(null),
  fc.array(fc.boolean(), { maxLength: 2 }),
  fc.dictionary(fc.string({ maxLength: 4 }), fc.boolean(), { maxKeys: 2 }),
);

describe("Property 24: part card schema change is additive", () => {
  it("a card valid before the addition is still valid after it (and every fault the old schema accepts stays accepted)", () => {
    fc.assert(
      fc.property(arbCard(), fc.array(arbFault, { maxLength: 2 }), (card, faults) => {
        let doc: unknown = withoutNewFields(card);
        for (const fault of faults) doc = applyFault(doc as Record<string, unknown>, fault);
        const validBefore = validateBefore(doc) === true;
        const result = loadCards([doc]);
        const issuesInSchema = result.schemaIssues.length;
        if (validBefore) {
          expect(issuesInSchema).toBe(0);
          expect(result.library.partCards.size).toBe(1);
        } else {
          // The new fields must not make the schema accept anything extra here:
          // a card that was invalid without them stays invalid.
          expect(issuesInSchema).toBeGreaterThan(0);
        }
      }),
      fcParams(),
    );
  });

  it("every generated card without the new fields is valid before and after", () => {
    fc.assert(
      fc.property(arbCard(), (card) => {
        const doc = withoutNewFields(card);
        expect(validateBefore(doc)).toBe(true);
        const result = loadCards([doc]);
        expect(result.schemaIssues).toEqual([]);
      }),
      fcParams(),
    );
  });

  it("valid hazard and off_at_power_up values are accepted", () => {
    fc.assert(
      fc.property(
        arbCard(),
        fc.constantFrom(...HAZARDS),
        fc.boolean(),
        fc.constantFrom("both", "hazard", "flag"),
        (card, hazard, flag, which) => {
          const doc = withoutNewFields(card);
          if (which !== "flag") doc.hazard = hazard;
          if (which !== "hazard") doc.off_at_power_up = flag;
          expect(loadCards([doc]).schemaIssues).toEqual([]);
        },
      ),
      fcParams(),
    );
  });

  it("a hazard value outside the three names reports a Schema_Issue at /hazard", () => {
    fc.assert(
      fc.property(arbCard(), arbBadHazard, (card, bad) => {
        const doc = withoutNewFields(card);
        doc.hazard = bad;
        const result = loadCards([doc]);
        expect(result.schemaIssues.some((i) => i.path === "/hazard")).toBe(true);
        expect(result.library.partCards.size).toBe(0);
      }),
      fcParams(),
    );
  });

  it("a non-boolean off_at_power_up reports a Schema_Issue at /off_at_power_up", () => {
    fc.assert(
      fc.property(arbCard(), arbNonBoolean, (card, bad) => {
        const doc = withoutNewFields(card);
        doc.off_at_power_up = bad;
        const result = loadCards([doc]);
        expect(result.schemaIssues.some((i) => i.path === "/off_at_power_up")).toBe(true);
        expect(result.library.partCards.size).toBe(0);
      }),
      fcParams(),
    );
  });
});
