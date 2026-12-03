/**
 * A blink without times (the owner's "led on when water sensor detects water and blinks
 * when it is off", 3 Dec 2026): the board, the sketch and the live panel all run it with
 * IGOR's default times from blink-default.ts.
 */
import { describe, expect, it } from "vitest";
import { sheetPack } from "../sheets/model";
import { library, planAndGuide, profile, ruleContext } from "../../tests/helpers/bridge-guides";
import { waterBlinkPlan } from "../../tests/helpers/water-blink-plan";
import { BEEP_DEFAULT_MS, BLINK_DEFAULT_MS, blinkParams, blinkUsesDefault, rulesWithBlinkDefaults } from "./blink-default";
import { liveRows } from "./live-panel";
import { initialRunView } from "./run-view";
import { runPlanFor } from "./run-plan";
import { sketchFor } from "./sketch";

describe("BLINK_DEFAULT_MS", () => {
  it("is 500 ms on and 500 ms off, inside the firmware's 1..60000", () => {
    expect(BLINK_DEFAULT_MS).toEqual({ on_ms: 500, off_ms: 500 });
    expect(Object.isFrozen(BLINK_DEFAULT_MS)).toBe(true);
  });
});

describe("BEEP_DEFAULT_MS", () => {
  it("is 200 ms on and 800 ms off (a short beep once a second), inside the firmware's 1..60000", () => {
    expect(BEEP_DEFAULT_MS).toEqual({ on_ms: 200, off_ms: 800 });
    expect(Object.isFrozen(BEEP_DEFAULT_MS)).toBe(true);
  });
});

describe("blinkParams for a beep", () => {
  it("fills what a beep leaves out and keeps what it gives", () => {
    expect(blinkParams("beep", undefined)).toEqual({ on_ms: 200, off_ms: 800 });
    expect(blinkParams("beep", {})).toEqual({ on_ms: 200, off_ms: 800 });
    expect(blinkParams("beep", { on_ms: 100 })).toEqual({ on_ms: 100, off_ms: 800 });
    expect(blinkParams("beep", { off_ms: 900, count: 3 })).toEqual({ on_ms: 200, off_ms: 900, count: 3 });
    expect(blinkParams("beep", { on_ms: 50, off_ms: 60 })).toEqual({ on_ms: 50, off_ms: 60 });
    expect(blinkParams("beep", { on_ms: 0.5 })).toEqual({ on_ms: 0.5, off_ms: 800 });
    expect(blinkUsesDefault("beep", undefined)).toBe(true);
    expect(blinkUsesDefault("beep", { on_ms: 1, off_ms: 1 })).toBe(false);
  });
  it("rulesWithBlinkDefaults completes a beep with its own times, not the blink ones", () => {
    const rules = [{ when: {}, then: [{ target: "BZ1", action: "beep" }, { target: "LED1", action: "blink" }] }];
    expect(rulesWithBlinkDefaults(rules)).toEqual([
      { when: {}, then: [{ target: "BZ1", action: "beep", params: { on_ms: 200, off_ms: 800 } }, { target: "LED1", action: "blink", params: { on_ms: 500, off_ms: 500 } }] },
    ]);
  });
});

describe("the motion alarm with a beep and no times", () => {
  const beepPlan = () => {
    const { plan } = structuredClone(planAndGuide("motion-alarm")!);
    const cmd = (plan.behavior!.rules as unknown as { then: { target: string; action: string; params?: unknown }[] }[])[0]!.then.find((c) => c.target === "BZ1")!;
    delete cmd.params;
    return plan;
  };

  it("gets a run config with the default beep times, and the plan itself keeps no params", () => {
    const plan = beepPlan();
    const run = runPlanFor(plan, ruleContext);
    expect(run.ok).toBe(true);
    if (!run.ok) return;
    expect(run.config.rules?.[0]).toMatchObject({ then: [{ target: "LED1", action: "on" }, { target: "BZ1", action: "beep", params: { on_ms: 200, off_ms: 800 } }] });
    expect((plan.behavior!.rules![0] as unknown as { then: { params?: unknown }[] }).then[1]!.params).toBeUndefined();
  });

  it("gets a sketch that beeps 200 ms on, 800 ms off", () => {
    const plan = beepPlan();
    const run = runPlanFor(plan, ruleContext);
    if (!run.ok) throw new Error("no run");
    const r = sketchFor(plan, run.guide, library, profile);
    expect(r.ok).toBe(true);
    expect(r.ok && Object.values(r.files).join("\n")).toContain("igor_pattern(&igor_out_BZ1, 200, 800, 0);");
  });

  it("the sheet's rule line says the times the board will use", () => {
    const pack = sheetPack("motion-beep", beepPlan(), ruleContext);
    expect(pack.ok).toBe(true);
    if (!pack.ok) return;
    expect(JSON.stringify(pack.pack)).toMatch(/beeps \(200 ms on, 800 ms off\)/);
  });
});

