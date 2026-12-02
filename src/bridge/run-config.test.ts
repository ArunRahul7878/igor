import { describe, expect, it } from "vitest";
import type { IGORBoardProfile, IGORPartCard, Library } from "../parts";
import { buildableExamples, library, planAndGuide, profile } from "../../tests/helpers/bridge-guides";
import type { PlanAndGuide } from "../../tests/helpers/bridge-guides";
import { blinkPins } from "./plan-pins";
import { planHashOf } from "./plan-hash";
import { runConfigFor } from "./run-config";
import { SIM_BOARD_PROFILE } from "./sim-firmware";

function get(name: string): PlanAndGuide {
  const g = planAndGuide(name);
  if (g === null) throw new Error(`${name} has no guide`);
  return structuredClone(g);
}

function withCard(id: string, edit: (c: IGORPartCard) => void): Library {
  const cards = new Map(library.partCards);
  const entry = cards.get(id)!;
  const card = structuredClone(entry.card);
  edit(card);
  cards.set(id, { ...entry, card });
  return { ...library, partCards: cards };
}

function withPin(label: string, edit: (p: IGORBoardProfile["pins"][number]) => void): IGORBoardProfile {
  const p = structuredClone(profile);
  edit(p.pins.find((x) => x.label === label)!);
  return p;
}

/** Example plans whose cards carry every value the board needs. */
const COMPLETE = ["blink-button", "dual-mpu6050", "motion-alarm", "night-light", "plant-alarm", "tilt-light", "ultrasonic-distance", "ultrasonic-no-divider", "water-level-alarm", "weather-station"];

