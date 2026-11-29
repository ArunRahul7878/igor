/**
 * Framing the bench for a thumb (brief bench3, task 3). Pure geometry: drawing points from
 * `breadboard/geometry.ts`, no electrical logic.
 *
 * On a phone the whole two-breadboard view is on screen and a hole is a few pixels across. The
 * person does not pan or zoom by hand: whenever there is something to tap for (a tray item is
 * selected, or the meter is on) the view frames itself so that one hole pitch is at least
 * `MIN_HOLE_PX` CSS pixels, and a tap lands on the nearest hole within that reach.
 */
import { cameraFrame, holeXY, PITCH } from "../breadboard/geometry";
import type { Box, Point } from "../breadboard/geometry";
import type { BreadboardGrid } from "../../planner";

/** The smallest tap area, in CSS pixels, the framed view gives one hole. */
export const MIN_HOLE_PX = 32;

/** Pixels one hole pitch takes when `camera` is drawn across `frameW` CSS pixels. */
export function pitchPx(camera: Box, frameW: number): number {
  return (PITCH * frameW) / camera.w;
}

/**
 * A view with at least `MIN_HOLE_PX` per hole pitch around `focus`. A `natural` view that is already
 * that large is kept. When `focus` does not fit the largest such window, the window is centred on
 * `prefer` (the next place a tap is wanted), else on the middle of `focus`.
 */
export function tapFrame(grid: BreadboardGrid, natural: Box, focus: Box, prefer: Point | null, frame: { w: number; h: number }): Box {
  if (pitchPx(natural, frame.w) >= MIN_HOLE_PX) return natural;
  const aspect = frame.w / Math.max(1, frame.h);
  const w = (PITCH * frame.w) / MIN_HOLE_PX;
  const h = w / aspect;
  const fits = focus.w <= w && focus.h <= h;
  const c = fits || prefer === null ? { x: focus.x + focus.w / 2, y: focus.y + focus.h / 2 } : prefer;
  return cameraFrame(grid, { x: c.x - w / 2, y: c.y - h / 2, w, h }, aspect, w, h);
}

/** The drawing point of a hole id. */
export const pointOf = (hole: string): Point => holeXY(hole);
