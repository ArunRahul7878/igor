import { describe, expect, it } from "vitest";
import { causesOf } from "./causes";
import type { StageCheckStep } from "./stage-steps";
import { ERROR_CODES } from "./protocol";

const self: StageCheckStep = {
  kind: "card_self_test", gateId: "selftest:LED1", ref: "LED1", card: "led-5mm", method: "output-observe", command: "gpio_pulse", params: {}, pass: {}, needsUser: true, prompt: null,
  ifFail: [{ reading: "Stays dark", likely: "LED the wrong way round.", fix: "Unplug USB. Turn the LED." }],
  faults: [
    { rank: 2, id: "b", sentence: "Second.", fix: "Unplug USB. Two." },
    { rank: 1, id: "a", sentence: "First.", fix: "Unplug USB. One.", suspect: { wire: "W06" } },
  ],
};

/** Codes a self-test command can raise (contract section 12 minus run-mode-only and session ones). */
const SELF_TEST_CODES = ERROR_CODES.filter((c) => !["E_DEVICE_SILENT", "E_DEVICE_ID", "E_NO_CONFIG", "E_CONFIG_INVALID", "E_STORAGE", "E_BAD_JSON", "E_UNKNOWN_CMD"].includes(c));

describe("causesOf", () => {
  it("fault_signature by rank, then if_fail; suspect passed through", () => {
    const c = causesOf(self, { status: "failed", code: "PERSON_SAID_NO" });
    expect(Array.isArray(c) && c.map((x) => [x.source, x.sentence])).toEqual([
      ["fault_signature", "First."],
      ["fault_signature", "Second."],
      ["if_fail", "Stays dark: LED the wrong way round."],
    ]);
    expect(Array.isArray(c) && c[0]!.suspect).toEqual({ wire: "W06" });
  });
  it.each(SELF_TEST_CODES)("%s gives a sentence from the code", (code) => {
    const c = causesOf({ ...self, ifFail: [], faults: [] }, { status: "failed", code });
    expect(Array.isArray(c) && c.length).toBe(1);
    expect(Array.isArray(c) && c[0]!.source).toBe("code");
  });
  it("a marker in err.msg never appears (only the code reaches causesOf)", () => {
    const marker = "MARKER-9f2c-never-shown";
    const c = causesOf(self, { status: "failed", code: "E_BUSY", detail: { msg: marker } });
    expect(JSON.stringify(c)).not.toContain(marker);
  });
  it("no if_fail and no fault_signature: STEP_NO_CAUSE naming the card and the check", () => {
    const c = causesOf({ ...self, ifFail: [], faults: [] }, { status: "failed", code: "SELF_TEST_FAILED" });
    expect(c).toEqual({ gap: expect.stringContaining("STEP_NO_CAUSE") });
    expect(JSON.stringify(c)).toContain("led-5mm");
    expect(JSON.stringify(c)).toContain("selftest:LED1");
  });
  it("a step that did not fail has no causes", () => {
    expect(causesOf(self, { status: "passed" })).toEqual([]);
  });
});
