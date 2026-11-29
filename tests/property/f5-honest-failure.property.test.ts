import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { ERROR_CODES } from "../../src/bridge/protocol";
import type { CommandName } from "../../src/bridge/protocol";
import { runStageCheck } from "../../src/bridge/stage-runner";
import { stageCheckSteps } from "../../src/bridge/stage-steps";
import { emptyWorld } from "../../src/bridge/sim-world";
import { buildableExamples, library, profile } from "../helpers/bridge-guides";
import { connectedRig } from "../helpers/bridge-rig";
import { drive, env, recording } from "../helpers/stage-rig";
import { fcParams } from "./helpers/fc-config";

// Feature: firmware-and-bridge, Property 6: F5 Honest failure
// **Validates: Requirements 11.1, 11.3, 11.4, 23.1, 23.2, 23.3, 23.4**
// Oracle: the guide's gates (their if_fail and fault_signature) and a unique marker in
// err.msg. One fault is injected per run: the board refuses one command with a code a
// self-test can raise, or the person says no.

/** Contract section 12 minus the codes no self-test command can raise. */
const SELF_TEST_CODES = ERROR_CODES.filter((c) => !["E_DEVICE_SILENT", "E_DEVICE_ID", "E_NO_CONFIG", "E_CONFIG_INVALID", "E_STORAGE", "E_BAD_JSON", "E_UNKNOWN_CMD"].includes(c));
const SESSION: CommandName[] = ["hello", "config_set", "config_clear", "release_all", "cancel", "ping"];
const examples = buildableExamples().filter((e) => !e.name.startsWith("ultrasonic"));

describe("F5: honest failure", () => {
  it("every failing step has a cause from the card or guide (or the code), and err.msg never shows", { timeout: 60000 }, async () => {
    const arb = fc.constantFrom(...examples).chain((ex) =>
      fc.record({
        ex: fc.constant(ex),
        stage: fc.integer({ min: 0, max: ex.guide.stages.length - 1 }),
        code: fc.constantFrom(...SELF_TEST_CODES),
        at: fc.integer({ min: 0, max: 4 }),
        personSaysNo: fc.boolean(),
        marker: fc.uuid().map((u) => `MARKER-${u}`),
      }),
    );
    await fc.assert(
      fc.asyncProperty(arb, async ({ ex, stage, code, at, personSaysNo, marker }) => {
        const steps = stageCheckSteps(ex.guide, stage, ex.plan, library, profile);
        if (!steps.ok) throw new Error("steps");
        const { api: raw, timers } = await connectedRig({ world: { ...emptyWorld(), ties: { 27: { type: "switch_to_ground", pressed: false }, 34: { type: "voltage", mv: 2000 } } } });
        let n = 0;
        const { api } = recording(raw, (cmd, reply) => {
          if (SESSION.includes(cmd)) return reply;
          return n++ === at ? { ok: false, kind: "error", err: { code, msg: marker } } : reply;
        });
        const r = await drive(timers, runStageCheck(api, steps.steps, env({ answer: (p) => (p.kind === "confirm" ? { kind: personSaysNo ? "no" : "yes" } : p.kind === "action" ? { kind: "done" } : { kind: "value", amount: 2, unit: "V" }) })));
        expect(JSON.stringify(r)).not.toContain(marker);
        for (const s of r.steps.filter((x) => x.status === "failed")) {
          const step = steps.steps[s.index]!;
          expect(s.gap).toBeUndefined();
          expect(s.causes.length).toBeGreaterThan(0);
          if (step.kind === "card_self_test" && (step.ifFail.length > 0 || step.faults.length > 0)) {
            expect(s.causes.some((c) => c.source === "if_fail" || c.source === "fault_signature")).toBe(true);
          }
        }
      }),
      fcParams(),
    );
  });
});
