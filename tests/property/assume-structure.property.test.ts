import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { circuitAt, plannerFaults, probeNode, readGate, stepOfGate } from "../../src/lab";
import type { Circuit, Element, GateRead, LabContext, PlannerFault } from "../../src/lab";
import { exampleRigs } from "../helpers/lab-rig";
import { fcParams } from "./helpers/fc-config";

// Feature: virtual-lab, Property 12: assumed-healthy by structure never rests on a build that differs from the plan
// **Validates: Requirements 13.1, 13.6, 14.1**
/**
 * With `assume: "healthy"`, a gate that takes the planner's expected reading because the lab has no model of what
 * is inside a part or the board (`structure:matches-plan`) must be one whose reachable nets the injected fault does not
 * touch. Oracle written here from element ids and ends, sharing no code with `src/lab/structure.ts`: the nets
 * a probe pair reaches in the fault-free circuit (through every element except an undescribed path), then "the fault
 * touches them" when an element with an end in that set is missing from, new in, or joined differently in the faulted circuit.
 */

const ends = (e: Element): string[] => (e.kind === "diode" ? [e.anode, e.cathode] : e.kind === "vsource" || e.kind === "capacitor" ? [e.plus, e.minus] : [e.a, e.b]);

/** Union-find over the wires: the nets, as node to the sorted list of its net's members. */
function netMap(c: Circuit): Map<string, string[]> {
  const up = new Map<string, string>();
  const find = (x: string): string => {
    let r = x;
    while (up.has(r) && up.get(r) !== r) r = up.get(r)!;
    return r;
  };
  for (const e of c.elements) if (e.kind === "wire") up.set(find(e.a), find(e.b));
  const groups = new Map<string, string[]>();
  // A plan joins pins, so a net is told apart by the part and board pins on it; bare breadboard holes make no difference.
  for (const n of c.nodes) if (n.startsWith("part:") || n.startsWith("board:")) (groups.get(find(n)) ?? groups.set(find(n), []).get(find(n))!).push(n);
  const out = new Map<string, string[]>();
  for (const members of groups.values()) for (const n of members) out.set(n, [...members].sort());
  return out;
}

/** The nets (as member lists) and the non-wire elements (written against their nets) the probes reach. */
function reachOf(c: Circuit, seeds: string[]): string {
  const nets = netMap(c);
  const netOf = (n: string) => (nets.get(n) ?? ["(holes)"]).join(",");
  const reached = new Set(seeds.map(netOf));
  const taken = new Set<Element>();
  let grew = true;
  while (grew) {
    grew = false;
    for (const e of c.elements) {
      if (e.kind === "wire" || taken.has(e)) continue;
      const [a, b] = ends(e).map(netOf);
      if (!reached.has(a) && !reached.has(b)) continue;
      taken.add(e);
      grew = true;
      if (e.kind === "unknown-path") continue;
      reached.add(a);
      reached.add(b);
    }
  }
  const near = (n: string) => (reached.has(netOf(n)) ? netOf(n) : "far");
  const parts = [...taken].map((e) => `${e.kind}|${"ref" in e ? e.ref : e.id}|${ends(e).map(near).sort().join(">")}|${e.kind === "resistor" ? String(e.ohms) : e.kind === "switch" ? String(e.closed) : ""}`);
  return [...[...reached].sort(), ...parts.sort()].join("\n");
}

/** True when the fault changes what the probes reach in the fault-free circuit. */
function touches(planned: Circuit, faulted: Circuit, seeds: string[]): boolean {
  return reachOf(planned, seeds) !== reachOf(faulted, seeds);
}

function check(ctx: LabContext, fault: PlannerFault, gateId: string): string | null {
  const gate = ctx.guide.gates.find((g) => g.id === gateId)!;
  if (gate.phase === "part-alone") return null;
  const step = stepOfGate(ctx.guide, gateId);
  const planned = circuitAt(ctx.guide, ctx.plan, ctx.library, ctx.profile, step, null, {});
  const faulted = circuitAt(ctx.guide, ctx.plan, ctx.library, ctx.profile, step, fault, {});
  if (!planned.ok || !faulted.ok) return null;
  const red = probeNode(planned.circuit, ctx.profile, gate, "red");
  const black = probeNode(planned.circuit, ctx.profile, gate, "black");
  if (red === null || black === null) return null;
  const r: GateRead = readGate({ ...ctx, assume: "healthy" }, gate, fault);
  const byStructure = r.basis === "assumed-healthy" && r.assumed.some((a) => a.kind === "structure");
  if (byStructure && touches(planned.circuit, faulted.circuit, [red, black])) return `${gateId} took the expected reading although ${fault.id} touches its nets`;
  return null;
}

describe("P12: assumed-healthy by structure", () => {
  const rigs = exampleRigs();

  it("a fault never yields an assumed pass on a gate whose reachable nets it touches (every damaging fault, the gates that list it)", () => {
    const bad: string[] = [];
    let assumedCases = 0;
    let touchedGates = 0;
    for (const rig of rigs) {
      for (const f of plannerFaults(rig.ctx.guide, rig.ctx.plan, rig.ctx.library)!) {
        if (f.damaging === null) continue;
        for (const g of rig.ctx.guide.gates) {
          if (!g.fault_signature.some((e) => e.id === f.id)) continue;
          touchedGates++;
          const why = check(rig.ctx, f, g.id);
          if (why !== null) bad.push(`${rig.stem}: ${why}`);
          else assumedCases++;
        }
      }
    }
    expect(bad).toEqual([]);
    expect(touchedGates).toBeGreaterThan(100);
    expect(assumedCases).toBeGreaterThan(100);
  }, 280000);

  it("holds for a random fault and a random gate of a random example (500 runs)", () => {
    const faults = rigs.map((r) => plannerFaults(r.ctx.guide, r.ctx.plan, r.ctx.library)!);
    fc.assert(
      fc.property(fc.nat(rigs.length - 1), fc.nat(), fc.nat(), (ri, fi, gi) => {
        const rig = rigs[ri]!;
        const f = faults[ri]![fi % faults[ri]!.length]!;
        const g = rig.ctx.guide.gates[gi % rig.ctx.guide.gates.length]!;
        expect(check(rig.ctx, f, g.id)).toBeNull();
      }),
      fcParams(),
    );
  }, 280000);

  it("a fault-free correct build has every meter gate decided (solved or assumed) with the option on", () => {
    for (const rig of rigs) {
      const on = { ...rig.ctx, assume: "healthy" as const };
      for (const g of rig.ctx.guide.gates) {
        const r = readGate(on, g, null);
        if (r.mode === null) continue;
        expect(r.reading?.kind, `${rig.stem}: ${g.id}`).not.toBe("unknown");
        expect(r.pass, `${rig.stem}: ${g.id}`).toBe(true);
        if (r.basis === "assumed-healthy") expect(r.assumed.length).toBeGreaterThan(0);
      }
    }
  });
});
