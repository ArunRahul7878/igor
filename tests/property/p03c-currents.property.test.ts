import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { IGORPartCard, IGORPlan } from "../../src/parts";
import { checkPlan } from "../../src/rules";
import { fcParams } from "./helpers/fc-config";
import { loadRealLibrary } from "./helpers/real-library";

// Feature: rules-and-recipes, Property 9: P3c, no current above a limit goes unflagged
/**
 * **Validates: Requirements 8.1, 8.2, 8.9, 8.10**
 *
 * P3 over-current half. For every generated plan with one injected fault that can push more
 * current through a pin, a part or a rail than its limit, `checkPlan` must return a blocker
 * (fails closed) and the blocker must carry the expected code.
 *
 * Oracle: plain arithmetic on the board profile and the card JSON, written in this file.
 * It never calls `src/rules` (no analyzer, no interval helper, no corner helper). Worst
 * corners are written out by hand: highest source voltage, lowest forward voltage, lowest
 * resistance (value times one minus the tolerance).
 *
 * Faults (one per plan):
 *  - missing:  an LED goes straight between a rail or GPIO and ground, no resistor
 *  - resistor: an LED resistor with a random value (so "value / 10" faults are included) whose
 *              worst-case current is above the per-pin design limit
 *  - direct:   a load that draws more than the per-pin limit goes straight on a GPIO
 *  - budget:   parts whose typical currents add up to more than a rail's external budget
 */
const real = loadRealLibrary();
const board = real.boards[0];
const context = { library: real.library, validator: real.validator };
const FLASH = new Set(board.mcu.flash_gpio);
const LIMIT_MA = board.gpio_electrical.design_limit_ma;
/** Float slack so an exact-boundary case is never asserted on. */
const EPS = 1e-6;

type RailName = "3V3" | "5V";
const RAILS: RailName[] = ["3V3", "5V"];

function railEntry(name: RailName) {
  const rail = board.power.rails.find((r) => r.provides === name);
  if (rail === undefined) throw new Error(`no rail ${name}`);
  return rail;
}

/** GPIO labels that exist on the board and are not flash pins. */
const GPIO_LABELS = board.pins
  .filter((p) => p.kind === "gpio" && p.gpio !== null && !FLASH.has(p.gpio))
  .map((p) => p.label);

function blockers(plan: IGORPlan): string[] {
  const result = checkPlan(plan, context);
  return result.problems.filter((p) => p.severity === "blocker").map((p) => p.code);
}

function expectBlocked(plan: IGORPlan, expected: string): void {
  const codes = blockers(plan);
  // Fails closed: at least one blocker, and it is the over-current finding of the expected kind.
  expect(codes.length).toBeGreaterThan(0);
  expect(codes).toContain(expected);
}

function basePlan(parts: unknown[], connections: unknown[]): IGORPlan {
  return {
    igor_plan: "1.0",
    title: "Over-current",
    board: board.id,
    power: { source: "usb" },
    wifi: false,
    parts,
    connections,
    source: { kind: "human" },
  } as IGORPlan;
}

function cardById(id: string): IGORPartCard {
  const card = real.library.partCards.get(id)?.card;
  if (card === undefined) throw new Error(`no card ${id}`);
  return card;
}

function defaultVariantId(card: IGORPartCard): string | undefined {
  return card.variants?.find((v) => v.default === true)?.id;
}

function partEntry(ref: string, card: IGORPartCard, variant?: string) {
  const id = variant ?? defaultVariantId(card);
  return { ref, part: card.id, ...(id === undefined ? {} : { variant: id }) };
}

/** Read a number from the chosen variant's override, else from the card. */
function variantOf(card: IGORPartCard, variantId: string | undefined) {
  return card.variants?.find((v) => v.id === variantId) as
    | { electrical?: { current_ma?: { typ?: number | null; max?: number | null } }; interface?: { [k: string]: unknown } }
    | undefined;
}

function currentOf(card: IGORPartCard, variantId: string | undefined, which: "typ" | "max"): number | null {
  const override = variantOf(card, variantId)?.electrical?.current_ma?.[which];
  const value = override === undefined ? card.electrical.current_ma[which] : override;
  return typeof value === "number" ? value : null;
}

