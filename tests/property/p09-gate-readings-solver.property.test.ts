import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { readAllGates } from "../../src/lab";
import type { GateRead } from "../../src/lab";
import { acceptFixes, checkPlan } from "../../src/rules";
import { exampleRigs, rigOf } from "../helpers/lab-rig";
import { arbRulePlan } from "./arbitraries/rule-plan";
import { fcParams } from "./helpers/fc-config";
import { realContext } from "./helpers/example-plans";

// Feature: virtual-lab, Property 2: P9 gate readings, solver form
// **Validates: Requirements 13.1, 13.2, 13.3, 13.4, 13.5, 13.6**
/**
 * For every planner guide (the example builds and generated plans), every meter
 * gate (continuity, isolation, resistance, diode and powered rail-voltage) read with
 * the lab's solver on the correct as-built circuit (`circuitAt`, then `measure`)
 * must either be inside the gate's expectation or be `unknown` with a reason. A
 * decided reading outside the expectation is a disagreement between the planner and
 * the solver and fails the property. `unknown` (a part with no lab model, a board path
 * the profile does not describe, a probe on a pin the plan's variant lacks) never
 * passes; it is counted and listed, and the example builds' lists are pinned in
 * `src/lab/judge-gates-audit.test.ts`. Extends the planner's P9; does not replace it.
 * Gates that are not meter readings (label-confirm, self-test, a part's own output
 * level) are `pass: null` and not in scope here.
 */

const context = realContext();

/** Example builds (all that plan), default basis. Updated only with a reviewed reason. */
const PINNED_DEFAULT = { decided: 90, unknown: 71 };
/** The same builds with `assume: "healthy"`: `assumed` decided readings moved out of unknown. */
const PINNED_ASSUMED = { decided: 101, unknown: 60, assumed: 11 };

interface Tally {
  decided: number;
  unknown: number;
  /** Decided readings that rest on a card's stated healthy reading (assume: "healthy"); a subset of `decided`. */
  assumed: number;
  /** Decided readings outside the expectation because the lab's meter cannot show the value (see `meterLimited`). */
  limited: number;
  wrong: string[];
  reasons: Map<string, number>;
}

/**
 * Known disagreement class 1 (pinned in tests/fixtures/counterexamples/p09-solver-blue-led-ol.test.ts):
 * the lab's meter drives at most METER_OPEN_V in diode mode, so an LED whose card forward voltage is
 * above it (blue or white) reads OL, as the LED card itself warns, while the gate expects the card's
 * band of 2.4 to 3.4 V. Counted, not compared.
 */
function meterLimited(r: GateRead): boolean {
  return r.reading?.kind === "diode" && r.reading.state === "OL";
}

function tally(stem: string, reads: GateRead[], into: Tally): void {
  for (const r of reads) {
    if (r.pass === null) continue;
    if (r.reading === null) continue;
    if (r.reading.kind === "unknown") {
      into.unknown++;
      into.reasons.set(r.reading.reason, (into.reasons.get(r.reading.reason) ?? 0) + 1);
    } else if (r.pass) {
      into.decided++;
      if (r.basis === "assumed-healthy") {
        into.assumed++;
        // Every assumed reading is flagged: it names the missing fact and the card statements it rests on.
        if (r.missing === null || r.assumed.length === 0) into.wrong.push(`${stem}: ${r.gateId} is assumed-healthy but does not say what it assumed`);
      } else if (r.basis !== "solved") into.wrong.push(`${stem}: ${r.gateId} has basis ${String(r.basis)}`);
    }
    else if (meterLimited(r)) into.limited++;
    else into.wrong.push(`${stem}: ${r.gateId} reads ${JSON.stringify(r.reading)}`);
  }
}

describe("P9 (solver form): every decided gate reads inside its expectation on the correct circuit", () => {
  it("holds on the example builds", () => {
    const t: Tally = { decided: 0, unknown: 0, assumed: 0, limited: 0, wrong: [], reasons: new Map() };
    const rigs = exampleRigs();
    expect(rigs.length).toBeGreaterThanOrEqual(5);
    for (const rig of rigs) tally(rig.stem, readAllGates(rig.ctx, null), t);
    expect(t.wrong).toEqual([]);
    expect(t.decided).toBeGreaterThan(80);
    expect(t.limited).toBe(0);
    expect(t.assumed).toBe(0);
    // Pinned counts of the example builds, default basis (unknown never passes).
    expect({ decided: t.decided, unknown: t.unknown }).toEqual(PINNED_DEFAULT);
  }, 60000);

  it("with the assumed-healthy basis, no assumed reading disagrees with a gate, every one is flagged, and unknown only shrinks", () => {
    const off: Tally = { decided: 0, unknown: 0, assumed: 0, limited: 0, wrong: [], reasons: new Map() };
    const on: Tally = { decided: 0, unknown: 0, assumed: 0, limited: 0, wrong: [], reasons: new Map() };
    for (const rig of exampleRigs()) {
      tally(rig.stem, readAllGates(rig.ctx, null), off);
      tally(rig.stem, readAllGates({ ...rig.ctx, assume: "healthy" }, null), on);
    }
    expect(on.wrong).toEqual([]);
    expect(on.decided).toBeGreaterThanOrEqual(off.decided);
    expect(on.unknown).toBeLessThanOrEqual(off.unknown);
    expect(on.decided - off.decided).toBe(on.assumed);
    expect(off.unknown - on.unknown).toBe(on.assumed);
    expect({ decided: on.decided, unknown: on.unknown, assumed: on.assumed }).toEqual(PINNED_ASSUMED);
  }, 60000);

  it("holds on generated plans (run A, 500 runs)", () => {
    const t: Tally = { decided: 0, unknown: 0, assumed: 0, limited: 0, wrong: [], reasons: new Map() };
    fc.assert(
      fc.property(arbRulePlan(context.library, 1), (generated) => {
        let plan = generated;
        if (!checkPlan(plan, context).buildable) {
          const accepted = acceptFixes(plan, context);
          if (!accepted.result.buildable) return;
          plan = accepted.plan;
        }
        const rig = rigOf(plan);
        if (rig === null) return;
        const local: Tally = { decided: 0, unknown: 0, assumed: 0, limited: 0, wrong: [], reasons: new Map() };
        tally(plan.title, readAllGates(rig.ctx, null), local);
        t.decided += local.decided;
        t.unknown += local.unknown;
        expect(local.wrong).toEqual([]);
      }),
      fcParams(),
    );
    expect(t.decided).toBeGreaterThan(0);
  }, 60000);

  it("holds on generated plans (run B, 500 runs, assume healthy)", () => {
    const t: Tally = { decided: 0, unknown: 0, assumed: 0, limited: 0, wrong: [], reasons: new Map() };
    fc.assert(
      fc.property(arbRulePlan(context.library, 1), (generated) => {
        let plan = generated;
        if (!checkPlan(plan, context).buildable) {
          const accepted = acceptFixes(plan, context);
          if (!accepted.result.buildable) return;
          plan = accepted.plan;
        }
        const rig = rigOf(plan);
        if (rig === null) return;
        const local: Tally = { decided: 0, unknown: 0, assumed: 0, limited: 0, wrong: [], reasons: new Map() };
        tally(plan.title, readAllGates({ ...rig.ctx, assume: "healthy" }, null), local);
        t.decided += local.decided;
        t.unknown += local.unknown;
        expect(local.wrong).toEqual([]);
      }),
      fcParams(),
    );
    expect(t.decided).toBeGreaterThan(0);
  }, 60000);
});