describe("runConfigFor", () => {
  it("every buildable example plan is either a config or names the card gap", () => {
    const names = buildableExamples().map((e) => e.name);
    expect(names).toEqual(["blink-button", "dual-mpu6050", "motion-alarm", "night-light", "plant-alarm", "tilt-light", "ultrasonic-distance", "ultrasonic-no-divider", "water-level-alarm", "weather-station"]);
    for (const { name, plan, guide } of buildableExamples()) {
      const r = runConfigFor(plan, guide, library, profile);
      if (COMPLETE.includes(name)) expect(r.ok, name).toBe(true);
      else expect(r).toEqual({ ok: false, problems: [expect.objectContaining({ code: "RUNTIME_OPT_MISSING", card: "hc-sr04", field: "us_per_unit", ref: "U1" })] });
    }
  });

  it("plant-alarm gives the contract section 10 example's devices, rules copied from behavior", () => {
    const { plan, guide } = get("plant-alarm");
    const r = runConfigFor(plan, guide, library, profile);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.config.devices).toEqual([
      { ref: "U1", driver: "adc", pins: { signal: 34 }, opts: { atten_db: 11 }, readings: ["moisture_mv", "moisture_pct"] },
      { ref: "BZ1", driver: "digital-out", pins: { signal: 25 }, opts: { active: "low" } },
      { ref: "LED1", driver: "digital-out", pins: { signal: 26 }, opts: { active: "high" } },
      { ref: "SW1", driver: "digital-in", pins: { signal: 27 }, opts: { active: "low", debounce_ms: 20, pull: "up" }, readings: ["pressed"] },
    ]);
    expect(r.config.rules).toEqual(plan.behavior!.rules);
    expect(r.config.display).toEqual([]);
    expect(r.config.sample_ms).toBe(2000);
    const hash = planHashOf(plan);
    expect(hash.ok && r.config.plan_hash).toBe(hash.ok ? hash.hash : null);
    expect(r.expected.plan_hash).toBe(r.config.plan_hash);
    expect(r.expected.pins).toEqual(r.config.devices.flatMap((d) => Object.entries(d.pins).map(([role, gpio]) => ({ ref: d.ref, role, gpio }))));
  });

  it("blink-button agrees with blinkPins (which stays, Req 6.11)", () => {
    const { plan, guide } = get("blink-button");
    const r = runConfigFor(plan, guide, library, profile);
    const old = blinkPins(plan, SIM_BOARD_PROFILE, "LED1", "SW1");
    expect(r.ok && r.config.devices.map((d) => d.pins.signal)).toEqual([old!.led.gpio, old!.button.gpio]);
  });

  it("an I2C address follows the select-pin wire (dual-mpu6050 after fixes: 0x68 and 0x69)", () => {
    const { plan, guide } = get("dual-mpu6050");
    const r = runConfigFor(plan, guide, library, profile);
    expect(r.ok && r.config.devices.map((d) => d.opts?.address)).toEqual(["0x68", "0x69"]);
  });

  it("each limit alone, and all limits at once, each pointing to the sketch export", () => {
    const base = get("plant-alarm");
    const rule = base.plan.behavior!.rules![0]!;
    const many = (n: number) => Array.from({ length: n }, () => structuredClone(rule));
    const run = (edit: (p: typeof base.plan) => void) => {
      const plan = structuredClone(base.plan);
      edit(plan);
      return runConfigFor(plan, base.guide, library, profile);
    };
    const codes = (r: ReturnType<typeof runConfigFor>) => (r.ok ? [] : r.problems.map((p) => p.code));

    const rules = run((p) => ((p.behavior as { rules: unknown[] }).rules = many(9)));
    expect(codes(rules)).toEqual(["RUN_CONFIG_TOO_MANY_RULES"]);
    const displays = run((p) => ((p.behavior as { display: unknown[] }).display = [1, 2, 3].map(() => ({ target: "LED1", lines: ["x"] }))));
    expect(codes(displays)).toEqual(["RUN_CONFIG_TOO_MANY_DISPLAYS"]);
    const stored = run((p) => ((p.behavior as { summary: string; rules: { then: { params?: unknown }[] }[] }).rules[0]!.then[0]!.params = { pad: "x".repeat(7000) }));
    expect(codes(stored)).toEqual(["RUN_CONFIG_STORE_TOO_LARGE"]);
    // Over 12 000 bytes on the line is always over 6 000 stored as well.
    const line = run((p) => ((p.behavior as { rules: { then: { params?: unknown }[] }[] }).rules[0]!.then[0]!.params = { pad: "x".repeat(13000) }));
    expect(codes(line)).toEqual(["RUN_CONFIG_LINE_TOO_LONG", "RUN_CONFIG_STORE_TOO_LARGE"]);

    const all = run((p) => {
      const b = p.behavior as { rules: unknown[]; display: unknown[] };
      b.rules = many(9);
      (b.rules[0] as { then: { params?: unknown }[] }).then[0]!.params = { pad: "x".repeat(13000) };
      b.display = [1, 2, 3].map(() => ({ target: "LED1", lines: ["x"] }));
      for (let i = 0; i < 9; i++) p.parts.push({ ref: `SW${i + 2}`, part: "push-button", variant: "four-leg" } as never);
    });
    expect(all.ok).toBe(false);
    if (all.ok) return;
    const limits = all.problems.filter((p) => p.limit !== undefined);
    expect(limits.map((p) => p.limit).sort()).toEqual(["devices", "displays", "line_bytes", "rules", "stored_bytes"]);
    for (const p of limits) expect(p.sentence).toContain("Download sketch");
  });

  it("missing card values: RUNTIME_OPT_MISSING naming card and field, never a default", () => {
    const { plan, guide } = get("blink-button");
    const servo = withCard("led-5mm", (c) => {
      c.runtime.driver = "pwm-servo";
      c.pins = c.pins.map((p) => (p.id === "A" ? { ...p, role: "pwm-in" } : p)) as IGORPartCard["pins"];
    });
    const r = runConfigFor(plan, guide, servo, profile);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.problems.map((p) => [p.code, p.card, p.field])).toEqual([
      ["RUNTIME_OPT_MISSING", "led-5mm", "min_us"],
      ["RUNTIME_OPT_MISSING", "led-5mm", "max_us"],
    ]);
    const u = get("ultrasonic-distance");
    const withUnit = withCard("hc-sr04", (c) => ((c.interface as unknown as Record<string, unknown>).us_per_unit = 58));
    const ok = runConfigFor(u.plan, u.guide, withUnit, profile);
    expect(ok.ok && ok.config.devices[0]).toMatchObject({ ref: "U1", driver: "pulse-echo", pins: { trig: 18, echo: 19 }, opts: { us_per_unit: 58 } });
  });

  it("an unusable pin: forbidden, strapping, or input-only used as an output", () => {
    const { plan, guide } = get("blink-button");
    const cases: [string, IGORBoardProfile][] = [
      ["forbidden", withPin("D26", (p) => ((p as { class: string }).class = "never"))],
      ["strapping", withPin("D26", (p) => ((p as { strapping: unknown }).strapping = { must_be_at_boot: "low", default_pull: "down", effect: "test" }))],
      ["input-only", withPin("D26", (p) => ((p as { input_only: boolean }).input_only = true))],
    ];
    for (const [what, prof] of cases) {
      const r = runConfigFor(plan, guide, library, prof);
      expect(r.ok, what).toBe(false);
      if (!r.ok) expect(r.problems, what).toEqual([expect.objectContaining({ code: "RUN_CONFIG_PIN_NOT_USABLE", ref: "LED1", pin: "A" })]);
    }
    // An input-only pin used as an input is fine.
    const r = runConfigFor(plan, guide, library, withPin("D27", (p) => ((p as { input_only: boolean; internal_pull: boolean }).input_only = true)));
    expect(r.ok ? [] : r.problems.map((p) => p.code)).toEqual(["RUN_CONFIG_PIN_NOT_USABLE"]); // no internal pull-up for the button
  });

  it("deep-equal output on repeat calls", () => {
    for (const { plan, guide } of buildableExamples()) {
      expect(runConfigFor(plan, guide, library, profile)).toEqual(runConfigFor(structuredClone(plan), structuredClone(guide), library, profile));
    }
  });
});
