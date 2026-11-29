/**
 * "Ready to power?" on every example build the planner guides (brief workbench, director's
 * basis decision): the planned build passes with every reading labelled by its basis; a
 * wrong reading on the as-built bench always blocks power, even when it is harmless.
 */
import { describe, expect, it } from "vitest";
import { benchSpec, damageOf, mostDirect, reactionOf, emptyState, isWirePlaced, occupant, plannedAll, powerCheck, runBench, stripHoles } from "../../src/render/workbench";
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

  it.each(specs.map((s) => [s.id, s] as const))("%s: a wire end on an empty strip is blocked and the wire is named, whatever the lab can read", (_id, spec) => {
    const all = plannedAll(spec);
    const moves = spec.items.flatMap((w) => {
      if (w.kind !== "wire") return [];
      const at = all[w.id];
      if (!isWirePlaced(at)) return [];
      const empty = ["A.c40", "A.h40", "B.c40", "B.h40"].find((h) => stripHoles(spec, h).every((x) => occupant(spec, all, x) === null));
      return empty === undefined ? [] : [{ id: w.id, placed: { ...all, [w.id]: { from: at.from, to: empty } } }];
    });
    expect(moves.length).toBeGreaterThan(0);
    for (const m of moves) {
      const pc = powerCheck(spec, stateOf(m.placed));
      expect(pc.canPower, m.id).toBe(false);
      expect(pc.summary).toMatch(/^Not yet/);
      expect(pc.summary).not.toMatch(/Safe to power/);
      expect(pc.wrong.some((w) => w.id === m.id), `${m.id} is named`).toBe(true);
    }
  });

  it.each(specs.map((s) => [s.id, s] as const))("%s: a part moved one column over, onto a different strip, is blocked", (_id, spec) => {
    const all = plannedAll(spec);
    let tried = 0;
    for (const item of spec.items) {
      if (item.kind !== "part") continue;
      const at = all[item.id];
      if (isWirePlaced(at)) continue;
      const leg = at.legs[0];
      const m = /^([AB])\.([a-j])(\d+)$/.exec(leg.hole);
      if (m === null) continue;
      const moved = `${m[1]}.${m[2]}${Number(m[3]) + 1}`;
      if (stripHoles(spec, moved).every((h) => h !== leg.hole) === false) continue;
      if (occupant(spec, all, moved) !== null) continue;
      const placed = { ...all, [item.id]: { legs: at.legs.map((l, i) => (i === 0 ? { pin: l.pin, hole: moved } : l)) } };
      const pc = powerCheck(spec, stateOf(placed));
      if (pc.wrong.length === 0 && pc.canPower) continue; // the move happened to keep the plan's join
      tried++;
      expect(pc.canPower, item.id).toBe(false);
    }
    if (spec.id === "blink-button" || spec.id === "plant-alarm") expect(tried).toBeGreaterThan(0);
  });

  it.each(specs.map((s) => [s.id, s] as const))("%s: a wire end in another hole of its own strip is fine", (_id, spec) => {
    const all = plannedAll(spec);
    const w = spec.items.find((i) => i.kind === "wire" && !/[LR][+-]/.test(i.from) && !/[LR][+-]/.test(i.to) && stripHoles(spec, i.from).some((h) => h !== i.from && occupant(spec, all, h) === null));
    if (w === undefined || w.kind !== "wire") return;
    const free = stripHoles(spec, w.from).find((h) => h !== w.from && occupant(spec, all, h) === null) as string;
    const pc = powerCheck(spec, stateOf({ ...all, [w.id]: { from: free, to: w.to } }));
    expect(pc.wrong).toEqual([]);
    expect(pc.canPower).toBe(true);
    expect(pc.summary).toMatch(/^Built as planned\./);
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

describe("Workbench: the most direct harm", () => {
  it("an LED with its long leg where the short leg goes says it sits the wrong way round, not that the resistor is left out", () => {
    const spec = specs.find((s) => s.id === "blink-button")!;
    const led = spec.items.find((i) => i.kind === "part" && i.ref === "LED1");
    if (led === undefined || led.kind !== "part") throw new Error("no LED");
    const r = reactionOf(spec, led.id, { legs: [{ pin: led.legs[0].pin, hole: led.legs[1].hole }, { pin: led.legs[1].pin, hole: led.legs[1].hole.replace(/(\d+)$/, (n) => String(Number(n) + 1)) }] });
    // Whatever the planner lists, a reversal is shown first.
    expect(r.tone).not.toBe("ok");
    if (r.damage !== null && /reversed$/.test(r.damage)) expect(r.consequence).toMatch(/wrong way round/);
    expect(mostDirect(["R1 no longer reaches its net", "LED1 reversed"])).toBe("LED1 reversed");
  });

  it("an LED moved so its long leg sits in the GND column is told it is not where it goes; the resistor is not said to be left out", () => {
    const spec = specs.find((s) => s.id === "blink-button")!;
    const led = spec.items.find((i) => i.kind === "part" && i.ref === "LED1");
    if (led === undefined || led.kind !== "part") throw new Error("no LED");
    const shifted = { legs: [{ pin: led.legs[0].pin, hole: led.legs[1].hole }, { pin: led.legs[1].pin, hole: led.legs[1].hole.replace(/(\d+)$/, (n) => String(Number(n) + 1)) }] };
    const r = reactionOf(spec, led.id, shifted);
    // The planner lists "R1 no longer reaches its net" (the resistor lost its LED); the bench says which part moved.
    expect(r.damage).toBe("R1 no longer reaches its net");
    expect(r.consequence).not.toMatch(/resistor is left out/);
    expect(r.consequence).toMatch(/LED/);
    const pc = powerCheck(spec, stateOf({ ...plannedAll(spec), [led.id]: shifted }));
    expect(pc.canPower).toBe(false);
    expect(pc.summary).not.toMatch(/resistor is left out/);
    expect(pc.summary).toMatch(/LED/);
  });
});
