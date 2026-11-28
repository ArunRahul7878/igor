import fc from "fast-check";
import type { IGORBoardProfile } from "../../../src/parts/generated/board-profile";
import type { IGORPartCard } from "../../../src/parts/generated/part-card";
import type { Condition, IGORPlan } from "../../../src/parts/generated/igor-plan";
import { formatValue } from "../../../src/parts/value/value-codec";
import { arbComponentValue } from "./component-value";
import { arbNonEmptyText, arbNumber, arbRefPrefix, arbSmallObject, arbText, atLeastOne } from "./primitives";

/** The documents a plan is generated against. Both lists must be non-empty. */
export interface PlanLibrary {
  readonly cards: readonly IGORPartCard[];
  readonly boards: readonly IGORBoardProfile[];
}

const ENDPOINT_PIN = /^[A-Za-z0-9+_-]+$/;

interface ChosenPart {
  ref: string;
  card: IGORPartCard;
  variant: string | undefined;
  unknown: boolean;
}

const arbRefs = (count: number): fc.Arbitrary<string[]> =>
  fc
    .uniqueArray(fc.tuple(arbRefPrefix, fc.integer({ min: 1, max: 99 })).map(([p, n]) => `${p}${n}`), {
      minLength: count,
      maxLength: count,
    })
    // Reference designators allow at most three letters and two digits.
    .filter((refs) => refs.every((ref) => /^[A-Z]{1,3}[0-9]{1,2}$/.test(ref)));

/** Value text for passives, in the notations the plan schema accepts. */
const arbPlanValue: fc.Arbitrary<string> = arbComponentValue(["ohm", "farad"]).map(formatValue);

/** Pin ids of the card as seen through the chosen variant. */
function pinIdsOf(part: ChosenPart): string[] {
  const variant = part.card.variants?.find((candidate) => candidate.id === part.variant);
  const pins = variant?.pins ?? part.card.pins;
  return pins.map((pin) => pin.id);
}

type Rules = NonNullable<NonNullable<IGORPlan["behavior"]>["rules"]>;

function arbRules(parts: readonly ChosenPart[]): fc.Arbitrary<Rules> {
  const readings = parts.flatMap((part) => part.card.runtime.readings.map((reading) => `${part.ref}.${reading.id}`));
  const commands = parts.flatMap((part) =>
    part.card.runtime.actions.map((action) => ({ target: part.ref, action: action.id })),
  );
  if (readings.length === 0 || commands.length === 0) return fc.constant([]);
  const arbWhen: fc.Arbitrary<Condition> = fc.record(
    {
      reading: fc.constantFrom(...readings),
      op: fc.constantFrom("lt", "le", "gt", "ge", "eq", "ne"),
      value: arbNumber,
      for_ms: fc.integer({ min: 0, max: 600000 }),
    },
    { requiredKeys: ["reading", "op", "value"] },
  );
  const arbCommand = fc.constantFrom(...commands);
  return fc.array(
    fc.record(
      {
        when: arbWhen,
        then: fc.array(arbCommand, { minLength: 1, maxLength: 2 }),
        otherwise: fc.array(arbCommand, { maxLength: 2 }),
      },
      { requiredKeys: ["when", "then"] },
    ),
    { maxLength: 2 },
  ) as fc.Arbitrary<Rules>;
}

