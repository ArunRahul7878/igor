/**
 * Property 17 of spec firmware-and-bridge (requirement 27, follow-up item 5a):
 * a part the person added from photos (an Own_Card from a three-pin sketch,
 * merged into the library) in a plan with one LED and one rule on its reading
 * goes onto the simulated board, and the board echoes the sheets' pins.
 * Feature: firmware-and-bridge, Property 17.
 */
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { baseContext } from "../../app/check/library";
import { putOnBoard, stopBoard } from "../../src/bridge/board-session";
import { runPlanFor } from "../../src/bridge/run-plan";
import type { PinEcho } from "../../src/bridge/protocol";
import { emptyWorld } from "../../src/bridge/sim-world";
import { planVerdict } from "../../src/render/plan-verdict";
import { sheetPack } from "../../src/sheets/model";
import { connectedRig } from "../helpers/bridge-rig";
import { allowedBoardPins, ownPartPlan } from "../helpers/own-part-plan";
import type { OwnPartCase } from "../helpers/own-part-plan";
import { fcParams } from "./helpers/fc-config";

const labelArb = fc.stringMatching(/^[A-Za-z][A-Za-z0-9]{0,3}$/);
const labelsArb = fc
  .uniqueArray(labelArb, { minLength: 3, maxLength: 3, selector: (s) => s.toUpperCase() })
  .map((a) => [a[0]!, a[1]!, a[2]!] as const);

const analogPins = allowedBoardPins("analog_out");
const digitalPins = allowedBoardPins("digital_out");

const caseArb: fc.Arbitrary<OwnPartCase> = fc.oneof(
  fc.record({
    labels: labelsArb,
    role: fc.constant("analog_out" as const),
    boardPin: fc.constantFrom(...analogPins),
    threshold: fc.integer({ min: 0, max: 3300 }),
    op: fc.constantFrom("lt" as const, "gt" as const),
  }),
  fc.record({
    labels: labelsArb,
    role: fc.constant("digital_out" as const),
    boardPin: fc.constantFrom(...digitalPins),
    threshold: fc.constantFrom(0, 1),
    op: fc.constant("gt" as const),
  }),
);

const sortPins = (p: readonly PinEcho[]) => [...p].sort((a, b) => `${a.ref}.${a.role}`.localeCompare(`${b.ref}.${b.role}`));

describe("Property 17: a part made from photos goes onto the board like any other", () => {
  it("the board pins offered to the generator exist for both roles", () => {
    expect(analogPins.length).toBeGreaterThan(2);
    expect(digitalPins.length).toBeGreaterThan(2);
  });

  it("runPlanFor is ok, the board runs it, the echoed pins are the sheets' pins, and Stop releases every pin", async () => {
    await fc.assert(
      fc.asyncProperty(caseArb, async (c) => {
        const o = ownPartPlan(c);
        const fixed = planVerdict(o.plan, o.context).plan;
        const run = runPlanFor(fixed, o.context);
        expect(run.ok, `${JSON.stringify(c)} ${run.ok ? "" : run.sentences.join(" ")}`).toBe(true);
        if (!run.ok) return;
        const { api, sim } = await connectedRig({ world: emptyWorld() });
        expect(await putOnBoard(api, run), JSON.stringify(c)).toEqual({ status: "running" });
        expect(sim.currentMode).toBe("run");
        const got = await api.config_get({});
        expect(got.ok && sortPins(got.res.pins_echo)).toEqual(sortPins(run.expected.pins));

        // The signal pin the board echoes is the one the plan wired AFTER IGOR's accepted fixes (IGOR may move
        // an analog input to a better pin), and the sheets draw that plan.
        const profile = o.context.library.boardProfiles.get("esp32-devkit-v1-30pin")!.board;
        const signalId = o.card.pins[2]!.id;
        const wire = fixed.connections.find((w) => w.from === `U1.${signalId}` || w.to === `U1.${signalId}`)!;
        const wiredLabel = (wire.from === `U1.${signalId}` ? wire.to : wire.from).replace(/^board\./, "");
        const signal = run.expected.pins.find((p) => p.ref === "U1");
        expect(signal?.gpio).toBe(profile.pins.find((p) => p.label === wiredLabel)?.gpio);
        const pack = sheetPack("plan", fixed, o.context);
        expect(pack.ok).toBe(true);
        if (!pack.ok) return;
        const used = new Set(pack.pack.boardPins.filter((b) => b.used && b.gpio !== null).map((b) => b.gpio));
        for (const e of run.expected.pins) expect(used.has(e.gpio), `${e.ref}.${e.role} GPIO${e.gpio}`).toBe(true);

        expect((await stopBoard(api)).ok).toBe(true);
        expect(sim.currentMode).toBe("test");
        expect(sim.unsafePins).toEqual([]);
      }),
      { ...fcParams(), numRuns: 300 },
    );
  }, 300_000);
});

describe("counterexample kept from the first run of Property 17 (seed -1818737126)", () => {
  it("an analog part wired to D27 is moved by IGOR to an analog pin, and the board follows the moved pin, not the wire as pasted", async () => {
    const o = ownPartPlan({ labels: ["A", "aa", "b"], role: "analog_out", boardPin: "D27", threshold: 0, op: "lt" });
    const fixed = planVerdict(o.plan, o.context).plan;
    const signalId = o.card.pins[2]!.id;
    const wire = fixed.connections.find((w) => w.from === `U1.${signalId}` || w.to === `U1.${signalId}`)!;
    const label = (wire.from === `U1.${signalId}` ? wire.to : wire.from).replace(/^board\./, "");
    const profile = o.context.library.boardProfiles.get("esp32-devkit-v1-30pin")!.board;
    expect(label).not.toBe("D27");
    expect(profile.planner.analog_pins).toContain(label);
    const run = runPlanFor(fixed, o.context);
    expect(run.ok).toBe(true);
    if (run.ok) expect(run.expected.pins.find((p) => p.ref === "U1")?.gpio).toBe(profile.pins.find((p) => p.label === label)?.gpio);
  });
});

void baseContext;