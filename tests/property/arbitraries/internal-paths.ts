/**
 * Generators for the board profile's `power.internal_paths` field (spec 5, virtual-lab).
 * Drafts only: origin `ai-draft`, every hand check open (`done: false`, `result: null`).
 */
import fc from "fast-check";
import type { IGORBoardProfile } from "../../../src/parts";
import { arbId, arbNonEmptyText, arbText } from "./primitives";

type InternalPaths = NonNullable<IGORBoardProfile["power"]["internal_paths"]>;
type HandCheck = InternalPaths["hand_checks"][number];

const arbPinName: fc.Arbitrary<string> = fc
  .tuple(fc.constantFrom("left", "right", "top", "bottom"), fc.stringMatching(/^[A-Z][A-Z0-9]{0,3}$/))
  .map(([h, l]) => `${h}.${l}`);

const arbPinList = fc.array(arbPinName, { minLength: 1, maxLength: 4 }) as fc.Arbitrary<[string, ...string[]]>;

const arbOpenHandCheck: fc.Arbitrary<HandCheck> = fc.record(
  {
    id: arbId,
    what: arbNonEmptyText(),
    how: arbNonEmptyText(),
    expect: arbText(),
    affects: fc.array(arbText(12), { maxLength: 3 }),
    safety: fc.boolean(),
    done: fc.constant(false),
    result: fc.constant(null),
  },
  { requiredKeys: ["id", "what", "how", "done"] },
);

const arbVolts = fc.option(fc.integer({ min: 0, max: 5000 }).map((mv) => mv / 1000), { nil: null });

/** A schema-valid draft `internal_paths` object. */
export const arbInternalPaths: fc.Arbitrary<InternalPaths> = fc.record(
  {
    origin: fc.constant("ai-draft" as const),
    note: arbText(),
    same_net: fc.array(fc.array(arbPinName, { minLength: 2, maxLength: 3 }) as fc.Arbitrary<[string, string, ...string[]]>, {
      maxLength: 2,
    }),
    isolated: fc.array(
      fc.record(
        {
          a: arbPinList,
          b: arbPinList,
          modes: fc.subarray(["continuity", "resistance", "diode"] as const, { minLength: 1 }) as fc.Arbitrary<
            [("continuity" | "resistance" | "diode"), ...("continuity" | "resistance" | "diode")[]]
          >,
          note: arbText(),
        },
        { requiredKeys: ["a", "b", "modes"] },
      ),
      { maxLength: 2 },
    ),
    regulator_path: fc.option(
      fc.record({ from_pin: arbPinName, to_pin: arbPinName, diode_mode_v: arbVolts, resistance_ohm: arbVolts }),
      { nil: null },
    ),
    vin_diode: fc.option(fc.record({ anode_pin: arbPinName, cathode_pin: arbPinName, vf_v: arbVolts }), { nil: null }),
    gpio_protection: fc.option(fc.record({ to_rail: fc.constantFrom("3V3" as const, "GND" as const), vf_v: arbVolts }), {
      nil: null,
    }),
    hand_checks: fc.array(arbOpenHandCheck, { minLength: 1, maxLength: 2 }) as fc.Arbitrary<[HandCheck, ...HandCheck[]]>,
  },
  { requiredKeys: ["origin", "same_net", "regulator_path", "vin_diode", "gpio_protection", "hand_checks"] },
);
