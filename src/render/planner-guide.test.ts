/**
 * The planner's guide on screen (spec render-guide-print, the adapter): for each
 * of the six example plans the planner builds, the adapted guide passes the
 * same pure checks as the hand-made fixture: every wire end and leg is a real
 * hole, no strip holds two nets, the step list reaches the end with USB out at
 * every meter check, and every check's probes land on a hole.
 */
import { describe, expect, it } from "vitest";
import { buildablePlan, examplePlan, realContext } from "../../tests/property/helpers/example-plans";
import type { IGORPlan } from "../parts";
import { gridOf, holeId, isHoleOf, parseHoleId } from "../planner";
import { placeDevkit } from "./breadboard/devkit";
import { flattenGuide, guideDevkit, guideParts, guideWires, probeHole, sceneAt, stripUses } from "./breadboard/scene";
import { applyPlannerFault, faultPlaced, injectablePlannerFaults } from "./planner-bench";
import { labContextOf, labRead } from "./lab-read";
import { deRef, plannedBuild, readingWords } from "./planner-guide";
import type { PlannedBuild } from "./planner-guide";
import { gateMembers } from "./guide";

const context = realContext();
const profile = context.library.boardProfiles.get("esp32-devkit-v1-30pin")!.board;
const grid = gridOf(profile);
const real = (id: string) => {
  const h = parseHoleId(id);
  return h !== null && isHoleOf(grid, h);
};

function planOf(stem: string): IGORPlan {
  const plan = structuredClone(examplePlan(stem));
  if (stem === "weather-station") {
    for (const p of plan.parts) {
      const card = context.library.partCards.get(p.part)?.card;
      if (p.variant === undefined && (card?.variants?.length ?? 0) > 1) p.variant = card?.variants?.find((v) => v.default === true)?.id;
    }
  }
  return buildablePlan(plan, context);
}

const STEMS = ["blink-button", "dual-mpu6050", "plant-alarm", "ultrasonic-distance", "ultrasonic-no-divider", "weather-station"];
const builds = new Map<string, PlannedBuild>();
for (const stem of STEMS) {
  const r = plannedBuild(stem, planOf(stem), context);
  if (!r.ok) throw new Error(`${stem}: ${r.codes.join(", ")} ${r.sentences.join(" ")}`);
  builds.set(stem, r.build);
}

