import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { IGORPartCard, IGORPlan } from "../../src/parts";
import { checkPlan } from "../../src/rules";
import { fcParams } from "./helpers/fc-config";
import { loadRealLibrary } from "./helpers/real-library";

// Feature: rules-and-recipes, Property 8: P3b, no voltage above a limit goes unflagged
/**
 * **Validates: Requirements 6.2, 7.1, 7.9, 9.8, 10.2**
 *
 * P3 over-voltage half. For every generated plan with one injected fault that can put more
 * voltage on a pin than its limit, `checkPlan` must return a blocker (fails closed), and the
 * blocker must be an over-voltage code.
 *
 * Oracle: plain arithmetic on the board profile and the card JSON, written in this file.
 * It never calls `src/rules` (no analyzer, no corners helper, no interval helper). Corners
 * are enumerated here with nested loops.
 *
 * Faults (one per plan):
 *  - supply:  a part's power pin goes on a rail above the card's supply max_v or abs_max_v
 *  - echo:    a 5 V-capable output (HC-SR04 Echo) goes straight onto a GPIO
 *  - divider: Echo goes through a two-resistor divider whose values are random (so x10 and /10
 *             faults are included); the oracle enumerates every corner of rail and resistors
 *  - pullup:  a pull-up resistor on a switch output goes to a rail above the GPIO maximum
 *  - rail:    a rail is wired straight to a GPIO
 */

const real = loadRealLibrary();
const board = real.boards[0];
const context = { library: real.library, validator: real.validator };
const ABS_MAX_V = board.gpio_electrical.abs_max_v;
const FLASH = new Set(board.mcu.flash_gpio);
/** Float slack so an exact-boundary corner is never asserted on. */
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

/** Over-voltage codes, one set per scenario. */
const OVERVOLTAGE_CODES = new Set(["SUPPLY_OVERVOLTAGE", "LEVEL_5V_ON_3V3", "PULLUP_TO_5V"]);

function blockers(plan: IGORPlan): string[] {
  const result = checkPlan(plan, context);
  return result.problems.filter((p) => p.severity === "blocker").map((p) => p.code);
}

function expectBlocked(plan: IGORPlan, expected: string): void {
  const codes = blockers(plan);
  // Fails closed: at least one blocker, and it is an over-voltage finding of the expected kind.
  expect(codes.length).toBeGreaterThan(0);
  expect(OVERVOLTAGE_CODES.has(expected)).toBe(true);
  expect(codes).toContain(expected);
}

function basePlan(parts: IGORPlan["parts"], connections: IGORPlan["connections"]): IGORPlan {
  return {
    igor_plan: "1.0",
    title: "Over-voltage",
    board: board.id,
    power: { source: "usb" },
    wifi: false,
    parts,
    connections,
    source: { kind: "human" },
  } as IGORPlan;
}

function defaultVariantId(card: IGORPartCard): string | undefined {
  return card.variants?.find((v) => v.default === true)?.id;
}

function cardById(id: string): IGORPartCard {
  const card = real.library.partCards.get(id)?.card;
  if (card === undefined) throw new Error(`no card ${id}`);
  return card;
}

function partEntry(ref: string, card: IGORPartCard, extra: Record<string, unknown> = {}) {
  const variant = defaultVariantId(card);
  return { ref, part: card.id, ...(variant === undefined ? {} : { variant }), ...extra };
}

// ---------------------------------------------------------------------------
// Fault 1: supply rail above the card's supply maximum
// ---------------------------------------------------------------------------

interface PoweredCard {
  card: IGORPartCard;
  power: string;
  ground: string;
  maxV: number;
  absMaxV: number | null;
}

