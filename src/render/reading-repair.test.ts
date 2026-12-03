/**
 * A rule on a reading that needs a calibration the plan does not give (the owner's
 * "LED on above 1 %" water plan): IGOR switches it to the raw millivolts with the
 * example plans' number, says so, and refuses to put an unrepaired one on a board.
 */
import { describe, expect, it } from "vitest";
import { baseContext } from "../../app/check/library";
import waterLed from "../../tests/fixtures/water-level-led.igor.json";
import nightLight from "../../data/plans/examples/night-light.igor.json";
import { connectedRig } from "../../tests/helpers/bridge-rig";
import { putOnBoard } from "../bridge/board-session";
import { liveLine, liveRows, unitWords } from "../bridge/live-panel";
import { runPlanFor } from "../bridge/run-plan";
import { initialRunView, reduceRunEvents } from "../bridge/run-view";
import { emptyWorld } from "../bridge/sim-world";
import { uncalibratedLeaves } from "../bridge/uncalibrated";
import type { IGORPlan } from "../parts";
import { checkPicture } from "./check-picture";
import { buildRevisionView } from "./check-view";
import { planVerdict } from "./plan-verdict";
import { exampleThreshold, repairUncalibratedRules } from "./reading-repair";
import { sheetStripLine } from "./sheet-strip";

const lib = baseContext.library;
const SENTENCE =
  "Changed the rule to Water sensor's raw reading (above 400 mV). The plan asked for a percent, which needs a two-point calibration the plan does not give. 400 mV is a starting value: adjust it while it runs.";

/** The owner's plan: the water-level LED fixture with its rule on the percent reading. */
function ownersPlan(): IGORPlan {
  const plan = structuredClone(waterLed) as unknown as IGORPlan;
  (plan.behavior!.rules![0] as { when: unknown }).when = { reading: "U1.level_pct", op: "gt", value: 1 };
  return plan;
}

