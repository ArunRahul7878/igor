/**
 * Wire paths that go round part bodies, and a clear spot for a wire's number.
 * Pure geometry on drawing units; no electrical logic. The planner already keeps
 * wire ends out of covered holes; this only decides how a wire is drawn between
 * its two holes, so it never crosses a body it does not end at.
 */
import type { Box, Point } from "./geometry";

/** A box shrunk by `d` on every side (a path may touch the edge of a body). */
function shrink(b: Box, d: number): Box {
  return { x: b.x + d, y: b.y + d, w: Math.max(0, b.w - 2 * d), h: Math.max(0, b.h - 2 * d) };
}

export function inside(p: Point, b: Box): boolean {
  return p.x > b.x && p.x < b.x + b.w && p.y > b.y && p.y < b.y + b.h;
}

/** True when segment p-q passes through the inside of box b (Liang-Barsky clipping). */
export function crosses(p: Point, q: Point, b: Box): boolean {
  if (b.w <= 0 || b.h <= 0) return false;
  let t0 = 0;
  let t1 = 1;
  const dx = q.x - p.x;
  const dy = q.y - p.y;
  const edges: [number, number][] = [
    [-dx, p.x - b.x],
    [dx, b.x + b.w - p.x],
    [-dy, p.y - b.y],
    [dy, b.y + b.h - p.y],
  ];
  for (const [pp, qq] of edges) {
    if (pp === 0) {
      if (qq <= 0) return false;
      continue;
    }
    const r = qq / pp;
    if (pp < 0) {
      if (r > t1) return false;
      if (r > t0) t0 = r;
    } else {
      if (r < t0) return false;
      if (r < t1) t1 = r;
    }
  }
  return t1 - t0 > 1e-6;
}

function pathCrosses(path: readonly Point[], boxes: readonly Box[]): boolean {
  for (let i = 0; i + 1 < path.length; i++) for (const b of boxes) if (crosses(path[i], path[i + 1], b)) return true;
  return false;
}

function length(path: readonly Point[]): number {
  let n = 0;
  for (let i = 0; i + 1 < path.length; i++) n += Math.hypot(path[i + 1].x - path[i].x, path[i + 1].y - path[i].y);
  return n;
}

/**
 * The path of a wire from `a` to `b` that crosses no obstacle: straight when it
 * can, else the shortest path through one or two corners just outside the
 * obstacles in the way. Obstacles holding either end are ignored (the wire
 * must reach that hole). When nothing clears every body, the path crossing
 * the fewest is used.
 */
export function routeWire(
  a: Point,
  b: Point,
  obstacles: readonly Box[],
  margin: number,
  earlier: readonly (readonly Point[])[] = [],
  lanes: Lanes | null = null,
): Point[] {
  const tight = obstacles.map((o) => shrink(o, margin * 0.15)).filter((o) => !inside(a, o) && !inside(b, o));
  const straight = [a, b];
  if (lanes !== null) {
    const laid = laneRoute(a, b, tight, lanes);
    if (laid !== null) return laid;
  }
  if (!pathCrosses(straight, tight)) return straight;
  const corners = obstacles.flatMap((o) => [margin, 1.9 * margin].flatMap((m) => {
    const x0 = o.x - m;
    const x1 = o.x + o.w + m;
    const y0 = o.y - m;
    const y1 = o.y + o.h + m;
    return [
      { x: x0, y: y0 },
      { x: x1, y: y0 },
      { x: x1, y: y1 },
      { x: x0, y: y1 },
      // Points level with each end beside the body, for a wire that runs along a row.
      { x: x0, y: a.y },
      { x: x1, y: a.y },
      { x: x0, y: b.y },
      { x: x1, y: b.y },
      { x: a.x, y: y0 },
      { x: a.x, y: y1 },
      { x: b.x, y: y0 },
      { x: b.x, y: y1 },
    ];
  })).filter((c) => !tight.some((o) => inside(c, o)));
  let best: Point[] | null = null;
  let bestLen = Infinity;
  // A detour that runs along a wire already drawn would hide it: such stretches cost extra.
  const overlap = (path: readonly Point[]): number => {
    if (earlier.length === 0) return 0;
    let n = 0;
    const total = length(path);
    const steps = Math.max(2, Math.ceil(total / 3));
    for (let i = 1; i < steps; i++) {
      const p = pointAlong(path, i / steps);
      if (earlier.some((w) => w.some((_, j) => j + 1 < w.length && distToSegment(p, w[j], w[j + 1]) < margin * 0.45))) n += 1;
    }
    return n * 4;
  };
  const consider = (path: Point[]) => {
    if (length(path) >= bestLen) return;
    const n = length(path) + overlap(path);
    if (n < bestLen - 1e-9 && !pathCrosses(path, tight)) {
      best = path;
      bestLen = n;
    }
  };
  for (const c of corners) consider([a, c, b]);
  if (best === null) for (const c of corners) for (const d of corners) if (c !== d) consider([a, c, d, b]);
  return best ?? straight;
}

