import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { BoardPin, IGORPlan } from "../../src/parts";
import { checkPlan } from "../../src/rules";
import { fcParams } from "./helpers/fc-config";
import { loadRealLibrary } from "./helpers/real-library";

// Feature: rules-and-recipes, Property 6: Pin chooser
// **Validates: Requirements 5.12, 5.13**
//
// Plans: one real part whose signal pin is wired to a pin that is illegal for it, plus filler
// resistors (board pin -> R.1, R.2 -> GND) that occupy a random set of other board pins.
// Oracle: scan the preference list in the board profile in order and take the first label
// that is not occupied and whose profile entry has the roles and flags the role needs.
// It reads only the board profile; it does not call the chooser or any rule.

const real = loadRealLibrary();
const board = real.boards[0];
if (board === undefined) throw new Error("no board profile in data/boards");

const byLabel = new Map<string, BoardPin>(board.pins.map((pin) => [pin.label, pin]));

interface Scenario {
  name: "digital-out-load" | "analog-sensor";
  /** The part, its variant and the signal pin id wired to the bad pin. */
  part: { id: string; variant: string; signal: string; ref: string; power: string };
  badPins: readonly string[];
  preference: readonly string[];
  /** Legality of a candidate for this role, read from the profile entry. */
  legal: (pin: BoardPin, wifi: boolean, occupied: ReadonlySet<string>) => boolean;
}

const isFlash = (pin: BoardPin): boolean => pin.gpio !== null && board.mcu.flash_gpio.includes(pin.gpio);

const SCENARIOS: Scenario[] = [
  {
    // The buzzer module's IO pin must be driven by the board, and the card says off_at_power_up.
    name: "digital-out-load",
    part: { id: "active-buzzer", variant: "module-low-trigger", signal: "IO", ref: "BZ1", power: "3V3" },
    badPins: ["TX0", "RX0", "EN", "D34", "D35", "VP", "VN"],
    preference: board.planner.assignment_order,
    legal: (pin) =>
      pin.class !== "never" &&
      !isFlash(pin) &&
      pin.roles.includes("digital-out") &&
      pin.input_only !== true &&
      (pin.strapping === null || pin.strapping === undefined) &&
      (pin.boot_behaviour === null || pin.boot_behaviour === undefined),
  },
  {
    // The soil sensor's AOUT pin needs an analog input.
    name: "analog-sensor",
    part: { id: "soil-moisture-capacitive", variant: "v1-2", signal: "AOUT", ref: "U1", power: "3V3" },
    badPins: ["D23", "D19", "D18", "D21", "D22"],
    preference: board.planner.analog_pins,
    legal: (pin, wifi, occupied) => {
      const base = (p: BoardPin): boolean =>
        p.class !== "never" &&
        !isFlash(p) &&
        p.roles.includes("analog-in") &&
        p.adc !== null &&
        p.adc !== undefined &&
        (p.strapping === null || p.strapping === undefined);
      if (!base(pin) || pin.adc === null || pin.adc === undefined) return false;
      if (pin.adc.unit === 1) return true;
      // ADC2: never with Wi-Fi; without Wi-Fi only when no free ADC1 pin exists.
      if (wifi) return false;
      return !board.pins.some((p) => base(p) && p.adc?.unit === 1 && !occupied.has(p.label));
    },
  },
];

const RAIL_GND = board.power.rails.find((r) => r.provides === "GND")?.pin ?? "GND";
const RAIL_3V3 = board.power.rails.find((r) => r.provides === "3V3")?.pin ?? "3V3";

