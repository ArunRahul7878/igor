/**
 * Spec planner task 1.5. Validates: Requirements 15.5, 15.6, 15.8.
 * Every additive export of src/rules/index.ts that the planner uses is imported
 * from the public entry and called once, to catch a signature typo.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { loadRealLibrary } from "../../tests/property/helpers/real-library";
import type { IGORPlan } from "../parts";
import {
  Nets,
  REPORT_DECIMALS,
  buildCircuit,
  buildFaults,
  buildNetlist,
  checkPlan,
  chooseBoardPin,
  evaluateGate,
  gateClaims,
  labelNode,
  netOf,
  pinLegalityFor,
  probeNode,
  readProbes,
  readingDisjoint,
  readingMatches,
  resolvePlan,
  roundOutward,
} from "./index";
import type {
  ChooserInput,
  Circuit,
  CircuitDiode,
  CircuitResistor,
  Edge,
  FaultCase,
  NodeKey,
  Reading,
  ResolvedConnection,
  ResolvedEndpoint,
  ResolvedPart,
  ResolvedPlan,
} from "./index";

const real = loadRealLibrary();
const plan = JSON.parse(
  readFileSync(join(__dirname, "..", "..", "data", "plans", "examples", "plant-alarm.igor.json"), "utf8"),
) as IGORPlan;

function resolved(): ResolvedPlan {
  const r = resolvePlan(plan, real.library).resolved;
  if (r === null) throw new Error("plant-alarm did not resolve");
  return r;
}

describe("planner support exports of src/rules", () => {
  it("resolvePlan, buildNetlist and netOf give a plan, nets and a lookup", () => {
    const r = resolved();
    const part: ResolvedPart = r.parts[0];
    const connection: ResolvedConnection = r.connections[0];
    const endpoint: ResolvedEndpoint | null = connection.from;
    expect(part.ref).toBe("U1");
    expect(endpoint).not.toBeNull();
    const netlist = buildNetlist(r);
    expect(netlist.nets.length).toBeGreaterThan(0);
    const key: NodeKey = "rail:GND";
    expect(netOf(netlist).get(key)?.name).toBe("GND");
  });

  it("pinLegalityFor and chooseBoardPin judge and propose board pins", () => {
    const r = resolved();
    const netlist = buildNetlist(r);
    const legal = pinLegalityFor(r, netlist, "SW1.A");
    const d27 = r.board.pins.find((p) => p.label === "D27");
    const tx0 = r.board.pins.find((p) => p.label === "TX0");
    expect(d27 !== undefined && legal(d27)).toBe(true);
    expect(tx0 !== undefined && legal(tx0)).toBe(false);
    const input: ChooserInput = { board: r.board, analog: false, isFree: () => true, isLegal: legal };
    expect(chooseBoardPin(input)).not.toBeNull();
  });

  it("the naive meter reads a gate on the plan's circuit", () => {
    const r = resolved();
    const circuit: Circuit = buildCircuit(r);
    const edge: Edge | undefined = circuit.edges[0];
    const resistor: CircuitResistor | undefined = circuit.resistors[0];
    const diode: CircuitDiode | undefined = circuit.diodes[0];
    expect(edge).toBeDefined();
    expect(resistor?.ref).toBe("R1");
    expect(diode?.ref).toBe("LED1");
    const result = checkPlan(plan, { library: real.library, validator: real.validator });
    const gate = result.gates.find((g) => g.id === "resistor:R1");
    expect(gate).toBeDefined();
    if (gate === undefined || gate.check.expect === undefined) return;
    const reading: Reading = evaluateGate(gate.check, gate.ref, circuit, r.board);
    expect(readingMatches(reading, gate.check.expect)).toBe(true);
    expect(readingDisjoint(reading, gate.check.expect)).toBe(false);
    const red = probeNode(gate.check.red, gate.ref, r.board);
    const black = probeNode(gate.check.black, gate.ref, r.board);
    expect(readProbes(gate.check.mode, red, black, circuit, new Nets(circuit))).toEqual(reading);
    expect(labelNode("GND", r.board)).toBe("rail:GND");
    expect(labelNode("D26", r.board)).toBe("board:D26");
    const faults: FaultCase[] = buildFaults(r, circuit);
    expect(faults.length).toBeGreaterThan(0);
    expect(typeof gateClaims(gate, circuit, faults[0], r)).toBe("boolean");
  });

  it("roundOutward and REPORT_DECIMALS round an interval outward", () => {
    const i = roundOutward({ min: 0.1234567891, max: 0.1234567891 }, REPORT_DECIMALS);
    expect(i.min).toBeLessThanOrEqual(0.1234567891);
    expect(i.max).toBeGreaterThanOrEqual(0.1234567891);
  });
});
