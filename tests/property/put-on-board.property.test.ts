/**
 * Properties 12 to 15 of spec firmware-and-bridge, requirement 27: the sheets
 * page's "Put it on my board" flow, run against the simulated firmware.
 * Feature: firmware-and-bridge, Properties 12, 13, 14, 15.
 */
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { EXAMPLES } from "../../app/check/examples";
import { baseContext } from "../../app/check/library";
import { putOnBoard, stopBoard } from "../../src/bridge/board-session";
import { liveRows, ruleReadingKeys } from "../../src/bridge/live-panel";
import { planHashOf } from "../../src/bridge/plan-hash";
import { runPlanFor } from "../../src/bridge/run-plan";
import { thresholdLeaves, updateThreshold, withThreshold } from "../../src/bridge/thresholds";
import type { RunPlan } from "../../src/bridge/run-plan";
import { initialRunView, reduceRunEvents } from "../../src/bridge/run-view";
import type { PinEcho } from "../../src/bridge/protocol";
import { emptyWorld } from "../../src/bridge/sim-world";
import type { IGORPlan } from "../../src/parts";
import { planVerdict } from "../../src/render/plan-verdict";
import { sheetPack } from "../../src/sheets/model";
import waterLed from "../fixtures/water-level-led.igor.json";
import { connectedRig } from "../helpers/bridge-rig";
import { recording } from "../helpers/stage-rig";
import { fcParams } from "./helpers/fc-config";

type Ok = Extract<RunPlan, { ok: true }>;
interface Case {
  id: string;
  plan: IGORPlan;
  run: Ok;
}

const SOURCES: { id: string; plan: IGORPlan }[] = [
  ...EXAMPLES.map((e) => ({ id: e.id, plan: e.plan as IGORPlan })),
  { id: "water-level-led", plan: waterLed as unknown as IGORPlan },
];
const CASES: Case[] = SOURCES.flatMap((s) => {
  const plan = planVerdict(s.plan, baseContext).plan;
  const run = runPlanFor(plan, baseContext);
  return run.ok ? [{ id: s.id, plan, run }] : [];
});
const packs = new Map<string, ReturnType<typeof sheetPack>>();
const packOf = (c: Case) => {
  if (!packs.has(c.id)) packs.set(c.id, sheetPack(c.id, c.plan, baseContext));
  return packs.get(c.id)!;
};
const caseArb = fc.constantFrom(...CASES);
const sortPins = (p: readonly PinEcho[]) => [...p].sort((a, b) => `${a.ref}.${a.role}`.localeCompare(`${b.ref}.${b.role}`));

describe("the two plans the owner tests on a real board both get a run config", () => {
  it("LED + button and the pasted water-level plan", () => {
    expect(CASES.map((c) => c.id)).toEqual(expect.arrayContaining(["blink-button", "water-level-led"]));
  });
});

describe("Property 12: the echoed pins are the sheets' pins", () => {
  it("after putOnBoard succeeds, config_get echoes the build's pins, and each is a used pin on the sheets", async () => {
    await fc.assert(
      fc.asyncProperty(caseArb, async (c) => {
        const { api, sim } = await connectedRig({ world: emptyWorld() });
        expect(await putOnBoard(api, c.run)).toEqual({ status: "running" });
        expect(sim.currentMode).toBe("run");
        const got = await api.config_get({});
        expect(got.ok && sortPins(got.res.pins_echo)).toEqual(sortPins(c.run.expected.pins));
        const pack = packOf(c);
        expect(pack.ok).toBe(true);
        if (!pack.ok) return;
        const used = new Set(pack.pack.boardPins.filter((b) => b.used && b.gpio !== null).map((b) => b.gpio));
        for (const e of c.run.expected.pins) expect(used.has(e.gpio), `${c.id} ${e.ref}.${e.role} GPIO${e.gpio}`).toBe(true);
      }),
      { ...fcParams(), numRuns: 500 },
    );
  }, 120_000);
});

describe("Property 13: a failed pin sync never leaves the board in run mode", () => {
  const mutation = fc.record({
    on: fc.constantFrom("config_set", "config_get"),
    kind: fc.constantFrom("wrong_gpio", "drop", "extra", "hash"),
    at: fc.nat(),
  });
  it("the board is in test mode with nothing stored, and the outcome names pin sync", async () => {
    await fc.assert(
      fc.asyncProperty(caseArb, mutation, async (c, m) => {
        const { api: raw, sim } = await connectedRig({ world: emptyWorld() });
        const { api } = recording(raw, (cmd, reply) => {
          const r = reply as { ok: boolean; res?: { pins_echo: PinEcho[]; plan_hash?: string; config?: { plan_hash?: string } | null } };
          if (cmd !== m.on || !r.ok || r.res === undefined) return r;
          const pins = r.res.pins_echo;
          const i = m.at % Math.max(1, pins.length);
          if (m.kind === "wrong_gpio") r.res.pins_echo = pins.map((p, k) => (k === i ? { ...p, gpio: p.gpio + 1 } : p));
          else if (m.kind === "drop") r.res.pins_echo = pins.filter((_, k) => k !== i);
          else if (m.kind === "extra") r.res.pins_echo = [...pins, { ref: "ZZ9", role: "signal", gpio: 4 }];
          else if (cmd === "config_set") r.res.plan_hash = "sha256:other";
          else if (r.res.config) r.res.config.plan_hash = "sha256:other";
          return r;
        });
        const out = await putOnBoard(api, c.run);
        expect(out).toMatchObject({ status: "refused", reason: "pin_sync" });
        expect(sim.currentMode).toBe("test");
        expect(sim.storedConfig).toBeNull();
        expect(sim.unsafePins).toEqual([]);
      }),
      { ...fcParams(), numRuns: 500 },
    );
  }, 120_000);
});

