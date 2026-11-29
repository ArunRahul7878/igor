import { describe, expect, it } from "vitest";
import { loadRealLibrary } from "../../tests/property/helpers/real-library";
import { gridOf } from "./breadboard";
import { measure, meetsExpect, terminalSignature } from "./connectivity";
import type { Bench } from "./connectivity";

const real = loadRealLibrary();
const grid = gridOf(real.boards[0]);
const ctx = { library: real.library };
const r = (ref: string, a: string, b: string, value = "220R") => ({ ref, part: "resistor", value, legs: [{ pin: "1", hole: a }, { pin: "2", hole: b }] });

describe("virtual meter readings", () => {
  it("reads one resistor with the card's tolerance band", () => {
    const bench: Bench = { grid, pins: [], wires: [], parts: [r("R1", "A.e5", "A.f5")] };
    const m = measure(bench, "A.a5", "A.j5", ctx);
    expect(m).toMatchObject({ kind: "ohms", nominal: 220, through: ["R1"] });
    if (m.kind !== "ohms") throw new Error();
    expect(m.min).toBeCloseTo(209);
    expect(m.max).toBeCloseTo(231);
    expect(meetsExpect(m, { min: 209, max: 231 })).toBe(true);
    expect(meetsExpect(m, { state: "continuity" })).toBe(false);
    expect(meetsExpect(m, { state: "no-continuity" })).toBe(true);
  });

  it("sums a series chain and gives up on parallel paths", () => {
    const series: Bench = { grid, pins: [], wires: [], parts: [r("R1", "A.e5", "A.f5"), r("R2", "A.g5", "A.g9", "1k")] };
    expect(measure(series, "A.a5", "A.j9", ctx)).toMatchObject({ kind: "ohms", nominal: 1220 });
    const parallel: Bench = { ...series, parts: [r("R1", "A.e5", "A.f5"), r("R2", "A.d5", "A.h5")] };
    expect(measure(parallel, "A.a5", "A.j5", ctx).kind).toBe("unknown");
    expect(meetsExpect(measure(parallel, "A.a5", "A.j5", ctx), { min: 0, max: 1e9 })).toBe(false);
  });

  it("treats an LED as open and joins a button only while held", () => {
    const bench: Bench = { grid,
      pins: [],
      wires: [],
      parts: [
        { ref: "LED1", part: "led-5mm", variant: "red", legs: [{ pin: "A", hole: "A.c3" }, { pin: "K", hole: "A.c5" }] },
        { ref: "SW1", part: "push-button", legs: [{ pin: "A", hole: "A.e23" }, { pin: "A", hole: "A.f23" }, { pin: "B", hole: "A.e25" }, { pin: "B", hole: "A.f25" }] },
      ],
    };
    expect(measure(bench, "A.a3", "A.a5", ctx).kind).toBe("open");
    expect(measure(bench, "A.a23", "A.j23", ctx).kind).toBe("short");
    expect(measure(bench, "A.a23", "A.a25", ctx).kind).toBe("open");
    expect(measure(bench, "A.a23", "A.a25", { ...ctx, held: new Set(["SW1"]) }).kind).toBe("short");
  });

  it("joins DevKit pins that share a printed label", () => {
    const bench: Bench = { grid, pins: [{ id: "left.GND", label: "GND", hole: "A.j18" }, { id: "right.GND", label: "GND", hole: "B.a18" }], wires: [], parts: [] };
    expect(measure(bench, "A.f18", "B.e18", ctx).kind).toBe("short");
    expect(terminalSignature(bench, ctx)).toBe("board.GND");
  });
});
