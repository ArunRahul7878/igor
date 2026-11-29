/**
 * What a tap on the drawing touches (brief workbench). Pure geometry: drawing
 * points from `breadboard/geometry.ts`, no electrical logic.
 */
import { holeXY, nearestHole, PITCH } from "../breadboard/geometry";
import type { Point } from "../breadboard/geometry";
import type { BenchSpec } from "./spec";
import type { Placed } from "./state";
import { holesOf, isWirePlaced } from "./state";

export type Hit = { kind: "item"; id: string } | { kind: "pin"; id: string } | { kind: "hole"; hole: string };

function segDist(p: Point, a: Point, b: Point): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

/** The hole nearest a point, with a reach generous enough for a thumb. */
export function tapHole(spec: BenchSpec, p: Point, reach = 0.95): string | null {
  return nearestHole(spec.grid, p, reach * PITCH);
}

/**
 * What a tap at `p` touches among the drawn items (`drawn`: item id to where it is
 * drawn): a part's leg or body, a wire, a board pin, else the nearest hole.
 */
export function hitTest(spec: BenchSpec, drawn: Readonly<Record<string, Placed>>, p: Point): Hit | null {
  let best: Hit | null = null;
  let bestD = Infinity;
  const offer = (h: Hit, d: number, limit: number) => {
    if (d <= limit * PITCH && d < bestD) {
      best = h;
      bestD = d;
    }
  };
  for (const [id, at] of Object.entries(drawn)) {
    const pts = holesOf(at).map(holeXY);
    for (const q of pts) offer({ kind: "item", id }, Math.hypot(p.x - q.x, p.y - q.y), 0.65);
    if (isWirePlaced(at)) offer({ kind: "item", id }, segDist(p, pts[0], pts[1]) + 0.15 * PITCH, 0.75);
    else for (let i = 1; i < pts.length; i++) offer({ kind: "item", id }, segDist(p, pts[i - 1], pts[i]) + 0.1 * PITCH, 0.7);
  }
  for (const pin of spec.boardPins) {
    const q = holeXY(pin.hole);
    offer({ kind: "pin", id: pin.id }, Math.hypot(p.x - q.x, p.y - q.y) + 0.05 * PITCH, 0.9);
  }
  const found = best as Hit | null;
  if (found !== null) return found;
  const hole = tapHole(spec, p);
  return hole === null ? null : { kind: "hole", hole };
}
