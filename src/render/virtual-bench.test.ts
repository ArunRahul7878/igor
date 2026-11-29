import { describe, expect, it } from "vitest";
import { loadRealLibrary } from "../../tests/property/helpers/real-library";
import { enumerateBenchFaults as enumerateFaults, faultMatters, faultWords } from "../lab";
import { checkPlan } from "../rules";
import { BLINK_BUTTON_GUIDE as guide } from "./fixtures/blink-button-guide";
import {
  applyFaultToScene,
  benchFromScene,
  faultCoverage,
  fixWithCause,
  guideScreens,
  injectableFaults,
  readGate,
  trueCauseIndex,
} from "./virtual-bench";

const real = loadRealLibrary();
const context = { library: real.library, validator: real.validator };
const profile = real.library.boardProfiles.get(guide.plan.board)!.board;
const ctx = { guide, profile, library: real.library, ruleGates: checkPlan(guide.plan, context).gates };
const { screens, scenes } = guideScreens(guide);
const gateIdx = screens.flatMap((s, i) => (s.item.type === "gate" ? [i] : []));
const coverage = faultCoverage(ctx);

describe("virtual bench on the blink + button fixture", () => {
  it("passes every gate on the correct circuit", () => {
    for (const i of gateIdx) {
      const item = screens[i].item;
      if (item.type !== "gate") continue;
      const r = readGate(item, scenes[i], ctx);
      expect(r, item.id).not.toBeNull();
      expect(r!.pass, `${item.id}: ${JSON.stringify(r!.reading)}`).toBe(true);
    }
  });

  it("reads 220 Ω ± 5 % on the resistor gate and needs the button held for the pressed gate", () => {
    const i = screens.findIndex((s) => s.item.id === "gate-r1");
    const item = screens[i].item;
    if (item.type !== "gate") throw new Error("not a gate");
    const r = readGate(item, scenes[i], ctx)!;
    expect(r.reading).toMatchObject({ kind: "ohms", nominal: 220, through: ["R1"] });
    const j = screens.findIndex((s) => s.item.id === "gate-sw1-pressed");
    const pressed = screens[j].item;
    if (pressed.type !== "gate") throw new Error("not a gate");
    expect(readGate(pressed, scenes[j], ctx)!.reading.kind).toBe("short");
    expect(readGate({ ...pressed, hold: undefined }, scenes[j], ctx)!.reading.kind).toBe("open");
  });

  it("enumerates faults of every kind on the finished circuit", () => {
    const full = benchFromScene(scenes[screens.findIndex((s) => s.item.id === "plug-usb") - 1], ctx);
    const faults = enumerateFaults(full, real.library);
    const kinds = new Set(faults.map((f) => f.kind));
    expect(kinds).toEqual(new Set(["wire-end-moved", "wire-missing", "leg-moved", "part-reversed"]));
    // Some faults are harmless (a wire end moved along its own strip).
    expect(faults.some((f) => !faultMatters(full, f, real.library))).toBe(true);
  });

  // IGOR's property P6 in miniature.
  it("catches every single fault that matters before power with at least one unpowered gate", () => {
    const missed = coverage.filter((c) => c.caughtBy.length === 0).map((c) => faultWords(c.fault));
    expect(missed).toEqual([]);
    expect(coverage.length).toBeGreaterThan(20);
  });

  it("lists the true cause of every such fault at the first gate that catches it", () => {
    for (const c of coverage) {
      const item = screens[c.caughtBy[0]].item;
      if (item.type !== "gate") throw new Error("not a gate");
      expect(trueCauseIndex(item, c.fault), `${faultWords(c.fault)} at ${item.id}`).toBeGreaterThanOrEqual(0);
    }
  });

  it("after Fix it on the true cause, the circuit equals the correct circuit and the gate passes", () => {
    for (const c of coverage) {
      const g = c.caughtBy[0];
      const item = screens[g].item;
      if (item.type !== "gate") throw new Error("not a gate");
      const faulty = applyFaultToScene(scenes[g], c.fault, ctx);
      expect(readGate(item, faulty, ctx)!.pass).toBe(false);
      const fixed = fixWithCause(faulty, item.faults[trueCauseIndex(item, c.fault)], scenes[g]);
      expect(fixed, faultWords(c.fault)).toEqual(scenes[g]);
      expect(readGate(item, fixed, ctx)!.pass).toBe(true);
    }
  });

  it("offers an injectable fault from the first gate on, and the judge fault is one of them", () => {
    for (const i of gateIdx) {
      if (i > gateIdx[gateIdx.length - 1]) continue;
      expect(injectableFaults(ctx, i, coverage).length, screens[i].item.id).toBeGreaterThan(0);
    }
    const start = screens.findIndex((s) => s.item.id === guide.judgeDemo!.startAt);
    const ids = injectableFaults(ctx, start, coverage).map((c) => c.fault.id);
    expect(ids).toContain(guide.judgeDemo!.faultId);
  });

  it("judge path: the fault is caught by the pressed-button gate and its first cause is the true one", () => {
    const c = coverage.find((x) => x.fault.id === guide.judgeDemo!.faultId)!;
    const first = screens[c.caughtBy[0]].item;
    expect(first.id).toBe("gate-sw1-pressed");
    if (first.type !== "gate") throw new Error("not a gate");
    expect(trueCauseIndex(first, c.fault)).toBe(0);
  });
});
