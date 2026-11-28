import fc from "fast-check";
import type { Action, Condition, IGORRecipe } from "../../../src/parts/generated/recipe";
import { arbMeterCheck } from "./meter-check";
import {
  arbCardId,
  arbCode,
  arbId,
  arbNonEmptyText,
  arbPinId,
  arbScalar,
  arbSmallObject,
  arbText,
  atLeastOne,
  uniqueBy,
} from "./primitives";
import { arbTrust } from "./trust";

const arbFact: fc.Arbitrary<string> = fc
  .tuple(
    fc.constantFrom("part", "card", "plan", "board", "param", "pin"),
    fc.string({ unit: fc.constantFrom(..."abcdefghijklmnopqrstuvwxyz0123456789_.+-".split("")), minLength: 1, maxLength: 10 }),
  )
  .map(([prefix, rest]) => `${prefix}.${rest}`);

const arbLeaf: fc.Arbitrary<Condition> = fc.record(
  {
    fact: arbFact,
    op: fc.constantFrom("eq", "ne", "lt", "le", "gt", "ge", "in", "exists", "missing"),
    value: arbScalar,
  },
  { requiredKeys: ["fact", "op"] },
);

/** Conditions nest at most `depth` levels deep. */
function arbCondition(depth: number): fc.Arbitrary<Condition> {
  if (depth <= 0) return fc.oneof(arbLeaf, fc.constant<Condition>({ always: true }));
  const inner = arbCondition(depth - 1);
  return fc.oneof(
    arbLeaf,
    fc.constant<Condition>({ always: true }),
    fc.array(inner, { minLength: 1, maxLength: 2 }).map((items): Condition => ({ all: atLeastOne(items) })),
    fc.array(inner, { minLength: 1, maxLength: 2 }).map((items): Condition => ({ any: atLeastOne(items) })),
    inner.map((not): Condition => ({ not })),
  );
}

const arbEndpoint: fc.Arbitrary<string> = fc.oneof(
  arbPinId.map((pin) => `self.${pin}`),
  fc.constantFrom("board.3V3", "board.GND", "rail.3V3", "rail.5V", "rail.GND"),
  arbPinId.map((pin) => `new.R1.${pin}`),
);

const arbAction: fc.Arbitrary<Action> = fc.oneof(
  fc.record({
    do: fc.constant("require-supply" as const),
    rail: fc.constantFrom("3V3", "5V"),
    code: arbCode,
    message: arbText(),
  }),
  fc.record(
    {
      do: fc.constant("constrain-pin" as const),
      pin: arbPinId,
      board_pin_class: fc.subarray(["safe", "caution"] as const),
      not_strapping: fc.boolean(),
      needs_internal_pull: fc.boolean(),
      code: arbCode,
      message: arbText(),
    },
    { requiredKeys: ["do", "pin", "code", "message"] },
  ),
  fc.record({
    do: fc.constant("add-component" as const),
    ref_prefix: fc.constantFrom("R", "C", "D", "Q", "LED"),
    part: arbCardId,
    value: arbText(8),
    between: fc.tuple(arbEndpoint, arbEndpoint),
    code: arbCode,
    message: arbText(),
  }),
  fc.record({
    do: fc.constant("add-gate" as const),
    gate: arbMeterCheck(["SIG"], []),
  }),
  fc.record({
    do: fc.constant("set-runtime" as const),
    key: fc.constantFrom("active_level", "hx711_gain", "hx711_rate_sps", "settle_ms"),
    value: arbScalar,
  }),
  fc.record({
    do: fc.constant("ask-user" as const),
    question: arbText(),
    options: fc
      .array(arbText(), { minLength: 2, maxLength: 4 })
      .map((options): [string, string, ...string[]] => {
        const [a, b, ...rest] = options;
        if (a === undefined || b === undefined) throw new Error("fewer than two options");
        return [a, b, ...rest];
      }),
    sets: arbText(8),
  }),
  fc.record({
    do: fc.constant("raise" as const),
    severity: fc.constantFrom("blocker", "warning", "info"),
    code: arbCode,
    message: arbText(),
  }),
);

/** Schema-valid recipe. Trust is never verified. */
export function arbRecipe(): fc.Arbitrary<IGORRecipe> {
  return fc.record(
    {
      schema_version: fc.constant("1.0" as const),
      id: arbId,
      title: arbText(),
      applies_to: fc.record(
        {
          parts: uniqueBy(arbCardId, (id) => id, { minLength: 1, maxLength: 3 }).map(atLeastOne),
          variants: uniqueBy(arbId, (id) => id, { maxLength: 2 }),
        },
        { requiredKeys: ["parts"] },
      ),
      priority: fc.integer({ min: -50, max: 500 }),
      params: fc.dictionary(
        fc.string({ unit: fc.constantFrom(..."abcdefgh".split("")), minLength: 1, maxLength: 4 }).map((name) => `p_${name}`),
        fc.record(
          {
            type: fc.constantFrom("number", "string", "boolean"),
            enum: fc.array(arbScalar, { maxLength: 3 }),
            default: arbScalar,
            description: arbText(),
          },
          { requiredKeys: ["type", "default", "description"] },
        ),
        { maxKeys: 2 },
      ),
      when: arbCondition(2),
      actions: fc.array(arbAction, { minLength: 1, maxLength: 3 }).map(atLeastOne),
      explain: fc.record({ why: arbNonEmptyText(), source: arbText() }),
      tests: fc
        .array(
          fc.record({
            name: arbNonEmptyText(),
            given: arbSmallObject,
            expect: fc.record(
              {
                fires: fc.boolean(),
                problem_codes: fc.array(arbCode, { maxLength: 2 }),
                adds_components: fc.integer({ min: 0, max: 5 }),
                adds_gates: fc.integer({ min: 0, max: 5 }),
              },
              { requiredKeys: [] },
            ),
          }),
          { minLength: 1, maxLength: 2 },
        )
        .map(atLeastOne),
      trust: arbTrust,
    },
    { requiredKeys: ["schema_version", "id", "title", "applies_to", "when", "actions", "explain", "tests", "trust"] },
  ) as fc.Arbitrary<IGORRecipe>;
}
