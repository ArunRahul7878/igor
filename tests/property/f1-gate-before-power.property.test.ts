import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { CommandApi } from "../../src/bridge/client";
import { runStageCheck } from "../../src/bridge/stage-runner";
import { stageCheckSteps } from "../../src/bridge/stage-steps";
import type { BuildGuide } from "../../src/planner";
import { buildableExamples, library, profile } from "../helpers/bridge-guides";
import { env } from "../helpers/stage-rig";
import { fcParams } from "./helpers/fc-config";

// Feature: firmware-and-bridge, Property 2: F1 Gate before power
// **Validates: Requirements 9.2, 19.1, 19.2, 19.3, 19.4**
// Oracle: a recording CommandApi, and an independent walk of the stage's gate steps
// resolved to guide.gates[].phase in (part-alone, unpowered).

const examples = buildableExamples().filter((e) => !e.name.startsWith("ultrasonic"));

function unpoweredOf(guide: BuildGuide, i: number): string[] {
  const ids: string[] = [];
  for (const s of guide.stages[i]!.steps) {
    if (s.kind !== "gate") continue;
    const g = guide.gates.find((x) => x.id === s.gate_id);
    if (g !== undefined && (g.phase === "part-alone" || g.phase === "unpowered")) ids.push(g.id);
  }
  return ids;
}

const STATUS = ["passed", "failed", "skipped", "none"] as const;

describe("F1: gate before power", () => {
  it("zero CommandApi calls unless every unpowered gate of the stage passed", async () => {
    const arb = fc.constantFrom(...examples).chain((ex) =>
      fc.record({ ex: fc.constant(ex), stage: fc.integer({ min: 0, max: ex.guide.stages.length - 1 }), statuses: fc.array(fc.constantFrom(...STATUS), { minLength: 30, maxLength: 30 }), allPass: fc.boolean() }),
    );
    await fc.assert(
      fc.asyncProperty(arb, async ({ ex, stage, statuses, allPass }) => {
        const ids = unpoweredOf(ex.guide, stage);
        const status = new Map(ids.map((id, k) => [id, allPass ? ("passed" as const) : statuses[k % statuses.length]!]));
        const steps = stageCheckSteps(ex.guide, stage, ex.plan, library, profile);
        expect(steps.ok).toBe(true);
        if (!steps.ok) return;
        let calls = 0;
        const api = new Proxy({}, { get: () => async () => { calls++; return { ok: false, kind: "error", err: { code: "E_INTERNAL", msg: "" } }; } }) as CommandApi;
        const r = await runStageCheck(api, steps.steps, env({ unpoweredGateIds: ids, gateStatus: (id) => status.get(id) ?? "none" }));
        const green = ids.every((id) => status.get(id) === "passed");
        if (!green) {
          expect(calls).toBe(0);
          expect(r.ended).toBe("blocked");
        } else expect(calls).toBeGreaterThan(0);
      }),
      fcParams(),
    );
  });
});
