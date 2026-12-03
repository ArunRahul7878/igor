/**
 * A plan with a part the person added from photos (an Own_Card made by
 * `mapSketchToCard` from a three-pin sketch), one LED and one rule on that
 * part's reading. Used by the property test and the component test of spec
 * firmware-and-bridge task 9 (follow-up, item 5).
 */
import { baseContext } from "../../app/check/library";
import { mapSketchToCard, mergeLibrary } from "../../src/ownparts";
import type { PartSketch } from "../../src/ownparts";
import type { IGORPartCard, IGORPlan } from "../../src/parts";
import type { RuleContext } from "../../src/rules";

export interface OwnPartCase {
  /** Printed labels of the power, ground and signal pins. */
  labels: readonly [string, string, string];
  role: "analog_out" | "digital_out";
  /** Board pin label for the signal wire, for example "D34". */
  boardPin: string;
  /** analog_out: millivolts; digital_out: 0 or 1. */
  threshold: number;
  op: "lt" | "gt";
}

export interface OwnPartPlan {
  card: IGORPartCard;
  plan: IGORPlan;
  context: RuleContext;
  /** `U1.level_mv` or `U1.active`. */
  reading: string;
}

export function sketchOf(c: Pick<OwnPartCase, "labels" | "role">): PartSketch {
  return {
    igor_part: "1.0",
    name: "Own sensor",
    printed: [c.labels.join(" ")],
    body_colour: "#1f4fa3",
    size_mm: { w: 30, h: 14 },
    pins: [
      { label: c.labels[0], role: "power" },
      { label: c.labels[1], role: "ground" },
      c.role === "digital_out" ? { label: c.labels[2], role: "digital_out", idle: "high" } : { label: c.labels[2], role: "analog_out" },
    ],
    supply: { min_v: 3.3, max_v: 5 },
    output_level: "follows_supply",
    current_ma: 20,
    i2c_address: null,
    notes: ["Made from a photo."],
  };
}

export function cardOf(c: Pick<OwnPartCase, "labels" | "role">, ctx: RuleContext = baseContext): IGORPartCard {
  return mapSketchToCard({ sketch: sketchOf(c), draftedOn: "2026-12-02", takenIds: new Set(ctx.library.partCards.keys()) });
}

/** The plan: sensor power to 3V3, ground to GND, signal to `boardPin`; the LED and its 220 R resistor on D26. */
export function ownPartPlan(c: OwnPartCase, ctx: RuleContext = baseContext): OwnPartPlan {
  const card = cardOf(c, ctx);
  const [power, ground, signal] = card.pins.map((p) => p.id) as [string, string, string];
  const digital = c.role === "digital_out";
  const reading = digital ? "U1.active" : "U1.level_mv";
  const plan = {
    igor_plan: "1.0",
    title: "My own sensor and an LED",
    description: "An LED that follows a part added from photos.",
    board: "esp32-devkit-v1-30pin",
    power: { source: "usb" },
    wifi: false,
    parts: [
      { ref: "U1", part: card.id, name: "My sensor" },
      { ref: "LED1", part: "led-5mm", variant: "red", name: "My LED" },
      { ref: "R1", part: "resistor", value: "220R", name: "LED resistor" },
    ],
    connections: [
      { from: `U1.${power}`, to: "board.3V3" },
      { from: `U1.${ground}`, to: "board.GND" },
      { from: `U1.${signal}`, to: `board.${c.boardPin}` },
      { from: "board.D26", to: "R1.1" },
      { from: "R1.2", to: "LED1.A" },
      { from: "LED1.K", to: "board.GND" },
    ],
    behavior: {
      summary: "The LED follows the sensor.",
      sample_ms: 500,
      rules: [
        {
          when: digital ? { reading, op: "eq", value: c.threshold } : { reading, op: c.op, value: c.threshold },
          then: [{ target: "LED1", action: "on" }],
          otherwise: [{ target: "LED1", action: "off" }],
        },
      ],
    },
    source: { kind: "starter", prompt_version: "igor-prompt-1" },
  } as unknown as IGORPlan;
  const context: RuleContext = { ...ctx, library: mergeLibrary(ctx.library, [card], ctx.validator) };
  return { card, plan, context, reading };
}

/** Board pins the profile allows for the part's signal, by the role the part's output has. */
export function allowedBoardPins(role: OwnPartCase["role"], ctx: RuleContext = baseContext): string[] {
  const board = ctx.library.boardProfiles.get("esp32-devkit-v1-30pin")!.board;
  const need = role === "analog_out" ? "analog-in" : "digital-in";
  return board.pins.filter((p) => p.label !== "D26" && p.gpio !== null && (p.class === "safe" || p.class === "caution") && (p.roles as readonly string[]).includes(need)).map((p) => p.label);
}