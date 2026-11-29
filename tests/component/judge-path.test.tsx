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
  it("test, wrong reading, follow the cause, fix, re-test, plug in, alive: seven taps", async () => {
    const user = userEvent.setup();
    render(<PreviewClient />);
    let taps = 0;
    const tap = async (name: string | RegExp) => {
      taps++;
      await user.click(screen.getByRole("button", { name }));
    };

    expect(screen.getByRole("radio", { name: /No hardware/ }).getAttribute("aria-checked")).toBe("true");
    expect(coach()).toMatch(/Next: meter check/);
    await tap("Next: meter check");

    // Open-when-released passes even with the fault.
    expect(reading()).toBe("OL");
    expect(coach()).toMatch(/Tap “Next”/);
    await tap(/^Next/);

    // Pressed-button gate: the purple wire is one row off, so no beep.
    expect(reading()).toBe("OL");
    expect(screen.getByText(/Wrong reading/)).toBeTruthy();
    expect(coach()).toMatch(/Not what I expected/);
    await tap("Not what I expected");

    expect(screen.getByText(/this is it/)).toBeTruthy();
    expect(coach()).toMatch(/Fix it/);
    await tap("Fix it");
    await tap("Re-test");

    expect(reading()).toBe("0.0 Ω");
    expect(screen.getByText(/Pass: the reading matches/)).toBeTruthy();
    await tap("Next: power");
    expect(coach()).toMatch(/Run it/);
    await tap("Run it");

    expect(coach()).toMatch(/It's alive!/);
    expect(taps).toBeLessThan(10);
  });
});
