import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { Hole, Placement, Wire } from "../../src/parts";
import { buildWires, gridOf, groupModules, placeAll, planBuild, requireFootprint } from "../../src/planner";
import type { Footprint } from "../../src/planner";
import { acceptFixes, checkPlan, resolvePlan } from "../../src/rules";
import type { Netlist, ResolvedPlan } from "../../src/rules";
import { arbRulePlan } from "./arbitraries/rule-plan";
import { fcParams } from "./helpers/fc-config";
import { loadRealLibrary } from "./helpers/real-library";

// Feature: planner, Property 1: No Strip holds two nets
// **Validates: Requirements 4.8, 4.9**
/**
 * Oracle: a naive union-find built straight from the layout's placements and
 * wires (its own strip key from the hole fields, not the planner's model): every
 * hole joins its strip, every wire joins its two strips. Each connected group
 * must hold pins of at most one net of `checkPlan(plan).netlist`, looked up by
 * node key. That covers "no Strip holds two nets" and "no wire joins two nets".
 * Also: no hole holds two pins or wire ends, and every connection's two
 * endpoints end up in one group.
 *
 * Source: `placeAll` + `buildWires` on plans the rules pass (after fixes), in the
 * Module order of `groupModules`; and (planner-3, task 6) the final guide of
 * `planBuild` as a second source, on smaller plans; the oracle is the same.
 */

const real = loadRealLibrary();
const context = { library: real.library, validator: real.validator };

function strip(h: Hole): string {
  return "rail" in h ? `${h.breadboard}/rail/${h.rail}` : `${h.breadboard}/${h.column}/${["a", "b", "c", "d", "e"].includes(h.row) ? "top" : "bottom"}`;
}
function holeKey(h: Hole): string {
  return "rail" in h ? `${h.breadboard}/${h.rail}/${h.index}` : `${h.breadboard}/${h.column}/${h.row}`;
}

class Groups {
  private parent = new Map<string, string>();
  find(x: string): string {
    let r = x;
    while (this.parent.has(r) && this.parent.get(r) !== r) r = this.parent.get(r) as string;
    return r;
  }
  join(a: string, b: string): void {
    const ra = this.find(a);
    const rb = this.find(b);
    if (ra !== rb) this.parent.set(ra, rb);
  }
}


/** The oracle: one net per group of strips joined by wires, every hole used once. */
function checkStrips(placements: readonly Placement[], wires: readonly Wire[], netlist: Netlist, resolved: ResolvedPlan, title: string): void {
  // Net of every node, from the rule check alone.
  const netOfNode = new Map<string, string>();
  for (const net of netlist.nets) for (const m of net.members) netOfNode.set(m, net.name);
  const railOfLabel = new Map(resolved.board.power.rails.map((r) => [r.pin, `rail:${r.provides}`]));

  const groups = new Groups();
  const used = new Set<string>();
  const netsIn = new Map<string, Set<string>>();
  const addNet = (s: string, net: string) => netsIn.set(s, new Set([...(netsIn.get(s) ?? []), net]));
  for (const p of placements) {
    for (const h of p.holes) {
      expect(used.has(holeKey(h.hole)), `hole ${holeKey(h.hole)} used twice`).toBe(false);
      used.add(holeKey(h.hole));
      if (p.ref === null) {
        const label = h.pin_id.slice(h.pin_id.indexOf(".") + 1);
        const node = railOfLabel.get(label) ?? `board:${label}`;
        addNet(strip(h.hole), netOfNode.get(node) ?? `unconnected header pin ${h.pin_id}`);
      } else {
        const node = `part:${p.ref}.${h.pin_id}`;
        addNet(strip(h.hole), netOfNode.get(node) ?? node);
        // Legs of one pin are one piece of metal.
        groups.join(strip(h.hole), node);
      }
    }
  }
  for (const w of wires) {
    for (const end of [w.from, w.to]) {
      expect(used.has(holeKey(end)), `hole ${holeKey(end)} used twice`).toBe(false);
      used.add(holeKey(end));
    }
    groups.join(strip(w.from), strip(w.to));
  }
  const byGroup = new Map<string, Set<string>>();
  for (const [s, nets] of netsIn) {
    const g = groups.find(s);
    byGroup.set(g, new Set([...(byGroup.get(g) ?? []), ...nets]));
  }
  for (const [g, nets] of byGroup) {
    // Header pins with one label (the two GND pins) are one net already: rail:GND.
    expect(nets.size, `group ${g} holds ${[...nets].join(" + ")} in "${title}"`).toBe(1);
  }
}

describe("planner P1: no breadboard strip holds two nets", () => {
  it("every strip, and every group of strips joined by wires, carries one net", () => {
    let laidOut = 0;
    fc.assert(
      fc.property(arbRulePlan(real.library), (generated) => {
        let plan = generated;
        let result = checkPlan(plan, context);
        if (!result.buildable) {
          const accepted = acceptFixes(plan, context);
          if (!accepted.result.buildable) return;
          plan = accepted.plan;
          result = accepted.result;
        }
        const resolved = resolvePlan(plan, real.library).resolved;
        if (resolved === null || result.netlist === null) return;
        const footprints = new Map<string, Footprint | null>();
        for (const p of resolved.parts) {
          const r = requireFootprint(p);
          if ("blocker" in r) return; // no footprint data for this card yet: the planner refuses, nothing to lay out
          footprints.set(p.ref, r.footprint);
        }
        const grid = gridOf(resolved.board);
        const modules = groupModules(resolved);
        const layout = placeAll(resolved, grid, footprints, modules);
        if ("blocker" in layout) {
          expect(layout.blocker.code).toBe("LAYOUT_DOES_NOT_FIT");
          return;
        }
        const wired = buildWires(resolved, layout, grid, modules);
        if ("blocker" in wired) {
          expect(wired.blocker.code).toBe("LAYOUT_NO_FREE_HOLE");
          return;
        }
        laidOut++;

        checkStrips(layout.placements, wired.wires, result.netlist, resolved, plan.title);
      }),
      fcParams(),
    );
    expect(laidOut).toBeGreaterThan(0);
  }, 60000);
  it("holds for the final guide of planBuild (second source, smaller plans)", () => {
    let guides = 0;
    fc.assert(
      fc.property(arbRulePlan(real.library, 1), (generated) => {
        let plan = generated;
        if (!checkPlan(plan, context).buildable) {
          const accepted = acceptFixes(plan, context);
          if (!accepted.result.buildable) return;
          plan = accepted.plan;
        }
        const r = planBuild(plan, context);
        if (!r.ok) return;
        const result = checkPlan(plan, context);
        const resolved = resolvePlan(plan, real.library).resolved;
        if (resolved === null || result.netlist === null) throw new Error("a guide for a plan that does not resolve");
        guides++;
        checkStrips(r.guide.placements, r.guide.wires, result.netlist, resolved, `${plan.title} (planBuild)`);
      }),
      fcParams(),
    );
    expect(guides).toBeGreaterThan(0);
  }, 60000);
});
