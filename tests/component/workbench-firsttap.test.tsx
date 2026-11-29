// @vitest-environment jsdom
/**
 * A hole already drawn at 32 px or more is picked by the first probe tap; on a small view the first tap only
 * zooms (the second picks). The same build, the same meter, two frame widths.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";

vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams("") }));

import BenchPage from "../../app/bench/bench-page";
import { holeXY, PITCH } from "../../src/render/breadboard/geometry";
import type { IGORPlan } from "../../src/parts";
import { planVerdict } from "../../src/render/plan-verdict";
import { plannedBuild } from "../../src/render/planner-guide";
import { MIN_HOLE_PX, pitchPx } from "../../src/render/workbench/frame";
import { benchSpec, occupant, plannedAll, stripHoles } from "../../src/render/workbench";
import type { BenchSpec } from "../../src/render/workbench";
import { EXAMPLES } from "../../app/check/examples";
import { context } from "../../app/check/library";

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

let W = 390;
let H = 430;
afterEach(() => {
  cleanup();
  window.localStorage.clear();
  vi.restoreAllMocks();
});

const board = () => screen.getByTestId("board");
function camera(): [number, number, number] {
  const [x, y, w] = (board().dataset.camera ?? "").split(",").map(Number);
  return [x, y, w];
}
function tapHole(hole: string): void {
  const [cx, cy, cw] = camera();
  const s = W / cw;
  const p = holeXY(hole);
  fireEvent.click(board(), { clientX: (p.x - cx) * s, clientY: (p.y - cy) * s });
}

async function metered(scale: number) {
  W = 390 * scale;
  H = 430 * scale;
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(
    () => ({ x: 0, y: 0, left: 0, top: 0, width: W, height: H, right: W, bottom: H, toJSON: () => ({}) }) as DOMRect,
  );
  render(<BenchPage id="blink-button" />);
  await act(async () => {});
  const r1 = SPEC.items.find((i) => i.kind === "part" && i.ref === "R1");
  if (r1 === undefined || r1.kind !== "part") throw new Error("no R1");
  const chip = document.querySelector(`[data-item="${r1.id}"]`);
  if (chip === null) throw new Error("no chip");
  fireEvent.click(chip);
  tapHole(r1.legs[0].hole);
  fireEvent.click(screen.getByRole("button", { name: "Meter" }));
  // Two free holes beside the resistor's two legs, each in the leg's strip.
  const all = { [r1.id]: plannedAll(SPEC)[r1.id] };
  return r1.legs.map((l) => stripHoles(SPEC, l.hole).find((x) => occupant(SPEC, all, x) === null) as string);
}

describe("The first probe tap", () => {
  it("picks the hole at once when the view already gives a hole 32 px (the same phone shape drawn 6.5 times larger)", async () => {
    const [a, b] = await metered(6.5);
    expect(pitchPx({ x: 0, y: 0, w: camera()[2], h: 1 }, W)).toBeGreaterThanOrEqual(MIN_HOLE_PX);
    tapHole(a);
    tapHole(b);
    expect(screen.getByTestId("meter-reading").textContent).toMatch(/220 Ω, no beep/);
  });

  it("only zooms on a phone: one tap on each hole reads nothing yet", async () => {
    const [a, b] = await metered(1);
    expect(pitchPx({ x: 0, y: 0, w: camera()[2], h: 1 }, W)).toBeLessThan(MIN_HOLE_PX);
    expect(PITCH).toBeGreaterThan(0);
    tapHole(a);
    tapHole(b);
    expect(screen.queryByTestId("meter-reading")?.textContent ?? "").not.toMatch(/220/);
  });
});
