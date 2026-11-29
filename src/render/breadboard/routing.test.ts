import { describe, expect, it } from "vitest";
import { crosses, exitPoint, labelSpot, laneRoute, routeWire } from "./routing";

const body = { x: 40, y: 40, w: 20, h: 20 };

function crossesAny(path: { x: number; y: number }[], b: typeof body): boolean {
  return path.some((p, i) => i + 1 < path.length && crosses(p, path[i + 1], { x: b.x + 1, y: b.y + 1, w: b.w - 2, h: b.h - 2 }));
}

describe("wire routing", () => {
  it("keeps a straight wire straight when nothing is in the way", () => {
    expect(routeWire({ x: 0, y: 0 }, { x: 100, y: 0 }, [body], 5)).toEqual([{ x: 0, y: 0 }, { x: 100, y: 0 }]);
  });

  it("bends round a body the straight wire would cross", () => {
    const path = routeWire({ x: 0, y: 50 }, { x: 100, y: 50 }, [body], 5);
    expect(path.length).toBeGreaterThan(2);
    expect(crossesAny(path, body)).toBe(false);
  });

  it("ignores the body a wire ends in", () => {
    expect(routeWire({ x: 0, y: 50 }, { x: 50, y: 50 }, [body], 5)).toHaveLength(2);
  });

  it("goes round two bodies in a row", () => {
    const other = { x: 40, y: 0, w: 20, h: 38 };
    const path = routeWire({ x: 0, y: 30 }, { x: 100, y: 30 }, [body, other], 5);
    expect(crossesAny(path, body)).toBe(false);
    expect(crossesAny(path, other)).toBe(false);
  });

  it("puts a number on clear background, off bodies and other numbers", () => {
    const path = [{ x: 0, y: 50 }, { x: 100, y: 50 }];
    const spot = labelSpot(path, 5, [{ x: 40, y: 40, w: 20, h: 20 }], [], []);
    expect(spot.y).toBe(50);
    expect(spot.x < 35 || spot.x > 65).toBe(true);
    const second = labelSpot(path, 5, [], [spot], []);
    expect(Math.abs(second.x - spot.x)).toBeGreaterThan(10);
  });

  it("names where a path leaves a crop", () => {
    const path = [{ x: 0, y: 0 }, { x: 100, y: 0 }];
    const e = exitPoint(path, { x: -10, y: -10, w: 60, h: 20 }, 2);
    expect(e?.outsideEnd).toBe(1);
    expect(e?.at.x).toBeGreaterThan(40);
    expect(e?.at.x).toBeLessThanOrEqual(48);
    expect(exitPoint(path, { x: -10, y: -10, w: 200, h: 20 }, 2)).toBeNull();
  });

  it("lays a long diagonal along a free lane, never over a hole in use", () => {
    const a = { x: 0, y: 200 };
    const b = { x: 60, y: 0 };
    const lanes = { xs: [5, 35, 55], blocked: [{ x: 5, y: 100 }], along: 100, across: 30, reach: 4 };
    const path = laneRoute(a, b, [], lanes);
    // Lane 5 would lie over the hole in use at (5, 100); lane 35 is the shortest free one.
    expect(path).toEqual([a, { x: 35, y: 200 }, { x: 35, y: 0 }, b]);
    expect(routeWire(a, b, [], 5, [], lanes)).toEqual(path);
    // A short or nearly straight wire is not laid in a lane.
    expect(laneRoute(a, { x: 0, y: 0 }, [], lanes)).toBeNull();
    expect(laneRoute(a, { x: 60, y: 150 }, [], lanes)).toBeNull();
  });
});
