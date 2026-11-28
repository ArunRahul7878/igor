import fc from "fast-check";
import type { BoardPin, IGORBoardProfile } from "../../../src/parts/generated/board-profile";
import {
  arbId,
  arbNonEmptyText,
  arbNumber,
  arbText,
  atLeastOne,
  uniqueBy,
} from "./primitives";
import { arbTrust } from "./trust";

type HeaderId = "left" | "right" | "top" | "bottom";
type PinClass = "safe" | "caution" | "avoid" | "never";
type PinRole = BoardPin["roles"][number];

/** GPIO numbers a generated board may expose (6 to 11 are the flash pins). */
const USABLE_GPIO = [0, 1, 2, 3, 4, 5, 12, 13, 14, 15, 16, 17, 18, 19, 21, 22, 23, 25, 26, 27, 32, 33, 34, 35];
const FLASH_GPIO = [6, 7, 8, 9, 10, 11];

interface GpioPinAttrs {
  header: HeaderId;
  pinClass: PinClass;
  inputOnly: boolean;
  adcChannel: number | null;
  extraRoles: PinRole[];
  internalPull: boolean;
  boot: string | null;
  notes: string;
}

const arbHeaderId: fc.Arbitrary<HeaderId> = fc.constantFrom("left", "right", "top", "bottom");

const arbGpioAttrs: fc.Arbitrary<GpioPinAttrs> = fc.record({
  header: arbHeaderId,
  pinClass: fc.constantFrom<PinClass>("safe", "caution", "avoid", "never"),
  inputOnly: fc.boolean(),
  adcChannel: fc.option(fc.integer({ min: 0, max: 7 }), { nil: null }),
  extraRoles: fc.subarray<PinRole>(["pwm-out", "pulse-in", "i2c-sda", "i2c-scl", "onewire"], { maxLength: 3 }),
  internalPull: fc.boolean(),
  boot: fc.option(arbText(), { nil: null }),
  notes: arbText(),
});

function railPin(label: string, kind: "power" | "ground", header: HeaderId): Omit<BoardPin, "position"> {
  return {
    label,
    gpio: null,
    kind,
    header,
    class: "rail",
    roles: [kind === "ground" ? "ground" : "supply-3v3"],
  };
}

/** Pin table, headers and the planner lists, all consistent with each other. */
function arbPinTable(): fc.Arbitrary<{
  pins: BoardPin[];
  headers: IGORBoardProfile["headers"];
  gpios: number[];
  strapping: number[];
  flash: number[];
}> {
  return fc
    .tuple(
      fc.uniqueArray(fc.constantFrom(...USABLE_GPIO), { minLength: 2, maxLength: 6 }),
      fc.subarray(FLASH_GPIO),
      arbHeaderId,
      arbHeaderId,
    )
    .chain(([gpios, flash, railHeader, groundHeader]) =>
      fc
        .tuple(
          fc.array(arbGpioAttrs, { minLength: gpios.length, maxLength: gpios.length }),
          fc.subarray(gpios),
        )
        .map(([attrs, strapping]) => {
          const raw: Array<Omit<BoardPin, "position">> = [
            railPin("3V3", "power", railHeader),
            railPin("GND", "ground", groundHeader),
          ];
          gpios.forEach((gpio, index) => {
            const a = attrs[index];
            if (a === undefined) throw new Error("attribute list is shorter than the pin list");
            const isStrapping = strapping.includes(gpio);
            const adc = a.adcChannel === null ? null : { unit: 1 as const, channel: a.adcChannel };
            const roles: PinRole[] = a.inputOnly
              ? ["digital-in", ...(adc !== null ? (["analog-in"] as PinRole[]) : [])]
              : ["digital-out", "digital-in", ...(adc !== null ? (["analog-in"] as PinRole[]) : []), ...a.extraRoles];
            raw.push({
              label: `G${gpio}`,
              gpio,
              kind: "gpio",
              header: a.header,
              // Strapping pins are never "safe".
              class: isStrapping && a.pinClass === "safe" ? "caution" : a.pinClass,
              roles,
              adc,
              input_only: a.inputOnly,
              internal_pull: a.internalPull,
              strapping: isStrapping
                ? { must_be_at_boot: "low", default_pull: "down", effect: "Changes the boot mode." }
                : null,
              boot_behaviour: a.boot,
              reserved_for: null,
              other_functions: [],
              notes: a.notes,
            });
          });

          const next = new Map<HeaderId, number>();
          const pins: BoardPin[] = raw.map((pin) => {
            const position = (next.get(pin.header) ?? 0) + 1;
            next.set(pin.header, position);
            return { ...pin, position };
          });
          const order: HeaderId[] = ["left", "right", "top", "bottom"];
          const headers = order
            .filter((id) => next.has(id))
            .map((id) => ({
              id,
              pins: pins.filter((pin) => pin.header === id).map((pin) => pin.label),
            }));
          return { pins, headers: atLeastOne(headers), gpios, strapping, flash };
        }),
    );
}

