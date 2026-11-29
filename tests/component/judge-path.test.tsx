// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams("demo=judge") }));

import PreviewClient from "../../app/build/preview/preview-client";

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
    // The two isolation checks left in this stage pass.
    await tap("Next: meter check");
    expect(reading()).toBe("OL");
    expect(screen.getByText(/Pass: the reading matches/)).toBeTruthy();
    await tap("Next: meter check");
    expect(screen.getByText(/Pass: the reading matches/)).toBeTruthy();
    await tap("Next: power");
    expect(coach()).toMatch(/power is safe now/);
    await tap(/^Next$/);
    expect(coach()).toMatch(/Run it/);
    await tap("Run it");

    expect(coach()).toMatch(/It's alive!/);
    expect(taps).toBeLessThan(10);
  });
});