const OHMS: Record<string, number> = {
  "10R": 10,
  "22R": 22,
  "47R": 47,
  "100R": 100,
  "150R": 150,
  "220R": 220,
  "330R": 330,
  "470R": 470,
  "1k": 1000,
  "2.2k": 2200,
  "4.7k": 4700,
  "10k": 10000,
};

const led = cardById("led-5mm");
const resistor = cardById("resistor");
const LED_VARIANTS = (led.variants ?? []).map((v) => v.id);
const RESISTOR_VARIANTS = (resistor.variants ?? []).map((v) => v.id);

function ledVfMin(variantId: string): number {
  const override = (variantOf(led, variantId)?.interface as { forward_voltage_v?: { min: number } } | undefined)
    ?.forward_voltage_v;
  if (override !== undefined) return override.min;
  if (led.interface.type !== "load" || led.interface.forward_voltage_v == null) throw new Error("led has no vf");
  return led.interface.forward_voltage_v.min;
}

function resistorTolPct(variantId: string): number {
  const override = (variantOf(resistor, variantId)?.interface as { tolerance_pct?: number } | undefined)?.tolerance_pct;
  if (override !== undefined) return override;
  if (resistor.interface.type !== "passive" || resistor.interface.tolerance_pct === undefined) {
    throw new Error("resistor has no tolerance_pct");
  }
  return resistor.interface.tolerance_pct;
}

/** Highest voltage the source of an LED branch can reach: a rail's maximum, or a GPIO's supply. */
type Source = { kind: "rail"; rail: RailName } | { kind: "gpio"; label: string };
const arbSource: fc.Arbitrary<Source> = fc.oneof(
  fc.constantFrom(...RAILS).map((rail): Source => ({ kind: "rail", rail })),
  fc.constantFrom(...GPIO_LABELS).map((label): Source => ({ kind: "gpio", label })),
);
function sourceEnd(s: Source): string {
  return s.kind === "rail" ? `board.${railEntry(s.rail).pin}` : `board.${s.label}`;
}
function sourceMaxV(s: Source): number {
  // A GPIO high is the chip supply; the oracle uses the board's vdd (never above what the pin gives).
  return s.kind === "rail" ? railEntry(s.rail).max_v : board.gpio_electrical.vdd_v;
}

