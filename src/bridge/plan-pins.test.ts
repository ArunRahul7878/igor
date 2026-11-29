import { describe, expect, it } from "vitest";
import { BLINK_BUTTON_GUIDE } from "../render/fixtures/blink-button-guide";
import { blinkPins } from "./plan-pins";
import { SIM_BOARD_PROFILE } from "./sim-firmware";

describe("blinkPins", () => {
  it("reads the Blink + button preview pins from the plan and the board profile", () => {
    const g = BLINK_BUTTON_GUIDE;
    const pins = blinkPins(g.plan, SIM_BOARD_PROFILE as never, g.alive.ledRef, g.alive.buttonRef);
    expect(pins).toEqual({ led: { label: "D26", gpio: 26 }, button: { label: "D27", gpio: 27 } });
  });
  it("returns null when the LED does not reach a GPIO", () => {
    const g = BLINK_BUTTON_GUIDE;
    expect(blinkPins({ ...g.plan, connections: [] as never }, SIM_BOARD_PROFILE as never, "LED1", "SW1")).toBeNull();
  });
});
