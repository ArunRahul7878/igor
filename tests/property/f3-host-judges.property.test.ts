import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { judgeStep } from "../../src/bridge/judge";
import type { StepAnswers } from "../../src/bridge/judge";
import type { JsonObject } from "../../src/bridge/protocol";
import type { StageCheckStep } from "../../src/bridge/stage-steps";
import { library } from "../helpers/connect-fixtures";
import { fcParams } from "./helpers/fc-config";

// Feature: firmware-and-bridge, Property 4: F3 Host judges
// **Validates: Requirements 9.6, 21.1, 21.2, 21.3, 21.4, 21.5**
// Oracle: a closed-form check per method, written here from the card's keys. Moving a
// card's limit or a gate's expect by one unit flips the verdict at that exact edge.
// The source half of F3 is src/bridge/boundary.test.ts.

type Self = Extract<StageCheckStep, { kind: "card_self_test" }>;
const cards = [...library.partCards.values()].map((e) => e.card).filter((c) => c.checks.self_test !== null && c.checks.self_test !== undefined);
const stepOf = (id: string, pass: JsonObject): Self => {
  const c = cards.find((x) => x.id === id)!;
  const st = c.checks.self_test!;
  return { kind: "card_self_test", gateId: "g", ref: "X1", card: id, method: st.method, command: st.command, params: {}, pass, needsUser: false, prompt: null, ifFail: [], faults: [] };
};
const N = (v: unknown) => v as number;

/** Closed form per method over the numeric keys the cards use, with booleans already passing. */
function oracle(method: string, pass: JsonObject, a: StepAnswers): boolean {
  switch (method) {
    case "pulse-echo": {
      const e = (a.res!.echoes_us as (number | null)[]).filter((x): x is number => x !== null && x >= N(pass.echo_us_min) && x <= N(pass.echo_us_max));
      return e.length >= 1 && e.length >= N(pass.min_valid_of_repeats ?? 1);
    }
    case "hx711-read": {
      const noiseOk = pass.noise_pp_max_counts === undefined || N(a.rest!.noise_pp) <= N(pass.noise_pp_max_counts);
      return noiseOk && Math.abs(N(a.pressed!.mean) - N(a.rest!.mean)) >= N(pass.press_delta_min_counts);
    }
    case "adc-range": {
      const [p0, p1] = pass.phases as string[];
      const first = N(a.phases![p0!]!.mv);
      const second = N(a.phases![p1!]!.mv);
      const minOk = pass[`${p0}_mv_min`] === undefined || first >= N(pass[`${p0}_mv_min`]);
      const maxOk = pass[`${p0}_mv_max`] === undefined || first <= N(pass[`${p0}_mv_max`]);
      const dropOk = pass.wet_drop_min_mv === undefined || first - second >= N(pass.wet_drop_min_mv);
      return minOk && maxOk && dropOk;
    }
    default:
      throw new Error(method);
  }
}

const numericMethods = cards.filter((c) => ["pulse-echo", "hx711-read", "adc-range"].includes(c.checks.self_test!.method) && Object.values(c.checks.self_test!.pass).some((v) => typeof v === "number"));

function answersFor(method: string, xs: number[]): StepAnswers {
  switch (method) {
    case "pulse-echo":
      return { res: { echoes_us: xs.slice(0, 5).map((x, i) => (i === 4 && x % 7 === 0 ? null : x)) }, confirmed: true };
    case "hx711-read":
      return { rest: { ready: true, saturated: false, stuck: false, noise_pp: xs[0]!, mean: xs[1]! }, pressed: { ready: true, saturated: false, stuck: false, mean: xs[2]! }, confirmed: true };
    default:
      return { phases: {}, confirmed: true };
  }
}