function buildPlan(s: Scenario, bad: string, fillers: readonly string[], wifi: boolean): IGORPlan {
  const parts: IGORPlan["parts"] = [{ ref: s.part.ref, part: s.part.id, variant: s.part.variant, name: "Part under test" }];
  const connections: IGORPlan["connections"] = [
    { from: `${s.part.ref}.VCC`, to: `board.${RAIL_3V3}` },
    { from: `${s.part.ref}.GND`, to: `board.${RAIL_GND}` },
    // Connection index 2 is the wire the chooser must move.
    { from: `${s.part.ref}.${s.part.signal}`, to: `board.${bad}` },
  ] as IGORPlan["connections"];
  fillers.forEach((label, i) => {
    const ref = `R${i + 1}`;
    parts.push({ ref, part: "resistor", value: "1k", name: "Filler" });
    connections.push({ from: `board.${label}`, to: `${ref}.1` }, { from: `${ref}.2`, to: `board.${RAIL_GND}` });
  });
  return {
    igor_plan: "1.0",
    title: "Pin chooser plan",
    board: board.id,
    power: { source: "usb" },
    wifi,
    parts,
    connections,
    source: { kind: "human" },
  } as IGORPlan;
}

const arbCase = fc.constantFrom(...SCENARIOS).chain((scenario) =>
  fc.constantFrom(...scenario.badPins).chain((bad) => {
    const pool = [...new Set([...board.planner.assignment_order, ...board.planner.analog_pins])].filter((l) => l !== bad);
    const legalPool = pool.filter((label) => {
      const pin = byLabel.get(label);
      return pin !== undefined && scenario.legal(pin, false, new Set());
    });
    const arbFillers = fc.oneof(
      { weight: 3, arbitrary: fc.subarray(pool) },
      { weight: 1, arbitrary: fc.constant(pool) },
      // Every legal pin taken: exercises Requirement 5.13.
      { weight: 2, arbitrary: fc.subarray(pool).map((extra) => [...new Set([...legalPool, ...extra])]) },
      // All but one legal pin taken: the chooser must find the one left.
      {
        weight: 2,
        arbitrary: fc.nat(Math.max(legalPool.length - 1, 0)).map((keep) => legalPool.filter((_, i) => i !== keep)),
      },
    );
    return fc.record({
      scenario: fc.constant(scenario),
      bad: fc.constant(bad),
      fillers: arbFillers,
      wifi: fc.boolean(),
    });
  }),
);

describe("Property 6: pin chooser", () => {
  it("moves the wire to the first free legal pin in preference order, else NO_PIN_AVAILABLE with no fix", () => {
    fc.assert(
      fc.property(arbCase, ({ scenario, bad, fillers, wifi }) => {
        const plan = buildPlan(scenario, bad, fillers, wifi);
        const occupied = new Set<string>([bad, ...fillers]);

        // Oracle.
        const expected = scenario.preference.find((label) => {
          if (occupied.has(label)) return false;
          const pin = byLabel.get(label);
          return pin !== undefined && scenario.legal(pin, wifi, occupied);
        });

        const result = checkPlan(plan, { library: real.library, validator: real.validator });
        const onBad = result.problems.filter((p) => p.endpoints.includes(`board.${bad}`));
        const moves = onBad.flatMap((p) => (p.fix === null ? [] : p.fix.ops));
        const exhausted = result.problems.filter((p) => p.code === "NO_PIN_AVAILABLE");

        // The bad pin is always reported; otherwise the case tests nothing.
        expect(onBad.filter((p) => p.code !== "NO_PIN_AVAILABLE").length).toBeGreaterThan(0);

        if (expected === undefined) {
          expect(exhausted.length).toBeGreaterThan(0);
          for (const p of exhausted) {
            expect(p.severity).toBe("blocker");
            expect(p.fix).toBeNull();
          }
          // No fix may move the wire when nothing is left.
          expect(moves).toEqual([]);
        } else {
          expect(exhausted).toEqual([]);
          expect(moves.length).toBeGreaterThan(0);
          for (const op of moves) {
            expect(op).toMatchObject({ op: "move-end", connection: 2, to: `board.${expected}` });
          }
        }
      }),
      fcParams(),
    );
  }, 60_000);
});
