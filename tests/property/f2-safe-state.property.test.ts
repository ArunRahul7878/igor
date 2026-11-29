import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { runStageCheck } from "../../src/bridge/stage-runner";
import type { PersonAnswer } from "../../src/bridge/stage-runner";
import { stageCheckSteps } from "../../src/bridge/stage-steps";
import { emptyWorld } from "../../src/bridge/sim-world";
import type { PinTie, SimWorld } from "../../src/bridge/sim-world";
import { buildableExamples, library, profile } from "../helpers/bridge-guides";
import { connectedRig } from "../helpers/bridge-rig";
import { drive, env, recording } from "../helpers/stage-rig";
import { fcParams } from "./helpers/fc-config";

// Feature: firmware-and-bridge, Property 3: F2 Safe state
// **Validates: Requirements 9.9, 9.12, 9.13, 9.14, 10.6, 20.1, 20.2, 20.3, 20.4**
// Oracle: SimFirmware.unsafePins (the simulator's own pin table), read before every
// command the runner sends and after it ends; never the step result. A cancel inside
// a command must show `cancel` then `release_all`, and the result `cancelled`.

const examples = buildableExamples().filter((e) => !e.name.startsWith("ultrasonic"));
const GPIOS = [4, 13, 14, 16, 17, 18, 19, 21, 22, 23, 25, 26, 27, 32, 33, 34];
const arbTie: fc.Arbitrary<PinTie> = fc.oneof(
  fc.constant<PinTie>({ type: "open" }),
  fc.constant<PinTie>({ type: "ground" }),
  fc.constant<PinTie>({ type: "vcc" }),
  fc.constant<PinTie>({ type: "led" }),
  fc.constant<PinTie>({ type: "switch_to_ground", pressed: false }),
  fc.integer({ min: 0, max: 3300 }).map((mv): PinTie => ({ type: "voltage", mv })),
);

describe("F2: safe state", () => {
  it("every user pin is a high-impedance input after every step, whether it passed, failed or was cancelled", { timeout: 60000 }, async () => {
    const arb = fc.constantFrom(...examples).chain((ex) =>
      fc.record({
        ex: fc.constant(ex),
        stage: fc.integer({ min: 0, max: ex.guide.stages.length - 1 }),
        ties: fc.dictionary(fc.constantFrom(...GPIOS.map(String)), arbTie, { maxKeys: 4 }),
        short: fc.option(fc.tuple(fc.constantFrom(...GPIOS), fc.constantFrom(...GPIOS)), { nil: null }),
        answers: fc.array(fc.constantFrom<PersonAnswer["kind"]>("yes", "no", "done", "cancel", "none"), { minLength: 8, maxLength: 8 }),
        cancelAfterStep: fc.option(fc.integer({ min: 0, max: 8 }), { nil: null }),
      }),
    );
    await fc.assert(
      fc.asyncProperty(arb, async ({ ex, stage, ties, short, answers, cancelAfterStep }) => {
        const steps = stageCheckSteps(ex.guide, stage, ex.plan, library, profile);
        if (!steps.ok) throw new Error("steps");
        const world: Partial<SimWorld> = { ...emptyWorld(), ties: Object.fromEntries(Object.entries(ties).map(([k, v]) => [Number(k), v])), shorts: short !== null && short[0] !== short[1] ? [short] : [] };
        const { api: raw, sim, timers } = await connectedRig({ world });
        const unsafeSeen: number[][] = [];
        const { api, calls } = recording(raw, undefined, (cmd) => {
          // Before each new command (never ping or cancel, which may arrive while one runs).
          if (cmd !== "cancel" && cmd !== "ping") unsafeSeen.push(sim.unsafePins);
        });
        let asked = 0;
        let cancelledInCommand = false;
        let started = 0;
        const r = await drive(
          timers,
          runStageCheck(api, steps.steps, env({
            cancelled: () => cancelAfterStep !== null && calls.length > 0 && started++ > cancelAfterStep,
            answer: (p) => {
              const kind = answers[asked++ % answers.length]!;
              if (kind === "cancel") {
                if (p.kind === "action") cancelledInCommand = calls.at(-1)?.cmd !== undefined;
                return { kind: "cancel" };
              }
              if (p.kind === "reading") return kind === "none" ? { kind: "none" } : { kind: "value", amount: 2, unit: "V" };
              if (p.kind === "action") return { kind: "done" };
              return kind === "yes" ? { kind: "yes" } : { kind: "no" };
            },
          })),
        );
        expect(sim.unsafePins).toEqual([]);
        for (const u of unsafeSeen) expect(u).toEqual([]);
        if (r.ended === "cancelled") {
          const names = calls.map((c) => c.cmd);
          expect(names.at(-1)).toBe("release_all");
          const i = names.lastIndexOf("cancel");
          if (cancelledInCommand && i >= 0) expect(names.slice(i)).toEqual(["cancel", "release_all"]);
        }
        if (r.ended === "failed") expect(calls.at(-1)!.cmd).toBe("release_all");
      }),
      fcParams(),
    );
  });
});
