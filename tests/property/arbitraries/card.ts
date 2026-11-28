import fc from "fast-check";
import type {
  Electrical,
  IGORPartCard,
  Interface,
  Pin,
  SelfTest,
  Variant,
} from "../../../src/parts/generated/part-card";
import { arbFailureHint, arbMeterChecks } from "./meter-check";
import {
  arbCardId,
  arbHexByte,
  arbId,
  arbNonEmptyText,
  arbNullableNumber,
  arbNumber,
  arbPinId,
  arbPinLabel,
  arbSmallObject,
  arbText,
  arbUrl,
  atLeastTwo,
  uniqueBy,
} from "./primitives";
import { arbTrust } from "./trust";

const PIN_ROLES = [
  "power", "ground", "i2c-sda", "i2c-scl", "spi-sck", "spi-mosi", "spi-miso", "spi-cs",
  "uart-tx", "uart-rx", "analog-out", "digital-out", "digital-in", "pulse-out", "pwm-in",
  "clock-in", "onewire", "bridge-exc+", "bridge-exc-", "bridge-sig+", "bridge-sig-",
  "anode", "cathode", "terminal", "config", "nc",
] as const;

/** Commands from docs/contracts/firmware-serial-protocol.md, for generated self tests. */
const SELF_TEST_COMMANDS = [
  "i2c_id", "hx711_read", "pulse_echo", "count_pulses", "adc_read", "wait_edge",
  "servo_sweep", "oled_pattern", "gpio_pulse", "gpio_write",
] as const;

export const arbPin: fc.Arbitrary<Pin> = fc.record(
  {
    id: arbPinId,
    label: arbPinLabel,
    label_variants: fc.array(arbPinLabel, { maxLength: 2 }),
    role: fc.constantFrom(...PIN_ROLES),
    direction: fc.constantFrom("in", "out", "bidir", "passive", "power"),
    connects_to: fc.constantFrom("board", "part", "any"),
    required: fc.boolean(),
    wire_color: arbText(8),
    notes: arbText(),
  },
  { requiredKeys: ["id", "label", "role", "direction"] },
);

/** A pin list with unique ids. */
function arbPinList(minLength: number, maxLength: number): fc.Arbitrary<Pin[]> {
  return uniqueBy(arbPin, (pin) => pin.id, { minLength, maxLength });
}

const arbSupply: fc.Arbitrary<NonNullable<Electrical["supply"]>> = fc.record(
  {
    min_v: arbNumber,
    typ_v: arbNumber,
    max_v: arbNumber,
    abs_max_v: arbNullableNumber,
    recommended_rail: fc.constantFrom("3V3", "5V"),
    note: arbText(),
  },
  { requiredKeys: ["min_v", "typ_v", "max_v", "abs_max_v", "recommended_rail"] },
);

const arbElectrical: fc.Arbitrary<Electrical> = fc.record(
  {
    supply: fc.option(arbSupply, { nil: null }),
    logic: fc.record(
      {
        family: fc.constantFrom("3v3", "5v", "follows-supply", "none"),
        input_high_min_v: arbNullableNumber,
        input_low_max_v: arbNullableNumber,
        output_high_max_v: arbNullableNumber,
        tolerant_5v: fc.option(fc.boolean(), { nil: null }),
        note: arbText(),
      },
      { requiredKeys: ["family", "tolerant_5v"] },
    ),
    current_ma: fc.record(
      { idle: arbNullableNumber, typ: arbNullableNumber, max: arbNullableNumber, note: arbText() },
      { requiredKeys: ["typ", "max"] },
    ),
    surge: fc.record({ peak_ma: arbNumber, bulk_cap_uf_min: arbNumber, reason: arbText() }),
  },
  { requiredKeys: ["supply", "logic", "current_ma"] },
);