/** Schema-valid board profile whose pin table, headers and planner lists agree. */
export function arbBoard(): fc.Arbitrary<IGORBoardProfile> {
  return arbPinTable().chain(({ pins, headers, gpios, strapping, flash }) => {
    const gpioPins = pins.filter((pin) => pin.kind === "gpio");
    const labels = pins.map((pin) => pin.label);
    const gpioLabels = gpioPins.map((pin) => pin.label);
    const safeLabels = gpioPins
      .filter((pin) => pin.class === "safe" && pin.input_only !== true)
      .map((pin) => pin.label);
    const analogLabels = gpioPins
      .filter((pin) => pin.adc !== null && pin.adc !== undefined)
      .map((pin) => pin.label);
    const [sdaLabel, sclLabel] = gpioLabels;
    if (sdaLabel === undefined || sclLabel === undefined) throw new Error("board needs two GPIO pins");

    const rails: IGORBoardProfile["power"]["rails"] = [
      { pin: "3V3", provides: "3V3", min_v: 3, typ_v: 3.3, max_v: 3.6, external_budget_ma: 500 },
      { pin: "GND", provides: "GND", min_v: 0, typ_v: 0, max_v: 0, external_budget_ma: null },
    ];

    return fc.record(
      {
        schema_version: fc.constant("1.0" as const),
        id: arbId,
        identity: fc.record(
          {
            name: arbNonEmptyText(),
            aliases: fc.array(arbNonEmptyText(), { maxLength: 3 }),
            markings: fc.array(arbNonEmptyText(), { maxLength: 3 }),
            image: fc.option(arbText(), { nil: null }),
            orientation: arbText(),
          },
          { requiredKeys: ["name", "aliases", "markings"] },
        ),
        mcu: fc.record(
          {
            chip: arbNonEmptyText(),
            module: arbNonEmptyText(),
            flash_gpio: fc.constant(flash),
            strapping_gpio: fc.constant(strapping.filter((gpio) => gpios.includes(gpio))),
            wifi: fc.boolean(),
            firmware_target: arbId,
          },
          { requiredKeys: ["chip", "module", "flash_gpio", "strapping_gpio", "wifi"] },
        ),
        usb_serial: fc.record(
          {
            chip: fc.option(arbNonEmptyText(), { nil: null }),
            candidates: fc.array(arbNonEmptyText(), { maxLength: 3 }),
            connector: arbNonEmptyText(),
            auto_reset: fc.option(fc.boolean(), { nil: null }),
            usb_ids: fc.array(
              fc.record({
                chip: arbNonEmptyText(),
                vid: fc.integer({ min: 0, max: 0xffff }).map((n) => `0x${n.toString(16).toUpperCase().padStart(4, "0")}`),
                pid: fc.integer({ min: 0, max: 0xffff }).map((n) => `0x${n.toString(16).toUpperCase().padStart(4, "0")}`),
              }),
              { maxLength: 2 },
            ),
            driver_note: arbText(),
          },
          { requiredKeys: ["chip", "candidates", "connector", "auto_reset"] },
        ),
        power: fc.record(
          {
            usb: fc.record({ min_v: arbNumber, typ_v: arbNumber, max_v: arbNumber, port_limit_ma: arbNumber }),
            regulator: fc.record(
              {
                part: arbNonEmptyText(),
                out_v: arbNumber,
                out_tolerance_pct: arbNumber,
                max_ma: arbNumber,
                dropout_v: arbNumber,
                note: arbText(),
              },
              { requiredKeys: ["part", "out_v", "max_ma", "dropout_v"] },
            ),
            board_draw_ma: fc.record({ typ: arbNumber, peak: arbNumber, note: arbText() }, { requiredKeys: ["typ", "peak"] }),
            rails: fc.constant(rails),
          },
          { requiredKeys: ["usb", "regulator", "rails"] },
        ),
        gpio_electrical: fc.record(
          {
            vdd_v: arbNumber,
            abs_max_v: arbNumber,
            abs_min_v: arbNumber,
            vih_min_v: arbNumber,
            vil_max_v: arbNumber,
            voh_min_v: arbNumber,
            vol_max_v: arbNumber,
            source_datasheet_ma: arbNumber,
            sink_datasheet_ma: arbNumber,
            design_limit_ma: arbNumber,
            total_design_limit_ma: arbNumber,
            pullup_ohm_typ: arbNumber,
            pulldown_ohm_typ: arbNumber,
            adc: fc.record(
              {
                bits: fc.integer({ min: 8, max: 16 }),
                attenuation_db: arbNumber,
                usable_min_mv: arbNumber,
                usable_max_mv: arbNumber,
                note: arbText(),
              },
              { requiredKeys: ["bits", "usable_min_mv", "usable_max_mv"] },
            ),
          },
          {
            requiredKeys: [
              "vdd_v", "abs_max_v", "vih_min_v", "vil_max_v", "voh_min_v", "vol_max_v",
              "design_limit_ma", "total_design_limit_ma", "pullup_ohm_typ", "adc",
            ],
          },
        ),
        headers: fc.constant(headers),
        pins: fc.constant(atLeastOne(pins)),
        buses: fc.record(
          {
            i2c: fc.record(
              {
                sda: fc.constant(sdaLabel),
                scl: fc.constant(sclLabel),
                khz: arbNumber,
                internal_pullups_sufficient: fc.boolean(),
              },
              { requiredKeys: ["sda", "scl"] },
            ),
            uart: fc.array(
              fc.record(
                {
                  id: arbNonEmptyText(6),
                  tx: fc.constantFrom(...gpioLabels),
                  rx: fc.constantFrom(...gpioLabels),
                  reserved: fc.boolean(),
                  note: arbText(),
                },
                { requiredKeys: ["id", "tx", "rx", "reserved"] },
              ),
              { maxLength: 2 },
            ),
            spi: fc.record(
              {
                sck: fc.constantFrom(...gpioLabels),
                mosi: fc.constantFrom(...gpioLabels),
                miso: fc.constantFrom(...gpioLabels),
                cs: fc.constantFrom(...gpioLabels),
                note: arbText(),
              },
              { requiredKeys: [] },
            ),
          },
          { requiredKeys: ["i2c"] },
        ),
        onboard: fc.array(
          fc.record(
            {
              what: arbNonEmptyText(),
              pin: fc.option(fc.constantFrom(...labels), { nil: null }),
              active: fc.constantFrom("high" as const, "low" as const, null),
              note: arbText(),
            },
            { requiredKeys: ["what"] },
          ),
          { maxLength: 2 },
        ),
        planner: fc.record({
          assignment_order: fc.shuffledSubarray(safeLabels),
          analog_pins: fc.shuffledSubarray(analogLabels),
          wifi_blocks_adc2: fc.boolean(),
          rules: uniqueBy(
            fc.record(
              {
                id: arbId,
                text: arbText(),
                pins: fc.subarray(labels),
                severity: fc.constantFrom("never", "avoid", "caution"),
              },
              { requiredKeys: ["id", "text", "pins"] },
            ),
            (rule) => rule.id,
            { maxLength: 3 },
          ),
        }),
        physical: fc.record(
          {
            pin_count: fc.constant(pins.length),
            pitch_mm: arbNumber,
            row_spacing_mm: fc.option(arbNumber, { nil: null }),
            body_mm: fc.option(fc.record({ l: arbNumber, w: arbNumber }), { nil: null }),
            breadboard: fc.record(
              {
                fits_single: fc.boolean(),
                breadboards_needed: fc.integer({ min: 1, max: 3 }),
                note: arbText(),
              },
              { requiredKeys: ["fits_single", "breadboards_needed"] },
            ),
          },
          { requiredKeys: ["pin_count", "pitch_mm", "row_spacing_mm", "breadboard"] },
        ),
        trust: arbTrust,
        notes: fc.array(arbText(), { maxLength: 3 }),
      },
      {
        requiredKeys: [
          "schema_version", "id", "identity", "mcu", "usb_serial", "power", "gpio_electrical",
          "headers", "pins", "buses", "onboard", "planner", "physical", "trust",
        ],
      },
    ) as fc.Arbitrary<IGORBoardProfile>;
  });
}
