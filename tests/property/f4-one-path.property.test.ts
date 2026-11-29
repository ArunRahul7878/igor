import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { CommandApi } from "../../src/bridge/client";
import { COMMAND_NAMES } from "../../src/bridge/protocol";
import { runStageCheck } from "../../src/bridge/stage-runner";
import { stageCheckSteps } from "../../src/bridge/stage-steps";
import { emptyWorld } from "../../src/bridge/sim-world";
import { buildableExamples, library, profile } from "../helpers/bridge-guides";
import { connectedRig } from "../helpers/bridge-rig";
import { drive, env, recording } from "../helpers/stage-rig";
import { fcParams } from "./helpers/fc-config";

// Feature: firmware-and-bridge, Property 5: F4 One path
// **Validates: Requirements 10.2, 10.3, 22.1, 22.2, 22.3**
// Clause a: the same step list (stageCheckSteps) run on SimFirmware and on a scripted fake
// board sends the same command names and params; the fake board differs from the
// simulator in hello's board values (mac, uptime, reset reason).
// Clause b (each card_self_test verdict on SimFirmware equals simulateSelfTest(...).ok) is
// not run: spec 5 task 5.2 (src/lab/devices.ts, simulateSelfTest, simWorldFor) has not
// landed on main. It is switched on by the task that depends on spec 5.

const examples = buildableExamples().filter((e) => !e.name.startsWith("ultrasonic"));

describe("F4: one path", () => {
  it("clause a: simulator and scripted board receive the same commands and params", { timeout: 60000 }, async () => {
    const arb = fc.constantFrom(...examples).chain((ex) => fc.record({ ex: fc.constant(ex), stage: fc.integer({ min: 0, max: ex.guide.stages.length - 1 }), yes: fc.boolean(), mac: fc.stringMatching(/^[0-9a-f]{2}(:[0-9a-f]{2}){5}$/) }));
    await fc.assert(
      fc.asyncProperty(arb, async ({ ex, stage, yes, mac }) => {
        const steps = stageCheckSteps(ex.guide, stage, ex.plan, library, profile);
        if (!steps.ok) throw new Error("steps");
        const person = env({ answer: (p) => (p.kind === "confirm" ? { kind: yes ? "yes" : "no" } : p.kind === "action" ? { kind: "done" } : { kind: "value", amount: 2, unit: "V" }) });
        const { api: raw, timers } = await connectedRig({ world: { ...emptyWorld(), ties: { 27: { type: "switch_to_ground", pressed: false }, 34: { type: "voltage", mv: 2000 } } } });
        const replies: unknown[] = [];
        const { api, calls } = recording(raw, (_cmd, r) => {
          replies.push(r);
          return r;
        });
        await drive(timers, runStageCheck(api, steps.steps, person));
        // The scripted board answers what the simulator answered, with its own hello values.
        let k = 0;
        const fakeCalls: { cmd: string; params: unknown }[] = [];
        const fake: Record<string, unknown> = {};
        for (const name of COMMAND_NAMES) {
          fake[name] = async (params: unknown) => {
            fakeCalls.push({ cmd: name, params });
            const r = structuredClone(replies[k++]) as { ok: boolean; res?: Record<string, unknown> };
            if (name === "hello" && r.ok) Object.assign(r.res!, { mac, uptime_ms: 123456, reset_reason: "external" });
            return r;
          };
        }
        await runStageCheck(fake as CommandApi, steps.steps, person);
        expect(fakeCalls).toEqual(calls.map((c) => ({ cmd: c.cmd, params: c.params })));
      }),
      fcParams(),
    );
  });
});
