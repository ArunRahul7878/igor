/**
 * Spec planner task 5.5 (gate placement). Validates: Requirements 7.3-7.6, 8.1-8.9, 12.4.
 */
import { describe, expect, it } from "vitest";
import { buildablePlan, examplePlan, realContext } from "../../../tests/property/helpers/example-plans";
import type { GuideStage, IGORPlan } from "../../parts";
import { checkPlan, resolvePlan } from "../../rules";
import type { CheckResult, GateRequirement, ResolvedPlan } from "../../rules";
import { planGuideParts } from "../guide-parts";
import type { GuideParts } from "../guide-parts";

const context = realContext();

function setup(stem: string): { resolved: ResolvedPlan; check: CheckResult } {
  const plan: IGORPlan = buildablePlan(examplePlan(stem), context);
  const check = checkPlan(plan, context);
  const resolved = resolvePlan(plan, context.library).resolved;
  if (resolved === null) throw new Error("did not resolve");
  return { resolved, check };
}

function value(stem: string, extra: GateRequirement[] = []): GuideParts {
  const { resolved, check } = setup(stem);
  const r = planGuideParts(resolved, { ...check, gates: [...check.gates, ...extra] });
  if ("blocker" in r) throw new Error(`${r.blocker.code}: ${r.blocker.reason}`);
  return r.value;
}

function where(stages: readonly GuideStage[], gateId: string): { stage: string; index: number; steps: GuideStage["steps"] } {
  for (const s of stages) {
    const index = s.steps.findIndex((x) => x.kind === "gate" && x.gate_id === gateId);
    if (index >= 0) return { stage: s.id, index, steps: s.steps };
  }
  throw new Error(`gate ${gateId} has no step`);
}

function base(stem: string, id: string): GateRequirement {
  const g = setup(stem).check.gates.find((x) => x.id === id);
  if (g === undefined) throw new Error(`no gate ${id}`);
  return g;
}

