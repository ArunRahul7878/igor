import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { MainHole } from "../../src/parts";
import { applyFault, circuitOf, damages, elementsOf, mainHole, planGuideParts } from "../../src/planner";
import { metered } from "../../src/planner/gates/as-built";
import type { FaultChange } from "../../src/planner";
import { acceptFixes, checkPlan, resolvePlan } from "../../src/rules";
import { arbRulePlan } from "./arbitraries/rule-plan";
import { fcParams } from "./helpers/fc-config";
import { loadRealLibrary } from "./helpers/real-library";

// Feature: planner (review 2026-11-29, B1), Property H: an open loop harms nothing
// **Validates: the corrected Damaging_Fault (docs/kiro-log.md, "harm from the circuit")**
/**
 * Oracle: its own union-find over the faulted circuit's edges decides whether a part has a pin
 * alone on its net (an open loop). For every placed part of a generated guide, the part moved one
 * or two columns along its row (as a person might tap the next hole) or turned end for end, and
 * every planner fault that turns a part: when the moved part ends with a pin alone, `damages` is
 * empty. An open circuit carries no current, so nothing can be harmed.
 */

const real = loadRealLibrary();
const context = { library: real.library, validator: real.validator };

function openParts(edges: readonly { a: string; b: string }[]): Set<string> {
  const up = new Map<string, string>();
  const find = (x: string): string => (up.has(x) && up.get(x) !== x ? find(up.get(x) as string) : x);
  for (const e of edges) {
    const [x, y] = [find(e.a), find(e.b)];
    if (x !== y) up.set(x, y);
  }
  const nodes = [...new Set(edges.flatMap((e) => [e.a, e.b]))].filter((n) => !n.startsWith("strip:"));
  const out = new Set<string>();
  for (const n of nodes) {
    if (!n.startsWith("part:")) continue;
    if (nodes.every((o) => o === n || find(o) !== find(n))) out.add(n.slice(5).split(".")[0]);
  }
  return out;
}

describe("planner H: no harm in an open loop", () => {
  it("a part moved or turned so that a pin is alone on its net is never damaging", () => {
    let open = 0;
    fc.assert(
      fc.property(arbRulePlan(real.library), fc.constantFrom(1, -1, 2, -2, 0), (generated, by) => {
        let plan = generated;
        let check = checkPlan(plan, context);
        if (!check.buildable) {
          const accepted = acceptFixes(plan, context);
          if (!accepted.result.buildable) return;
          plan = accepted.plan;
          check = accepted.result;
        }
        const resolved = resolvePlan(plan, real.library).resolved;
        if (resolved === null) return;
        const r = planGuideParts(resolved, check);
        if ("blocker" in r) return;
        const v = r.value;
        const elements = elementsOf(resolved);
        const end = v.timeline.end(v.timeline.stages.length - 1);
        const asBuilt = v.timeline.at(end);
        for (const p of v.placements) {
          if (p.ref === null || p.kind !== "footprint" || p.holes.some((h) => "rail" in h.hole)) continue;
          const legs = p.holes.map((h) => ({ pin: h.pin_id, hole: h.hole as MainHole }));
          const moved =
            by === 0
              ? legs.map((l, i) => ({ pin: l.pin, hole: legs[legs.length - 1 - i].hole }))
              : legs.map((l) => ({ pin: l.pin, hole: mainHole(l.hole.breadboard, l.hole.column + by, l.hole.row) }));
          if (moved.some((l) => l.hole.column < 1 || l.hole.column > v.grid.columns)) continue;
          const change: FaultChange = { type: "rotate", ref: p.ref, legs: moved };
          const circuit = circuitOf(applyFault(v.timeline.build(end), change), elements);
          if (!openParts(circuit.edges).has(p.ref)) continue;
          open++;
          expect(damages(asBuilt, metered(circuit), { resolved, elements }), `${plan.title}: ${p.ref} moved ${by}`).toEqual([]);
        }
      }),
      fcParams(),
    );
    expect(open).toBeGreaterThan(0);
  }, 60000);
});
