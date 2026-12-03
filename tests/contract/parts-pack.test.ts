/**
 * The parts pack: eight common hobby modules added as built-in cards.
 *
 * For every card of the pack this file checks, with the real data and the same
 * functions the product uses:
 *  1. trust: drafted, not verified, every hand check open, at least one safety hand
 *     check, and at least two sources with a link and the day it was read;
 *  2. the compose door makes a plan from the card alone, the planner gives a guide,
 *     the run config names the card's driver and the sketch export writes code;
 *  3. the card says something a rule can use: a reading or an action, and a range
 *     for every number reading (the simulated bench cannot drive one without it);
 *  4. fail closed: a sensor powered from VIN with its output straight on a board pin
 *     is never buildable.
 *
 * Findings are compared as sorted "severity:code:refs" strings; nothing is snapshotted.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { runConfigFor, sketchFor } from "../../src/bridge";
import { behaviourOptions, makePlan, nextRef } from "../../src/compose";
import type { IGORPartCard, IGORPlan } from "../../src/parts";
import { planBuild } from "../../src/planner";
import { checkPlan } from "../../src/rules";
import type { CheckResult } from "../../src/rules";
import { loadRealLibrary } from "../property/helpers/real-library";

const real = loadRealLibrary();
const { library, validator } = real;
const context = { library, validator };
const board = real.boards[0];
const DIR = join(__dirname, "..", "..", "data", "parts");

/** id, runtime driver, and what the rules say about the plan the compose door makes from the card alone. */
const PACK: readonly { id: string; driver: string; findings: readonly string[] }[] = [
  // The PIR needs 5 V; its output is taken as 5 V until verified, so compose's plan carries the divider (R1, R2).
  { id: "hc-sr501", driver: "digital-in", findings: ["info:MARGIN_TIGHT:R1,R2,U1"] },
  { id: "ldr-ky018", driver: "adc", findings: ["info:ADC_CLIPPING:U1"] },
  { id: "rain-sensor-fc37", driver: "adc", findings: ["info:ADC_CLIPPING:U1"] },
  // The truth about a 3.3 V pin and a 5 V low-trigger relay board is in input_high_min_v: a warning, not hidden.
  { id: "relay-module-5v", driver: "digital-out", findings: ["warning:LEVEL_TOO_LOW:M1"] },
  { id: "sound-sensor-lm393", driver: "digital-in", findings: [] },
  { id: "sw-420-vibration", driver: "digital-in", findings: [] },
  { id: "ttp223-touch", driver: "digital-in", findings: [] },
  { id: "water-level-sensor", driver: "adc", findings: ["info:ADC_CLIPPING:U1"] },
];

function cardOf(id: string): IGORPartCard {
  const entry = library.partCards.get(id);
  if (entry === undefined) throw new Error(`no card ${id}`);
  return entry.card;
}

function findings(r: CheckResult): string[] {
  return r.problems.map((p) => `${p.severity}:${p.code}:${[...p.refs].sort().join(",")}`).sort();
}

/** The plan the compose door makes from this card alone, in its default variant. */
function madeFrom(id: string): IGORPlan {
  const card = cardOf(id);
  const ref = nextRef([], library, id);
  if (ref === null) throw new Error(`no ref for ${id}`);
  const variant = card.variants?.find((v) => v.default === true)?.id;
  const made = makePlan({ parts: [{ ref, part: id, ...(variant === undefined ? {} : { variant }) }], stock: [], rules: [], shows: [] }, context, board.id);
  if (made === null || !made.ok) throw new Error(`compose made no plan for ${id}`);
  return made.plan;
}

describe("parts pack: the cards are in the library", () => {
  it("every card of the pack loads from data/parts", () => {
    for (const { id } of PACK) expect(library.partCards.has(id), id).toBe(true);
  });
});