describe("Property 9: P3c, no current above a limit goes unflagged", () => {
  it("the data has what the oracle needs", () => {
    expect(GPIO_LABELS.length).toBeGreaterThan(10);
    expect(LED_VARIANTS.length).toBeGreaterThan(0);
    expect(RESISTOR_VARIANTS.length).toBeGreaterThan(0);
    expect(LIMIT_MA).toBeGreaterThan(0);
  });

  it("an LED with no resistor is blocked", { timeout: 60000 }, () => {
    fc.assert(
      fc.property(arbSource, fc.constantFrom(...LED_VARIANTS), (source, variant) => {
        // With no resistor the only limit on the current is the LED itself: any positive
        // headroom above the lowest forward voltage is unbounded current.
        fc.pre(sourceMaxV(source) - ledVfMin(variant) > EPS);
        const plan = basePlan(
          [partEntry("LED1", led, variant)],
          [
            { from: `LED1.A`, to: sourceEnd(source) },
            { from: `LED1.K`, to: "board.GND" },
          ],
        );
        expectBlocked(plan, "SERIES_RESISTOR_MISSING");
      }),
      fcParams(),
    );
  });

  it("an LED resistor that lets more than the pin limit through at any corner is blocked", { timeout: 60000 }, () => {
    fc.assert(
      fc.property(
        arbSource,
        fc.constantFrom(...LED_VARIANTS),
        fc.constantFrom(...Object.keys(OHMS)),
        fc.constantFrom(...RESISTOR_VARIANTS),
        (source, variant, value, rVariant) => {
          const lowestOhm = OHMS[value] * (1 - resistorTolPct(rVariant) / 100);
          const worstMa = ((sourceMaxV(source) - ledVfMin(variant)) * 1000) / lowestOhm;
          fc.pre(worstMa > LIMIT_MA * (1 + EPS));
          const plan = basePlan(
            [partEntry("LED1", led, variant), { ref: "R1", part: "resistor", variant: rVariant, value }],
            [
              { from: sourceEnd(source), to: "R1.1" },
              { from: "R1.2", to: "LED1.A" },
              { from: "LED1.K", to: "board.GND" },
            ],
          );
          expectBlocked(plan, "SERIES_RESISTOR_MISSING");
        },
      ),
      fcParams(),
    );
  });

  // Loads that draw (at their maximum) more than one pin may give, taken straight from the cards.
  const HEAVY_LOADS = real.cards.flatMap((card) => {
    const variantId = defaultVariantId(card);
    const max = currentOf(card, variantId, "max");
    const pins = (variantOf(card, variantId) as { pins?: IGORPartCard["pins"] } | undefined)?.pins ?? card.pins;
    if (max === null || max <= LIMIT_MA) return [];
    // The pin that carries the load's current: a supply pin, or the positive leg of a bare load.
    const live = pins.find((p) => p.role === "power" || p.role === "anode");
    const ground = pins.find((p) => p.role === "ground" || p.role === "cathode");
    if (live === undefined || ground === undefined) return [];
    const iface = card.interface;
    if (iface.type === "load" && iface.drive === "module-has-driver") return [];
    // An LED-style load that needs a series resistor is a different fault class: wired bare,
    // it is blocked as SERIES_RESISTOR_MISSING (covered by the LED tests above). This test is
    // about loads that need a driver. Generator precondition, not a weaker property.
    if (iface.type === "load" && iface.needs_series_resistor) return [];
    return [{ card, live: live.id, ground: ground.id }];
  });

  it("there are heavy loads to test", () => {
    expect(HEAVY_LOADS.length).toBeGreaterThan(2);
  });

  it("a load that draws more than the pin limit, wired straight on a GPIO, is blocked", { timeout: 60000 }, () => {
    fc.assert(
      fc.property(fc.constantFrom(...HEAVY_LOADS), fc.constantFrom(...GPIO_LABELS), (heavy, label) => {
        const plan = basePlan(
          [partEntry("U1", heavy.card)],
          [
            { from: `U1.${heavy.live}`, to: `board.${label}` },
            { from: `U1.${heavy.ground}`, to: "board.GND" },
          ],
        );
        expectBlocked(plan, "LOAD_NEEDS_DRIVER");
      }),
      fcParams(),
    );
  });

  // Parts that sit on a rail with a typical current to add up.
  const RAIL_PARTS = real.cards.flatMap((card) => {
    const variantId = defaultVariantId(card);
    const typ = currentOf(card, variantId, "typ");
    const pins = (variantOf(card, variantId) as { pins?: IGORPartCard["pins"] } | undefined)?.pins ?? card.pins;
    const power = pins.find((p) => p.role === "power");
    const ground = pins.find((p) => p.role === "ground");
    if (typ === null || power === undefined || ground === undefined) return [];
    return [{ card, typ, power: power.id, ground: ground.id }];
  });

  it("there are rail parts to test", () => {
    expect(RAIL_PARTS.length).toBeGreaterThan(3);
    expect(Math.max(...RAIL_PARTS.map((p) => p.typ))).toBeGreaterThan(100);
  });

  it("parts whose typical currents add up above a rail's budget are blocked", { timeout: 60000 }, () => {
    // The heaviest part is listed several times so that over-budget sets are common.
    const heaviest = RAIL_PARTS.reduce((a, b) => (b.typ > a.typ ? b : a));
    const pool = [...RAIL_PARTS, heaviest, heaviest, heaviest];
    fc.assert(
      fc.property(
        fc.constantFrom(...RAILS),
        fc.array(fc.constantFrom(...pool), { minLength: 2, maxLength: 6 }),
        (rail, chosen) => {
          const budget = railEntry(rail).external_budget_ma;
          expect(budget).not.toBeNull();
          const sum = chosen.reduce((acc, p) => acc + p.typ, 0);
          fc.pre(sum > (budget as number) * (1 + EPS));
          const parts = chosen.map((p, i) => partEntry(`U${String(i + 1)}`, p.card));
          const connections = chosen.flatMap((p, i) => [
            { from: `U${String(i + 1)}.${p.power}`, to: `board.${railEntry(rail).pin}` },
            { from: `U${String(i + 1)}.${p.ground}`, to: "board.GND" },
          ]);
          expectBlocked(basePlan(parts, connections), "RAIL_OVER_BUDGET");
        },
      ),
      fcParams(),
    );
  });
});
