// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams("demo=judge") }));

import PreviewClient from "../../app/build/preview/preview-client";
import BuildPage from "../../app/build/build-page";

afterEach(cleanup);

const reading = () => screen.getByTestId("meter-reading").textContent;
const coach = () => screen.getByRole("status").textContent ?? "";

describe("30-second judge path", () => {
  it("planner guide: wrong reading, follow the cause, fix, re-test, plug in, alive: under ten taps", async () => {
    const user = userEvent.setup();
    render(<PreviewClient />);
    let taps = 0;
    const tap = async (name: string | RegExp) => {
      taps++;
      await user.click(screen.getByRole("button", { name }));
    };

    expect(screen.getByRole("radio", { name: /No hardware/ }).getAttribute("aria-checked")).toBe("true");
    // The planner's first fault in rank order that a check of the last stage catches: the ground
    // feeder wire is missing, so the push button's other side does not reach GND: no beep.
    expect(reading()).toBe("OL");
    expect(screen.getByText(/Wrong reading/)).toBeTruthy();
    expect(coach()).toMatch(/Caught before power: IGOR expected a beep/);
    expect(coach()).toMatch(/Not what I expected/);
    await tap("Not what I expected");

    // The cause walk-through is the planner's fault signature; the first cause is the real one.
    expect(screen.getByText(/this is it/)).toBeTruthy();
    expect(screen.getByText(/The black wire from the board's GND pin to the − rail \(blue line\) is missing\./)).toBeTruthy();
    expect(coach()).toMatch(/Fix it/);
    await tap("Fix it");
    await tap("Re-test");

    expect(reading()).toBe("0.0 Ω");
    expect(screen.getByText(/Pass: the reading matches/)).toBeTruthy();
    expect(coach()).toMatch(/Tap “Next”/);
    // The button's checks share one screen, each with its own reading; with the wire back all pass.
    expect(within(screen.getByRole("list", { name: /Checks on this screen/ })).getAllByText("pass").length).toBe(3);
    await tap("Next: meter check");
    // The isolation checks left in this stage share the next screen, and pass.
    expect(reading()).toBe("OL");
    expect(screen.getByText(/Pass: the reading matches/)).toBeTruthy();
    await tap("Next: power");
    // Power goes on with the board's self-test of the button.
    expect(screen.getByText(/Plug in USB now/)).toBeTruthy();
    expect(coach()).toMatch(/power is safe now/);
    expect(coach()).toMatch(/Run it/);
    await tap("Run it");

    expect(coach()).toMatch(/It's alive!/);
    expect(taps).toBeLessThan(10);
  });
});

describe("30-second judge path on the plant alarm", () => {
  it("/build/plant-alarm?demo=judge: the soil sensor's signal wire left out is caught before power, then alive: under ten taps", async () => {
    const user = userEvent.setup();
    render(<BuildPage id="plant-alarm" />);
    let taps = 0;
    const tap = async (name: string | RegExp) => {
      taps++;
      await user.click(screen.getByRole("button", { name }));
    };
    // The planner's first fault in rank order that a check of the last stage catches: the soil
    // sensor's AOUT wire to D34 is missing, so its continuity check reads open.
    expect(reading()).toBe("OL");
    expect(coach()).toMatch(/Caught before power: IGOR expected a beep/);
    await tap("Not what I expected");
    expect(screen.getByText(/this is it/)).toBeTruthy();
    await tap("Fix it");
    await tap("Re-test");
    expect(reading()).toBe("0.0 Ω");
    expect(screen.getByText(/Pass: the reading matches/)).toBeTruthy();
    await tap("Next: meter check");
    // The lab has no model of what is inside the soil sensor, but the build is the planned build on every net
    // these isolation checks reach, so they take the reading a healthy build gives (flagged as assumed).
    expect(reading()).toBe("OL");
    expect(screen.queryByText(/IGOR cannot simulate this check yet/)).toBeNull();
    expect(screen.getByText(/Pass: the reading matches/)).toBeTruthy();
    await tap("Next: power");
    expect(screen.getByText(/Plug in USB now/)).toBeTruthy();
    await tap("Run it");
    expect(coach()).toMatch(/It's alive!/);
    expect(taps).toBeLessThan(10);
  });
});
