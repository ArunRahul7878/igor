import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { circuitAt, flatSteps, plannerFaults, readGate } from "../../src/lab";
import type { Circuit, Fault, LabContext } from "../../src/lab";
import { acceptFixes, checkPlan } from "../../src/rules";
import { exampleRigs, rigOf } from "../helpers/lab-rig";
import { arbRulePlan } from "./arbitraries/rule-plan";
import { realContext } from "./helpers/example-plans";
import { fcParams } from "./helpers/fc-config";

// Feature: virtual-lab, Property 3: P6 fault coverage, lab half
// **Validates: Requirements 7.1, 7.3, 14.1, 14.2, 14.3, 14.4, 14.5**
/**
 * For every Damaging_Fault of the planner's enumeration (`faultsOfGuide`, the planner's
 * own classification), at least one unpowered meter gate between the moment the fault
 * exists (its last wire or its part is placed) and the first power-on after it
 *   - lists the fault id in its `fault_signature` (the planner's half), and
 *   - fails to pass on the faulted circuit in the lab: it reads outside its expectation,
 *     or `unknown` (an honest "cannot tell", which never passes).
 * `decidedWrong` counts the faults that are caught by a decided wrong reading; the rest are
 * caught only as `unknown` and are listed by the example test below.
 *
 * Oracle for "harmless" faults, written here and sharing nothing with src/lab or src/planner:
 * a union-find over the wire elements of the clean and the faulted circuit at a gate's step. When
 * the two partitions of the nodes are the same, the fault changes no net there, and no meter gate may read
 * differently on the faulted circuit than on the clean one.
 */

const context = realContext();

/**
 * Example builds, default basis: damaging faults, caught by a decided wrong reading, caught only as unknown.
 * Was 389 / 313 / 76 before harm followed from the circuit (review 2026-11-29, B1): open loops and
 * reversed LEDs are "will not work", not damaging.
 */
const PINNED_DEFAULT = { damaging: 98, decided: 81, onlyUnknown: 17 };
/** The same with `assume: "healthy"`. */
const PINNED_ASSUMED = { damaging: 98, decided: 81, onlyUnknown: 17 };

function partition(c: Circuit): string {
  const parent = new Map<string, string>();
  const find = (x: string): string => {
    let r = x;
    while (parent.has(r) && parent.get(r) !== r) r = parent.get(r)!;
    parent.set(x, r);
    return r;
  };
  for (const n of c.nodes) parent.set(n, n);
  for (const e of c.elements) {
    if (e.kind !== "wire") continue;
    const a = find(e.a);
    const b = find(e.b);
    if (a !== b) parent.set(a < b ? b : a, a < b ? a : b);
  }
  const groups = new Map<string, string[]>();
  for (const n of [...c.nodes].sort()) (groups.get(find(n)) ?? groups.set(find(n), []).get(find(n))!).push(n);
  return [...groups.values()].map((g) => g.join(",")).sort().join("|");
}

interface Window {
  from: number;
  to: number;
}

/** Steps from where the fault exists up to the first power-on after it. */
function windowOf(ctx: LabContext, f: Fault): Window {
  const steps = flatSteps(ctx.guide);
  const placedAt = (pred: (s: (typeof steps)[number]) => boolean) => steps.find(pred)?.index ?? -1;
  const needs = f.needs.map((id) => placedAt((s) => s.step.kind === "place-wire" && s.step.wire_id === id));
  const refs = f.change.type === "rotate" ? [placedAt((s) => s.step.kind === "place-part" && s.step.ref === (f.change as { ref: string }).ref)] : [];
  const from = Math.max(0, ...needs, ...refs);
  const plug = steps.find((s) => s.index > from && s.step.kind === "plug-in")?.index ?? steps.length;
  return { from, to: plug };
}

interface Outcome {
  caught: boolean;
  decided: boolean;
  gate: string | null;
}

function catchFault(ctx: LabContext, f: Fault): Outcome {
  const { from, to } = windowOf(ctx, f);
  const steps = flatSteps(ctx.guide);
  let unknownOnly: string | null = null;
  for (const s of steps) {
    if (s.index < from || s.index >= to || s.step.kind !== "gate") continue;
    const id = s.step.gate_id;
    const gate = ctx.guide.gates.find((g) => g.id === id)!;
    if (gate.phase !== "unpowered" || !gate.fault_signature.some((e) => e.id === f.id)) continue;
    const r = readGate(ctx, gate, f);
    if (r.pass === false) {
      if (r.reading !== null && r.reading.kind !== "unknown") return { caught: true, decided: true, gate: id };
      unknownOnly ??= id;
    }
  }
  return unknownOnly === null ? { caught: false, decided: false, gate: null } : { caught: true, decided: false, gate: unknownOnly };
}

