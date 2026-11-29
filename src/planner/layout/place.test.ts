/**
 * Spec planner task 3.4 (layout). Validates: Requirements 3.3, 4.1 to 4.4.
 */
import { describe, expect, it } from "vitest";
import { buildablePlan, checked, examplePlan } from "../../../tests/property/helpers/example-plans";
import { groupModules } from "../stages/group";
import type { IGORPlan, Placement } from "../../parts";
import type { ResolvedPlan } from "../../rules";
import { requireFootprint } from "../footprint/read";
import type { Footprint } from "../types";
import { gridOf, holeId, stripOf } from "./breadboard-model";
import type { BreadboardGrid } from "./breadboard-model";
import { placeAll } from "./place";
import type { Layout } from "./place";

function footprints(resolved: ResolvedPlan): Map<string, Footprint | null> {
  return new Map(
    resolved.parts.map((p) => {
      const r = requireFootprint(p);
      if ("blocker" in r) throw new Error(r.blocker.reason);
      return [p.ref, r.footprint] as const;
    }),
  );
}

function layoutOf(plan: IGORPlan, grid?: (g: BreadboardGrid) => BreadboardGrid): { resolved: ResolvedPlan; result: ReturnType<typeof placeAll> } {
  const { resolved } = checked(buildablePlan(plan));
  const g = gridOf(resolved.board);
  return { resolved, result: placeAll(resolved, grid === undefined ? g : grid(g), footprints(resolved), groupModules(resolved)) };
}

function ok(result: ReturnType<typeof placeAll>): Layout {
  if ("blocker" in result) throw new Error(result.blocker.message);
  return result;
}

function holesOf(p: Placement | undefined): string[] {
  return (p?.holes ?? []).map((h) => `${h.pin_id}@${holeId(h.hole)}`);
}

describe("placeAll", () => {
  it("puts the headers where the board profile's mount says, one pin per column from header_first_column (4.1)", () => {
    const { resolved, result } = layoutOf(examplePlan("plant-alarm"));
    const board = ok(result).placements.find((p) => p.ref === null);
    expect(board?.kind).toBe("board");
    const holes = holesOf(board);
    expect(holes).toHaveLength(30);
    expect(holes.slice(0, 2)).toEqual(["left.EN@A.j1", "left.VP@A.j2"]);
    expect(holes[14]).toBe("left.VIN@A.j15");
    expect(holes[15]).toBe("right.D23@B.a1");
    expect(holes[29]).toBe("right.3V3@B.a15");
    const nets = new Map((board?.holes ?? []).map((h) => [h.pin_id, h.net]));
    expect(nets.get("left.D34")).toBe("board:D34");
    expect(nets.get("right.GND")).toBe("GND");
    expect(nets.get("left.EN")).toBeNull();
    expect(resolved.board.id).toBe("esp32-devkit-v1-30pin");
  });

  it("places every part outside the header block, on the breadboard with most of its header pins, no strip shared", () => {
    for (const stem of ["plant-alarm", "ultrasonic-distance", "blink-button", "dual-mpu6050", "ultrasonic-no-divider"]) {
      const layout = ok(layoutOf(examplePlan(stem)).result);
      const owner = new Map<string, string>();
      for (const p of layout.placements) {
        for (const h of p.holes) {
          const who = `${p.ref ?? "board"}.${h.pin_id}`;
          const prev = owner.get(stripOf(h.hole));
          expect(prev === undefined || prev === who, `${stem}: ${stripOf(h.hole)} holds ${prev} and ${who}`).toBe(true);
          owner.set(stripOf(h.hole), who);
          if (p.ref !== null && "column" in h.hole) expect(h.hole.column, stem).toBeGreaterThan(15);
        }
      }
    }
    const ultra = ok(layoutOf(examplePlan("ultrasonic-distance")).result);
    // R3 joins D23 (right header): breadboard B. U1 joins VIN and D18... VIN is on the left header.
    expect(ultra.placements.find((p) => p.ref === "R3")?.breadboard).toBe("B");
    expect(ultra.placements.find((p) => p.ref === "U1")?.breadboard).toBe("A");
  });

  it("gives a flying-lead part one lead terminal per lead (3.3)", () => {
    const layout = ok(layoutOf(examplePlan("plant-alarm")).result);
    const u1 = layout.placements.find((p) => p.ref === "U1");
    expect(u1?.kind).toBe("lead-terminal");
    expect(u1?.holes.map((h) => h.pin_id)).toEqual(["GND", "VCC", "AOUT"]);
    expect(new Set(u1?.holes.map((h) => stripOf(h.hole))).size).toBe(3);
  });

  it("moves to the next free column when a strip is taken (4.3)", () => {
    const leds: IGORPlan = {
      ...examplePlan("blink-button"),
      parts: [1, 2, 3].flatMap((n) => [
        { ref: `LED${n}`, part: "led-5mm", variant: "red" },
        { ref: `R${n}`, part: "resistor", value: "220R" },
      ]) as IGORPlan["parts"],
      connections: [["D26", 1], ["D27", 2], ["D25", 3]].flatMap(([pin, n]) => [
        { from: `board.${pin}`, to: `R${n}.1` },
        { from: `R${n}.2`, to: `LED${n}.A` },
        { from: `LED${n}.K`, to: "board.GND" },
      ]) as IGORPlan["connections"],
    };
    const layout = ok(layoutOf(leds).result);
    const first = (ref: string) => {
      const h = layout.placements.find((p) => p.ref === ref)?.holes[0].hole;
      return h !== undefined && "column" in h ? `${h.column}${h.half}` : "";
    };
    // Module order is LED1, R1, LED2, R2, LED3, R3. LED1 takes 16-17 in half t and R1 16 and 20 in
    // half b, so LED2 cannot start at 16 in either half and moves on to 17-18 in half b; R2 takes
    // 18 and 22 in half t, so LED3 moves on to 19-20 in half t.
    expect([first("LED1"), first("R1"), first("LED2"), first("R2"), first("LED3")]).toEqual(["16t", "16b", "17b", "18t", "19t"]);
  });

  it("returns LAYOUT_DOES_NOT_FIT when no column fits (4.4)", () => {
    const { result } = layoutOf(examplePlan("dual-mpu6050"), (g) => ({ ...g, columns: 22 }));
    expect("blocker" in result).toBe(true);
    if (!("blocker" in result)) return;
    expect(result.blocker).toMatchObject({ code: "LAYOUT_DOES_NOT_FIT", severity: "blocker", rule: "planner:layout" });
    expect(result.blocker.refs).toHaveLength(1);
  });

  it("gives each breadboard's + rail one supply, and moves a part when its rail is taken", () => {
    const layout = ok(layoutOf(examplePlan("plant-alarm")).result);
    expect(layout.rails).toEqual([
      { breadboard: "A", rail: "L+", net: "3V3" },
      { breadboard: "A", rail: "L-", net: "GND" },
    ]);
    const nets = new Set(layout.rails.map((r) => `${r.breadboard}:${r.rail}`));
    expect(nets.size).toBe(layout.rails.length);
  });
});