describe("F3: the host judges from the card and the gate only", () => {
  it("self-tests: judgeStep equals the closed form for random limits and readings", () => {
    const arb = fc.record({
      card: fc.constantFrom(...numericMethods),
      shift: fc.integer({ min: -2000, max: 2000 }),
      xs: fc.array(fc.integer({ min: 0, max: 30000 }), { minLength: 5, maxLength: 5 }),
    });
    fc.assert(
      fc.property(arb, ({ card, shift, xs }) => {
        const st = card.checks.self_test!;
        const pass = JSON.parse(JSON.stringify(st.pass)) as JsonObject;
        for (const [k, v] of Object.entries(pass)) if (typeof v === "number" && k !== "min_valid_of_repeats") pass[k] = Math.max(1, v + shift);
        let a = answersFor(st.method, xs);
        if (st.method === "adc-range") {
          const [p0, p1] = pass.phases as string[];
          a = { phases: { [p0!]: { mv: xs[0]! % 3300 }, [p1!]: { mv: xs[1]! % 3300 } }, confirmed: true };
        }
        const v = judgeStep(stepOf(card.id, pass), a);
        const want = oracle(st.method, pass, a);
        expect(v.status === "passed").toBe(want);
        if (!want) expect(v.status).toBe("failed");
      }),
      fcParams(),
    );
  });

  it("moving one card limit by one unit flips the verdict at that edge", () => {
    const arb = fc.record({ card: fc.constantFrom(...numericMethods), limit: fc.integer({ min: 10, max: 20000 }) });
    fc.assert(
      fc.property(arb, ({ card, limit }) => {
        const st = card.checks.self_test!;
        const pass = JSON.parse(JSON.stringify(st.pass)) as JsonObject;
        let edge: StepAnswers;
        let key: string;
        let direction: 1 | -1; // +1: raising the limit makes the edge reading fail
        if (st.method === "pulse-echo") {
          key = "echo_us_min";
          pass.echo_us_min = limit;
          pass.echo_us_max = limit + 100000;
          const reps = N(pass.min_valid_of_repeats ?? 1);
          edge = { res: { echoes_us: Array(reps).fill(limit) } };
          direction = 1;
        } else if (st.method === "hx711-read") {
          key = "press_delta_min_counts";
          pass.press_delta_min_counts = limit;
          edge = { rest: { ready: true, saturated: false, stuck: false, noise_pp: 0, mean: 0 }, pressed: { ready: true, saturated: false, stuck: false, mean: limit } };
          direction = 1;
        } else {
          const [p0, p1] = pass.phases as string[];
          key = `${p0}_mv_max`;
          pass[key] = limit;
          if (pass[`${p0}_mv_min`] !== undefined) pass[`${p0}_mv_min`] = 0;
          if (pass.wet_drop_min_mv !== undefined) pass.wet_drop_min_mv = 0;
          edge = { phases: { [p0!]: { mv: limit }, [p1!]: { mv: limit } } };
          direction = -1;
        }
        delete pass.user_confirms;
        expect(judgeStep(stepOf(card.id, pass), edge).status).toBe("passed");
        pass[key] = limit + direction;
        expect(judgeStep(stepOf(card.id, pass), edge).status).toBe("failed");
      }),
      fcParams(),
    );
  });

  it("powered gates: passes exactly inside expect; one unit past either edge fails", () => {
    const arb = fc.record({ min: fc.integer({ min: 0, max: 5000 }), width: fc.integer({ min: 1, max: 5000 }), v: fc.integer({ min: -100, max: 11000 }) });
    fc.assert(
      fc.property(arb, ({ min, width, v }) => {
        const max = min + width;
        const gate: StageCheckStep = { kind: "powered_gate", gateId: "g", ref: null, read: { by: "person", prompt: "p" }, expect: { min, max, unit: "mV" }, protectsAgainst: null, ifFail: [], faults: [] };
        expect(judgeStep(gate, { value: { amount: v, unit: "mV" } }).status).toBe(v >= min && v <= max ? "passed" : "failed");
        expect(judgeStep(gate, { value: { amount: max, unit: "mV" } }).status).toBe("passed");
        expect(judgeStep({ ...gate, expect: { min, max: max - 1, unit: "mV" } }, { value: { amount: max, unit: "mV" } }).status).toBe("failed");
        expect(judgeStep(gate, { value: { amount: min, unit: "mV" } }).status).toBe("passed");
        expect(judgeStep({ ...gate, expect: { min: min + 1, max: max + 1, unit: "mV" } }, { value: { amount: min, unit: "mV" } }).status).toBe("failed");
      }),
      fcParams(),
    );
  });
});
