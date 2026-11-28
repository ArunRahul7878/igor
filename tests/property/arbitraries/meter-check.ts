import fc from "fast-check";
import type { MeterCheck } from "../../../src/parts/generated/part-card";
import { arbId, arbNonEmptyText, arbNumber, arbText, uniqueBy } from "./primitives";

type Expectation = NonNullable<MeterCheck["expect"]>;

export const arbExpectation: fc.Arbitrary<Expectation> = fc.oneof(
  fc
    .tuple(arbNumber, arbNumber, fc.constantFrom("ohm", "V", "mV", "mA"))
    .map(([a, b, unit]): Expectation => ({ min: Math.min(a, b), max: Math.max(a, b), unit })),
  fc.constantFrom("open", "continuity", "no-continuity").map((state): Expectation => ({ state })),
);

export const arbFailureHint = fc.record({
  reading: arbText(),
  likely: arbText(),
  fix: arbText(),
});

/** Probe point: a pin of the part, a board pin, a pin of another part, or a place on the body. */
function arbProbePoint(pinIds: readonly string[]): fc.Arbitrary<string> {
  const options: fc.Arbitrary<string>[] = [
    fc.constantFrom("board:3V3", "board:GND", "body:case", "ref:U1.SDA"),
  ];
  if (pinIds.length > 0) options.push(fc.constantFrom(...pinIds).map((id) => `pin:${id}`));
  return fc.oneof(...options);
}

/**
 * Meter check whose `pin:` probe points name pins in `pinIds`.
 * `expect_by_variant` keys come from `variantIds`; it is only generated when there are variants.
 */
export function arbMeterCheck(
  pinIds: readonly string[],
  variantIds: readonly string[],
): fc.Arbitrary<MeterCheck> {
  const arbExpectBlock: fc.Arbitrary<Pick<MeterCheck, "expect" | "expect_by_variant">> = fc.oneof(
    arbExpectation.map((expect) => ({ expect })),
    ...(variantIds.length > 0
      ? [
          fc
            .uniqueArray(fc.constantFrom(...variantIds), { minLength: 1, maxLength: variantIds.length })
            .chain((keys) =>
              fc.array(arbExpectation, { minLength: keys.length, maxLength: keys.length }).map((values) => ({
                expect_by_variant: Object.fromEntries(keys.map((key, i) => [key, values[i] as Expectation])),
              })),
            ),
        ]
      : []),
  );

  return fc
    .tuple(
      fc.record(
        {
          id: arbId,
          title: arbText(),
          phase: fc.constantFrom("part-alone", "unpowered", "powered"),
          mode: fc.constantFrom("resistance", "continuity", "dc-voltage", "diode"),
          red: arbProbePoint(pinIds),
          black: arbProbePoint(pinIds),
          user_action: arbText(),
          why: arbNonEmptyText(),
          protects_against: fc.uniqueArray(
            fc.constantFrom(
              "supply-short",
              "reversed-supply",
              "wrong-rail",
              "wrong-row",
              "missing-wire",
              "missing-component",
              "wrong-value",
              "reversed-polarity",
              "broken-part",
              "wrong-variant",
            ),
            { maxLength: 3 },
          ),
          if_fail: fc.array(arbFailureHint, { maxLength: 2 }),
        },
        { requiredKeys: ["id", "title", "phase", "mode", "red", "black", "why"] },
      ),
      arbExpectBlock,
    )
    .map(([base, expectBlock]): MeterCheck => ({ ...base, ...expectBlock }));
}

export function arbMeterChecks(
  pinIds: readonly string[],
  variantIds: readonly string[],
  maxLength = 3,
): fc.Arbitrary<MeterCheck[]> {
  return uniqueBy(arbMeterCheck(pinIds, variantIds), (check) => check.id, { maxLength });
}