describe("repairUncalibratedRules", () => {
  it("switches a percent rule to the raw millivolts with the example plan's number, and says so in one sentence", () => {
    const plan = ownersPlan();
    const out = repairUncalibratedRules(plan, lib);
    expect(out.dead).toEqual([]);
    expect(out.repairs).toHaveLength(1);
    expect(out.repairs[0]).toMatchObject({ id: "uncalibrated-reading:U1:0", from: "U1.level_pct", to: "U1.level_mv", value: 400, sentence: SENTENCE });
    expect(out.plan.behavior!.rules![0]!.when).toEqual({ reading: "U1.level_mv", op: "gt", value: 400 });
    // The input is not touched.
    expect(plan.behavior!.rules![0]!.when).toEqual({ reading: "U1.level_pct", op: "gt", value: 1 });
  });

  it("takes the number from data: the water-level-alarm example uses 400 mV", () => {
    expect(exampleThreshold("water-level-sensor", "level_mv")).toBe(400);
    expect(exampleThreshold("rain-sensor-fc37", "rain_mv")).toBeNull();
  });

  it("repairs a condition nested under all, and keeps for_ms", () => {
    const plan = ownersPlan();
    (plan.behavior!.rules![0] as { when: unknown }).when = { all: [{ reading: "U1.level_mv", op: "gt", value: 10 }, { reading: "U1.level_pct", op: "lt", value: 50, for_ms: 2000 }] };
    const out = repairUncalibratedRules(plan, lib);
    expect(out.repairs.map((r) => r.id)).toEqual(["uncalibrated-reading:U1:0-1"]);
    expect(out.plan.behavior!.rules![0]!.when).toEqual({ all: [{ reading: "U1.level_mv", op: "gt", value: 10 }, { reading: "U1.level_mv", op: "lt", value: 400, for_ms: 2000 }] });
  });

  it("does not apply when a calibration for the part will be on the board", () => {
    const out = repairUncalibratedRules(ownersPlan(), lib, (ref) => ref === "U1");
    expect(out.repairs).toEqual([]);
    expect(out.dead).toEqual([]);
  });

  it("does not apply when the card has no raw reading that goes the same way: the rule is reported instead", () => {
    // The light sensor's card: "Whether it rises or falls with light depends on the board."
    const plan = structuredClone(nightLight) as unknown as IGORPlan;
    (plan.behavior!.rules![0] as { when: unknown }).when = { reading: "U1.light_pct", op: "lt", value: 10 };
    const out = repairUncalibratedRules(plan, lib);
    expect(out.repairs).toEqual([]);
    expect(out.plan).toBe(plan);
    expect(out.dead).toHaveLength(1);
    expect(out.dead[0]!.sentence).toBe(
      "A rule uses Light sensor's percent reading, which needs a two-point calibration that this plan does not give, so the board would never have a value for it and the rule would never switch anything on. Change the rule to the part's raw reading.",
    );
  });

  it("does not apply to an equality rule: no starting number makes sense for it", () => {
    const plan = ownersPlan();
    (plan.behavior!.rules![0] as { when: unknown }).when = { reading: "U1.level_pct", op: "eq", value: 50 };
    expect(repairUncalibratedRules(plan, lib).repairs).toEqual([]);
  });

  it("what happens for each card with a calibrated reading (one rule on it, gt)", () => {
    const outcome: Record<string, string> = {};
    for (const [id, { card }] of lib.partCards) {
      for (const r of card.runtime.readings) {
        if ((r.calibration ?? "none") === "none") continue;
        const plan = ownersPlan();
        plan.parts = plan.parts.map((p) => (p.ref === "U1" ? { ref: "U1", part: id, name: "Sensor" } : p)) as IGORPlan["parts"];
        (plan.behavior!.rules![0] as { when: unknown }).when = { reading: `U1.${r.id}`, op: "gt", value: 1 };
        const out = repairUncalibratedRules(plan, lib);
        outcome[`${id}.${r.id}`] = out.repairs.length > 0 ? `${out.repairs[0]!.to} gt ${out.repairs[0]!.value}` : "not switched";
      }
    }
    expect(outcome).toEqual({
      "hx711.weight_g": "not switched",
      "ldr-ky018.light_pct": "not switched",
      "potentiometer-10k.position_pct": "not switched",
      "rain-sensor-fc37.rain_pct": "not switched",
      "soil-moisture-capacitive.moisture_pct": "not switched",
      "water-level-sensor.level_pct": "U1.level_mv gt 400",
    });
  });
});

describe("the owner's plan through IGOR's check", () => {
  it("is repaired, listed with IGOR's fixes on the strip and the sheet, and runs on the board", () => {
    const plan = ownersPlan();
    const v = planVerdict(plan, baseContext);
    expect(v.plan.behavior!.rules![0]!.when).toEqual({ reading: "U1.level_mv", op: "gt", value: 400 });
    expect(v.repairs.map((r) => r.id)).toEqual(["uncalibrated-reading:U1:0"]);
    expect(v.plan.revision?.changes).toContain(SENTENCE);
    expect(uncalibratedLeaves(v.plan, lib)).toEqual([]);
    // The sheet's "What IGOR changed" list.
    expect(buildRevisionView(v.check, v.accepted!, lib).changes).toContain(SENTENCE);
    const picture = checkPicture(plan, v, baseContext);
    expect(picture.headline).toBe("This plan was safe. IGOR changed the rule for Water sensor so it can work on your board.");
    expect(picture.marks.map((m) => m.what)).toContain(SENTENCE);
    expect(sheetStripLine(v, picture)).toMatch(/^IGOR checked this plan · fixed 1 thing: changed the rule for Water sensor/);
    expect(runPlanFor(v.plan, baseContext).ok).toBe(true);
  });

  it("a plan IGOR cannot repair gets a visible note and no board run", () => {
    const plan = structuredClone(nightLight) as unknown as IGORPlan;
    (plan.behavior!.rules![0] as { when: unknown }).when = { reading: "U1.light_pct", op: "gt", value: 50 };
    const v = planVerdict(plan, baseContext);
    expect(v.dead).toHaveLength(1);
    const picture = checkPicture(plan, v, baseContext);
    expect(picture.stillOpen).toContain(v.dead[0]!.sentence);
    expect(sheetStripLine(v, picture)).not.toMatch(/safe as written/);
    const run = runPlanFor(v.plan, baseContext);
    expect(run.ok).toBe(false);
    if (!run.ok) expect(run.sentences[0]).toBe(v.dead[0]!.sentence);
  });

  it("leaves a plan on the raw reading alone", () => {
    const plan = structuredClone(waterLed) as unknown as IGORPlan;
    const v = planVerdict(plan, baseContext);
    expect(v.repairs).toEqual([]);
    expect(v.dead).toEqual([]);
  });
});

