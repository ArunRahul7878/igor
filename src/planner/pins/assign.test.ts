/**
 * Spec planner task 2.4. Validates: Requirements 2.1 to 2.7.
 */
import { describe, expect, it } from "vitest";
import { buildablePlan, checked, examplePlan } from "../../../tests/property/helpers/example-plans";
import { assignPins, narrowAssignment } from "./assign";
import type { Assignment } from "./assign";

function assignmentsOf(stem: string): Assignment[] {
  const { resolved, netlist } = checked(buildablePlan(examplePlan(stem)));
  const result = assignPins(resolved, netlist);
  if ("blocker" in result) throw new Error(result.blocker.message);
  return result.assignments;
}

describe("assignPins", () => {
  it("ties every board endpoint of plant-alarm to the header pin printed with its label", () => {
    const a = assignmentsOf("plant-alarm");
    // 11 connections, each with exactly one board end.
    expect(a.map((x) => x.endpoint)).toEqual([
      "board.3V3", "board.GND", "board.D34", "board.3V3", "board.GND", "board.D25",
      "board.D26", "board.GND", "board.D27", "board.GND",
    ]);
    const d34 = a.find((x) => x.endpoint === "board.D34");
    expect(d34).toMatchObject({ kind: "gpio", node: "board:D34", partRef: "U1", candidates: [{ header: "left", label: "D34", position: 4 }] });
    const v33 = a.find((x) => x.endpoint === "board.3V3");
    expect(v33).toMatchObject({ kind: "rail", node: "rail:3V3", candidates: [{ header: "right", label: "3V3", position: 15 }] });
    const gnd = a.find((x) => x.endpoint === "board.GND");
    expect(gnd?.candidates.map((c) => `${c.header}.${c.label}`)).toEqual(["left.GND", "right.GND"]);
  });

  it("narrows a rail printed on both headers to the part's breadboard, left when on neither (2.2, 2.3)", () => {
    const gnd = assignmentsOf("plant-alarm").find((x) => x.endpoint === "board.GND");
    if (gnd === undefined) throw new Error("no GND assignment");
    expect(narrowAssignment(gnd, (h) => h === "right")).toMatchObject({ header: "right", label: "GND" });
    expect(narrowAssignment(gnd, (h) => h === "left")).toMatchObject({ header: "left", label: "GND" });
    expect(narrowAssignment(gnd, () => false)).toMatchObject({ header: "left", label: "GND" });
  });

  it("gives an assignment for every example plan that passes the rules (after fixes)", () => {
    for (const stem of ["blink-button", "dual-mpu6050", "loadcell-scale", "plant-alarm", "servo-pot", "servo-pot-vin", "ultrasonic-distance", "ultrasonic-no-divider"]) {
      expect(assignmentsOf(stem).length, stem).toBeGreaterThan(0);
    }
  });

  it("returns PIN_ASSIGNMENT_ILLEGAL with the chooser's proposal for an illegal GPIO (2.5)", () => {
    const { resolved, netlist } = checked(examplePlan("plant-alarm"));
    // Injected after the rule check: the soil sensor's analog output moved to TX0.
    const moved = {
      ...resolved,
      connections: resolved.connections.map((c) =>
        c.to?.text === "board.D34" ? { ...c, to: { ...c.to, text: "board.TX0", key: "board:TX0", label: "TX0" } } : c,
      ),
    };
    const net = netlist.nets.map((n) => ({ ...n, members: n.members.map((m) => (m === "board:D34" ? "board:TX0" : m)) }));
    const result = assignPins(moved, { nets: net });
    expect("blocker" in result).toBe(true);
    if (!("blocker" in result)) return;
    expect(result.blocker).toMatchObject({ code: "PIN_ASSIGNMENT_ILLEGAL", severity: "blocker", rule: "planner:pins" });
    expect(result.blocker.endpoints).toEqual(["U1.AOUT", "board.TX0"]);
    expect(result.blocker.reason).toMatch(/Proposed instead: (D\d+|VP|VN|null)\.$/);
  });
});