describe.each(PACK)("parts pack: $id", ({ id, driver, findings: expected }) => {
  const card = cardOf(id);

  it("is a draft: imported, not verified, every hand check open, with a safety hand check", () => {
    expect(card.trust.level).toBe("imported");
    expect(card.trust.verified).toBe(false);
    expect(card.trust.verified_by).toBeNull();
    expect(card.trust.verified_on).toBeNull();
    expect(card.trust.origin).toBe("ai-draft");
    expect(card.trust.hand_checks.length).toBeGreaterThan(0);
    for (const h of card.trust.hand_checks) {
      expect(h.done, h.id).toBe(false);
      expect(h.result, h.id).toBeNull();
    }
    expect(card.trust.hand_checks.some((h) => h.safety === true)).toBe(true);
    // The printed pin order is the commonest way a clone destroys itself or the board.
    expect(card.trust.hand_checks.some((h) => h.id === "pin-order" && h.safety === true)).toBe(true);
  });

  it("names at least two sources, each with a link and the day it was read", () => {
    expect(card.trust.sources.length).toBeGreaterThanOrEqual(2);
    for (const s of card.trust.sources) {
      expect(s.url, s.title).toMatch(/^https:\/\//);
      expect(s.accessed, s.title).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    }
  });

  it("the file on disk is the card the library loaded", () => {
    const onDisk = JSON.parse(readFileSync(join(DIR, `${id}.json`), "utf8")) as IGORPartCard;
    expect(onDisk).toEqual(card);
    expect(onDisk.runtime.driver).toBe(driver);
  });

  it("says what a rule can use, and gives every number reading a range", () => {
    const ref = nextRef([], library, id) as string;
    const opts = behaviourOptions([{ ref, part: id }], library);
    expect(opts.silent).toEqual([]);
    expect(opts.readings.length + opts.actions.length).toBeGreaterThan(0);
    for (const r of opts.readings) {
      expect(typeof r.min, `${id}.${r.reading}`).toBe("number");
      expect(typeof r.max, `${id}.${r.reading}`).toBe("number");
    }
  });

  it("alone it makes a plan, a guide, a run config and a sketch", () => {
    const plan = madeFrom(id);
    const check = checkPlan(plan, context);
    expect(findings(check)).toEqual([...expected].sort());
    expect(check.buildable).toBe(true);

    const built = planBuild(plan, context);
    expect(built.ok).toBe(true);
    if (!built.ok) return;

    const config = runConfigFor(plan, built.guide, library, board);
    expect(config.ok).toBe(true);
    if (!config.ok) return;
    const device = config.config.devices.find((d) => plan.parts.some((p) => p.part === id && p.ref === d.ref));
    expect(device?.driver).toBe(driver);
    expect(device?.readings ?? []).toEqual(card.runtime.readings.map((r) => r.id));

    const sketch = sketchFor(plan, built.guide, library, board);
    expect(sketch.ok).toBe(true);
  });
});

describe("parts pack: supply minimums come from the active device, not from a seller's nominal 3.3 V", () => {
  // The 3V3 pin can sag to 3.2 V. A card minimum above that raises SUPPLY_MARGINAL on every plan.
  it.each([
    ["rain-sensor-fc37", 2], // LM393 recommended minimum supply (TI datasheet)
    ["sound-sensor-lm393", 2],
    ["sw-420-vibration", 2],
    ["ldr-ky018", 0], // passive divider: no minimum, a stand-in
    ["water-level-sensor", 3], // two sellers list 3 V
  ] as const)("%s has min_v %d and raises no supply warning on 3V3", (id, min) => {
    expect(cardOf(id).electrical.supply?.min_v).toBe(min);
    expect(checkPlan(madeFrom(id), context).codes).not.toContain("SUPPLY_MARGINAL");
  });

  it("a comparator board on VIN can now be moved to 3V3 by the rules", () => {
    const plan = structuredClone(madeFrom("sound-sensor-lm393"));
    for (const c of plan.connections) if (c.from === "U1.VCC") c.to = "board.VIN";
    const r = checkPlan(plan, context);
    expect(r.buildable).toBe(false);
    const move = r.problems.find((p) => p.code === "MOVE_TO_3V3");
    expect(move?.fix?.summary).toBe("Move the power wire of U1 to 3V3.");
  });
});

describe("parts pack: fail closed on 5 V", () => {
  /** Every card of the pack that drives a signal the board reads. */
  const sensors = PACK.map((p) => cardOf(p.id)).filter((c) => c.pins.some((p) => p.role === "digital-out" || p.role === "analog-out"));

  it.each(sensors.map((c) => [c.id, c] as const))("%s on VIN with its outputs straight on board pins is not buildable", (_id, card) => {
    const pins = ["D32", "D33"];
    const connections: { from: string; to: string }[] = [];
    for (const pin of card.pins) {
      if (pin.role === "power") connections.push({ from: `U1.${pin.id}`, to: "board.VIN" });
      else if (pin.role === "ground") connections.push({ from: `U1.${pin.id}`, to: "board.GND" });
      else if (pin.role === "digital-out" || pin.role === "analog-out") connections.push({ from: `U1.${pin.id}`, to: `board.${pins.shift() as string}` });
    }
    const plan = {
      igor_plan: "1.0",
      title: "Sensor on VIN",
      board: board.id,
      power: { source: "usb" },
      wifi: false,
      parts: [{ ref: "U1", part: card.id }],
      connections,
    };
    const r = checkPlan(plan, context);
    expect(r.codes).not.toContain("PLAN_INVALID");
    expect(r.buildable).toBe(false);
    const blockers = r.problems.filter((p) => p.severity === "blocker").map((p) => p.code);
    expect(blockers.some((c) => c === "LEVEL_5V_ON_3V3" || c === "ANALOG_OVER_RANGE")).toBe(true);
  });

  it("the relay board is powered from VIN and never from 3V3", () => {
    const plan = madeFrom("relay-module-5v");
    expect(plan.connections).toContainEqual(expect.objectContaining({ from: "M1.VCC", to: "board.VIN" }));
    const moved = structuredClone(plan);
    for (const c of moved.connections) if (c.from === "M1.VCC") c.to = "board.3V3";
    const r = checkPlan(moved, context);
    expect(r.problems.filter((p) => p.severity === "blocker").map((p) => p.code)).toEqual(["SUPPLY_MARGINAL"]);
  });

  it("the relay must stay off at power-up, so a boot-pulse pin is flagged", () => {
    expect(cardOf("relay-module-5v").off_at_power_up).toBe(true);
    const plan = structuredClone(madeFrom("relay-module-5v"));
    for (const c of plan.connections) if (c.from === "M1.IN") c.to = "board.D14";
    expect(checkPlan(plan, context).codes).toContain("BOOT_PULSE_PIN");
  });
});