describe("placeGates", () => {
  it("places a part-alone gate before its part goes in, label checks in a confirm-labels step before any wire (8.3, 12.4)", () => {
    const v = value("blink-button");
    const { stage, index, steps } = where(v.stages, "card:R1:value");
    expect(stage).toBe("S1");
    expect(index).toBeLessThan(steps.findIndex((x) => x.kind === "place-part" && x.ref === "R1"));
    const label = where(v.stages, "label-confirm:SW1");
    const confirm = label.steps.findIndex((x) => x.kind === "confirm-labels" && x.ref === "SW1");
    expect(confirm).toBeGreaterThanOrEqual(0);
    expect(confirm).toBeLessThan(label.index);
    expect(label.index).toBeLessThan(label.steps.findIndex((x) => x.kind === "place-wire"));
    const step = label.steps[confirm];
    expect(step.kind === "confirm-labels" && step.gate_ids).toEqual(["label-confirm:SW1"]);
  });

  it("puts a wire check right after the wire it waits for (8.4), and a check that holds before any wire after the last wire", () => {
    const v = value("blink-button");
    const after = (id: string) => {
      const { index, steps } = where(v.stages, id);
      const prev = steps[index - 1];
      return prev.kind === "place-wire" ? prev.wire_id : prev.kind === "gate" ? `gate ${prev.gate_id}` : prev.kind;
    };
    const wireOf = (a: string, b: string) => v.wires.find((w) => {
      const c = setup("blink-button").resolved.connections.find((x) => x.index === w.connection_index);
      return c !== undefined && [c.from?.text, c.to?.text].sort().join("|") === [a, b].sort().join("|");
    })?.id;
    expect(after("sig-cont:SW1.A:D27")).toBe(wireOf("SW1.A", "board.D27"));
    expect(after("gnd-cont:LED1.K:GND")).toBe(wireOf("LED1.K", "board.GND"));
    // No continuity between D27 and 3V3 holds before any wire: read after the stage's last wire.
    const iso = where(v.stages, "sig-none:SW1.A:D27:3V3");
    const lastWire = Math.max(...iso.steps.flatMap((x, i) => (x.kind === "place-wire" ? [i] : [])));
    expect(iso.index).toBeGreaterThan(lastWire);
    expect(iso.index).toBeLessThan(iso.steps.findIndex((x) => x.kind === "plug-in"));
  });

  it("reads the pressed-button check with the button held (a card check with a user action that expects continuity)", () => {
    const v = value("blink-button");
    const pressed = v.reads.find((r) => r.gate.id === "card:SW1:closed-when-pressed");
    expect(pressed?.held).toEqual([["part:SW1.A", "part:SW1.B"]]);
    expect(pressed?.gate.user_action).toBe("Hold the button down.");
    const released = v.reads.find((r) => r.gate.id === "card:SW1:open-when-released");
    expect(released?.held).toEqual([]);
  });

  it("repeats board-short in every later stage after its last wire (8.5)", () => {
    const v = value("plant-alarm");
    const ids = v.gates.filter((g) => g.id.startsWith("board-short:3V3")).map((g) => g.id);
    expect(ids).toEqual(["board-short:3V3", "board-short:3V3@S1", "board-short:3V3@S2", "board-short:3V3@S3", "board-short:3V3@S4", "board-short:3V3@S4a"]);
    for (const id of ids.slice(1)) {
      const { stage, index, steps } = where(v.stages, id);
      expect(stage).toBe(id.split("@")[1]);
      const lastWire = Math.max(...steps.flatMap((x, i) => (x.kind === "place-wire" ? [i] : [])));
      expect(index).toBeGreaterThan(lastWire);
    }
  });

  it("puts an unpowered order_before gate directly before its wire (7.3)", () => {
    const v = value("ultrasonic-distance");
    const { index, steps } = where(v.stages, "divider-tap:R2");
    const next = steps[index + 1];
    expect(next.kind).toBe("place-wire");
    const w = v.wires.find((x) => next.kind === "place-wire" && x.id === next.wire_id);
    const c = setup("ultrasonic-distance").resolved.connections.find((x) => x.index === w?.connection_index);
    expect([c?.from?.text, c?.to?.text].sort()).toEqual(["R1.2", "board.D19"]);
  });

  it("keeps a powered order_before gate in the parent stage and its wire's checks and the self-test in the Sub_Stage (7.4-7.6, 8.7)", () => {
    const v = value("plant-alarm");
    const out = where(v.stages, "imported-out-v:U1.AOUT:D34");
    expect(out.stage).toBe("S4");
    expect(out.index).toBeGreaterThan(out.steps.findIndex((x) => x.kind === "plug-in"));
    expect(where(v.stages, "sig-cont:U1.AOUT:D34").stage).toBe("S4a");
    expect(where(v.stages, "sig-none:U1.AOUT:D34:3V3").stage).toBe("S4a");
    const st = where(v.stages, "selftest:U1");
    expect(st.stage).toBe("S4a");
    const powered = st.steps.findIndex((x) => x.kind === "plug-in");
    expect(st.index).toBeGreaterThan(powered);
  });

  it("carries the rules' fields unchanged and keeps the probe text and node (8.2, 8.8, 8.9)", () => {
    const v = value("blink-button");
    const g = v.gates.find((x) => x.id === "gnd-cont:LED1.K:GND")!;
    const rule = base("blink-button", "gnd-cont:LED1.K:GND");
    expect(g).toMatchObject({
      red_probe: "ref:LED1.K",
      black_probe: "board:GND",
      red_node: "part:LED1.K",
      black_node: "rail:GND",
      requires_reading: rule.requires_reading,
      why: rule.check.why,
      user_action: rule.check.user_action,
      if_fail: rule.check.if_fail,
      source: "gates",
    });
    const led = v.placements.find((p) => p.ref === "LED1")!;
    expect(g.red).toEqual(led.holes.find((h) => h.pin_id === "K")?.hole);
    expect(g.black !== null && "breadboard" in g.black && g.black.breadboard).toBe(led.breadboard);
  });

  it("begins a wire-moving action of an unpowered check with 'Unplug USB' (8.9)", () => {
    const rule = base("blink-button", "sig-cont:SW1.A:D27");
    const moved = { ...rule, id: "x:moves", check: { ...rule.check, user_action: "Move the wire to the other hole and measure again." } };
    const v = value("blink-button", [moved]);
    expect(v.gates.find((g) => g.id === "x:moves")?.user_action).toBe("Unplug USB. Move the wire to the other hole and measure again.");
  });

  it("returns GATE_NOT_DETERMINED when no wire of the stage gives the expected reading (8.6)", () => {
    const rule = base("blink-button", "sig-cont:SW1.A:D27");
    // LED1's anode and the button are never joined: the reading is decided (no continuity) and never the expected one.
    const never = { ...rule, id: "x:never", ref: "SW1", check: { ...rule.check, red: "ref:SW1.A", black: "ref:LED1.A" } };
    const { resolved, check } = setup("blink-button");
    const r = planGuideParts(resolved, { ...check, gates: [...check.gates, never] });
    expect("blocker" in r && r.blocker.code).toBe("GATE_NOT_DETERMINED");
    if ("blocker" in r) expect(r.blocker.reason).toContain("x:never");
  });

  it("omits a gate the naive meter cannot decide anywhere, as NEEDS_SOLVER (9.5)", () => {
    const rule = base("blink-button", "sig-cont:SW1.A:D27");
    // Resistance across the LED: a diode joins the two legs, so the naive meter is undecided at every step.
    const solver = { ...rule, id: "x:solver", ref: "LED1", check: { ...rule.check, mode: "resistance" as const, red: "ref:LED1.A", black: "ref:LED1.K", expect: { min: 100, max: 1000, unit: "ohm" as const } } };
    const v = value("blink-button", [solver]);
    expect(v.omitted_gates).toEqual([{ id: "x:solver", reason: "NEEDS_SOLVER" }]);
    expect(v.gates.some((g) => g.id === "x:solver")).toBe(false);
  });
});
