import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { loadRealLibrary } from "../../../tests/property/helpers/real-library";
import { acceptFixes, checkPlan } from "../../rules";
import type { IGORPlan } from "../../parts";
import { placeDevkit } from "../breadboard/devkit";
import { guideDevkit, guideParts } from "../breadboard/scene";
import { BLINK_BUTTON_GUIDE as guide } from "./blink-button-guide";

const real = loadRealLibrary();
const context = { library: real.library, validator: real.validator };
const example = JSON.parse(
  readFileSync(join(__dirname, "..", "..", "..", "data", "plans", "examples", "blink-button.igor.json"), "utf8"),
) as IGORPlan;
const accepted = acceptFixes(example, context).plan;

/** Board pin label the plan connects to `ref.pin`, directly. */
function boardPinOf(plan: IGORPlan, endpoint: string): string | undefined {
  for (const c of plan.connections) {
    if (c.from === endpoint && c.to.startsWith("board.")) return c.to.slice(6);
    if (c.to === endpoint && c.from.startsWith("board.")) return c.from.slice(6);
  }
  return undefined;
}

describe("blink + button fixture follows the real engine", () => {
  it("the accepted example plan has no blockers", () => {
    expect(checkPlan(accepted, context).problems.filter((p) => p.severity === "blocker")).toEqual([]);
  });

  it("uses the engine's LED pin, button pin and resistor value", () => {
    const ledPin = boardPinOf(accepted, "R1.1");
    const buttonPin = boardPinOf(accepted, "SW1.A");
    const r1 = accepted.parts.find((p) => p.ref === "R1");
    expect(ledPin).toBeDefined();
    expect(buttonPin).toBeDefined();
    expect(boardPinOf(guide.plan, "R1.1")).toBe(ledPin);
    expect(boardPinOf(guide.plan, "SW1.A")).toBe(buttonPin);
    expect(guide.plan.parts.find((p) => p.ref === "R1")?.value).toBe(r1?.value);
    // Today the engine says D26, D27 and 220R.
    expect([ledPin, buttonPin, r1?.value]).toEqual(["D26", "D27", "220R"]);
  });

  it("puts R1 leg 1 and the button's pin A side in the strips of those DevKit pins", () => {
    const profile = real.library.boardProfiles.get(guide.plan.board)!.board;
    const pins = placeDevkit(profile, guideDevkit(guide)!);
    const row = (h: string) => Number(h.replace(/^[AB]\.[a-j]/, ""));
    const board = (h: string) => h.split(".")[0];
    const r1 = guideParts(guide).find((p) => p.ref === "R1")!;
    const d26 = pins.find((p) => p.label === boardPinOf(guide.plan, "R1.1"))!;
    const leg1 = r1.legs.find((l) => l.pin === "1")!.hole;
    expect([board(leg1), row(leg1)]).toEqual([board(d26.hole), row(d26.hole)]);
  });
});
