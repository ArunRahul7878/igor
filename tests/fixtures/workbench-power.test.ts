/**
 * "Ready to power?" on every example build the planner guides (brief workbench, director's
 * basis decision): the planned build passes with every reading labelled by its basis; a
 * wrong reading on the as-built bench always blocks power, even when it is harmless.
 */
import { describe, expect, it } from "vitest";
import { benchSpec, damageOf, emptyState, isWirePlaced, occupant, plannedAll, powerCheck, runBench, stripHoles } from "../../src/render/workbench";
import type { BenchState, Placed } from "../../src/render/workbench";
import { exampleRigs } from "../helpers/lab-rig";
import { realContext } from "../property/helpers/example-plans";

const context = realContext();
const specs = exampleRigs().map((r) => {
  const s = benchSpec(r.stem, r.plan, r.ctx.guide, context);
  if (!s.ok) throw new Error(s.reason);
  return s.spec;
});
const stateOf = (placed: Record<string, Placed>): BenchState => ({ ...emptyState(), placed });

describe("Workbench: ready to power", () => {
  it.each(specs.map((s) => [s.id, s] as const))("%s: the planned build may be powered and every reading says where it comes from", (_id, spec) => {
    const pc = powerCheck(spec, stateOf(plannedAll(spec)));
    expect(pc.canPower).toBe(true);
    expect(pc.rows.some((r) => r.pass === false)).toBe(false);
    for (const r of pc.rows) {
      expect(["solved", "assumed-healthy", "unknown"]).toContain(r.basis);
      if (r.basis === "solved") expect(r.missing).toBe("");
      else expect(r.missing).not.toBe("");
      if (r.basis === "unknown") expect(r.pass).toBeNull();
    }
  });

  it.each(specs.map((s) => [s.id, s] as const))("%s: a wire end left in an empty strip blocks power when the lab decides the reading, and is never passed when it cannot", (_id, spec) => {
    const all = plannedAll(spec);
    // Wires whose end can go to an empty strip of the other breadboard half: a missing join, never a short.
    const moves = spec.items.flatMap((w) => {
      if (w.kind !== "wire") return [];
      const at = all[w.id];
      if (!isWirePlaced(at)) return [];
      const empty = ["A.c40", "A.h40", "B.c40", "B.h40"].find((h) => stripHoles(spec, h).every((x) => occupant(spec, all, x) === null));
      return empty === undefined ? [] : [{ id: w.id, placed: { ...all, [w.id]: { from: at.from, to: empty } } }];
    });
    expect(moves.length).toBeGreaterThan(0);
    const results = moves.map((m) => ({ m, pc: powerCheck(spec, stateOf(m.placed)) }));
    for (const { pc } of results) {
      // Whatever the lab cannot decide is listed apart and is never counted as passed.
      for (const r of pc.cannotSimulate) expect(r.pass).toBeNull();
      expect(pc.passing.every((r) => r.pass === true)).toBe(true);
      if (pc.rows.some((r) => r.pass === false)) {
        expect(pc.canPower).toBe(false);
        expect(pc.summary).toMatch(/^Not yet/);
      }
    }
    const blocked = results.filter((x) => x.pc.rows.some((r) => r.pass === false));
    // Some builds' wires only reach parts the lab has no model of, so a wire moved there reads unknown; at least the planner's own reaction names it.
    if (blocked.length === 0) {
      const named = results.some((x) => x.pc.wrong.some((w) => w.id === x.m.id));
      expect(named).toBe(true);
    }
  });
});

describe("Workbench: plant alarm on the lab's reading API", () => {
  const spec = specs.find((s) => s.id === "plant-alarm")!;

  it("built correctly it may be powered and the lab's run comes alive; the undecidable checks are listed, never passed", () => {
    const placed = plannedAll(spec);
    const pc = powerCheck(spec, stateOf(placed));
    expect(pc.canPower).toBe(true);
    expect(pc.cannotSimulate.length).toBeGreaterThan(0);
    expect(pc.cannotSimulate.every((r) => r.pass === null && r.basis === "unknown")).toBe(true);
    expect(pc.passing.every((r) => r.basis === "solved" || r.basis === "assumed-healthy")).toBe(true);
    const run = runBench(spec, placed, new Set());
    expect(run.alive).toBe(true);
    expect(run.unknownGates.length).toBeGreaterThan(0);
  });

  it("built with a damaging mistake it refuses", () => {
    const all = plannedAll(spec);
    for (const item of spec.items) {
      if (item.kind !== "part") continue;
      const at = all[item.id];
      if (isWirePlaced(at) || at.legs.length !== 2) continue;
      const turned = { ...all, [item.id]: { legs: [{ pin: at.legs[0].pin, hole: at.legs[1].hole }, { pin: at.legs[1].pin, hole: at.legs[0].hole }] } };
      if (damageOf(spec, turned) === null) continue;
      const pc = powerCheck(spec, stateOf(turned));
      expect(pc.canPower).toBe(false);
      expect(pc.summary).toMatch(/^Not yet/);
      return;
    }
    throw new Error("no two-legged part turned round was damaging");
  });
});