/** One interface of each of the ten types. `pinIds` feeds the pulse trigger pin. */
function arbInterface(pinIds: readonly string[]): fc.Arbitrary<Interface> {
  const i2c = fc
    .uniqueArray(arbHexByte, { minLength: 1, maxLength: 3 })
    .chain((addresses) =>
      fc.record(
        {
          type: fc.constant("i2c" as const),
          addresses: fc.constant(addresses),
          default_address: fc.constantFrom(...addresses),
          address_select: arbText(),
          id_register: fc.option(
            fc.record(
              {
                reg: arbHexByte,
                expect: fc.array(arbHexByte, { minLength: 1, maxLength: 3 }),
                other_values: fc.dictionary(arbHexByte, arbText(), { maxKeys: 2 }),
              },
              { requiredKeys: ["reg", "expect"] },
            ),
            { nil: null },
          ),
          pullups_onboard: fc.record(
            {
              present: fc.constantFrom("yes", "no", "varies"),
              ohms: arbNullableNumber,
              to: fc.constantFrom("supply", "regulated-3v3", "unknown"),
            },
            { requiredKeys: ["present"] },
          ),
          max_khz: arbNumber,
          note: arbText(),
        },
        { requiredKeys: ["type", "addresses", "default_address", "id_register", "pullups_onboard"] },
      ),
    )
    .map((value): Interface => value as Interface);

  const trigger = fc.option(
    fc.record({
      pin: pinIds.length > 0 ? fc.constantFrom(...pinIds) : arbPinId,
      pulse_us: arbNumber,
      level: fc.constantFrom("high", "low"),
    }),
    { nil: null },
  );

  const members: fc.Arbitrary<Interface>[] = [
    i2c,
    fc.record(
      { type: fc.constant("spi" as const), mode: fc.constantFrom(0, 1, 2, 3), max_mhz: arbNumber, note: arbText() },
      { requiredKeys: ["type"] },
    ),
    fc.record(
      {
        type: fc.constant("uart" as const),
        baud: fc.integer({ min: 300, max: 1000000 }),
        identity_sentence: arbText(),
        note: arbText(),
      },
      { requiredKeys: ["type", "baud"] },
    ),
    fc.record(
      {
        type: fc.constant("analog" as const),
        out_min_v: arbNumber,
        out_max_v: arbNumber,
        out_max_v_at_5v: arbNullableNumber,
        ratiometric: fc.boolean(),
        note: arbText(),
      },
      { requiredKeys: ["type", "out_min_v", "out_max_v"] },
    ),
    fc.record(
      {
        type: fc.constant("digital" as const),
        output_type: fc.constantFrom("push-pull", "open-collector", "switch-to-gnd", "input-only"),
        active_level: fc.constantFrom("high", "low", "n/a"),
        needs_pullup: fc.boolean(),
        debounce_ms: arbNumber,
        protocol: arbText(8),
        note: arbText(),
      },
      { requiredKeys: ["type", "output_type", "active_level"] },
    ),
    fc.record(
      {
        type: fc.constant("pulse" as const),
        pulse_kind: fc.constantFrom("echo", "frequency", "count"),
        output_type: fc.constantFrom("push-pull", "open-collector"),
        trigger,
        pulse_min_us: arbNumber,
        pulse_max_us: arbNumber,
        timeout_us: arbNumber,
        max_hz: arbNumber,
        note: arbText(),
      },
      { requiredKeys: ["type", "pulse_kind", "output_type"] },
    ),
    fc.record(
      { type: fc.constant("onewire" as const), family_code: arbHexByte, note: arbText() },
      { requiredKeys: ["type"] },
    ),
    fc.record(
      {
        type: fc.constant("pwm-in" as const),
        freq_hz: arbNumber,
        pulse_min_us: arbNumber,
        pulse_max_us: arbNumber,
        neutral_us: arbNumber,
        note: arbText(),
      },
      { requiredKeys: ["type", "freq_hz", "pulse_min_us", "pulse_max_us"] },
    ),
    fc.record(
      {
        type: fc.constant("load" as const),
        load_kind: fc.constantFrom("led", "buzzer", "motor", "relay", "resistive"),
        current_ma: arbNumber,
        inductive: fc.boolean(),
        polarized: fc.boolean(),
        needs_series_resistor: fc.boolean(),
        forward_voltage_v: fc.option(
          fc.tuple(arbNumber, arbNumber, arbNumber).map(([a, b, c]) => {
            const [min, typ, max] = [a, b, c].sort((x, y) => x - y) as [number, number, number];
            return { min, typ, max };
          }),
          { nil: null },
        ),
        drive: fc.constantFrom("direct-gpio", "needs-driver", "module-has-driver"),
        active_level: fc.constantFrom("high", "low"),
        note: arbText(),
      },
      { requiredKeys: ["type", "load_kind", "current_ma", "inductive", "polarized", "needs_series_resistor", "drive"] },
    ),
    fc.record(
      {
        type: fc.constant("passive" as const),
        passive_kind: fc.constantFrom("bridge", "resistor", "capacitor", "diode", "potentiometer"),
        value_required: fc.boolean(),
        tolerance_pct: arbNumber,
        power_rating_w: arbNumber,
        bridge_ohm: fc.tuple(arbNumber, arbNumber).map(([a, b]) => ({ min: Math.min(a, b), max: Math.max(a, b) })),
        rated_output_mv_per_v: arbNumber,
        note: arbText(),
      },
      { requiredKeys: ["type", "passive_kind"] },
    ),
  ];
  return fc.oneof(...members);
}

