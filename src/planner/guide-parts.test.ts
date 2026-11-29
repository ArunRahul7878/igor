/**
 * Spec planner task groups 4 and 5 on the nine example plans: stages, gates,
 * faults and coverage run end to end, and each plan's outcome is recorded.
 * Validates: Requirements 6, 7, 8, 9, 10, 11 (example level).
 */
import { describe, expect, it } from "vitest";
import { buildablePlan, examplePlan, realContext } from "../../tests/property/helpers/example-plans";
import { loadRealLibrary } from "../../tests/property/helpers/real-library";
import { serializeDocument, validateDocument } from "../parts";
import type { IGORBuildGuide, IGORPlan } from "../parts";
import { checkPlan, resolvePlan } from "../rules";
import type { ResolvedPlan } from "../rules";
import { changesNets, damage, protects } from "./faults/coverage";
import { faultsOfGuide } from "./faults/guide-faults";
import { FaultBench } from "./faults/signature";
import { planGuideParts } from "./guide-parts";
import type { GuideParts } from "./guide-parts";

const context = realContext();

/** The plan as the planner sees it: fixes accepted, and weather-station's DS1 variant set to the card default. */
function prepared(stem: string): IGORPlan {
  const plan = structuredClone(examplePlan(stem));
  if (stem === "weather-station") {
    for (const p of plan.parts) {
      const card = context.library.partCards.get(p.part)?.card;
      const variants = card?.variants ?? [];
      if (p.variant === undefined && variants.length > 1) p.variant = variants.find((v) => v.default === true)?.id;
    }
  }
  return buildablePlan(plan, context);
}

function run(stem: string): { resolved: ResolvedPlan; result: ReturnType<typeof planGuideParts> } {
  const plan = prepared(stem);
  const check = checkPlan(plan, context);
  expect(check.buildable, `${stem}: ${check.codes.join(", ")}`).toBe(true);
  const resolved = resolvePlan(plan, context.library).resolved;
  if (resolved === null) throw new Error("did not resolve");
  return { resolved, result: planGuideParts(resolved, check) };
}

function parts(stem: string): { resolved: ResolvedPlan; value: GuideParts } {
  const { resolved, result } = run(stem);
  if ("blocker" in result) throw new Error(`${stem}: ${result.blocker.code} ${result.blocker.reason}`);
  return { resolved, value: result.value };
}

/** Faults that change which pins are joined, and whether a protecting gate of the fault's own stage catches each. */
function coverage(stem: string) {
  const { resolved, value } = parts(stem);
  const bench = new FaultBench(value.timeline);
  return value.faults.map((f) => {
    const s = value.timeline.indexOf(f.stage);
    const end = value.timeline.end(s);
    const faulted = bench.faulted(f, end);
    const asBuilt = value.timeline.at(end);
    const catchers = value.reads.filter((r) => protects(r) && r.stageId === f.stage && r.gate.fault_signature.some((e) => e.id === f.id));
    return {
      id: f.id,
      stage: f.stage,
      matters: changesNets(asBuilt, faulted),
      damaging: damage(asBuilt, faulted, { resolved, elements: value.timeline.elements }) !== null,
      caughtInStage: catchers.length > 0,
    };
  });
}

// Outcome of each example plan (after acceptFixes; weather-station with DS1's variant set).
const OUTCOMES: Record<string, { guide: true; stages: string[] } | { blocker: string; reason: RegExp }> = {
  "blink-button": { guide: true, stages: ["S0", "S1", "S2"] },
  "dual-mpu6050": { guide: true, stages: ["S0", "S1", "S2"] },
  "loadcell-scale": { blocker: "FOOTPRINT_UNKNOWN", reason: /Card hx711 has no physical\.footprint/ },
  "plant-alarm": { guide: true, stages: ["S0", "S1", "S2", "S3", "S4", "S4a"] },
  "servo-pot-vin": { blocker: "FOOTPRINT_UNKNOWN", reason: /Card potentiometer-10k has no physical\.footprint/ },
  "servo-pot": { blocker: "FOOTPRINT_UNKNOWN", reason: /Card potentiometer-10k has no physical\.footprint/ },
  "ultrasonic-distance": { guide: true, stages: ["S0", "S1", "S2"] },
  "ultrasonic-no-divider": { guide: true, stages: ["S0", "S1", "S2"] },
  "weather-station": { guide: true, stages: ["S0", "S1", "S2"] },
};

