/**
 * Spec planner task 5.5 (coverage). Validates: Requirements 11.1-11.6.
 */
import { describe, expect, it } from "vitest";
import { buildablePlan, examplePlan, realContext } from "../../../tests/property/helpers/example-plans";
import { checkPlan, resolvePlan } from "../../rules";
import type { ResolvedPlan } from "../../rules";
import { planGuideParts } from "../guide-parts";
import type { GuideParts } from "../guide-parts";
import { holeId } from "../layout/breadboard-model";
import type { FaultWordsContext } from "../words";
import { checkGuideCoverage, damage, protects } from "./coverage";
import type { Fault } from "./enumerate";
import { FaultBench } from "./signature";

const context = realContext();
const words: FaultWordsContext = {
  wire: (id) => ({ text: id, from: `${id} start`, to: `${id} end`, colour: "red" }),
  part: (ref) => ref,
  pinLabel: (_ref, pin) => pin,
  pinWhat: (ref, pin) => `${ref} ${pin}`,
  hole: holeId,
};

function parts(stem: string): { resolved: ResolvedPlan; value: GuideParts } {
  const plan = buildablePlan(examplePlan(stem), context);
  const resolved = resolvePlan(plan, context.library).resolved!;
  const r = planGuideParts(resolved, checkPlan(plan, context));
  if ("blocker" in r) throw new Error(r.blocker.reason);
  return { resolved, value: r.value };
}

function byStage(faults: readonly Fault[]): Map<string, Fault[]> {
  const m = new Map<string, Fault[]>();
  for (const f of faults) m.set(f.stage, [...(m.get(f.stage) ?? []), f]);
  return m;
}

describe("checkGuideCoverage", () => {
  it("classifies harm from the circuit, not from the fault's name (11.1, corrected after review B1)", () => {
    const { resolved, value } = parts("blink-button");
    const bench = new FaultBench(value.timeline);
    const why = (id: string) => {
      const f = value.faults.find((x) => x.id === id)!;
      const end = value.timeline.end(value.timeline.indexOf(f.stage));
      return damage(value.timeline.at(end), bench.faulted(f, end), { resolved, elements: value.timeline.elements });
    };
    // A red LED reversed behind its resistor just stays dark; no card states a reverse limit.
    expect(why("rotate:LED1")).toBeNull();
    // A resistor turned end for end still joins the same two nets.
    expect(why("rotate:R1")).toBeNull();
    // A wire of the LED stage left out leaves an open loop: no current, no harm.
    for (const f of value.faults.filter((x) => x.id.startsWith("missing:") && x.stage === "S1")) expect(why(f.id), f.id).toBeNull();
    // Some faults stay damaging, each naming its mechanism.
    const harmful = value.faults.map((f) => why(f.id)).filter((w): w is string => w !== null);
    expect(harmful.length).toBeGreaterThan(0);
    for (const w of harmful) expect(w).toMatch(/a short across the supply|tied straight to|no resistor in the loop|powered backwards|card allows|takes at most/);
  });

  it("returns GUIDE_COVERAGE_GAP naming the fault and the stage when no gate catches a damaging fault (11.4)", () => {
    const { resolved, value } = parts("blink-button");
    const bench = new FaultBench(value.timeline);
    const r = checkGuideCoverage([], byStage(value.faults), { resolved, placements: value.placements, elements: value.timeline.elements, bench, words });
    expect("blocker" in r && r.blocker.code).toBe("GUIDE_COVERAGE_GAP");
    if ("blocker" in r) expect(r.blocker.reason).toMatch(/^Damaging fault \S+ \(.+\) of stage S\d/);
  });

  it("adds a planner-isolation gate when the meter tells the faulted circuit apart, and it catches the fault (11.3, 11.5)", () => {
    const { resolved, value } = parts("plant-alarm");
    const bench = new FaultBench(value.timeline);
    // A fault that puts a signal or ground pin on 3V3 (found in the plan's own enumeration).
    const fault = value.faults.find((f) => {
      const end = value.timeline.end(value.timeline.indexOf(f.stage));
      const why = damage(value.timeline.at(end), bench.faulted(f, end), { resolved, elements: value.timeline.elements });
      return why !== null && /^(board|part):\S+ tied straight to rail:3V3:/.test(why);
    });
    expect(fault).toBeDefined();
    const r = checkGuideCoverage([], new Map([[fault!.stage, [fault!]]]), { resolved, placements: value.placements, elements: value.timeline.elements, bench, words });
    if ("blocker" in r) throw new Error(r.blocker.reason);
    expect(r.added).toHaveLength(1);
    const g = r.added[0].gate;
    expect(g).toMatchObject({ phase: "unpowered", kind: "isolation", source: "planner-isolation", expect: { state: "no-continuity" }, black_node: "rail:3V3" });
    expect(g.id.startsWith(`planner-isolation:${fault!.stage}:`)).toBe(true);
    expect(g.fault_signature.map((e) => e.id)).toContain(fault!.id);
    expect(protects(r.added[0])).toBe(true);
  });

  it("never counts a powered, self-test or label-confirm gate as protection (11.6)", () => {
    const { value } = parts("plant-alarm");
    for (const r of value.reads) {
      if (r.gate.phase === "powered" || r.gate.phase === "self-test" || r.gate.kind === "label-confirm") expect(protects(r)).toBe(false);
    }
  });
});
