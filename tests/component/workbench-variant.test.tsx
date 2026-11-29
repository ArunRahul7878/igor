// @vitest-environment jsdom
/**
 * Builds the bench used to refuse (brief bench3, task 4): a part with several versions asks which one
 * (the same question /check asks, from the card's own variants), then the bench is set out; a part whose
 * footprint nobody has measured is refused in one sentence with a link to a build that works.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";

vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams("") }));

import BenchPage from "../../app/bench/bench-page";

afterEach(() => {
  cleanup();
  window.localStorage.clear();
});

describe("Workbench: builds that needed a choice or a measurement", () => {
  it("weather-station asks which version of the display, then sets out the bench", async () => {
    render(<BenchPage id="weather-station" />);
    await act(async () => {});
    expect(screen.getByText(/which version of a part you have/i)).toBeTruthy();
    const radios = screen.getAllByRole("radio");
    expect(radios.length).toBeGreaterThanOrEqual(2);
    expect(screen.queryByTestId("board")).toBeNull();
    fireEvent.click(radios[0]);
    await act(async () => {});
    expect(screen.getByTestId("board")).toBeTruthy();
    expect(document.querySelector("[data-item]")).not.toBeNull();
  });

  it.each(["servo-pot", "loadcell-scale"])("%s is refused in one sentence about the hand measurement, with a link to a build that works", async (id) => {
    render(<BenchPage id={id} />);
    await act(async () => {});
    const alert = screen.getByRole("alert");
    expect(alert.querySelectorAll("li").length).toBe(1);
    expect(alert.textContent).toMatch(/someone needs to measure the real part first/);
    expect(screen.getByRole("link", { name: /Blink \+ button bench/ }).getAttribute("href")).toBe("/bench/blink-button");
  });
});