const POWERED: PoweredCard[] = real.cards.flatMap((card) => {
  const variantId = defaultVariantId(card);
  const variant = card.variants?.find((v) => v.id === variantId);
  const supply =
    (variant?.electrical as { supply?: typeof card.electrical.supply } | undefined)?.supply ?? card.electrical.supply;
  if (supply === null || supply === undefined) return [];
  const pins = variant?.pins ?? card.pins;
  const power = pins.find((p) => p.role === "power");
  const ground = pins.find((p) => p.role === "ground");
  if (power === undefined || ground === undefined) return [];
  return [{ card, power: power.id, ground: ground.id, maxV: supply.max_v, absMaxV: supply.abs_max_v }];
});

describe("Property 8: P3b, no voltage above a limit goes unflagged", () => {
  it("the data has cards to test", () => {
    expect(POWERED.length).toBeGreaterThan(2);
    expect(GPIO_LABELS.length).toBeGreaterThan(10);
  });

  it("a part on a rail above its supply maximum is blocked", { timeout: 60000 }, () => {
    fc.assert(
      fc.property(fc.constantFrom(...POWERED), fc.constantFrom(...RAILS), (powered, rail) => {
        const railMax = railEntry(rail).max_v;
        const over = railMax > powered.maxV + EPS || (powered.absMaxV !== null && railMax > powered.absMaxV + EPS);
        fc.pre(over);
        const railLabel = railEntry(rail).pin;
        const plan = basePlan(
          [partEntry("U1", powered.card)] as IGORPlan["parts"],
          [
            { from: `U1.${powered.power}`, to: `board.${railLabel}` },
            { from: `U1.${powered.ground}`, to: "board.GND" },
          ],
        );
        expectBlocked(plan, "SUPPLY_OVERVOLTAGE");
      }),
      fcParams(),
    );
  });

  // -------------------------------------------------------------------------
  // Fault 2: a 5 V output straight onto a GPIO
  // -------------------------------------------------------------------------

  it("an output that follows its supply, wired straight to a GPIO, is blocked when it can exceed the pin maximum", { timeout: 60000 }, () => {
    const card = cardById("hc-sr04");
    fc.assert(
      fc.property(fc.constantFrom(...RAILS), fc.constantFrom(...GPIO_LABELS), (rail, label) => {
        // The card gives no output_high_max_v, so the output reaches the supplying rail's maximum.
        expect(card.electrical.logic.output_high_max_v).toBeNull();
        fc.pre(railEntry(rail).max_v > ABS_MAX_V + EPS);
        const plan = basePlan(
          [partEntry("U1", card)] as IGORPlan["parts"],
          [
            { from: "U1.VCC", to: `board.${railEntry(rail).pin}` },
            { from: "U1.GND", to: "board.GND" },
            { from: "U1.Echo", to: `board.${label}` },
          ],
        );
        expectBlocked(plan, "LEVEL_5V_ON_3V3");
      }),
      fcParams(),
    );
  });

  // -------------------------------------------------------------------------
  // Fault 3: a divider with random values, oracle enumerates every corner
  // -------------------------------------------------------------------------

  const OHMS: Record<string, number> = {
    "100R": 100,
    "220R": 220,
    "470R": 470,
    "1k": 1000,
    "2.2k": 2200,
    "3.3k": 3300,
    "4.7k": 4700,
    "10k": 10000,
    "22k": 22000,
    "33k": 33000,
    "47k": 47000,
    "100k": 100000,
  };
  const resistor = cardById("resistor");

  /** Tolerance in percent for a resistor variant, read from the card JSON. */
  function tolerancePct(variantId: string): number {
    const variant = resistor.variants?.find((v) => v.id === variantId);
    const override = (variant?.interface as { tolerance_pct?: number } | undefined)?.tolerance_pct;
    if (override !== undefined) return override;
    if (resistor.interface.type !== "passive" || resistor.interface.tolerance_pct === undefined) {
      throw new Error("resistor card has no tolerance_pct");
    }
    return resistor.interface.tolerance_pct;
  }

  /** Highest tap voltage over every corner: rail min/max, each resistor at -tol and +tol. */
  function worstTap(r1: number, r2: number, tolPct: number): number {
    const rail = railEntry("5V");
    let worst = -Infinity;
    for (const v of [rail.min_v, rail.max_v]) {
      for (const f1 of [1 - tolPct / 100, 1 + tolPct / 100]) {
        for (const f2 of [1 - tolPct / 100, 1 + tolPct / 100]) {
          const top = r1 * f1;
          const bottom = r2 * f2;
          worst = Math.max(worst, (v * bottom) / (top + bottom));
        }
      }
    }
    return worst;
  }

  it("a divider that can put more than the pin maximum on a GPIO at any corner is blocked", { timeout: 60000 }, () => {
    const sensor = cardById("hc-sr04");
    const names = Object.keys(OHMS);
    const variantIds = (resistor.variants ?? []).map((v) => v.id);
    fc.assert(
      fc.property(
        fc.constantFrom(...names),
        fc.constantFrom(...names),
        fc.constantFrom(...variantIds),
        fc.constantFrom(...GPIO_LABELS),
        (top, bottom, variant, label) => {
          const worst = worstTap(OHMS[top], OHMS[bottom], tolerancePct(variant));
          fc.pre(worst > ABS_MAX_V + EPS);
          const plan = basePlan(
            [
              partEntry("U1", sensor),
              { ref: "R1", part: "resistor", variant, value: top },
              { ref: "R2", part: "resistor", variant, value: bottom },
            ] as IGORPlan["parts"],
            [
              { from: "U1.VCC", to: `board.${railEntry("5V").pin}` },
              { from: "U1.GND", to: "board.GND" },
              { from: "U1.Echo", to: "R1.1" },
              { from: "R1.2", to: `board.${label}` },
              { from: "R1.2", to: "R2.1" },
              { from: "R2.2", to: "board.GND" },
            ],
          );
          expectBlocked(plan, "LEVEL_5V_ON_3V3");
        },
      ),
      fcParams(),
    );
  });

  // -------------------------------------------------------------------------
  // Fault 4: a pull-up on a switch output goes to a rail above the GPIO maximum
  // -------------------------------------------------------------------------

  it("a pull-up from a GPIO net to a rail above the pin maximum is blocked", { timeout: 60000 }, () => {
    const button = cardById("push-button");
    expect(button.interface.type === "digital" && button.interface.output_type === "switch-to-gnd").toBe(true);
    fc.assert(
      fc.property(
        fc.constantFrom(...RAILS),
        fc.constantFrom(...Object.keys(OHMS)),
        fc.constantFrom(...GPIO_LABELS),
        (rail, value, label) => {
          fc.pre(railEntry(rail).max_v > ABS_MAX_V + EPS);
          const plan = basePlan(
            [partEntry("SW1", button), { ref: "R1", part: "resistor", value }] as IGORPlan["parts"],
            [
              { from: "R1.1", to: `board.${railEntry(rail).pin}` },
              { from: "R1.2", to: `board.${label}` },
              { from: "SW1.A", to: `board.${label}` },
              { from: "SW1.B", to: "board.GND" },
            ],
          );
          expectBlocked(plan, "PULLUP_TO_5V");
        },
      ),
      fcParams(),
    );
  });

  // -------------------------------------------------------------------------
  // Fault 5: a rail wired straight to a GPIO
  // -------------------------------------------------------------------------

  it("a rail wired straight to a GPIO is blocked when the rail can exceed the pin maximum", { timeout: 60000 }, () => {
    const sensor = cardById("hc-sr04");
    fc.assert(
      fc.property(fc.constantFrom(...RAILS), fc.constantFrom(...GPIO_LABELS), (rail, label) => {
        fc.pre(railEntry(rail).max_v > ABS_MAX_V + EPS);
        const plan = basePlan(
          [partEntry("U1", sensor)] as IGORPlan["parts"],
          [
            { from: "U1.VCC", to: `board.${railEntry("5V").pin}` },
            { from: "U1.GND", to: "board.GND" },
            { from: `board.${railEntry(rail).pin}`, to: `board.${label}` },
          ],
        );
        expectBlocked(plan, "LEVEL_5V_ON_3V3");
      }),
      fcParams(),
    );
  });
});