describe("the repaired plan on the simulated firmware", () => {
  it("reaches run mode, the live line shows millivolts, and the LED follows the level across 400 mV", async () => {
    const run = runPlanFor(planVerdict(ownersPlan(), baseContext).plan, baseContext);
    if (!run.ok) throw new Error(run.sentences.join(" "));
    const world = emptyWorld();
    world.adcNoiseMv = 0;
    world.ties[34] = { type: "voltage", mv: 120 };
    world.ties[26] = { type: "led" };
    const { api, sim, client, timers } = await connectedRig({ world });
    let view = initialRunView("simulator", run.parts);
    client.on((ev) => {
      view = reduceRunEvents(view, ev, true);
    });
    const settle = async (ms: number) => {
      for (let t = 0; t < ms; t += 50) {
        timers.advance(50);
        await Promise.resolve();
        await Promise.resolve();
      }
    };
    const putting = putOnBoard(api, run);
    await settle(5000);
    expect((await putting).status).toBe("running");
    expect(sim.currentMode).toBe("run");
    const line = () => liveLine(liveRows({ config: run.config, parts: run.parts, units: run.units }, view));
    await settle(1000);
    expect(line()).toMatch(/^Water sensor 1[0-9]{2} mV · Water OK LED off$/);
    world.ties[34] = { type: "voltage", mv: 1840 };
    await settle(1000);
    expect(line()).toMatch(/^Water sensor 18[0-9]{2} mV · Water OK LED on$/);
    world.ties[34] = { type: "voltage", mv: 150 };
    await settle(1000);
    expect(line()).toMatch(/ mV · Water OK LED off$/);
  });
});

describe("the live panel shows something real", () => {
  it("the number's unit in words, from the card's reading description", () => {
    expect(unitWords("mV", "Raw output voltage. Higher is more water.")).toBe("mV (millivolts at the part's signal pin; higher is more water)");
    expect(unitWords("mV", "Raw wiper voltage.")).toBe("mV (millivolts at the part's signal pin)");
    expect(unitWords("cm")).toBe("cm");
  });

  it("an analog part's raw millivolts are shown even when the rules use another of its readings", () => {
    const config = {
      devices: [{ ref: "U1", driver: "adc", pins: { signal: 34 }, readings: ["level_mv", "level_pct"] }],
      rules: [{ when: { reading: "U1.level_pct", op: "gt", value: 1 }, then: [{ target: "LED1", action: "on" }] }],
    } as unknown as Parameters<typeof liveRows>[0]["config"];
    const view = { ...initialRunView("board", [{ ref: "U1", name: "Water sensor", driver: "adc" }]), values: { "U1.level_mv": { kind: "number", value: 1840 } } } as unknown as Parameters<typeof liveRows>[1];
    const rows = liveRows({ config, parts: [{ ref: "U1", name: "Water sensor" }], units: { "U1.level_mv": "mV", "U1.level_pct": "%" } }, view);
    expect(rows.readings.map((r) => [r.key, r.text])).toEqual([
      ["U1.level_mv", "1840 mV"],
      ["U1.level_pct", "no reading yet"],
    ]);
  });
});