const arbSelfTest: fc.Arbitrary<SelfTest> = fc.record(
  {
    method: fc.constantFrom(
      "i2c-id", "i2c-ack-then-observe", "hx711-read", "pulse-echo", "count-pulses",
      "adc-range", "digital-edge-prompt", "output-observe", "servo-sweep-observe",
    ),
    command: fc.constantFrom(...SELF_TEST_COMMANDS),
    params: arbSmallObject,
    pass: arbSmallObject,
    needs_user: fc.boolean(),
    prompt: arbText(),
    via_host: fc.boolean(),
    if_fail: fc.array(arbFailureHint, { maxLength: 2 }),
  },
  { requiredKeys: ["method", "command", "params", "pass", "needs_user", "if_fail"] },
);

/**
 * Variants: exactly one default. Each one reorders the default pins (`pin_order`,
 * a permutation of the card's pin ids), replaces them (`pins`), or neither.
 */
function arbVariants(pins: readonly Pin[]): fc.Arbitrary<Variant[]> {
  const pinIds = pins.map((pin) => pin.id);
  const arbVariant: fc.Arbitrary<Variant> = fc.oneof(
    fc.record(
      {
        id: arbId,
        name: arbText(),
        how_to_tell: arbText(),
        default: fc.boolean(),
        pin_order: fc.shuffledSubarray(pinIds, { minLength: pinIds.length, maxLength: pinIds.length }),
        electrical: arbSmallObject,
        interface: arbSmallObject,
        recipes: fc.array(arbId, { maxLength: 2 }),
        notes: arbText(),
      },
      { requiredKeys: ["id", "name", "how_to_tell", "pin_order"] },
    ),
    fc.record(
      {
        id: arbId,
        name: arbText(),
        how_to_tell: arbText(),
        default: fc.boolean(),
        pins: arbPinList(1, 3),
        electrical: arbSmallObject,
        interface: arbSmallObject,
        recipes: fc.array(arbId, { maxLength: 2 }),
        notes: arbText(),
      },
      { requiredKeys: ["id", "name", "how_to_tell", "pins"] },
    ),
    fc.record(
      { id: arbId, name: arbText(), how_to_tell: arbText(), default: fc.boolean(), notes: arbText() },
      { requiredKeys: ["id", "name", "how_to_tell"] },
    ),
  );
  return fc
    .tuple(uniqueBy(arbVariant, (variant) => variant.id, { minLength: 1, maxLength: 2 }), fc.nat(2))
    .map(([variants, pick]) => {
      const defaultIndex = pick % variants.length;
      return variants.map((variant, index): Variant => {
        if (index === defaultIndex) return { ...variant, default: true };
        // Other variants either omit `default` or say false.
        return variant.default === undefined ? variant : { ...variant, default: false };
      });
    });
}

/** Snake-case id as in the runtime readings and actions. */
const arbSnakeId: fc.Arbitrary<string> = fc
  .tuple(
    fc.constantFrom(..."abcdefghijklmnopqrstuvwxyz".split("")),
    fc.string({ unit: fc.constantFrom(..."abcdefghijklmnopqrstuvwxyz0123456789_".split("")), maxLength: 8 }),
  )
  .map(([first, rest]) => `${first}${rest}`);

/** Absent variants half the time, otherwise a valid variant list. */
function arbVariantsOrNone(pins: readonly Pin[]): fc.Arbitrary<Variant[] | undefined> {
  return fc.oneof(fc.constant(undefined), arbVariants(pins));
}

