// @vitest-environment jsdom
/**
 * Phone tap targets (brief bench3, task 3): at 390 px wide, with a tray item selected the view frames
 * itself so one hole pitch is at least 32 CSS px, and every item of Blink + button is placed by taps alone
 * (no pan, no zoom gesture). The drawing is mapped the way a phone maps it: a click at the hole's drawn position.
 */
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";

vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams("") }));

import BenchPage from "../../app/bench/bench-page";
import { holeXY, PITCH } from "../../src/render/breadboard/geometry";
import type { IGORPlan } from "../../src/parts";
import { planVerdict } from "../../src/render/plan-verdict";
import { plannedBuild } from "../../src/render/planner-guide";
import { benchSpec } from "../../src/render/workbench";
import type { BenchSpec } from "../../src/render/workbench";
import { MIN_HOLE_PX } from "../../src/render/workbench/frame";
import { EXAMPLES } from "../../app/check/examples";
import { context } from "../../app/check/library";

// A phone is 390 x 844; the board area above the tray and the buttons is about 390 x 430 of it.
const W = 390;
const H = 430;

beforeAll(() => {
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(
    () => ({ x: 0, y: 0, left: 0, top: 0, width: W, height: H, right: W, bottom: H, toJSON: () => ({}) }) as DOMRect,
  );
});
afterEach(() => {
  cleanup();
  window.localStorage.clear();
});

const SPEC: BenchSpec = (() => {
  const ex = EXAMPLES.find((e) => e.id === "blink-button");
  if (ex === undefined) throw new Error("no blink-button example");
  const plan = planVerdict(ex.plan as IGORPlan, context).plan;
  const built = plannedBuild("blink-button", plan, context);
  if (!built.ok) throw new Error(built.sentences.join(" "));
  const s = benchSpec("blink-button", plan, built.build.planner, context);
  if (!s.ok) throw new Error(s.reason);
  return s.spec;
})();

const board = () => screen.getByTestId("board");
const camera = () => (board().dataset.camera ?? "").split(",").map(Number) as [number, number, number, number];

/** Taps `hole` where it is drawn now; the view must show it, at a hole pitch of at least MIN_HOLE_PX. */
function tapHole(hole: string): void {
  const [cx, cy, cw, ch] = camera();
  const s = W / cw;
  expect(PITCH * s, `hole pitch in px while tapping ${hole}`).toBeGreaterThanOrEqual(MIN_HOLE_PX - 0.01);
  const p = holeXY(hole);
  expect(p.x, `${hole} inside the view (x)`).toBeGreaterThanOrEqual(cx);
  expect(p.x, `${hole} inside the view (x)`).toBeLessThanOrEqual(cx + cw);
  expect(p.y, `${hole} inside the view (y)`).toBeGreaterThanOrEqual(cy);
  expect(p.y, `${hole} inside the view (y)`).toBeLessThanOrEqual(cy + ch);
  fireEvent.click(board(), { clientX: (p.x - cx) * s, clientY: (p.y - cy) * s });
}

function pick(id: string): void {
  const chip = document.querySelector(`[data-item="${id}"]`);
  if (chip === null) throw new Error(`no tray chip ${id}`);
  fireEvent.click(chip);
}

async function start() {
  render(<BenchPage id="blink-button" />);
  await act(async () => {});
}

describe("Workbench on a phone: the view frames itself for the next tap", () => {
  it("Show me where: every item of blink-button is placed by taps alone, every tap at 32 px or more a hole", async () => {
    await start();
    const whole = camera();
    expect(W / whole[2] * PITCH, "whole-board view is small").toBeLessThan(MIN_HOLE_PX);
    for (const item of SPEC.items) {
      pick(item.id);
      // The bench says "hole e19", never "column 19, row e".
      expect(document.body.textContent).not.toMatch(/column \d+, row [a-j]/);
      const taps = item.kind === "part" ? [item.legs[0].hole] : [item.from, item.to];
      const seen: string[] = [];
      for (const h of taps) {
        seen.push(camera().join(","));
        tapHole(h);
      }
      // A wire's second tap was framed on its own: the view moved between the two taps when the ends are far apart.
      if (item.kind === "wire" && Math.hypot(holeXY(item.from).x - holeXY(item.to).x, holeXY(item.from).y - holeXY(item.to).y) > camera()[2] / 2) {
        expect(seen[0]).not.toBe(seen[1]);
      }
      expect(screen.getByTestId("reaction").textContent).toMatch(/Right where it goes/);
      const ok = screen.queryByRole("button", { name: "OK" });
      if (ok !== null) fireEvent.click(ok);
    }
    expect(screen.getByText("Everything is in, and it matches the plan")).toBeTruthy();
    // Nothing selected: back to the whole-build view.
    expect(camera()).toEqual(whole);
  });

  it("the meter starts on the whole board; the first tap zooms to the spot, the next picks, even for two holes far apart", async () => {
    await start();
    const whole = camera();
    fireEvent.click(screen.getByRole("button", { name: "Meter" }));
    expect(camera()).toEqual(whole);
    // Far apart: the board's GND pin and a hole at the other end of the build.
    const holes = [SPEC.boardPins[0].hole, SPEC.items.flatMap((i) => (i.kind === "part" ? i.legs.map((l) => l.hole) : [i.from, i.to])).at(-1) as string];
    for (const h of holes) {
      const before = camera();
      const p = holeXY(h);
      fireEvent.click(board(), { clientX: (p.x - before[0]) * (W / before[2]), clientY: (p.y - before[1]) * (W / before[2]) });
      expect(W / camera()[2] * PITCH, "zoomed to 32 px").toBeGreaterThanOrEqual(MIN_HOLE_PX - 0.01);
      tapHole(h);
      expect(camera(), "back to the whole board after a pick").toEqual(whole);
    }
    expect(screen.getByTestId("meter-reading").textContent).not.toBe("– – –");
    fireEvent.click(screen.getByRole("button", { name: "Meter" }));
    expect(camera()).toEqual(whole);
  });

  it("Let me try: starts on the whole board and the zoom shows only the tapped spot, never the planned holes", async () => {
    await start();
    fireEvent.click(screen.getByRole("checkbox", { name: "Show me where" }));
    const whole = camera();
    for (const item of SPEC.items) {
      pick(item.id);
      expect(camera(), `whole board while ${item.id} is selected, before any tap`).toEqual(whole);
      const taps = item.kind === "part" ? [item.legs[0].hole] : [item.from, item.to];
      for (const h of taps) {
        const before = camera();
        const p = holeXY(h);
        fireEvent.click(board(), { clientX: (p.x - before[0]) * (W / before[2]), clientY: (p.y - before[1]) * (W / before[2]) });
        tapHole(h);
      }
      expect(screen.getByTestId("reaction").textContent).toMatch(/Right where it goes/);
      const ok = screen.queryByRole("button", { name: "OK" });
      if (ok !== null) fireEvent.click(ok);
    }
  });
});