/**
 * Free lanes of the board for laying a long wire as a person would: x positions between hole
 * lines (between two rows, between a rail and row a, the centre channel), the holes any step
 * uses (no wire may lie over one), and how long a diagonal may be before it is laid in a lane.
 */
export interface Lanes {
  xs: readonly number[];
  blocked: readonly Point[];
  /** A wire is laid in a lane when it runs at least this far along the columns and `across` across the rows. */
  along: number;
  across: number;
  /** A hole counts as covered when a wire passes nearer than this. */
  reach: number;
}

/**
 * A long diagonal laid along its own column to a free lane, down the lane, and across to the far
 * end, by the shortest lane that crosses no body and lies over no hole a step uses. Null when the
 * wire is not a long diagonal or no lane is free.
 */
export function laneRoute(a: Point, b: Point, bodies: readonly Box[], lanes: Lanes): Point[] | null {
  if (Math.abs(b.y - a.y) < lanes.along || Math.abs(b.x - a.x) < lanes.across) return null;
  const covers = (path: readonly Point[]) =>
    lanes.blocked.some((h) => {
      if (Math.hypot(h.x - a.x, h.y - a.y) < 1e-6 || Math.hypot(h.x - b.x, h.y - b.y) < 1e-6) return false;
      for (let i = 0; i + 1 < path.length; i++) if (distToSegment(h, path[i], path[i + 1]) < lanes.reach) return true;
      return false;
    });
  let best: Point[] | null = null;
  let bestLen = Infinity;
  for (const x of lanes.xs) {
    const path = [a, { x, y: a.y }, { x, y: b.y }, b];
    const n = length(path);
    if (n >= bestLen || pathCrosses(path, bodies) || covers(path)) continue;
    best = path;
    bestLen = n;
  }
  return best;
}

/** The point at fraction `t` of a path's length. */
export function pointAlong(path: readonly Point[], t: number): Point {
  const total = length(path);
  let left = total * t;
  for (let i = 0; i + 1 < path.length; i++) {
    const seg = Math.hypot(path[i + 1].x - path[i].x, path[i + 1].y - path[i].y);
    if (left <= seg || i + 2 === path.length) {
      const f = seg === 0 ? 0 : Math.min(1, left / seg);
      return { x: path[i].x + (path[i + 1].x - path[i].x) * f, y: path[i].y + (path[i + 1].y - path[i].y) * f };
    }
    left -= seg;
  }
  return path[0];
}

/** The point of a path nearest to `p`. */
export function nearestOnPath(path: readonly Point[], p: Point): Point {
  let best = path[0];
  let bd = Infinity;
  for (let i = 0; i + 1 < path.length; i++) {
    const a = path[i];
    const b = path[i + 1];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const l2 = dx * dx + dy * dy;
    const t = l2 === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2));
    const q = { x: a.x + t * dx, y: a.y + t * dy };
    const d = Math.hypot(p.x - q.x, p.y - q.y);
    if (d < bd) {
      bd = d;
      best = q;
    }
  }
  return best;
}

