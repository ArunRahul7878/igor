// @vitest-environment jsdom
/**
 * The Workbench on Blink + button at 390 px (brief workbench): taps go through
 * the real tap path (a click on the board at the hole's drawn position).
 */
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";

vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams("") }));

import BenchPage from "../../app/bench/bench-page";
import { holeXY } from "../../src/render/breadboard/geometry";

const W = 390;
const H = 430;

beforeAll(() => {
  // jsdom has no layout: give every element the phone board's size so the drawing maps taps the way a phone does.
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(
    () => ({ x: 0, y: 0, left: 0, top: 0, width: W, height: H, right: W, bottom: H, toJSON: () => ({}) }) as DOMRect,
  );
});

afterEach(() => {
  cleanup();
  window.localStorage.clear();
});

function board(): HTMLElement {
  return screen.getByTestId("board");
}

/** Clicks the board where `hole` is drawn under the current camera. */
function tapHole(hole: string): void {
  const [cx, cy, cw] = (board().dataset.camera ?? "").split(",").map(Number);
  const s = W / cw;
  const p = holeXY(hole);
  fireEvent.click(board(), { clientX: (p.x - cx) * s, clientY: (p.y - cy) * s });
}

function pick(id: string): void {
  const chip = document.querySelector(`[data-item="${id}"]`);
  if (chip === null) throw new Error(`no tray chip ${id}`);
  fireEvent.click(chip);
}

const tapButton = (name: string | RegExp) => fireEvent.click(screen.getByRole("button", { name }));
const reaction = () => screen.getByTestId("reaction").textContent ?? "";

/** The planned build of the fixed Blink + button plan (from the planner; see the property tests for every build). */
const PLAN: Record<string, string[]> = {
  "wire:W01": ["A.f14", "A.L-13"],
  "part:LED1": ["A.e16"],
  "part:R1": ["A.f16"],
  "wire:W02": ["A.g20", "A.a16"],
  "wire:W03": ["A.a17", "A.L-17"],
  "wire:W04": ["A.f9", "A.g16"],
  "part:SW1": ["A.e19"],
  "wire:W05": ["A.a19", "A.f10"],
  "wire:W06": ["A.a21", "A.L-21"],
};

async function start() {
  render(<BenchPage id="blink-button" />);
  await act(async () => {});
}

describe("Workbench, Blink + button, 390 px", () => {
  it("a full correct build tapped out of order ends complete, passes every check and comes alive", async () => {
    await start();
    expect(screen.getByText(/Tap a part or wire below/)).toBeTruthy();
    const order = ["wire:W06", "part:SW1", "wire:W03", "part:R1", "wire:W05", "wire:W02", "part:LED1", "wire:W01", "wire:W04"];
    for (const id of order) {
      pick(id);
      for (const h of PLAN[id]) tapHole(h);
      expect(reaction()).toMatch(/Right where it goes/);
      const ok = screen.queryByRole("button", { name: "OK" });
      if (ok !== null) fireEvent.click(ok);
    }
    expect(screen.getByText("Everything is in, and it matches the plan")).toBeTruthy();
    tapButton("Ready to power?");
    expect(screen.getByTestId("power-summary").textContent).toMatch(/Every check passes/);
    tapButton("Plug in USB");
    expect(screen.getByText(/It's alive!/)).toBeTruthy();
    expect(screen.getByTestId("run-state").textContent).toMatch(/LED: off/);
    const hold = screen.getByRole("button", { name: /Hold push button/ });
    fireEvent.pointerDown(hold);
    expect(screen.getByTestId("run-state").textContent).toMatch(/LED: lit/);
  });

  it("a wrong placement gets IGOR's reaction, and Move it puts it right", async () => {
    await start();
    pick("part:LED1");
    tapHole("A.e17");
    expect(reaction()).toMatch(/This puts the LED's long leg \(\+\) on GND/);
    expect(screen.getByText(/that would harm a part/i)).toBeTruthy();
    tapButton("Move it");
    expect(screen.getByText(/The green strip is where it should go/)).toBeTruthy();
    tapHole("A.e16");
    expect(reaction()).toMatch(/Right where it goes/);
  });

  it("a hole in the same strip is accepted and said so", async () => {
    await start();
    pick("wire:W02");
    tapHole("A.h20");
    tapHole("A.b16");
    expect(reaction()).toBe("Same strip, same connection. Fine.");
  });

  it("the inspector opens on a part, a wire and an ESP32 pin", async () => {
    await start();
    pick("part:R1");
    tapHole("A.f16");
    tapButton("OK");
    pick("wire:W04");
    tapHole("A.f9");
    tapHole("A.g16");
    tapButton("OK");
    tapHole("A.f20");
    expect(screen.getByTestId("inspect-title").textContent).toMatch(/^Resistor/);
    expect(document.body.textContent).toMatch(/→ pin D26/);
    tapButton("Close");
    // The wire's middle, between its two ends.
    const [cx, cy, cw] = (board().dataset.camera ?? "").split(",").map(Number);
    const a = holeXY("A.f9");
    const b = holeXY("A.g16");
    const s = W / cw;
    fireEvent.click(board(), { clientX: ((a.x + b.x) / 2 - cx) * s, clientY: ((a.y + b.y) / 2 - cy) * s });
    expect(screen.getByTestId("inspect-title").textContent).toBe("White wire");
    expect(screen.getByText(/The plan joins pin D26 to one leg of the resistor/)).toBeTruthy();
    expect(screen.getByText(/Part of IGOR's fix/)).toBeTruthy();
    tapButton("Close");
    tapHole("A.j12");
    expect(screen.getByTestId("inspect-title").textContent).toBe("Pin D12");
    expect(screen.getByText(/A boot pin/)).toBeTruthy();
    expect(screen.getByText(/IGOR kept it free/)).toBeTruthy();
  });

  it("the meter reads two holes on the bench as built", async () => {
    await start();
    pick("part:R1");
    tapHole("A.f16");
    tapButton("Meter");
    tapHole("A.h16");
    tapHole("A.h20");
    expect(screen.getByTestId("meter-reading").textContent).toMatch(/No beep/);
    fireEvent.click(screen.getByRole("button", { name: "Ω" }));
    expect(screen.getByTestId("meter-reading").textContent).toBe("220 Ω");
    expect(screen.getByText(/Meter \(simulated\)/)).toBeTruthy();
  });
});