describe("planGuideParts on the nine example plans", () => {
  for (const [stem, outcome] of Object.entries(OUTCOMES)) {
    it(`${stem}: ${"guide" in outcome ? "guide parts" : outcome.blocker}`, () => {
      const { resolved, result } = run(stem);
      if ("blocker" in outcome) {
        expect("blocker" in result && result.blocker.code).toBe(outcome.blocker);
        if ("blocker" in result) expect(result.blocker.reason).toMatch(outcome.reason);
        return;
      }
      if ("blocker" in result) throw new Error(`${stem}: ${result.blocker.code} ${result.blocker.reason}`);
      const v = result.value;
      expect(v.stages.map((s) => s.id)).toEqual(outcome.stages);
      // One gate per rule gate, unless omitted; board-short repeats and planner gates on top.
      const check = checkPlan(prepared(stem), context);
      const ids = new Set(v.gates.map((g) => g.id));
      const omitted = new Set(v.omitted_gates.map((g) => g.id));
      for (const g of check.gates) expect(ids.has(g.id) !== omitted.has(g.id), `${stem}: ${g.id} placed xor omitted`).toBe(true);
      for (const g of v.gates) {
        const known = check.gates.some((x) => x.id === g.id || g.id.startsWith(`${x.id}@`));
        expect(known || g.source === "planner-layout" || g.source === "planner-isolation", `${stem}: ${g.id}`).toBe(true);
      }
      // Every gate step points at a gate, every gate is in exactly one step.
      const steps = v.stages.flatMap((s) => s.steps.flatMap((x) => (x.kind === "gate" ? [x.gate_id] : [])));
      expect([...steps].sort()).toEqual(v.gates.map((g) => g.id).sort());
      // Every wire is placed once, ids in step order.
      const placed = v.stages.flatMap((s) => s.steps.flatMap((x) => (x.kind === "place-wire" ? [x.wire_id] : [])));
      expect(placed).toEqual(v.wires.map((w) => w.id));
      // The guide-level fault list has every id a signature names, with the same ids.
      const listed = new Set(faultsOfGuide(v, resolved).map((f) => f.id));
      for (const g of v.gates) for (const e of g.fault_signature) expect(listed.has(e.id), `${stem}: ${e.id}`).toBe(true);
      // The parts fit the build-guide schema (planner-3 assembles the guide itself).
      const guide: IGORBuildGuide = {
        schema_version: "1.0",
        plan_title: stem,
        revision: null,
        board: resolved.board.id,
        breadboards: v.breadboards,
        placements: v.placements,
        wires: v.wires,
        stages: v.stages,
        gates: v.gates,
        omitted_gates: v.omitted_gates,
        unverified_facts: v.unverified_facts,
        notes: [],
      };
      expect(validateDocument(loadRealLibrary().validator, "build-guide", stem, guide).issues).toEqual([]);
      expect(serializeDocument(guide, "build-guide").ok).toBe(true);
      // Determinism.
      const again = run(stem).result;
      if ("blocker" in again) throw new Error("second run blocked");
      expect(JSON.stringify({ s: again.value.stages, g: again.value.gates, w: again.value.wires })).toBe(JSON.stringify({ s: v.stages, g: v.gates, w: v.wires }));
    });
  }

  it("every damaging fault of the five guides is caught before power by a gate of its own stage (P6 on the examples)", () => {
    for (const stem of Object.keys(OUTCOMES).filter((s) => "guide" in OUTCOMES[s])) {
      const missed = coverage(stem).filter((c) => c.damaging && !c.caughtInStage).map((c) => c.id);
      expect(missed, stem).toEqual([]);
    }
  });

  it("does at least as well as the virtual bench on Blink + button: 33 or more faults that matter, every one caught before its stage's power", () => {
    // The virtual bench (src/lab, on the hand-made fixture) found 33 single faults that change
    // which pins are joined, and caught all of them before power with the help of a pressed-button
    // gate. The planner's own enumeration on its own layout:
    const c = coverage("blink-button");
    const matters = c.filter((x) => x.matters);
    expect(matters.length).toBeGreaterThanOrEqual(33);
    expect(matters.filter((x) => !x.caughtInStage).map((x) => x.id)).toEqual([]);
    expect(c.filter((x) => x.damaging).length).toBeGreaterThan(0);
    // The pressed-button check is read with the button held, so it reads continuity on the legs.
    const { value } = parts("blink-button");
    const pressed = value.reads.find((r) => r.gate.id === "card:SW1:closed-when-pressed");
    expect(pressed?.held).toEqual([["part:SW1.A", "part:SW1.B"]]);
  });

  it("records the counts for Blink + button and plant-alarm", () => {
    const summary = (stem: string) => {
      const c = coverage(stem);
      return {
        faults: c.length,
        matter: c.filter((x) => x.matters).length,
        damaging: c.filter((x) => x.damaging).length,
        caught: c.filter((x) => x.matters && x.caughtInStage).length,
      };
    };
    // Harm from the circuit (review 2026-11-29, B1): an open loop or a reversed LED is "will not work",
    // not harm, so far fewer faults are damaging (was 25 and 46); every fault that matters is still caught.
    expect(summary("blink-button")).toEqual({ faults: 56, matter: 46, damaging: 2, caught: 46 });
    // 119 since bodies keep a clear column between parts (guide-quality work): one more one-column-off move stays on the board.
    expect(summary("plant-alarm")).toEqual({ faults: 119, matter: 95, damaging: 18, caught: 95 });
  });

  it("adds a continuity gate per feeder wire in S0, so a missing or misplaced feeder is caught before first power", () => {
    for (const stem of ["blink-button", "plant-alarm", "ultrasonic-distance", "weather-station"]) {
      const { value } = parts(stem);
      const feeders = value.wires.filter((w) => w.connection_index === null);
      expect(value.gates.filter((g) => g.source === "planner-layout")).toHaveLength(feeders.length);
      // A feeder left out, or its board end one column off or across the gap, leaves the rail unfed:
      // a gate of S0 catches each, before S0's plug-in.
      const s0 = value.reads.filter((r) => r.stageId === "S0" && protects(r));
      for (const w of feeders) {
        const ids = value.faults.filter((f) => f.id === `missing:${w.id}` || f.id.startsWith(`off:${w.id}.from>`) || f.id.startsWith(`gap:${w.id}.from>`)).map((f) => f.id);
        expect(ids.length, `${stem} ${w.id}`).toBeGreaterThan(1);
        for (const id of ids) expect(s0.some((r) => r.gate.fault_signature.some((e) => e.id === id)), `${stem}: ${id}`).toBe(true);
      }
    }
  });

  it("catches the 3V3 and VIN feeders swapped with an S0 gate", () => {
    // ultrasonic-distance (HC-SR04 on VIN) plus the OLED of weather-station (on 3V3): both supplies are fed.
    const base = examplePlan("ultrasonic-distance");
    const ws = examplePlan("weather-station");
    const ds1 = { ...ws.parts.find((p) => p.ref === "DS1")!, variant: "gnd-vcc-scl-sda" };
    const plan = buildablePlan(
      {
        ...base,
        parts: [...base.parts, ds1],
        connections: [...base.connections, ...ws.connections.filter((c) => c.from.startsWith("DS1.") || c.to.startsWith("DS1."))],
      } as IGORPlan,
      context,
    );
    const check = checkPlan(plan, context);
    const resolved = resolvePlan(plan, context.library).resolved!;
    const result = planGuideParts(resolved, check);
    if ("blocker" in result) throw new Error(result.blocker.reason);
    const swap = result.value.faults.filter((f) => f.id.startsWith("feeder-swap:"));
    expect(swap).toHaveLength(1);
    expect(swap[0].klass).toBe("wrong-rail");
    const catchers = result.value.reads.filter((r) => r.stageId === "S0" && protects(r) && r.gate.fault_signature.some((e) => e.id === swap[0].id));
    expect(catchers.map((r) => r.gate.source)).toContain("planner-layout");
  });
});
