import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { IGORPlan, Pin } from "../../src/parts";
import { checkPlan } from "../../src/rules";
import { fcParams } from "./helpers/fc-config";
import { loadRealLibrary } from "./helpers/real-library";

// Feature: rules-and-recipes, Property 5: P8, pin legality
/**
 * **Validates: Requirements 5.1, 5.2, 5.3, 5.4, 5.6, 5.7, 5.9**
 *
 * Oracle: a naive check of one wire against the board profile pin table (class, roles, adc,
 * input_only, strapping, flash_gpio). It never calls the rule code. Each plan is one part with
 * one signal wire on a chosen board pin, so every other problem (unconnected pins and so on)
 * is ignored; only the pin legality codes are compared.
 *
 * Stated both ways: an illegal wire gives at least one blocker (fails closed), and a legal wire
 * gives no pin legality blocker.
 */

const real = loadRealLibrary();
const board = real.boards[0];
const context = { library: real.library, validator: real.validator };
const flash = new Set(board.mcu.flash_gpio);

/** Codes the pin legality rules own. */
const PIN_CODES = new Set([
  "PIN_ROLE_UNSUPPORTED",
  "PIN_RESERVED",
  "PIN_NOT_ON_BOARD",
  "PIN_INPUT_ONLY",
  "PIN_NOT_ANALOG",
  "ADC2_WITH_WIFI",
  "STRAPPING_PIN",
]);

/** The signal pins used: what the board has to be able to do for each, written out by hand. */
const SIGNALS = [
  { part: "soil-moisture-capacitive", variant: "v1-2", pin: "AOUT", needs: "analog-in", boardDrives: false },
  { part: "hc-sr04", variant: "hc-sr04-5v", pin: "Echo", needs: "pulse-in", boardDrives: false },
  { part: "hc-sr04", variant: "hc-sr04-5v", pin: "Trig", needs: "digital-out", boardDrives: true },
] as const;

/** Every board label, plus flash-pin labels and labels the board does not have. */
const LABELS = [
  ...new Set([...board.pins.map((pin) => pin.label), "D6", "D7", "D8", "D9", "D10", "D11", "D0", "D99"]),
];

function cardPin(signal: (typeof SIGNALS)[number]): Pin {
  const card = real.library.partCards.get(signal.part)?.card;
  if (card === undefined) throw new Error(`no card ${signal.part}`);
  const variant = card.variants?.find((candidate) => candidate.id === signal.variant);
  const pin = (variant?.pins ?? card.pins).find((candidate) => candidate.id === signal.pin);
  if (pin === undefined) throw new Error(`no pin ${signal.pin}`);
  return pin;
}

interface Verdict {
  /** Blocking pin codes the oracle says must appear (any one is enough). */
  illegal: boolean;
  /** Codes that would be a correct reason. */
  reasons: string[];
}

function oracle(signal: (typeof SIGNALS)[number], label: string, wifi: boolean): Verdict {
  const entry = board.pins.find((pin) => pin.label.toLowerCase() === label.toLowerCase());
  if (entry === undefined || (entry.gpio !== null && flash.has(entry.gpio))) {
    return { illegal: true, reasons: ["PIN_NOT_ON_BOARD"] };
  }
  const reasons: string[] = [];
  if (entry.class === "never") reasons.push("PIN_RESERVED");
  if (signal.needs === "analog-in") {
    if (entry.adc === null || entry.adc === undefined) reasons.push("PIN_NOT_ANALOG");
    else if (entry.adc.unit === 2 && wifi) reasons.push("ADC2_WITH_WIFI");
  }
  if (signal.boardDrives && entry.input_only === true) reasons.push("PIN_INPUT_ONLY");
  // PIN_ROLE_UNSUPPORTED is the generic cause; PIN_NOT_ANALOG and PIN_INPUT_ONLY name it more exactly.
  if (!entry.roles.includes(signal.needs)) {
    reasons.push(
      "PIN_ROLE_UNSUPPORTED",
      ...(signal.needs === "analog-in" ? ["PIN_NOT_ANALOG"] : []),
      ...(signal.boardDrives ? ["PIN_INPUT_ONLY"] : []),
    );
  }
  // A strapping pin with something on the net that drives it at reset (the part pin is an output).
  const direction = cardPin(signal).direction;
  if (entry.strapping !== null && entry.strapping !== undefined && (direction === "out" || direction === "bidir")) {
    reasons.push("STRAPPING_PIN");
  }
  return { illegal: reasons.length > 0, reasons };
}

const arbCase = fc.record({
  signal: fc.constantFrom(...SIGNALS),
  label: fc.constantFrom(...LABELS),
  lowerCase: fc.boolean(),
  wifi: fc.boolean(),
});

function planFor(signal: (typeof SIGNALS)[number], label: string, wifi: boolean): IGORPlan {
  return {
    igor_plan: "1.0",
    title: "Pin legality",
    board: board.id,
    power: { source: "usb" },
    wifi,
    parts: [{ ref: "U1", part: signal.part, variant: signal.variant }],
    connections: [{ from: `U1.${signal.pin}`, to: `board.${label}` }],
    source: { kind: "human" },
  } as IGORPlan;
}

function blockerCodes(plan: IGORPlan): string[] {
  return checkPlan(plan, context)
    .problems.filter((problem) => problem.severity === "blocker" && PIN_CODES.has(problem.code))
    .map((problem) => problem.code);
}

describe("Property 5: P8, pin legality", () => {
  it("an illegal pin use is blocked and a legal one raises no pin blocker", { timeout: 60000 }, () => {
    fc.assert(
      fc.property(arbCase, ({ signal, label, lowerCase, wifi }) => {
        const written = lowerCase ? label.toLowerCase() : label;
        const verdict = oracle(signal, label, wifi);
        const codes = blockerCodes(planFor(signal, written, wifi));
        if (verdict.illegal) {
          expect(codes.length).toBeGreaterThan(0);
          // At least one of the blockers is a correct cause.
          expect(codes.some((code) => verdict.reasons.includes(code))).toBe(true);
        } else {
          expect(codes).toEqual([]);
        }
      }),
      fcParams(),
    );
  });

  it("a flash GPIO or an unknown label is always PIN_NOT_ON_BOARD", { timeout: 60000 }, () => {
    const absent = LABELS.filter((label) => {
      const entry = board.pins.find((pin) => pin.label === label);
      return entry === undefined || (entry.gpio !== null && flash.has(entry.gpio));
    });
    fc.assert(
      fc.property(fc.constantFrom(...SIGNALS), fc.constantFrom(...absent), fc.boolean(), (signal, label, wifi) => {
        expect(blockerCodes(planFor(signal, label, wifi))).toContain("PIN_NOT_ON_BOARD");
      }),
      fcParams(),
    );
  });
});