describe("blinkParams", () => {
  it("fills what a blink leaves out and keeps what it gives", () => {
    expect(blinkParams("blink", undefined)).toEqual({ on_ms: 500, off_ms: 500 });
    expect(blinkParams("blink", {})).toEqual({ on_ms: 500, off_ms: 500 });
    expect(blinkParams("blink", { on_ms: 100 })).toEqual({ on_ms: 100, off_ms: 500 });
    expect(blinkParams("blink", { off_ms: 900, count: 3 })).toEqual({ on_ms: 500, off_ms: 900, count: 3 });
    expect(blinkParams("blink", { on_ms: 200, off_ms: 300 })).toEqual({ on_ms: 200, off_ms: 300 });
  });
  it("keeps a wrong value as it is, so the checks still refuse it", () => {
    expect(blinkParams("blink", { on_ms: 0.5 })).toEqual({ on_ms: 0.5, off_ms: 500 });
  });
  it("leaves every other action alone", () => {
    // Until 3 Dec 2026 a beep was left alone too; it now has its own default (BEEP_DEFAULT_MS).
    expect(blinkParams("on", { x: 1 })).toEqual({ x: 1 });
    expect(blinkParams("off", undefined)).toBeUndefined();
    expect(blinkUsesDefault("on", undefined)).toBe(false);
    expect(blinkUsesDefault("blink", { on_ms: 1, off_ms: 1 })).toBe(false);
    expect(blinkUsesDefault("blink", { on_ms: 1 })).toBe(true);
  });
  it("rulesWithBlinkDefaults completes then and otherwise and does not change its input", () => {
    const rules = [{ when: {}, then: [{ target: "LED1", action: "blink" }], otherwise: [{ target: "LED1", action: "off" }] }];
    const before = structuredClone(rules);
    expect(rulesWithBlinkDefaults(rules)).toEqual([{ when: {}, then: [{ target: "LED1", action: "blink", params: { on_ms: 500, off_ms: 500 } }], otherwise: [{ target: "LED1", action: "off" }] }]);
    expect(rules).toEqual(before);
  });
});

describe("the water-level plan with a blink and no times", () => {
  it("gets a run config with the default times, and the plan itself keeps no params", () => {
    const plan = waterBlinkPlan();
    const run = runPlanFor(plan, ruleContext);
    expect(run.ok).toBe(true);
    if (!run.ok) return;
    expect(run.config.rules?.[0]).toMatchObject({ otherwise: [{ target: "LED1", action: "blink", params: { on_ms: 500, off_ms: 500 } }] });
    expect((plan.behavior!.rules![0] as unknown as { otherwise: { params?: unknown }[] }).otherwise[0]!.params).toBeUndefined();
  });

  it("gets a sketch, with the blink times named at the top and the status line saying blink", () => {
    const plan = waterBlinkPlan();
    const pack = sheetPack("water-blink", plan, ruleContext);
    expect(pack.ok).toBe(true);
    if (!pack.ok) return;
    expect(pack.pack.sketch.ok).toBe(true);
    const run = runPlanFor(plan, ruleContext);
    if (!run.ok) throw new Error("no run");
    const r = sketchFor(plan, run.guide, library, profile);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const ino = r.files[Object.keys(r.files).find((f) => f.endsWith(".ino"))!]!;
    expect(ino).toContain("const unsigned long RULE1_LED1_BLINK_ON_MS = 500;");
    expect(ino).toContain("const unsigned long RULE1_LED1_BLINK_OFF_MS = 500;");
    expect(ino.indexOf("RULE1_LED1_BLINK_ON_MS = 500")).toBeLessThan(ino.indexOf("void setup() {"));
    expect(ino).toContain("else { igor_pattern(&igor_out_LED1, RULE1_LED1_BLINK_ON_MS, RULE1_LED1_BLINK_OFF_MS, 0); }");
    expect(ino).toContain('Serial.print(" LED1="); Serial.print(igor_word(&igor_out_LED1, igor_drive(&igor_out_LED1)));');
    expect(ino).toContain('return "blink";');
    expect(ino).toContain(`Serial.begin(115200);`);
    expect(ino).toContain("float RULE1_U1_level_mv = 400;");
    expect(ino).not.toMatch(/^[^/]*\bdelay\(/m);  // no delay() in code; comments may name it
  });

  it("the plan's own times win over the default, in the config and in the sketch", () => {
    const plan = waterBlinkPlan({ on_ms: 150, off_ms: 850 });
    const run = runPlanFor(plan, ruleContext);
    expect(run.ok).toBe(true);
    if (!run.ok) return;
    expect(run.config.rules?.[0]).toMatchObject({ otherwise: [{ params: { on_ms: 150, off_ms: 850 } }] });
    const r = sketchFor(plan, run.guide, library, profile);
    expect(r.ok && Object.values(r.files).join("\n")).toContain("RULE1_LED1_BLINK_ON_MS = 150;");
    expect(r.ok && Object.values(r.files).join("\n")).toContain("RULE1_LED1_BLINK_OFF_MS = 850;");
  });

  it("the sheet's rule line says the times the board will use", () => {
    const pack = sheetPack("water-blink", waterBlinkPlan(), ruleContext);
    expect(pack.ok).toBe(true);
    if (!pack.ok) return;
    expect(JSON.stringify(pack.pack)).toMatch(/blinks \(500 ms on, 500 ms off\)/);
  });

  it("the live panel shows the LED as blinking while the rule is off, and on while it is on", () => {
    const run = runPlanFor(waterBlinkPlan(), ruleContext);
    if (!run.ok) throw new Error("no run");
    const input = { config: run.config, parts: run.parts, units: run.units };
    const view = initialRunView("simulator", run.parts);
    const led = (rules: Record<number, boolean | null>) => liveRows(input, { ...view, rules }).outputs.find((o) => o.ref === "LED1")!.text;
    expect(led({ 0: false })).toBe("blinking");
    expect(led({ 0: true })).toBe("on");
  });
});
