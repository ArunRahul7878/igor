// @vitest-environment jsdom
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AiProgress, aiProgressPercent, aiStageLabel } from "./ai-progress";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("AiProgress (FIX-ROUND-2 item 2)", () => {
  it("moves along a slowing curve during asking and never reaches 100%", () => {
    const p0 = aiProgressPercent("asking", 0);
    const p10 = aiProgressPercent("asking", 10_000);
    const p30 = aiProgressPercent("asking", 30_000);
    const p300 = aiProgressPercent("asking", 300_000);
    expect(p0).toBeGreaterThan(0);
    expect(p10).toBeGreaterThan(p0);
    expect(p30).toBeGreaterThan(p10);
    expect(p300).toBeLessThan(100);
    expect(aiProgressPercent("checking", 5_000)).toBeGreaterThan(p300);
    expect(aiProgressPercent("drawing", 5_000)).toBeGreaterThan(aiProgressPercent("checking", 5_000));
  });

  it("shows true stage labels for plan and photo jobs", () => {
    expect(aiStageLabel("plan", "asking")).toBe("Asking the AI for a plan");
    expect(aiStageLabel("part", "asking")).toBe("Reading your photos");
    expect(aiStageLabel("plan", "checking")).toBe("Checking it against IGOR's rules");
    expect(aiStageLabel("plan", "drawing")).toBe("Drawing your wiring sheets");
  });

  it("counts elapsed seconds and shows the calm notice past 25 seconds", () => {
    vi.useFakeTimers();
    const t0 = 1_700_000_000_000;
    vi.setSystemTime(t0);

    render(<AiProgress job="plan" stage="asking" startedAt={t0} testId="prog" />);
    expect(screen.getByTestId("prog-stage").textContent).toBe("Asking the AI for a plan");
    expect(screen.getByTestId("prog-elapsed").textContent).toBe("0s");
    expect(screen.getByRole("progressbar")).toBeTruthy();
    expect(screen.queryByTestId("prog-slow")).toBeNull();

    act(() => {
      vi.advanceTimersByTime(10_000);
    });
    expect(screen.getByTestId("prog-elapsed").textContent).toBe("10s");
    expect(screen.queryByTestId("prog-slow")).toBeNull();

    act(() => {
      vi.advanceTimersByTime(15_000);
    });
    expect(screen.getByTestId("prog-elapsed").textContent).toBe("25s");
    expect(screen.getByTestId("prog-slow").textContent).toBe(
      "Still working. Bigger projects take longer.",
    );

    act(() => {
      vi.advanceTimersByTime(25_000);
    });
    expect(screen.getByTestId("prog-elapsed").textContent).toBe("50s");
    expect(screen.getByTestId("prog-slow").textContent).toBe(
      "Almost there. Some AI models think for a while.",
    );
  });
});