/** Schema-valid part card. Trust is never verified; unknowns are `null`. */
export function arbCard(): fc.Arbitrary<IGORPartCard> {
  return arbPinList(2, 4).chain((pins) => {
    const pinIds = pins.map((pin) => pin.id);
    return arbVariantsOrNone(pins).chain((variants) => {
      const variantIds = (variants ?? []).map((variant) => variant.id);
      return fc.record(
        {
          schema_version: fc.constant("1.0" as const),
          id: arbCardId,
          kind: fc.constantFrom("module", "component", "actuator", "passive"),
          identity: fc.record(
            {
              name: arbNonEmptyText(),
              category: fc.constantFrom("sensor", "display", "actuator", "input", "indicator", "amplifier", "passive"),
              summary: arbText(),
              aliases: fc.array(arbNonEmptyText(), { maxLength: 3 }),
              markings: fc.array(
                fc.record(
                  {
                    text: arbNonEmptyText(),
                    where: fc.constantFrom("chip", "silkscreen", "label", "body", "wire"),
                    note: arbText(),
                  },
                  { requiredKeys: ["text", "where"] },
                ),
                { maxLength: 3 },
              ),
              lookalikes: fc.array(
                fc.record(
                  { name: arbText(), how_to_tell: arbText(), part: arbCardId },
                  { requiredKeys: ["name", "how_to_tell"] },
                ),
                { maxLength: 2 },
              ),
              image: fc.option(arbText(), { nil: null }),
            },
            { requiredKeys: ["name", "category", "summary", "aliases", "markings"] },
          ),
          ...(variants !== undefined ? { variants: fc.constant(variants) } : {}),
          pins: fc.constant(atLeastTwo(pins)),
          electrical: arbElectrical,
          interface: arbInterface(pinIds),
          hosts: fc.array(
            fc.record(
              {
                passive_kind: fc.constantFrom("bridge", "resistor", "capacitor", "diode", "potentiometer"),
                pin_map: fc.dictionary(fc.constantFrom(...PIN_ROLES), fc.constantFrom(...pinIds), { minKeys: 1, maxKeys: 3 }),
                note: arbText(),
              },
              { requiredKeys: ["passive_kind", "pin_map"] },
            ),
            { maxLength: 2 },
          ),
          runtime: fc.record({
            driver: fc.constantFrom(
              "none", "adc", "digital-in", "digital-out", "pwm-servo", "pulse-echo",
              "pulse-count", "hx711", "i2c-generic", "bme280", "ssd1306",
            ),
            readings: uniqueBy(
              fc.record(
                {
                  id: arbSnakeId,
                  unit: arbText(6),
                  description: arbText(),
                  calibration: fc.constantFrom("none", "two-point", "tare-and-scale"),
                },
                { requiredKeys: ["id", "unit", "description"] },
              ),
              (reading) => reading.id,
              { maxLength: 3 },
            ),
            actions: uniqueBy(
              fc.record(
                { id: arbSnakeId, description: arbText(), params: arbSmallObject },
                { requiredKeys: ["id", "description"] },
              ),
              (action) => action.id,
              { maxLength: 3 },
            ),
          }),
          physical: fc.record(
            {
              mount: fc.constantFrom("breadboard", "flying-leads", "off-board"),
              connector: fc.constantFrom("male-header", "female-socket", "wire-leads", "legs"),
              pitch_mm: arbNullableNumber,
              body_mm: fc.option(
                fc.record({ l: arbNumber, w: arbNumber, h: arbNumber }, { requiredKeys: ["l", "w"] }),
                { nil: null },
              ),
              note: arbText(),
            },
            { requiredKeys: ["mount", "connector"] },
          ),
          checks: fc.record({
            meter: arbMeterChecks(pinIds, variantIds),
            self_test: fc.option(arbSelfTest, { nil: null }),
          }),
          recipes: fc.array(arbId, { maxLength: 2 }),
          identify_tree: arbId,
          code: fc.option(
            fc.record({
              library: fc.option(
                fc.record(
                  { name: arbNonEmptyText(), include: arbNonEmptyText(), url: arbUrl, depends_on: fc.array(arbText(8), { maxLength: 2 }) },
                  { requiredKeys: ["name", "include"] },
                ),
                { nil: null },
              ),
              snippet: fc.record({ globals: arbText(), setup: arbText(), loop: arbText() }),
            }),
            { nil: null },
          ),
          hazard: fc.constantFrom("mains", "lithium-cell", "charger"),
          off_at_power_up: fc.boolean(),
          trust: arbTrust,
          notes: fc.array(arbText(), { maxLength: 3 }),
        },
        {
          requiredKeys: [
            "schema_version", "id", "kind", "identity", "pins", "electrical", "interface",
            "runtime", "physical", "checks", "trust",
            ...(variants !== undefined ? (["variants"] as const) : []),
          ],
        },
      ) as fc.Arbitrary<IGORPartCard>;
    });
  });
}

