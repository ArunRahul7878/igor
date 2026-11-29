import { describe, expect, it } from "vitest";
import { loadRealLibrary } from "../../tests/property/helpers/real-library";
import { checkPlan } from "../rules";
import type { IGORPlan } from "../parts";
import { EXAMPLES } from "../../app/check/examples";
import { BLINK_BUTTON_GUIDE as guide } from "./fixtures/blink-button-guide";
import { buildReel, REEL_ITEMS } from "./home-reel";

const real = loadRealLibrary();
const context = { library: real.library, validator: real.validator };
const profile = real.library.boardProfiles.get(guide.plan.board)!.board;
const bench = { guide, profile, library: real.library, ruleGates: checkPlan(guide.plan, context).gates };
const original = EXAMPLES.find((e) => e.id === "blink-button")!.plan as IGORPlan;

describe("home page reel", () => {
  const reel = buildReel(guide, profile, bench, original, 400 / 260);

  it("plays the chosen screens in order, ending alive", () => {
    expect(reel.frames.map((f) => f.id)).toEqual([...REEL_ITEMS]);
    expect(reel.frames.map((f) => f.phase)).toEqual(["check", "build", "build", "test", "power"]);
    expect(reel.frames.at(-1)!.scene.alive).toBe(true);
  });

  it("tags the part the AI forgot as added by IGOR", () => {
    const added = reel.frames.filter((f) => f.tag === "Added by IGOR");
    expect(added.map((f) => f.id)).toEqual(["r1"]);
  });

  it("reads the meter check with the virtual meter, and it passes", () => {
    const gate = reel.frames.find((f) => f.kind === "gate")!;
    expect(gate.meter?.pass).toBe(true);
    expect(gate.meter?.text).toMatch(/Ω/);
    expect(gate.scene.usbPlugged).toBe(false);
  });

  it("keeps one camera with the board's aspect", () => {
    expect(reel.camera.w / reel.camera.h).toBeCloseTo(400 / 260, 5);
  });
});
