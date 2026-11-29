import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { stageCheckSteps } from "../../src/bridge/stage-steps";
import type { BuildGuide } from "../../src/planner";
import { buildableExamples, library, profile } from "../helpers/bridge-guides";
import { fcParams } from "./helpers/fc-config";

// Feature: firmware-and-bridge, Property 11: Stage steps have a fixed shape and order
// **Validates: Requirements 8.1, 8.2, 8.3, 8.4, 8.5, 8.6, 8.8, 8.9**
// Oracle: an independent walk of the stage's steps and gates, reading signal pins from
// the placements' and wires' net names (not from the strip walk the bridge uses).

const ORDER = ["hello", "config", "short_scan", "line_probe", "card_self_test", "manual_only", "powered_gate"];
const examples = buildableExamples().filter((e) => !e.name.startsWith("ultrasonic")); // the hc-sr04 card gap stops every stage

function expected(guide: BuildGuide, i: number) {
  const stage = guide.stages[i]!;
  const gates = stage.steps.flatMap((s) => (s.kind === "gate" ? [guide.gates.find((g) => g.id === s.gate_id)!] : []));
  const placed = stage.steps.flatMap((s) => (s.kind === "place-part" ? [s.ref] : []));
  const wires = new Set(stage.steps.flatMap((s) => (s.kind === "place-wire" ? [s.wire_id] : [])));
  const nets = new Set<string>();
  for (const p of guide.placements) if (p.ref !== null && placed.includes(p.ref)) for (const h of p.holes) if (h.net?.startsWith("board:")) nets.add(h.net);
  for (const w of guide.wires) if (wires.has(w.id) && w.net.startsWith("board:")) nets.add(w.net);
  const gpios = [...nets].map((n) => profile.pins.find((p) => p.label === n.slice(6))?.gpio).filter((g): g is number => g !== null && g !== undefined);
  const selfTests = gates.filter((g) => g.phase === "self-test" && g.self_test !== null).map((g) => g.ref!);
  const manual = placed.filter((r) => !selfTests.includes(r) && library.partCards.get(examplePart(r))?.card.checks.self_test === null);
  const powered = gates.filter((g) => g.phase === "powered").length;
  return { gpios, selfTests: selfTests.length, manual: manual.length, powered };
}
let currentPlanParts: { ref: string; part: string }[] = [];
const examplePart = (ref: string) => currentPlanParts.find((p) => p.ref === ref)?.part ?? "";

describe("Property 11: stage steps", () => {
  it("fixed order, chunks of 2..16 covering each signal pin once, one step per gate, deep-equal on repeat", { timeout: 60000 }, () => {
    const arb = fc.constantFrom(...examples).chain((ex) =>
      fc.record({
        ex: fc.constant(ex),
        stage: fc.integer({ min: 0, max: ex.guide.stages.length - 1 }),
        keep: fc.array(fc.boolean(), { minLength: 40, maxLength: 40 }),
      }),
    );
    fc.assert(
      fc.property(arb, ({ ex, stage, keep }) => {
        const guide = structuredClone(ex.guide);
        // Drop some of the stage's gate steps: the steps must follow whatever gates remain.
        let k = 0;
        guide.stages[stage]!.steps = guide.stages[stage]!.steps.filter((s) => s.kind !== "gate" || keep[k++ % keep.length]);
        currentPlanParts = ex.plan.parts;
        const r = stageCheckSteps(guide, stage, ex.plan, library, profile);
        expect(r.ok).toBe(true);
        if (!r.ok) return;
        expect(stageCheckSteps(structuredClone(guide), stage, structuredClone(ex.plan), library, profile)).toEqual(r);
        const kinds = r.steps.map((s) => s.kind);
        const idx = kinds.map((x) => ORDER.indexOf(x));
        expect(idx).toEqual([...idx].sort((a, b) => a - b));
        expect(kinds.slice(0, 2)).toEqual(["hello", "config"]);
        const exp = expected(guide, stage);
        const scans = r.steps.flatMap((s) => (s.kind === "short_scan" ? [s.pins] : []));
        if (exp.gpios.length < 2) expect(scans).toEqual([]);
        for (const c of scans) expect(c.length >= 2 && c.length <= 16).toBe(true);
        expect(scans.flat().sort((a, b) => a - b)).toEqual(exp.gpios.length < 2 ? [] : [...exp.gpios].sort((a, b) => a - b));
        expect(kinds.filter((x) => x === "card_self_test").length).toBe(exp.selfTests);
        expect(kinds.filter((x) => x === "manual_only").length).toBe(exp.manual);
        expect(kinds.filter((x) => x === "powered_gate").length).toBe(exp.powered);
        // No part id in any step: every part reference is a ref of the plan or a card id the step names explicitly.
        for (const s of r.steps) if ("ref" in s && s.ref !== null) expect(ex.plan.parts.some((p) => p.ref === s.ref)).toBe(true);
      }),
      fcParams(),
    );
  });
});