describe("planner guide on screen: the six example plans", () => {
  for (const stem of STEMS) {
    describe(stem, () => {
      const b = builds.get(stem)!;
      const g = b.guide;
      const screens = flattenGuide(g);

      it("puts every wire end, part leg and DevKit pin in a real hole, each hole used once", () => {
        const used: string[] = [];
        for (const w of guideWires(g)) {
          expect(real(w.from), w.from).toBe(true);
          expect(real(w.to), w.to).toBe(true);
          used.push(w.from, w.to);
        }
        for (const p of guideParts(g)) for (const l of p.legs) {
          expect(real(l.hole), l.hole).toBe(true);
          used.push(l.hole);
        }
        const pins = placeDevkit(profile, guideDevkit(g)!);
        expect(pins.length).toBe(profile.physical.pin_count);
        used.push(...pins.map((p) => p.hole));
        expect(new Set(used).size).toBe(used.length);
        // The DevKit drawing puts every header pin where the planner's board placement does.
        const board = b.planner.placements.find((p) => p.ref === null)!;
        for (const h of board.holes) expect(pins.find((p) => p.id === h.pin_id)?.hole, h.pin_id).toBe(holeId(h.hole));
      });

      it("never lets one strip hold two different nets", () => {
        for (const use of stripUses(g, profile)) {
          const nets = new Set(use.members.map((m) => m.net));
          expect(nets.size, `${use.strip}: ${JSON.stringify(use.members)}`).toBe(1);
        }
      });

      it("walks from the first screen to “It's alive!”, with USB out at every meter check", () => {
        const last = screens[screens.length - 1];
        expect(last.item.type === "step" && last.item.action.kind).toBe("alive");
        // The first screen puts the board in, with USB out (the planner's first "unplug" rides on it).
        expect(screens[0].item.type === "step" && screens[0].item.action.kind).toBe("devkit");
        expect(screens[0].item.banner?.usb).toBe("unplugged");
        const gates = screens.filter((s) => s.item.type === "gate");
        expect(gates.length).toBeGreaterThan(0);
        for (const s of gates) expect(s.usbUnplugged, s.item.id).toBe(true);
        const final = sceneAt(screens, screens.length - 1);
        expect(final.wires.length).toBe(b.planner.wires.length);
        expect(final.parts.length).toBe(b.planner.placements.filter((p) => p.ref !== null).length);
        // One sentence per step.
        for (const s of screens) if (s.item.type === "step" && s.item.action.kind !== "alive") expect(s.item.text.split(/[.:;]\s+[A-Z]/).length, s.item.text).toBe(1);
      });

      it("gives every meter check probes on real holes and causes the drawing can mark", () => {
        for (const s of screens) {
          if (s.item.type !== "gate") continue;
          const scene = sceneAt(screens, s.index);
          const pins = placeDevkit(profile, scene.devkit!);
          for (const p of [s.item.red, s.item.black]) {
            const h = probeHole(p, pins, scene.parts);
            expect(h !== null && real(h), `${s.item.id} ${JSON.stringify(p)}`).toBe(true);
          }
          for (const f of gateMembers(s.item).flatMap((m) => m.faults)) {
            expect(b.faults.has(f.id), f.id).toBe(true);
            if (f.suspect.kind === "wire") expect(guideWires(g).some((w) => w.id === (f.suspect as { id: string }).id)).toBe(true);
            if (f.shouldBe !== undefined) expect(real(f.shouldBe), f.shouldBe).toBe(true);
          }
          // With the build as planned the virtual meter reads what each check expects.
          for (const item of gateMembers(s.item)) {
            for (const p of [item.red, item.black]) {
              const h = probeHole(p, pins, scene.parts);
              expect(h !== null && real(h), `${item.id} ${JSON.stringify(p)}`).toBe(true);
            }
            // The lab's reading API never reads wrong on the planned build (it passes, or says it cannot simulate).
            expect(labRead(labContextOf(b.planner, g.plan, context.library, profile), item.plannerGate!).ok, item.id).toBe(true);
          }
        }
      });
    });
  }

  it("Blink + button judge path: the first fault in rank order a check of the last stage catches, drawn and read as a fail", () => {
    const b = builds.get("blink-button")!;
    // The checks of the button stage share one screen (screens.ts), led by the first of them.
    expect(b.judge).toEqual({ startAt: "S2.6", faultId: "missing:W01" });
    const screens = flattenGuide(b.guide);
    const at = screens.findIndex((s) => s.item.id === "S2.6");
    const scene = sceneAt(screens, at);
    const fault = b.faults.get("missing:W01")!;
    expect(faultPlaced(scene, fault)).toBe(true);
    expect(applyPlannerFault(scene, fault).wires.some((w) => w.id === "W01")).toBe(false);
    const item = screens[at].item;
    if (item.type !== "gate") throw new Error("not a gate");
    // The member of the shared screen that reads wrong: the button's other side to GND.
    const gate = gateMembers(item).find((m) => m.faults.some((f) => f.id === "missing:W01"))!;
    const read = labRead(labContextOf(b.planner, b.guide.plan, context.library, profile), gate.plannerGate!, fault);
    expect(read.verdict).toBe("fail");
    expect(read.face).toEqual({ text: "OL", beep: false });
    expect(gate.faults[0].id).toBe("missing:W01");
    // Injecting on a step before the stage's checks offers only faults a check ahead catches.
    const w = screens.findIndex((s) => s.item.id === "S2.7");
    const offered = injectablePlannerFaults(screens, screens.map((_, i) => sceneAt(screens, i)), w, b.faults);
    expect(offered.length).toBeGreaterThan(0);
    for (const f of offered) expect(screens.some((s) => s.index >= w && s.stageIndex === screens[w].stageIndex && s.item.type === "gate" && gateMembers(s.item).some((m) => m.faults.some((x) => x.id === f.id)))).toBe(true);
  });

  it("puts part names where the rules wrote refs, and says faulted readings in words", () => {
    const words = { part: (ref: string) => (ref === "LED1" ? "the LED" : "the resistor") };
    expect(deRef("Check the wire from LED1 short leg (-) to GND.", ["LED1", "R1"], words)).toBe("Check the wire from the LED short leg (-) to GND.");
    expect(deRef("R1 is 220R", ["LED1", "R1"], words)).toBe("The resistor is 220R");
    expect(readingWords({ kind: "open" })).toBe("OL (open)");
    expect(readingWords({ kind: "continuity", value: false })).toBe("No beep");
  });
});
