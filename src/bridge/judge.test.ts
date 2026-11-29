import { describe, expect, it } from "vitest";
import type { JsonObject } from "./protocol";
import { library } from "../../tests/helpers/connect-fixtures";
import { judgeStep } from "./judge";
import type { StepAnswers } from "./judge";
import type { StageCheckStep } from "./stage-steps";

type SelfStep = Extract<StageCheckStep, { kind: "card_self_test" }>;
const n = (v: unknown) => v as number;
const s = (v: unknown) => v as string[];

function stepOf(cardId: string): SelfStep {
  const st = library.partCards.get(cardId)!.card.checks.self_test!;
  return { kind: "card_self_test", gateId: `selftest:${cardId}`, ref: "X1", card: cardId, method: st.method, command: st.command, params: st.params as JsonObject, pass: st.pass as JsonObject, needsUser: st.needs_user, prompt: st.prompt ?? null, ifFail: st.if_fail, faults: [] };
}

/** Answers exactly on the card's limits (passing), per method. */
function onTheEdge(step: SelfStep): StepAnswers {
  const p = step.pass;
  switch (step.method) {
    case "i2c-id":
      return { res: { address: s(p.found_one_of)[0]!, data: [s(p.id_one_of)[0]!] } };
    case "i2c-ack-then-observe":
      return { res: { address: s(p.found_one_of)[0]! }, confirmed: true };
    case "hx711-read":
      return { rest: { ready: true, saturated: false, stuck: false, noise_pp: n(p.noise_pp_max_counts ?? 0), mean: 0 }, pressed: { ready: true, saturated: false, stuck: false, mean: n(p.press_delta_min_counts) }, confirmed: true };
    case "pulse-echo":
      return { res: { echoes_us: [n(p.echo_us_min), n(p.echo_us_max), ...Array(Math.max(0, n(p.min_valid_of_repeats) - 2)).fill(n(p.echo_us_min))] }, confirmed: true };
    case "adc-range": {
      const names = s(p.phases);
      const first = p.air_mv_min !== undefined ? n(p.air_mv_min) : 1000;
      const drop = p.wet_drop_min_mv !== undefined ? n(p.wet_drop_min_mv) : 0;
      return { phases: { [names[0]!]: { mv: first }, [names[1]!]: { mv: first - drop } }, confirmed: true };
    }
    case "digital-edge-prompt":
      return { res: { edge_seen: p.edge_seen as boolean, idle_level: n(p.idle_level) }, confirmed: true };
    case "servo-sweep-observe":
      return { brownout: false, confirmed: true };
    default:
      return { confirmed: true };
  }
}

/** The same answers one unit past a limit (failing). */
function pastTheEdge(step: SelfStep): StepAnswers {
  const a = onTheEdge(step);
  const p = step.pass;
  switch (step.method) {
    case "i2c-id":
      return { res: { address: s(p.found_one_of)[0]!, data: ["0xee"] } };
    case "i2c-ack-then-observe":
    case "output-observe":
      return { ...a, confirmed: false };
    case "hx711-read":
      return { ...a, pressed: { ...a.pressed!, mean: n(p.press_delta_min_counts) - 1 } };
    case "pulse-echo":
      return { ...a, res: { echoes_us: [n(p.echo_us_min) - 1, n(p.echo_us_max), n(p.echo_us_min)] } };
    case "adc-range": {
      const names = s(p.phases);
      if (p.wet_drop_min_mv === undefined) return { ...a, confirmed: false };
      const first = n(p.air_mv_min);
      return { ...a, phases: { [names[0]!]: { mv: first }, [names[1]!]: { mv: first - n(p.wet_drop_min_mv) + 1 } } };
    }
    case "digital-edge-prompt":
      return { ...a, res: { edge_seen: !(p.edge_seen as boolean), idle_level: n(p.idle_level) } };
    case "servo-sweep-observe":
      return { ...a, brownout: true };
    default:
      return { ...a, confirmed: false };
  }
}

const withTests = [...library.partCards.values()].filter((e) => e.card.checks.self_test !== null && e.card.checks.self_test !== undefined).map((e) => e.card.id);

describe("judgeStep: card self-tests, one pass and one fail per card, on the edge of each limit", () => {
  it.each(withTests)("%s", (id) => {
    const step = stepOf(id);
    expect(judgeStep(step, onTheEdge(step))).toEqual({ status: "passed" });
    expect(judgeStep(step, pastTheEdge(step)).status).toBe("failed");
  });
  it("an unknown pass key fails closed", () => {
    const step = { ...stepOf("bme280"), pass: { found_one_of: ["0x76"], glows_green: true } };
    expect(judgeStep(step, { res: { address: "0x76", data: ["0x60"] } })).toEqual({ status: "failed", code: "PASS_KEY_UNKNOWN", detail: { card: "bme280", key: "glows_green" } });
  });
  it("needs_user: no answer is unknown, never a pass", () => {
    const step = stepOf("led-5mm");
    expect(judgeStep(step, {})).toEqual({ status: "unknown" });
  });
  it("an ok:false answer fails with its code", () => {
    expect(judgeStep(stepOf("bme280"), { error: { code: "E_PIN_FORBIDDEN" } })).toEqual({ status: "failed", code: "E_PIN_FORBIDDEN" });
  });
});

describe("judgeStep: powered gates against expect", () => {
  const gate: StageCheckStep = { kind: "powered_gate", gateId: "g", ref: "U1", read: { by: "person", prompt: "p" }, expect: { min: 1.8, max: 3, unit: "V" }, protectsAgainst: null, ifFail: [], faults: [] };
  it("inside, on both edges, and outside", () => {
    expect(judgeStep(gate, { value: { amount: 1.8, unit: "V" } }).status).toBe("passed");
    expect(judgeStep(gate, { value: { amount: 3000, unit: "mV" } }).status).toBe("passed");
    expect(judgeStep(gate, { value: { amount: 1799, unit: "mV" } }).status).toBe("failed");
    expect(judgeStep(gate, { value: { amount: 3.001, unit: "V" } }).status).toBe("failed");
  });
  it("no reading is unknown; an incompatible unit is unknown", () => {
    expect(judgeStep(gate, {}).status).toBe("unknown");
    expect(judgeStep(gate, { value: { amount: 2, unit: "mA" } }).status).toBe("unknown");
  });
});

describe("judgeStep: the bridge's own scans", () => {
  it("short_scan and line_probe", () => {
    expect(judgeStep({ kind: "short_scan", pins: [4, 5] }, { res: { shorts: [], stuck_low: [], stuck_high: [] } }).status).toBe("passed");
    expect(judgeStep({ kind: "short_scan", pins: [4, 5] }, { res: { shorts: [[4, 5]], stuck_low: [], stuck_high: [] } })).toMatchObject({ status: "failed", code: "SHORT_FOUND" });
    expect(judgeStep({ kind: "line_probe", pin: 4, ref: "X1" }, { res: { state: "floating" } })).toMatchObject({ status: "failed", code: "PULLUP_NOT_SEEN" });
  });
});
