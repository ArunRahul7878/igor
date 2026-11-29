import { describe, expect, it } from "vitest";
import { loadRealLibrary } from "../../../tests/property/helpers/real-library";
import { checkPlan } from "../../rules";
import { placeDevkit, pinNet } from "../breadboard/devkit";
import { gridOf } from "../../planner";
import { holeOf, stripOfId } from "../breadboard/geometry";
import {
  allGates,
  flattenGuide,
  guideDevkit,
  guideParts,
  guideWires,
  netOfHole,
  probeHole,
  sceneAt,
  stripUses,
} from "../breadboard/scene";
import { faultText, gateExpectation } from "../guide-view";
import { BLINK_BUTTON_GUIDE as guide } from "./blink-button-guide";

const real = loadRealLibrary();
const context = { library: real.library, validator: real.validator };
const profile = real.library.boardProfiles.get(guide.plan.board)!.board;
const grid = gridOf(profile);
const isHole = (id: string): boolean => holeOf(grid, id) !== null;
const stripOf = (id: string): string => stripOfId(grid, id);
const dk = guideDevkit(guide)!;
const pins = placeDevkit(profile, dk);
const result = checkPlan(guide.plan, context);

describe("blink + button guide fixture", () => {
  it("is marked as a hand-authored fixture", () => {
    expect(guide.provenance).toBe("hand-authored-fixture");
  });

  it("realises a plan that passes the rule check with no blockers", () => {
    expect(result.problems.filter((p) => p.severity === "blocker")).toEqual([]);
  });

  it("puts every wire end and part leg in a real hole", () => {
    for (const w of guideWires(guide)) {
      expect(isHole(w.from), w.from).toBe(true);
      expect(isHole(w.to), w.to).toBe(true);
    }
    for (const p of guideParts(guide)) for (const l of p.legs) expect(isHole(l.hole), l.hole).toBe(true);
  });

  it("uses every hole at most once", () => {
    const used = [
      ...pins.map((p) => p.hole),
      ...guideParts(guide).flatMap((p) => p.legs.map((l) => l.hole)),
      ...guideWires(guide).flatMap((w) => [w.from, w.to]),
    ];
    expect(new Set(used).size).toBe(used.length);
  });

  it("places the DevKit's 30 pins in distinct holes, labels exactly as in the board profile", () => {
    expect(pins.length).toBe(profile.physical.pin_count);
    expect(new Set(pins.map((p) => p.hole)).size).toBe(pins.length);
    for (const p of pins) expect(isHole(p.hole)).toBe(true);
    const labels = profile.headers.flatMap((h) => h.pins);
    expect(pins.map((p) => p.label)).toEqual(labels);
  });

  it("never lets one strip hold two different nets", () => {
    for (const use of stripUses(guide, profile)) {
      const nets = new Set(use.members.map((m) => m.net));
      expect(nets.size, `${use.strip}: ${JSON.stringify(use.members)}`).toBe(1);
    }
  });

  it("places the two DevKit headers on different strips, one per breadboard", () => {
    const strips = new Set(pins.map((p) => stripOf(p.hole)));
    expect(strips.size).toBe(pins.length);
    const boards = new Set(pins.map((p) => p.hole.split(".")[0]));
    expect(boards).toEqual(new Set(["A", "B"]));
  });

  it("joins exactly what the plan joins: each plan connection's ends share a net on the layout", () => {
    const netOfEndpoint = (ep: string): string[] => {
      const [ref, pin] = ep.split(".");
      if (ref === "board") return [pinNet(profile, pin)];
      const part = guideParts(guide).find((p) => p.ref === ref);
      return part === undefined ? [] : part.legs.filter((l) => l.pin === pin).map((l) => l.net);
    };
    for (const c of guide.plan.connections) {
      const a = netOfEndpoint(c.from);
      const b = netOfEndpoint(c.to);
      expect(a.length, c.from).toBeGreaterThan(0);
      expect(b.length, c.to).toBeGreaterThan(0);
      expect(new Set([...a, ...b]).size, `${c.from} -> ${c.to}`).toBe(1);
    }
    // And every part leg in the plan is placed.
    for (const part of guide.plan.parts) {
      expect(guideParts(guide).some((p) => p.ref === part.ref), part.ref).toBe(true);
    }
  });

  it("walks from the first screen to the final step, with USB only after every gate", () => {
    const screens = flattenGuide(guide);
    const last = screens[screens.length - 1];
    expect(last.item.type === "step" && last.item.action.kind).toBe("alive");
    const usb = screens.findIndex((s) => s.item.type === "step" && s.item.action.kind === "plug-usb");
    const gates = screens.filter((s) => s.item.type === "gate").map((s) => s.index);
    expect(usb).toBeGreaterThan(0);
    expect(gates.length).toBeGreaterThanOrEqual(2);
    for (const g of gates) expect(g).toBeLessThan(usb);
    for (const s of screens) expect(s.usbUnplugged).toBe(s.index < usb);
    const final = sceneAt(screens, screens.length - 1);
    expect(final.alive).toBe(true);
    expect(final.wires.length).toBe(guideWires(guide).length);
    expect(final.parts.length).toBe(guideParts(guide).length);
  });

  it("gives every gate real probe holes, before power", () => {
    for (const g of allGates(guide)) {
      const red = probeHole(g.red, pins, guideParts(guide));
      const black = probeHole(g.black, pins, guideParts(guide));
      expect(red, `${g.id} red`).not.toBeNull();
      expect(black, `${g.id} black`).not.toBeNull();
      expect(isHole(red!)).toBe(true);
      expect(isHole(black!)).toBe(true);
      expect(g.phase).toBe("unpowered");
    }
  });

  it("probes the same nets as the rule gate it takes its reading from", () => {
    const keyNet = (key: string, ref: string | null): string | null => {
      const [kind, rest] = key.split(":");
      if (kind === "board") return pinNet(profile, rest);
      const [r, pin] = kind === "pin" ? [ref ?? "", rest] : rest.split(".");
      const part = guideParts(guide).find((p) => p.ref === r);
      return part?.legs.find((l) => l.pin === pin)?.net ?? null;
    };
    for (const g of allGates(guide)) {
      if (!("rule" in g.expectFrom)) continue;
      const ruleId = g.expectFrom.rule;
      const rule = result.gates.find((x) => x.id === ruleId);
      expect(rule, ruleId).toBeDefined();
      const want = new Set([keyNet(rule!.check.red, rule!.ref), keyNet(rule!.check.black, rule!.ref)]);
      const got = new Set([
        netOfHole(guide, profile, probeHole(g.red, pins, guideParts(guide))!),
        netOfHole(guide, profile, probeHole(g.black, pins, guideParts(guide))!),
      ]);
      expect(got, g.id).toEqual(want);
    }
  });

  it("resolves every gate's expected reading and every fault's words, from the rules and cards", () => {
    for (const g of allGates(guide)) {
      const e = gateExpectation(g, result.gates, real.library, guide.plan);
      expect(e, g.id).not.toBeNull();
      for (const f of g.faults) expect(faultText(f, real.library)).not.toBe("Check this part against the step.");
    }
    const r1 = allGates(guide).find((g) => g.toleranceFrom === "R1")!;
    const e = gateExpectation(r1, result.gates, real.library, guide.plan)!;
    expect(e.band).not.toBeNull();
    expect(e.band!.tolerancePct).toBe(5);
  });

  it("points every fault's suspect and correct hole at something in the layout", () => {
    for (const g of allGates(guide)) {
      for (const f of g.faults) {
        if (f.shouldBe !== undefined) expect(isHole(f.shouldBe), f.id).toBe(true);
        const s = f.suspect;
        if (s.kind === "wire") expect(guideWires(guide).some((w) => w.id === s.id), f.id).toBe(true);
        if (s.kind === "part") expect(guideParts(guide).some((p) => p.ref === s.ref), f.id).toBe(true);
        if (s.kind === "rail") expect(isHole(s.hole), f.id).toBe(true);
      }
    }
  });
});