describe("Property 14: Stop always releases every pin", () => {
  it("after any run time and any button state, stopBoard leaves test mode and no pin held", async () => {
    await fc.assert(
      fc.asyncProperty(caseArb, fc.array(fc.integer({ min: 0, max: 1500 }), { maxLength: 5 }), fc.boolean(), async (c, steps, press) => {
        const { api, sim, timers } = await connectedRig({ world: emptyWorld() });
        expect(await putOnBoard(api, c.run)).toEqual({ status: "running" });
        for (const ms of steps) {
          timers.advance(ms);
          if (press) for (const d of c.run.config.devices) if (d.driver === "digital-in" && d.pins.signal !== undefined) sim.pressButton(d.pins.signal);
        }
        const out = await stopBoard(api);
        expect(out.ok).toBe(true);
        expect(sim.currentMode).toBe("test");
        expect(sim.unsafePins).toEqual([]);
      }),
      { ...fcParams(), numRuns: 500 },
    );
  }, 120_000);
});

describe("Property 15: the live panel shows only the readings the rules use", () => {
  const usedBySimpleWalk = (c: Case): Set<string> =>
    new Set([...JSON.stringify(c.run.config.rules ?? []).matchAll(/"reading":"([^"]+)"/g)].map((m) => m[1]!));
  it("every reading row names a key a rule uses, whatever the board reports", () => {
    fc.assert(
      fc.property(
        caseArb,
        fc.array(fc.record({ extra: fc.constantFrom("U9.noise_mv", "BZ1.signal", "X1.other"), value: fc.option(fc.integer({ min: -5, max: 4000 }), { nil: null }), pick: fc.nat() }), { maxLength: 8 }),
        (c, reports) => {
          const keys = ruleReadingKeys(c.run.config);
          expect(new Set(keys)).toEqual(usedBySimpleWalk(c));
          let view = initialRunView("board", c.run.parts);
          for (const r of reports) {
            const values: Record<string, number | null> = { [r.extra]: r.value };
            if (keys.length > 0) values[keys[r.pick % keys.length]!] = r.value;
            view = reduceRunEvents(view, { evt: "reading", t_ms: 1, values } as never, true);
          }
          const rows = liveRows({ config: c.run.config, parts: c.run.parts, units: c.run.units }, view);
          const allowed = usedBySimpleWalk(c);
          for (const row of rows.readings) expect(allowed.has(row.key), row.key).toBe(true);
          expect(rows.readings.map((r) => r.key)).toEqual(keys);
        },
      ),
      fcParams(),
    );
  });
});
describe("Property 16: an updated threshold keeps the board and its hash in step", () => {
  const withLeaf = CASES.flatMap((c) => thresholdLeaves(c.plan).map((leaf) => ({ c, leaf })));
  it("there are thresholds to edit, including the pasted water plan's 400 mV", () => {
    expect(withLeaf.some((x) => x.c.id === "water-level-led" && x.leaf.value === 400)).toBe(true);
  });
  it("after updateThreshold the board runs the changed plan: its hash, its rules, the same pins", async () => {
    const leafArb = fc.constantFrom(...withLeaf);
    await fc.assert(
      fc.asyncProperty(leafArb, fc.integer({ min: -2000, max: 6000 }), async ({ c, leaf }, value) => {
        const { api, sim } = await connectedRig({ world: emptyWorld() });
        expect(await putOnBoard(api, c.run)).toEqual({ status: "running" });
        const out = await updateThreshold(api, baseContext, c.plan, leaf, value);
        expect(out.status).toBe("updated");
        if (out.status !== "updated") return;
        const changed = withThreshold(c.plan, leaf, value);
        const hash = planHashOf(changed);
        expect(hash.ok).toBe(true);
        expect(sim.currentMode).toBe("run");
        expect(sim.storedConfig?.plan_hash).toBe(hash.ok ? hash.hash : null);
        expect(JSON.stringify(sim.storedConfig?.rules)).toBe(JSON.stringify(out.run.config.rules));
        expect(thresholdLeaves(out.run.plan).find((l) => l.rule === leaf.rule && l.path.join() === leaf.path.join())?.value).toBe(value);
        const got = await api.config_get({});
        expect(got.ok && sortPins(got.res.pins_echo)).toEqual(sortPins(c.run.expected.pins));
        // The first plan is untouched.
        expect(thresholdLeaves(c.plan).find((l) => l.rule === leaf.rule && l.path.join() === leaf.path.join())?.value).toBe(leaf.value);
      }),
      { ...fcParams(), numRuns: 300 },
    );
  }, 120_000);
});