/**
 * Rules that join conditions with "all" and "any" (the schema allows 2 to 4, nested): every
 * layer the person touches keeps them, from the check to the board. The plan is the light
 * sensor and button fixture: "LED on when the light is under 1200 mV and the button is pressed".
 */
import { describe, expect, it } from "vitest";
import { baseContext } from "../../app/check/library";
import fixture from "../../tests/fixtures/light-and-button.igor.json";
import { connectedRig } from "../../tests/helpers/bridge-rig";
import { allAnyTargets, generate, withPrototypes } from "../../scripts/check-sketches";
import { igorPrompt } from "../connect/igor-prompt";
import type { IGORPlan } from "../parts";
import { validateDocument } from "../parts";
import { planVerdict } from "../render/plan-verdict";
import { sheetPack } from "../sheets/model";
import { putOnBoard } from "./board-session";
import { liveLine, liveRows, ruleReadingKeys } from "./live-panel";
import { runPlanFor } from "./run-plan";
import { initialRunView, reduceRunEvents } from "./run-view";
import { emptyWorld } from "./sim-world";
import { thresholdLeaves } from "./thresholds";
import { uncalibratedLeaves } from "./uncalibrated";

const ctx = baseContext;
const LIGHT = { reading: "U1.light_mv", op: "lt", value: 1200 };
const BUTTON = { reading: "SW1.pressed", op: "eq", value: 1 };

function planWith(when: unknown): IGORPlan {
  const plan = structuredClone(fixture) as unknown as IGORPlan;
  (plan.behavior!.rules![0] as { when: unknown }).when = when;
  return plan;
}

const CASES = [
  { kind: "all", when: { all: [LIGHT, BUTTON] }, words: "LED on when the light sensor light is under 1200 mV and the button is held down. Otherwise LED off.", fn: "igor_and(" },
  { kind: "any", when: { any: [LIGHT, BUTTON] }, words: "LED on when the light sensor light is under 1200 mV or the button is held down. Otherwise LED off.", fn: "igor_or(" },
] as const;

describe("rules joined with all / any", () => {
  for (const c of CASES) {
    it(`${c.kind}: valid, safe, no dead rule, kept in the run config, and said in words`, () => {
      const plan = planWith(c.when);
      expect(validateDocument(ctx.validator, "igor-plan", "p.json", plan).issues).toEqual([]);
      const verdict = planVerdict(plan, ctx);
      expect(verdict.tone).toBe("safe");
      expect(verdict.repairs).toEqual([]);
      expect(verdict.dead).toEqual([]);
      expect(uncalibratedLeaves(verdict.plan, ctx.library)).toEqual([]);

      const run = runPlanFor(verdict.plan, ctx);
      expect(run.ok).toBe(true);
      if (!run.ok) return;
      expect(run.config.rules?.[0]?.when).toEqual(c.when);
      expect(ruleReadingKeys(run.config)).toEqual(["U1.light_mv", "SW1.pressed"]);
      expect(thresholdLeaves(run.plan).map((l) => [l.path, l.reading])).toEqual([
        [[0], "U1.light_mv"],
        [[1], "SW1.pressed"],
      ]);

      const sheets = sheetPack("all-any", plan, ctx);
      expect(sheets.ok).toBe(true);
      if (!sheets.ok) return;
      expect(sheets.pack.canPutOnBoard).toBe(true);
      expect(sheets.pack.sketch.ok).toBe(true);
      expect(JSON.stringify(sheets.pack)).toContain(c.words);
    });
  }

  it("a nested condition is said with brackets, so it reads one way only", () => {
    const sheets = sheetPack("nested", planWith({ any: [{ all: [LIGHT, BUTTON] }, { ...LIGHT, value: 300, for_ms: 2000 }] }), ctx);
    expect(sheets.ok).toBe(true);
    if (!sheets.ok) return;
    const text = JSON.stringify(sheets.pack);
    expect(text).toContain("LED on when (the light sensor light is under 1200 mV and the button is held down) or the light sensor light is under 300 mV for 2 s.");
    expect(text).toContain("LED1 on when (U1.light_mv < 1200 and SW1.pressed = 1) or U1.light_mv < 300 for 2s, else LED1 off.");
  });

  it("the check:sketches targets write both sketches with the combined condition", () => {
    const targets = allAnyTargets();
    expect(targets.map((t) => t.name)).toEqual(["light-and-button-all", "light-or-button-any"]);
    targets.forEach((t, i) => {
      const made = generate(t);
      expect(made.map((g) => g.ok)).toEqual([true, true]);
      for (const g of made) {
        if (!g.ok) continue;
        const ino = Object.entries(g.files).find(([f]) => f.endsWith(".ino"))![1];
        expect(ino).toContain(`int s = ${CASES[i]!.fn}igor_cmp(igor_v_U1_light_mv, RULE1_U1_light_mv, IGOR_LT), igor_cmp(igor_v_SW1_pressed, 1, IGOR_EQ));`);
        expect(withPrototypes(ino, "x.ino")).toContain("int igor_and(int a, int b);");
      }
    });
  });

  it("all: the simulated board lights the LED only while it is dark and the button is held", async () => {
    const run = runPlanFor(planVerdict(planWith({ all: [LIGHT, BUTTON] }), ctx).plan, ctx);
    if (!run.ok) throw new Error(run.sentences.join(" "));
    const world = emptyWorld();
    world.adcNoiseMv = 0;
    world.ties[34] = { type: "voltage", mv: 500 };
    world.ties[27] = { type: "switch_to_ground", pressed: true };
    world.ties[26] = { type: "led" };
    const { api, client, timers } = await connectedRig({ world });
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
    const line = () => liveLine(liveRows({ config: run.config, parts: run.parts, units: run.units }, view));
    await settle(1000);
    expect(line()).toBe("Light sensor 500 mV · Push button yes · Status LED on");
    world.ties[27] = { type: "switch_to_ground", pressed: false };
    await settle(1000);
    expect(line()).toBe("Light sensor 500 mV · Push button no · Status LED off");
    world.ties[27] = { type: "switch_to_ground", pressed: true };
    world.ties[34] = { type: "voltage", mv: 2500 };
    await settle(1000);
    expect(line()).toBe("Light sensor 2500 mV · Push button yes · Status LED off");
  });

  it("the IGOR prompt teaches all / any with an example that is itself a valid condition", () => {
    const profile = ctx.library.boardProfiles.get("esp32-devkit-v1-30pin")!.board;
    const line = igorPrompt(ctx.library, profile)
      .split("\n")
      .find((l) => l.startsWith('- "when" may join 2 to 4 conditions'));
    expect(line).toBeDefined();
    const example = JSON.parse(line!.slice(line!.indexOf("{"))) as unknown;
    expect(example).toEqual({ all: [LIGHT, BUTTON] });
    expect(validateDocument(ctx.validator, "igor-plan", "p.json", planWith(example)).issues).toEqual([]);
  });
});
