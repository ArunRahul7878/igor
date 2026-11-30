/**
 * Rules and planner integration tests for Own_Cards (spec own-parts, Task 6.1).
 *
 * NOTE (Requirement 8.9, Assumption A5): `src/rules` and `src/planner` are
 * completely unchanged by spec `own-parts`. Every check, gate, and build-guide
 * invariant below comes from the existing rules and planner operating on a
 * standard `imported` IGORPartCard merged into the Library.
 */
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { loadRealLibrary } from "../../tests/property/helpers/real-library";
import type { IGORPlan } from "../parts";
import { planBuild } from "../planner";
import { checkPlan } from "../rules";
import type { PartSketch } from "./index";
import { mergeLibrary } from "./library/merge";
import { mapSketchToCard } from "./sketch/card-mapper";

const ROOT = resolve(__dirname, "..", "..");
const FC51_PATH = join(ROOT, "tests", "fixtures", "own-parts", "fc-51.sketch.json");
const fc51Sketch = JSON.parse(readFileSync(FC51_PATH, "utf8")) as PartSketch;

describe("rules and planner integration with Own_Cards (no src/rules or src/planner changes)", () => {
  const { library: baseLibrary, validator } = loadRealLibrary();
  const fc51Card = mapSketchToCard({
    sketch: fc51Sketch,
    draftedOn: "2026-11-30",
    takenIds: new Set(baseLibrary.partCards.keys()),
  });
  const mergedLibrary = mergeLibrary(baseLibrary, [fc51Card], validator);
  const context = { library: mergedLibrary, validator };

  const fc51Plan: IGORPlan = {
    igor_plan: "1.0",
    title: "LED that lights when an IR sensor is blocked",
    description: "An indicator LED that lights when an FC-51 IR obstacle sensor sees an object.",
    board: "esp32-devkit-v1-30pin",
    power: { source: "usb" },
    wifi: false,
    parts: [
      { ref: "U1", part: fc51Card.id, name: "IR obstacle sensor" },
      { ref: "LED1", part: "led-5mm", variant: "red", name: "Status LED" },
      { ref: "R1", part: "resistor", value: "220R", name: "LED resistor" },
    ],
    connections: [
      { from: "U1.VCC", to: "board.3V3" },
      { from: "U1.GND", to: "board.GND" },
      { from: "U1.OUT", to: "board.D27" },
      { from: "board.D26", to: "R1.1" },
      { from: "R1.2", to: "LED1.A" },
      { from: "LED1.K", to: "board.GND" },
    ],
  };

  it("checks FC-51 cleanly and runs label-confirm and supply-to-ground gates before wiring and power", () => {
    const check = checkPlan(fc51Plan, context);
    expect(check.buildable).toBe(true);

    const labelGate = check.gates.find((g) => g.id === "label-confirm:U1");
    expect(labelGate).toBeDefined();
    expect(labelGate?.phase).toBe("part-alone");

    const supplyGndGate = check.gates.find((g) => g.id.startsWith("imported-supply-ground:U1."));
    expect(supplyGndGate).toBeDefined();
    expect(supplyGndGate?.phase).toBe("part-alone");
    expect(supplyGndGate?.check.expect).toEqual({ state: "no-continuity" });

    const built = planBuild(fc51Plan, context);
    expect(built.ok).toBe(true);
    if (!built.ok) return;

    const { guide } = built;
    const gateById = new Map(guide.gates.map((g) => [g.id, g]));
    expect(gateById.has("label-confirm:U1")).toBe(true);
    expect([...gateById.keys()].some((id) => id.startsWith("imported-supply-ground:U1."))).toBe(true);

    // Label-confirm gate appears in a step before the first wiring step for U1.
    const flatSteps = guide.stages.flatMap((s) => s.steps);
    const labelStepIdx = flatSteps.findIndex(
      (step) =>
        (step.kind === "confirm-labels" && step.gate_ids.includes("label-confirm:U1")) ||
        (step.kind === "gate" && step.gate_id === "label-confirm:U1"),
    );
    const u1ConnectionIndices = new Set(
      fc51Plan.connections
        .map((c, idx) => (c.from.startsWith("U1.") || c.to.startsWith("U1.") ? idx : -1))
        .filter((idx) => idx >= 0),
    );
    const firstU1WireStepIdx = flatSteps.findIndex((step) => {
      if (step.kind !== "place-wire") return false;
      const w = guide.wires.find((x) => x.id === step.wire_id);
      return w !== undefined && w.connection_index !== null && u1ConnectionIndices.has(w.connection_index);
    });
    expect(labelStepIdx).toBeGreaterThanOrEqual(0);
    expect(firstU1WireStepIdx).toBeGreaterThan(labelStepIdx);

    // Unpowered supply-to-ground gate appears before power-on in U1's own stage.
    const supplyGate = guide.gates.find((g) => g.id.startsWith("imported-supply-ground:U1."));
    expect(supplyGate?.phase).toBe("part-alone");
    const u1Stage = guide.stages.find((stage) =>
      stage.steps.some(
        (step) =>
          supplyGate !== undefined &&
          ((step.kind === "gate" && step.gate_id === supplyGate.id) ||
            (step.kind === "confirm-labels" && step.gate_ids.includes(supplyGate.id))),
      ),
    );
    expect(u1Stage).toBeDefined();
    if (u1Stage !== undefined && supplyGate !== undefined) {
      const supplyGateStepIdx = u1Stage.steps.findIndex(
        (step) =>
          (step.kind === "gate" && step.gate_id === supplyGate.id) ||
          (step.kind === "confirm-labels" && step.gate_ids.includes(supplyGate.id)),
      );
      const stagePlugInIdx = u1Stage.steps.findIndex((step) => step.kind === "plug-in");
      expect(supplyGateStepIdx).toBeGreaterThanOrEqual(0);
      expect(stagePlugInIdx).toBeGreaterThan(supplyGateStepIdx);
    }
  });

  it("raises the same board-pin problems for Own_Cards as for built-in parts (Requirement 10.7)", () => {
    const forbiddenPinPlan: IGORPlan = {
      ...fc51Plan,
      connections: [
        { from: "U1.VCC", to: "board.3V3" },
        { from: "U1.GND", to: "board.GND" },
        { from: "U1.OUT", to: "board.TX0" },
        { from: "board.D26", to: "R1.1" },
        { from: "R1.2", to: "LED1.A" },
        { from: "LED1.K", to: "board.GND" },
      ],
    };
    const res = checkPlan(forbiddenPinPlan, context);
    expect(res.buildable).toBe(false);
    expect(res.problems.some((p) => p.severity === "blocker" && p.refs.includes("U1"))).toBe(true);
  });
});