function checkHarmless(ctx: LabContext, f: Fault): string | null {
  const steps = flatSteps(ctx.guide);
  const { from, to } = windowOf(ctx, f);
  for (const s of steps) {
    if (s.index < from || s.index >= to || s.step.kind !== "gate") continue;
    const id = s.step.gate_id;
    const gate = ctx.guide.gates.find((g) => g.id === id)!;
    if (gate.phase !== "unpowered") continue;
    // The partition is compared as of the gate's own step: later wires may join nets that the fault separates now.
    const clean = circuitAt(ctx.guide, ctx.plan, ctx.library, ctx.profile, s.index, null);
    const faulted = circuitAt(ctx.guide, ctx.plan, ctx.library, ctx.profile, s.index, f);
    if (!clean.ok || !faulted.ok || partition(clean.circuit) !== partition(faulted.circuit)) continue;
    const a = readGate(ctx, gate, null);
    const b = readGate(ctx, gate, f);
    if (a.pass === true && b.pass !== true) return `${f.id} changes no net at step ${s.index} but fails clean gate ${id}`;
  }
  return null;
}

describe("P6 (lab half): every damaging fault makes an unpowered gate fail before power", () => {
  const examples = (assume: boolean) => {
    let damaging = 0;
    let decided = 0;
    const uncaught: string[] = [];
    const onlyUnknown: string[] = [];
    const harmless: string[] = [];
    for (const rig of exampleRigs()) {
      const ctx: LabContext = assume ? { ...rig.ctx, assume: "healthy" } : rig.ctx;
      for (const f of plannerFaults(ctx.guide, ctx.plan, ctx.library)!) {
        if (f.damaging !== null) {
          damaging++;
          const o = catchFault(ctx, f);
          if (!o.caught) uncaught.push(`${rig.stem}: ${f.id}`);
          else if (o.decided) decided++;
          else onlyUnknown.push(`${rig.stem}: ${f.id} (${o.gate})`);
        }
        const h = checkHarmless(ctx, f);
        if (h !== null) harmless.push(`${rig.stem}: ${h}`);
      }
    }
    return { damaging, decided, uncaught, onlyUnknown, harmless };
  };

  it("holds for every damaging fault of every example build; harmless faults fail no clean gate", () => {
    const r = examples(false);
    expect(r.uncaught).toEqual([]);
    expect(r.harmless).toEqual([]);
    expect(r.damaging).toBeGreaterThan(50);
    expect(r.decided).toBeGreaterThan(r.damaging / 2);
    // Faults caught only as `unknown` (the lab cannot decide the reading): listed, never silent.
    expect(r.onlyUnknown.length).toBeLessThan(r.damaging);
    expect({ damaging: r.damaging, decided: r.decided, onlyUnknown: r.onlyUnknown.length }).toEqual(PINNED_DEFAULT);
  }, 60000);

  it("with the assumed-healthy basis: nothing uncaught, no harmless fault fails a clean gate, decided never shrinks", () => {
    const off = examples(false);
    const on = examples(true);
    expect(on.uncaught).toEqual([]);
    expect(on.harmless).toEqual([]);
    expect(on.damaging).toBe(off.damaging);
    expect(on.decided).toBeGreaterThanOrEqual(off.decided);
    expect({ damaging: on.damaging, decided: on.decided, onlyUnknown: on.onlyUnknown.length }).toEqual(PINNED_ASSUMED);
  }, 60000);

  const runOn = () =>
    fc.assert(
      fc.property(arbRulePlan(context.library, 1), fc.nat(), (generated, pick) => {
        let plan = generated;
        if (!checkPlan(plan, context).buildable) {
          const accepted = acceptFixes(plan, context);
          if (!accepted.result.buildable) return;
          plan = accepted.plan;
        }
        const rig = rigOf(plan);
        if (rig === null) return;
        const faults = plannerFaults(rig.ctx.guide, rig.ctx.plan, rig.ctx.library)!;
        const hurting = faults.filter((f) => f.damaging !== null);
        if (hurting.length === 0) return;
        // A few faults per plan, chosen by the generator: every fault of every plan would take too long.
        for (let k = 0; k < Math.min(3, hurting.length); k++) {
          const f = hurting[(pick + k * 7) % hurting.length];
          expect(catchFault(rig.ctx, f).caught, `${f.id} is damaging and no unpowered gate fails on it`).toBe(true);
        }
        const any = faults[pick % faults.length];
        expect(checkHarmless(rig.ctx, any)).toBeNull();
      }),
      fcParams(),
    );

  it("holds on generated plans (run A)", runOn, 60000);
  it("holds on generated plans (run B)", runOn, 60000);
});