/** Valid plans over `library`: real boards and cards, legal pin ids, plausible passive values. */
export function arbPlan(library: PlanLibrary): fc.Arbitrary<IGORPlan> {
  if (library.cards.length === 0 || library.boards.length === 0) {
    throw new Error("arbPlan needs at least one card and one board");
  }
  const arbChosen = (ref: string): fc.Arbitrary<ChosenPart> =>
    fc.constantFrom(...library.cards).chain((card) => {
      const variantIds = (card.variants ?? []).map((variant) => variant.id);
      return fc
        .tuple(
          variantIds.length > 0 ? fc.option(fc.constantFrom(...variantIds), { nil: undefined }) : fc.constant(undefined),
          fc.integer({ min: 0, max: 9 }),
        )
        .map(([variant, dice]): ChosenPart => ({ ref, card, variant, unknown: dice === 0 }));
    });

  return fc
    .tuple(fc.constantFrom(...library.boards), fc.integer({ min: 1, max: 5 }))
    .chain(([board, count]) =>
      arbRefs(count).chain((refs) =>
        fc.tuple(...refs.map(arbChosen)).chain((chosen) => {
          const boardLabels = board.pins.map((pin) => pin.label).filter((label) => ENDPOINT_PIN.test(label));
          const endpoints = [
            ...boardLabels.map((label) => `board.${label}`),
            ...chosen
              .filter((part) => !part.unknown)
              .flatMap((part) => pinIdsOf(part).map((id) => `${part.ref}.${id}`)),
          ];
          const arbPart = (part: ChosenPart): fc.Arbitrary<IGORPlan["parts"][number]> =>
            fc.record(
              {
                ref: fc.constant(part.ref),
                part: fc.constant(part.unknown ? "unknown" : part.card.id),
                variant: part.variant !== undefined && !part.unknown ? fc.constant(part.variant) : fc.constant(undefined),
                name: arbText(40),
                value: arbPlanValue,
                params: arbSmallObject,
                unknown: fc.record(
                  {
                    description: arbText(),
                    markings: fc.array(arbText(8), { maxLength: 2 }),
                    link: fc.constant("https://example.com/part"),
                    pins: fc.array(arbText(6), { maxLength: 3 }),
                  },
                  { requiredKeys: ["description"] },
                ),
              },
              { requiredKeys: ["ref", "part"] },
            ).map((raw) => {
              // `variant` is only present for known parts that chose one; unknown block only for unknown parts.
              const { variant, unknown, ...rest } = raw;
              return {
                ...rest,
                ...(variant !== undefined ? { variant } : {}),
                ...(part.unknown ? { unknown: unknown ?? { description: "" } } : {}),
              };
            });
          return fc.record(
            {
              igor_plan: fc.constant("1.0" as const),
              title: arbNonEmptyText(80),
              description: arbText(600),
              board: fc.constant(board.id),
              power: fc.oneof(
                fc.constant({ source: "usb" as const }),
                fc
                  .integer({ min: 1, max: 120 })
                  .map((tenths) => ({ source: "external-vin" as const, external_v: tenths / 10 })),
              ),
              wifi: fc.boolean(),
              parts: fc.tuple(...chosen.map(arbPart)).map((parts) => atLeastOne(parts)),
              connections: fc
                .uniqueArray(
                  fc
                    .tuple(fc.constantFrom(...endpoints), fc.constantFrom(...endpoints), arbText(40))
                    .filter(([from, to]) => from !== to),
                  { selector: ([from, to]) => `${from}|${to}`, minLength: 1, maxLength: 8 },
                )
                .chain((rows) =>
                  fc.array(fc.boolean(), { minLength: rows.length, maxLength: rows.length }).map((withNote) =>
                    rows.map(([from, to, note], i) => (withNote[i] ? { from, to, note } : { from, to })),
                  ),
                ),
              behavior: arbRules(chosen).chain((rules) =>
                fc.record(
                  {
                    summary: arbText(300),
                    sample_ms: fc.integer({ min: 50, max: 600000 }),
                    rules: fc.constant(rules),
                    display: fc.array(
                      fc.record({
                        target: fc.constantFrom(...chosen.map((part) => part.ref)),
                        lines: fc.array(arbText(48), { minLength: 1, maxLength: 4 }),
                      }),
                      { maxLength: 2 },
                    ),
                  },
                  { requiredKeys: ["summary"] },
                ),
              ),
              notes: fc.array(arbText(), { maxLength: 3 }),
              source: fc.record(
                {
                  kind: fc.constantFrom("ai-chat", "igor-ai", "starter", "human"),
                  ai: arbText(),
                  prompt_version: arbText(),
                },
                { requiredKeys: ["kind"] },
              ),
              revision: fc.record(
                {
                  rev: fc.constantFrom(..."ABCDEFGH".split("")),
                  based_on: fc.option(arbText(), { nil: null }),
                  changes: fc.array(arbText(), { maxLength: 2 }),
                },
                { requiredKeys: ["rev"] },
              ),
            },
            { requiredKeys: ["igor_plan", "title", "board", "parts", "connections"] },
          ) as fc.Arbitrary<IGORPlan>;
        }),
      ),
    );
}
