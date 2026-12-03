// @vitest-environment jsdom
/**
 * The owner's plan of 3 Dec 2026 ("led on when water sensor detects water and blinks when
 * it is off"): a blink with no times. The sheets page offers both ways to run it.
 */
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import SheetsPage from "../../app/sheets/sheets-page";
import { GUIDE_PLAN_KEY } from "../../src/render/build-link";
import { waterBlinkPlan } from "../helpers/water-blink-plan";

afterEach(() => {
  cleanup();
  sessionStorage.clear();
  Reflect.deleteProperty(navigator, "serial");
});

const stubSerial = () => Object.defineProperty(navigator, "serial", { value: { requestPort: async () => ({}) }, configurable: true });

describe("sheets page: a blink with no times", () => {
  it("shows Put it on my board and Download the sketch, and neither refusal", () => {
    stubSerial();
    sessionStorage.setItem(GUIDE_PLAN_KEY, JSON.stringify(waterBlinkPlan()));
    render(<SheetsPage id="plan" />);
    expect(screen.getByTestId("put-on-board")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Download the sketch" })).toBeTruthy();
    expect(screen.queryByTestId("board-unavailable")).toBeNull();
    expect(screen.queryByTestId("sheet-sketch-fallback")).toBeNull();
    const text = document.body.textContent ?? "";
    expect(text).not.toContain("IGOR cannot yet write the code that uses the LED");
    expect(text).not.toContain("IGOR cannot put this plan on a board yet");
    expect(text).toContain("blinks (500 ms on, 500 ms off)");
  });

  it("when a plan can neither go on the board nor become a sketch, the strip does not point to a sketch download", () => {
    stubSerial();
    const plan = waterBlinkPlan();
    // A beep of 0 ms on: refused by the board and by the sketch export. (Until 3 Dec 2026 this
    // test used a beep with no times, which now runs with IGOR's default beep times.)
    const cmd = (plan.behavior!.rules![0]! as unknown as { otherwise: { action: string; params?: unknown }[] }).otherwise[0]!;
    cmd.action = "beep";
    cmd.params = { on_ms: 0, off_ms: 800 };
    sessionStorage.setItem(GUIDE_PLAN_KEY, JSON.stringify(plan));
    render(<SheetsPage id="plan" />);
    expect(screen.queryByRole("button", { name: "Download the sketch" })).toBeNull();
    const strip = screen.getByTestId("board-unavailable").textContent ?? "";
    expect(strip).toMatch(/^IGOR cannot put this plan on a board yet\. The board would refuse these settings \(rules\[0\]\.otherwise\[0\]\.params\.on_ms: range\)\. This is a gap in IGOR, not in your wiring\.$/);
    expect(strip).not.toContain("Download sketch");
  });
});
