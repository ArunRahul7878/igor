import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { GuideGate, Hole } from "../../src/parts";
import { planBuildDetailed } from "../../src/planner";
import type { GuideParts } from "../../src/planner";
import { Nets, acceptFixes, buildCircuit, checkPlan, readProbes, readingMatches, resolvePlan } from "../../src/rules";
import type { Circuit, ResolvedPlan } from "../../src/rules";
import { arbRulePlan } from "./arbitraries/rule-plan";
import { fcParams } from "./helpers/fc-config";
import { loadRealLibrary } from "./helpers/real-library";

// Feature: planner, Property 9: A decided gate's reading never depends on what comes after it
// **Validates: Requirements 9.2, 9.6, 9.7**
/**
 * Oracle: the rules' naive meter (`readProbes`, `readingMatches`), which is
 * independent of src/planner. For every unpowered gate of kind continuity,
 * isolation, resistance or diode, the circuit is rebuilt from the guide alone:
 * the header holes, then every place-part and place-wire step in step order up
 * to the gate's step (resistors and polarised parts from the rules'
 * `buildCircuit`; a held part's two pins joined when the gate is the card's own
 * check with a user action that expects continuity). The reading must be decided
 * and inside the gate's interval. It is read a second time on the whole guide's
 * circuit with every wire and part of a later step taken out again, and must be
 * the same. Part-alone gates are read on the part alone, not on the build
 * (reconciliation 003c, section 5), so they are not in scope.
 *
 * Source: the planner pipeline through task group 5 (`planGuideParts`), and
 * (planner-3) the final guide of `planBuild` on the same plan, from one
 * `planBuildDetailed` run.
 */

const real = loadRealLibrary();
const context = { library: real.library, validator: real.validator };
const ROWS = ["a", "b", "c", "d", "e", "f", "g", "h", "i", "j"];
const strip = (h: Hole) => ("rail" in h ? `${h.breadboard}/rail/${h.rail}` : `${h.breadboard}/${h.column}/${ROWS.indexOf(h.row) < 5 ? "top" : "bottom"}`);

interface Item {
  kind: "part" | "wire";
  id: string;
  edges: [string, string][];
}

function itemsInOrder(v: GuideParts): { items: Item[]; gateAt: Map<string, number> } {
  const items: Item[] = [];
  const gateAt = new Map<string, number>();
  for (const s of v.stages) {
    for (const x of s.steps) {
      if (x.kind === "place-part") {
        const p = v.placements.find((q) => q.ref === x.ref)!;
        items.push({ kind: "part", id: x.ref, edges: p.holes.map((h) => [`part:${x.ref}.${h.pin_id}`, strip(h.hole)]) });
      } else if (x.kind === "place-wire") {
        const w = v.wires.find((q) => q.id === x.wire_id)!;
        items.push({ kind: "wire", id: w.id, edges: [[strip(w.from), strip(w.to)]] });
      } else if (x.kind === "gate") gateAt.set(x.gate_id, items.length);
    }
  }
  return { items, gateAt };
}

function circuitOf(resolved: ResolvedPlan, v: GuideParts, items: readonly Item[], held: [string, string][]): Circuit {
  const board = v.placements.find((p) => p.ref === null)!;
  const edges: Circuit["edges"] = [];
  for (const h of board.holes) {
    const label = h.pin_id.slice(h.pin_id.indexOf(".") + 1);
    const rail = resolved.board.power.rails.find((r) => r.pin.toLowerCase() === label.toLowerCase());
    edges.push({ a: rail === undefined ? `board:${label}` : `rail:${rail.provides}`, b: strip(h.hole), index: -1 });
  }
  for (const it of items) for (const [a, b] of it.edges) edges.push({ a, b, index: -1 });
  for (const [a, b] of held) edges.push({ a, b, index: -1 });
  const placed = new Set(items.filter((i) => i.kind === "part").map((i) => i.id));
  const all = buildCircuit(resolved);
  return { edges, resistors: all.resistors.filter((r) => placed.has(r.ref)), diodes: all.diodes.filter((d) => placed.has(d.ref)) };
}

function heldOf(g: GuideGate, resolved: ResolvedPlan): [string, string][] {
  if (g.ref === null || g.user_action === null || g.expect === null || !("state" in g.expect) || g.expect.state !== "continuity") return [];
  const card = resolved.parts.find((p) => p.ref === g.ref)?.card;
  const m = card?.checks.meter.find((x) => x.red === g.red_probe && x.black === g.black_probe && x.user_action === g.user_action);
  if (m === undefined || !m.red.startsWith("pin:") || !m.black.startsWith("pin:")) return [];
  return [[`part:${g.ref}.${m.red.slice(4)}`, `part:${g.ref}.${m.black.slice(4)}`]];
}

function checkDetermined(v: GuideParts, resolved: ResolvedPlan, label: string): number {
  const { items, gateAt } = itemsInOrder(v);
  let n = 0;
  for (const g of v.gates) {
    if (g.phase !== "unpowered" || g.expect === null) continue;
    if (!["continuity", "isolation", "resistance", "diode"].includes(g.kind)) continue;
    const at = gateAt.get(g.id);
    expect(at, `${label}: ${g.id} has a step`).toBeDefined();
    const mode = g.kind === "isolation" ? "continuity" : (g.kind as "continuity" | "resistance" | "diode");
    const point = (node: string | null, hole: GuideGate["red"]) => node ?? (hole !== null && !("body" in hole) ? strip(hole) : null);
    const red = point(g.red_node, g.red);
    const black = point(g.black_node, g.black);
    const held = heldOf(g, resolved);
    const upTo = circuitOf(resolved, v, items.slice(0, at), held);
    const reading = readProbes(mode, red, black, upTo, new Nets(upTo));
    expect(readingMatches(reading, g.expect), `${label}: ${g.id} reads ${JSON.stringify(reading)} at its step`).toBe(true);
    const later = new Set(items.slice(at).map((i) => `${i.kind}:${i.id}`));
    const whole = circuitOf(resolved, v, items, held);
    const stripped = circuitOf(resolved, v, items.filter((i) => !later.has(`${i.kind}:${i.id}`)), held);
    expect(whole.edges.length).toBeGreaterThanOrEqual(stripped.edges.length);
    expect(readProbes(mode, red, black, stripped, new Nets(stripped)), `${label}: ${g.id}`).toEqual(reading);
    n++;
  }
  return n;
}

describe("planner P9: a gate's reading is decided at its step and does not depend on later steps", () => {
  it("holds for every unpowered meter gate of every guide", () => {
    let read = 0;
    fc.assert(
      fc.property(arbRulePlan(real.library), (generated) => {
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
        const d = planBuildDetailed(plan, context);
        if (!d.result.ok || d.parts === null) return;
        read += checkDetermined(d.parts, resolved, plan.title);
        const g = d.result.guide;
        checkDetermined({ ...d.parts, stages: g.stages, gates: g.gates, placements: g.placements, wires: g.wires }, resolved, `${plan.title} (planBuild)`);
      }),
      fcParams(),
    );
    expect(read).toBeGreaterThan(0);
  }, 60000);
});