/** Where a path leaves a box: the last point (from the end inside the box) still inside it, or null when neither or both ends are inside. */
export function exitPoint(path: readonly Point[], box: Box, inset: number): { at: Point; outsideEnd: 0 | 1 } | null {
  const within = (p: Point) => p.x >= box.x + inset && p.x <= box.x + box.w - inset && p.y >= box.y + inset && p.y <= box.y + box.h - inset;
  const a = within(path[0]);
  const b = within(path[path.length - 1]);
  if (a === b) return null;
  const from = a ? 0 : 1;
  const n = 80;
  let last = from === 0 ? path[0] : path[path.length - 1];
  for (let i = 1; i <= n; i++) {
    const t = from === 0 ? i / n : 1 - i / n;
    const p = pointAlong(path, t);
    if (!within(p)) break;
    last = p;
  }
  return { at: last, outsideEnd: from === 0 ? 1 : 0 };
}

function distToSegment(p: Point, a: Point, b: Point): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const l2 = dx * dx + dy * dy;
  const t = l2 === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

/**
 * Where to put a wire's number: on its own path, as near the middle as it can,
 * where a disc of radius `r` lies on no body, no other number and no other
 * wire, and not on the wire's own ends, inside one of `zones` (the crops the
 * page draws) when given. Falls back to the clearest spot tried.
 */
export function labelSpot(
  path: readonly Point[],
  r: number,
  bodies: readonly Box[],
  taken: readonly Point[],
  otherWires: readonly (readonly Point[])[],
  zones: readonly Box[] = [],
): Point {
  const ts = [0.5, 0.42, 0.58, 0.34, 0.66, 0.26, 0.74, 0.2, 0.8, 0.14, 0.86, 0.09, 0.91];
  let best: { p: Point; score: number } | null = null;
  const ends = [path[0], path[path.length - 1]];
  const short = length(path) < 6 * r;
  // A wire too short to carry its number gets it just beside it (the caller draws a short leader).
  const candidates: { p: Point; base: number }[] = ts.map((t) => ({ p: pointAlong(path, t), base: short ? 2 : 0 }));
  if (short) {
    const a = path[0];
    const b = path[path.length - 1];
    const d = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    const n = { x: -(b.y - a.y) / d, y: (b.x - a.x) / d };
    for (const k of [2.1, 1.6])
      for (const t of [0.5, 0.3, 0.7]) {
        const m = pointAlong(path, t);
        for (const side of [1, -1]) candidates.push({ p: { x: m.x + n.x * side * k * r, y: m.y + n.y * side * k * r }, base: 0 });
      }
  }
  for (const { p, base } of candidates) {
    let score = base;
    // Off every drawn crop, the number would not be seen at all.
    if (zones.length > 0 && !zones.some((z) => p.x - r > z.x && p.x + r < z.x + z.w && p.y - r > z.y && p.y + r < z.y + z.h)) score += 20;
    for (const b of bodies) {
      const nx = Math.max(b.x, Math.min(p.x, b.x + b.w));
      const ny = Math.max(b.y, Math.min(p.y, b.y + b.h));
      if (Math.hypot(p.x - nx, p.y - ny) < r) score += 4;
    }
    for (const q of taken) if (Math.hypot(p.x - q.x, p.y - q.y) < 2.4 * r) score += 5;
    for (const e of ends) if (Math.hypot(p.x - e.x, p.y - e.y) < 1.8 * r) score += 3;
    for (const w of otherWires) {
      for (let i = 0; i + 1 < w.length; i++) if (distToSegment(p, w[i], w[i + 1]) < r) score += 2;
    }
    if (score === 0) return p;
    if (best === null || score < best.score) best = { p, score };
  }
  return best?.p ?? pointAlong(path, 0.5);
}
