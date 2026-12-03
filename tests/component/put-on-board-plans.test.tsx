// @vitest-environment jsdom
/**
 * Which plans get "Put it on my board" (spec firmware-and-bridge task 9, follow-up item 5):
 * the examples as the sheets page shows them, and a plan with a part the person added from photos.
 */
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { EXAMPLES } from "../../app/check/examples";
import { baseContext, notifyMyPartsChanged } from "../../app/check/library";
import SheetsPage from "../../app/sheets/sheets-page";
import { saveOwnCard } from "../../src/ownparts";
import { GUIDE_PLAN_KEY } from "../../src/render/build-link";
import { ownPartPlan } from "../helpers/own-part-plan";

afterEach(() => {
  cleanup();
  localStorage.clear();
  sessionStorage.clear();
  notifyMyPartsChanged();
  Reflect.deleteProperty(navigator, "serial");
});

const stubSerial = () => Object.defineProperty(navigator, "serial", { value: { requestPort: async () => ({}) }, configurable: true });

describe("a part the person added from photos, saved in the browser's own-parts store", () => {
  it.each([
    ["analog_out", "D34", 1200],
    ["digital_out", "D27", 1],
  ] as const)("/sheets/plan shows Put it on my board for a %s part (the page uses the merged library)", (role, boardPin, threshold) => {
    stubSerial();
    const o = ownPartPlan({ labels: ["VCC", "GND", "OUT"], role, boardPin, threshold, op: "gt" });
    expect(saveOwnCard(o.card, baseContext.validator).ok).toBe(true);
    notifyMyPartsChanged();
    sessionStorage.setItem(GUIDE_PLAN_KEY, JSON.stringify(o.plan));
    render(<SheetsPage id="plan" />);
    expect(screen.getByTestId("put-on-board")).toBeTruthy();
    expect(screen.queryByTestId("board-unavailable")).toBeNull();
  });

  it("without the saved part the plan cannot be drawn, so there is no button", () => {
    stubSerial();
    const o = ownPartPlan({ labels: ["VCC", "GND", "OUT"], role: "analog_out", boardPin: "D34", threshold: 1200, op: "gt" });
    sessionStorage.setItem(GUIDE_PLAN_KEY, JSON.stringify(o.plan));
    render(<SheetsPage id="plan" />);
    expect(screen.queryByTestId("put-on-board")).toBeNull();
  });
});

describe("which example plans get the button on /sheets/[id]", () => {
  it("every example either has the button or shows the sentence why not, and ten get the button and two do not (the sets the log lists)", () => {
    stubSerial();
    const gets: string[] = [];
    const not: Record<string, string> = {};
    for (const e of EXAMPLES) {
      render(<SheetsPage id={e.id} />);
      if (screen.queryByTestId("put-on-board") !== null) gets.push(e.id);
      else not[e.id] = screen.queryByTestId("board-unavailable")?.textContent ?? (screen.queryByTestId("sheet-blocked-alert") !== null ? "(no sheets for this plan)" : "(nothing)");
      cleanup();
    }
    expect({ gets: gets.sort(), not }).toEqual({
      gets: ["blink-button", "dual-mpu6050", "motion-alarm", "night-light", "plant-alarm", "tilt-light", "ultrasonic-distance", "ultrasonic-no-divider", "water-level-alarm", "weather-station"],
      not: {
        "servo-pot": "IGOR cannot put this plan on a board yet. IGOR does not know yet where the pins of the Potentiometer, 10 kilohm linear (B10K), three terminals sit on a breadboard, so it cannot draw a safe build for this plan; someone needs to measure the real part first.",
        "loadcell-scale": "IGOR cannot put this plan on a board yet. IGOR does not know yet where the pins of the HX711 load-cell amplifier module sit on a breadboard, so it cannot draw a safe build for this plan; someone needs to measure the real part first.",
      },
    });
  }, 120_000);
});