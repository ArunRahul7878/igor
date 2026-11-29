// Feature: connect, Property 1: Pin sync round trip and single-change localisation (P14, tool half)
// **Validates: Requirements 9.8, 9.9, 9.10**
//
// TODO(spec 6): `sketchFor` and the run-config generator are not exported yet, so this
// file renders the plan's pins with the test-local generator in tests/helpers/pin-sketch.ts.
// The oracle is the plan's own pin assignment read from its connections, not the parser.
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { pinSyncCheck } from "../../src/connect/tools/pin-sync-check";
import type { PinSyncOutput } from "../../src/connect/tools/pin-sync-check";
import { planSignals } from "../../src/connect/pin-sync";
import type { IGORPlan } from "../../src/parts";
import { defaultProfile, examplePlan, examplePlanNames, library, profile } from "../helpers/connect-fixtures";
import { arduinoSketch, constantName, namesAreUnique, oracleSignals, pythonSource, runConfig } from "../helpers/pin-sketch";
import { arbPlan } from "./arbitraries";
import { fcParams } from "./helpers/fc-config";

const ctx = { igorVersion: "t", dataHash: "0".repeat(64) };
const board = defaultProfile();
const cards = [...library.partCards.values()].map((e) => e.card);

/** Plans whose signals have distinct names and no alias collisions are well formed for the naming rule. */
function wellFormed(plan: IGORPlan): boolean {
  const sig = oracleSignals(plan, board);
  if (sig.length === 0 || !namesAreUnique(sig)) return false;
  const seen = new Set<string>();
  for (const s of planSignals(plan, board, library)) {
    for (const a of s.aliases) {
      if (seen.has(a)) return false;
      seen.add(a);
    }
  }
  return true;
}

const arbExample = fc.constantFrom(...examplePlanNames()).map((n) => examplePlan(n));
const arbGenerated = arbPlan({ cards, boards: [board] });
const arbAnyPlan = fc.oneof(arbExample, arbGenerated).filter(wellFormed);

const run = (plan: IGORPlan, extra: object): PinSyncOutput =>
  pinSyncCheck({ plan, ...extra }, library, profile, ctx).result as PinSyncOutput;

describe("Property 1: pin sync (P14, tool half)", () => {
  it("runs at least 500 cases", () => {
    expect(fcParams().numRuns).toBeGreaterThanOrEqual(500);
  });

  it("the plan's own sketch, python source and run config are in sync", () => {
    fc.assert(
      fc.property(arbAnyPlan, (plan) => {
        const sig = oracleSignals(plan, board);
        expect(run(plan, { source: arduinoSketch(sig) })).toEqual({ in_sync: true, mismatches: [] });
        expect(run(plan, { source: pythonSource(sig), kind: "python" })).toEqual({ in_sync: true, mismatches: [] });
        expect(run(plan, { run_config: runConfig(sig) })).toEqual({ in_sync: true, mismatches: [] });
      }),
      fcParams(),
    );
  });

  it("changing exactly one constant gives exactly one mismatch naming that pin", () => {
    fc.assert(
      fc.property(arbAnyPlan, fc.nat(), fc.integer({ min: 1, max: 39 }), fc.constantFrom("arduino", "python", "run"), (plan, pick, delta, form) => {
        const sig = oracleSignals(plan, board);
        const target = sig[pick % sig.length];
        const changed = (target.gpio + delta) % 40;
        fc.pre(changed !== target.gpio);
        const o = new Map([[target.pin, changed]]);
        const result =
          form === "arduino"
            ? run(plan, { source: arduinoSketch(sig, o) })
            : form === "python"
              ? run(plan, { source: pythonSource(sig, o), kind: "python" })
              : run(plan, { run_config: runConfig(sig, o) });
        expect(result.in_sync).toBe(false);
        expect(result.mismatches).toHaveLength(1);
        expect(result.mismatches[0].pin).toBe(target.pin);
        expect(result.mismatches[0].source_value).toBe(changed);
        expect(result.mismatches[0].plan_value).toBe(target.gpio);
        if (form !== "run") expect(result.mismatches[0].constant_name).toBe(constantName(target));
      }),
      fcParams(),
    );
  });
});
