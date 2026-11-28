import { readFileSync } from "node:fs";
import { join } from "node:path";
import Ajv2020 from "ajv/dist/2020";
import type { ValidateFunction } from "ajv/dist/2020";
import addFormats from "ajv-formats";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { fcParams } from "../helpers/fc-config";
import { parseValue } from "../../../src/parts/value/value-codec";
import {
  arbBoard,
  arbCard,
  arbComponentValue,
  arbPinName,
  arbPlan,
  arbRecipe,
  arbTrust,
  arbValueText,
  asVerifiedInMemory,
} from "./index";

// Seed comes from IGOR_PBT_SEED so a CI failure can be replayed.
const params = fcParams();

const SCHEMA_DIR = join(__dirname, "..", "..", "..", "data", "schemas");
const SCHEMA_NAMES = ["common", "part-card", "board-profile", "recipe", "igor-plan"] as const;

function readSchema(name: string): { $id: string } {
  return JSON.parse(readFileSync(join(SCHEMA_DIR, `${name}.schema.json`), "utf8")) as { $id: string };
}

const ajv = new Ajv2020({ allErrors: true, strict: false });
addFormats(ajv);
for (const name of SCHEMA_NAMES) ajv.addSchema(readSchema(name));

function validatorFor(name: (typeof SCHEMA_NAMES)[number]): ValidateFunction {
  const validate = ajv.getSchema(readSchema(name).$id);
  if (validate === undefined) throw new Error(`schema ${name} did not compile`);
  return validate;
}

const validateCard = validatorFor("part-card");
const validateBoard = validatorFor("board-profile");
const validateRecipe = validatorFor("recipe");
const validatePlan = validatorFor("igor-plan");

/** Run a validator and hand back a readable failure message when the document is invalid. */
function problems(validate: ValidateFunction, doc: unknown): string {
  return validate(doc) ? "" : ajv.errorsText(validate.errors, { separator: "; " });
}

// 500 runs of large documents, each validated by Ajv, take longer than the 5 s default.
describe("shared arbitraries", { timeout: 120_000 }, () => {
  // Feature: parts-and-schemas, shared arbitraries smoke test
  // Validates: Requirements 9.3, 9.5
  it("arbCard documents pass the part card schema and are never verified", () => {
    fc.assert(
      fc.property(arbCard(), (card) => {
        expect(problems(validateCard, card)).toBe("");
        expect(card.trust.verified).toBe(false);
        expect(card.trust.verified_by).toBeNull();
      }),
      params,
    );
  });

  // Validates: Requirements 9.3
  it("arbBoard documents pass the board profile schema and are never verified", () => {
    fc.assert(
      fc.property(arbBoard(), (board) => {
        expect(problems(validateBoard, board)).toBe("");
        expect(board.trust.verified).toBe(false);
      }),
      params,
    );
  });

  // Validates: Requirements 9.3
  it("arbRecipe documents pass the recipe schema and are never verified", () => {
    fc.assert(
      fc.property(arbRecipe(), (recipe) => {
        expect(problems(validateRecipe, recipe)).toBe("");
        expect(recipe.trust.verified).toBe(false);
      }),
      params,
    );
  });

  // Validates: Requirements 9.3, 13.7
  it("arbPlan documents pass the plan schema and use the library's board", () => {
    const arbLibraryAndPlan = fc
      .tuple(fc.array(arbCard(), { minLength: 1, maxLength: 3 }), fc.array(arbBoard(), { minLength: 1, maxLength: 2 }))
      .chain(([cards, boards]) => arbPlan({ cards, boards }).map((plan) => ({ plan, boards })));
    fc.assert(
      fc.property(arbLibraryAndPlan, ({ plan, boards }) => {
        expect(problems(validatePlan, plan)).toBe("");
        expect(boards.map((board) => board.id)).toContain(plan.board);
      }),
      params,
    );
  });

  // Validates: Requirements 9.5
  it("arbCard covers every interface type, trust level, variant form and optional field", () => {
    const cards = fc.sample(arbCard(), { numRuns: 500, seed: 20260101 });
    const types = new Set(cards.map((card) => card.interface.type));
    expect([...types].sort()).toEqual(
      ["analog", "digital", "i2c", "load", "onewire", "passive", "pulse", "pwm-in", "spi", "uart"],
    );
    expect(new Set(cards.map((card) => card.trust.level))).toEqual(new Set(["community-tested", "imported"]));
    expect(cards.some((card) => card.variants === undefined)).toBe(true);
    expect(cards.some((card) => card.variants?.some((variant) => variant.pin_order !== undefined))).toBe(true);
    expect(cards.some((card) => card.variants?.some((variant) => variant.pins !== undefined))).toBe(true);
    expect(cards.some((card) => card.electrical.supply === null)).toBe(true);
    expect(cards.some((card) => card.electrical.logic.tolerant_5v === null)).toBe(true);
    expect(cards.some((card) => card.hazard !== undefined)).toBe(true);
    expect(cards.some((card) => card.hazard === undefined)).toBe(true);
    expect(cards.some((card) => card.checks.self_test === null)).toBe(true);
  });

  // Validates: Requirements 12.4
  it("arbPinName rewrites a pin's names and generated pin names cover digits, + - _ and non-ASCII letters", () => {
    const pins = fc.sample(arbCard(), { numRuns: 300, seed: 7 }).flatMap((card) => card.pins);
    const joined = pins.map((pin) => `${pin.id}${pin.label}`).join("");
    expect(joined).toMatch(/[0-9]/);
    expect(joined).toMatch(/\+/);
    expect(joined).toMatch(/-/);
    expect(joined).toMatch(/_/);
    expect(joined).toMatch(/[^\u0000-\u007f]/);

    fc.assert(
      fc.property(
        fc.constantFrom(...pins).chain((pin) => fc.tuple(fc.constant(pin), arbPinName(pin))),
        ([pin, name]) => {
          const known = [pin.id, pin.label, ...(pin.label_variants ?? [])].map((n) => n.toLowerCase());
          expect(known).toContain(name.trim().toLowerCase());
        },
      ),
      params,
    );
  });

  // Validates: Requirements 9.3
  it("arbComponentValue and arbValueText produce text the codec accepts", () => {
    fc.assert(
      fc.property(arbComponentValue(), arbValueText(), (value, text) => {
        expect(value.value).toBeGreaterThan(0);
        expect(parseValue(text).ok).toBe(true);
      }),
      params,
    );
  });

  // Validates: Requirements 9.3
  it("verified trust exists only when a test builds it on purpose in memory", () => {
    fc.assert(
      fc.property(arbCard(), (card) => {
        expect(card.trust.verified).toBe(false);
        const verified = { ...card, trust: asVerifiedInMemory(card.trust) };
        expect(problems(validateCard, verified)).toBe("");
        expect(verified.trust.verified).toBe(true);
      }),
      params,
    );
    fc.assert(fc.property(arbTrust, (trust) => !trust.verified), params);
  });
});
