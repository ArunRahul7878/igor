/**
 * Spec planner task 3.4 (wires). Validates: Requirements 4.5 to 4.7, 5.1 to 5.5.
 */
import { describe, expect, it } from "vitest";
import { buildablePlan, checked, examplePlan } from "../../../tests/property/helpers/example-plans";
import { groupModules } from "../stages/group";
import type { IGORPlan, Wire } from "../../parts";
import type { ResolvedPlan } from "../../rules";
import { requireFootprint } from "../footprint/read";
import type { Footprint } from "../types";
import { gridOf, holeId, holesOfStrip, mainHole, railHole } from "./breadboard-model";
import { placeAll } from "./place";
import type { Layout } from "./place";
import { buildWires, lengthClass } from "./wires";

function planned(plan: IGORPlan): { resolved: ResolvedPlan; layout: Layout; wires: ReturnType<typeof buildWires> } {
  const { resolved } = checked(buildablePlan(plan));
  const grid = gridOf(resolved.board);
  const fps = new Map<string, Footprint | null>(
    resolved.parts.map((p) => {
      const r = requireFootprint(p);
      if ("blocker" in r) throw new Error(r.blocker.reason);
      return [p.ref, r.footprint] as const;
    }),
  );
  const layout = placeAll(resolved, grid, fps, groupModules(resolved));
  if ("blocker" in layout) throw new Error(layout.blocker.message);
  return { resolved, layout, wires: buildWires(resolved, layout, grid, groupModules(resolved)) };
}

function wiresOf(plan: IGORPlan): Wire[] {
  const { wires } = planned(plan);
  if ("blocker" in wires) throw new Error(wires.blocker.message);
  return wires.wires;
}

const weatherVariantSet: IGORPlan = (() => {
  const plan = examplePlan("weather-station");
  return { ...plan, parts: plan.parts.map((p) => (p.ref === "DS1" ? { ...p, variant: "gnd-vcc-scl-sda" } : p)) as IGORPlan["parts"] };
})();

describe("buildWires", () => {
  it("gives one wire per connection plus one feeder per rail in use, ids W01.. in order (4.5, 4.6, 5.1, 5.4)", () => {
    const plan = examplePlan("plant-alarm");
    const wires = wiresOf(plan);
    const feeders = wires.filter((w) => w.connection_index === null);
    expect(feeders.map((w) => w.stage_id)).toEqual(["S0", "S0"]);
    expect(wires.filter((w) => w.connection_index !== null).map((w) => w.connection_index).sort((a, b) => (a ?? 0) - (b ?? 0))).toEqual(
      plan.connections.map((_, i) => i),
    );
    expect(wires.map((w) => w.id)).toEqual(wires.map((_, i) => `W${String(i + 1).padStart(2, "0")}`));
    // Feeders come first.
    expect(wires.slice(0, 2).every((w) => w.connection_index === null)).toBe(true);
  });

  it("ends a rail connection in the rail of the part's breadboard, fed from the header (4.6)", () => {
    const wires = wiresOf(examplePlan("plant-alarm"));
    const u1vcc = wires.find((w) => w.connection_index === 0); // U1.VCC -> board.3V3
    expect(u1vcc !== undefined && "rail" in u1vcc.to && u1vcc.to).toMatchObject({ breadboard: "A", rail: "L+" });
    const feeder = wires.find((w) => w.connection_index === null && "rail" in w.to && w.to.rail === "L+");
    // 3V3 is printed on the right header (breadboard B, row a): the feeder runs from its strip to A's + rail.
    expect(feeder !== undefined && holeId(feeder.from)).toBe("B.b15");
    expect(feeder?.length_class).toBe("long");
  });

  it("colours wires by net role: 3V3 orange, ground black, SDA blue, SCL yellow (5.2)", () => {
    const wires = wiresOf(weatherVariantSet);
    const colourOfNet = new Map(wires.map((w) => [w.net, w.colour]));
    expect(colourOfNet.get("3V3")).toBe("orange");
    expect(colourOfNet.get("GND")).toBe("black");
    expect(colourOfNet.get("board:D21")).toBe("blue");
    expect(colourOfNet.get("board:D22")).toBe("yellow");
  });

  it("colours 5 V red and other signals from the palette in order of first use (5.2)", () => {
    const wires = wiresOf(examplePlan("ultrasonic-distance"));
    expect(new Set(wires.filter((w) => w.net === "5V").map((w) => w.colour))).toEqual(new Set(["red"]));
    const signals = wires.filter((w) => w.net !== "5V" && w.net !== "GND");
    const firstUse: string[] = [];
    for (const w of signals) if (!firstUse.includes(w.net)) firstUse.push(w.net);
    expect(firstUse.map((n) => signals.find((w) => w.net === n)?.colour)).toEqual(
      ["green", "white", "purple", "grey", "brown", "pink"].slice(0, firstUse.length),
    );
  });

  it("classes length by column distance, and any wire between breadboards as long (5.3)", () => {
    expect(lengthClass(mainHole("A", 20, "a"), railHole("A", "L-", 21))).toBe("short");
    expect(lengthClass(mainHole("A", 20, "a"), mainHole("A", 30, "a"))).toBe("medium");
    expect(lengthClass(mainHole("A", 20, "a"), mainHole("A", 40, "a"))).toBe("long");
    expect(lengthClass(mainHole("A", 20, "a"), mainHole("B", 20, "a"))).toBe("long");
  });

  it("never puts two wire ends or pins in one hole (4.9)", () => {
    for (const stem of ["plant-alarm", "ultrasonic-distance", "dual-mpu6050", "blink-button"]) {
      const { layout, wires } = planned(examplePlan(stem));
      if ("blocker" in wires) throw new Error(wires.blocker.message);
      const ids = [
        ...layout.placements.flatMap((p) => p.holes.map((h) => holeId(h.hole))),
        ...wires.wires.flatMap((w) => [holeId(w.from), holeId(w.to)]),
      ];
      expect(new Set(ids).size, stem).toBe(ids.length);
    }
  });

  it("returns LAYOUT_NO_FREE_HOLE naming the strip when a strip is full (4.7)", () => {
    const { resolved, layout } = planned(examplePlan("blink-button"));
    const grid = gridOf(resolved.board);
    // Fill the D26 header strip (left header position 9, so breadboard A column 9, rows f to i) with a dummy part.
    const strip = "A:9:b";
    const filler = holesOfStrip(grid, strip).filter((h) => !("row" in h) || h.row !== "j");
    const full: Layout = {
      ...layout,
      placements: [...layout.placements, { ref: "X9", kind: "footprint", breadboard: "A", rotation: 0, holes: filler.map((hole) => ({ pin_id: "1", hole, net: null })) }],
    };
    const result = buildWires(resolved, full, grid, groupModules(resolved));
    expect("blocker" in result).toBe(true);
    if (!("blocker" in result)) return;
    expect(result.blocker).toMatchObject({ code: "LAYOUT_NO_FREE_HOLE", severity: "blocker", rule: "planner:layout" });
    expect(result.blocker.message).toContain(strip);
  });
});
