/**
 * "Ready to power?" on every example build the planner guides (brief workbench, director's
 * basis decision): the planned build passes with every reading labelled by its basis; a
 * wrong reading on the as-built bench always blocks power, even when it is harmless.
 */
import { describe, expect, it } from "vitest";
import { benchSpec, emptyState, isWirePlaced, occupant, plannedAll, powerCheck, stripHoles } from "../../src/render/workbench";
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

  it.each(specs.map((s) => [s.id, s] as const))("%s: a wire end left in an empty strip blocks power with a wrong reading", (_id, spec) => {
    const all = plannedAll(spec);
    // The first wire whose end can go to an empty strip of the other breadboard half: a missing join, never a short.
    for (const w of spec.items) {
      if (w.kind !== "wire") continue;
      const at = all[w.id];
      if (!isWirePlaced(at)) continue;
      const empty = ["A.c40", "A.h40", "B.c40", "B.h40"].find((h) => stripHoles(spec, h).every((x) => occupant(spec, all, x) === null));
      if (empty === undefined) continue;
      const pc = powerCheck(spec, stateOf({ ...all, [w.id]: { from: at.from, to: empty } }));
      if (!pc.rows.some((r) => r.pass === false)) continue;
      expect(pc.canPower).toBe(false);
      expect(pc.summary).toMatch(/^Not yet/);
      return;
    }
    throw new Error("no wire move produced a wrong reading");
  });
});
