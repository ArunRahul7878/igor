/**
 * USAGE (reading API; pure, every result says `simulated: true`). `ctx = { guide, plan, library, profile }`.
 *   readGateAt(ctx, "board-short:3V3")            -> { reading, verdict: "pass" | "fail" | "unknown", basis, missing, assumed }
 *   readGateAt(ctx, gateId, { fault })            -> the same gate with a planner fault (from plannerFaults) injected
 *   readProbes(ctx, "part:R1.1", "rail:GND", "resistance", { step, held, fault, powered })  -> { reading, basis, missing, assumed }
 *   runState(ctx, { held, fault })                -> { leds, buzzers, soil, alive, basis, assumed, solved }
 * A probe is `part:REF.PIN`, `board:LABEL`, `rail:GND` or a hole id; mode is continuity | resistance | dc-voltage | diode.
 * unknown never passes. Opt in with `{ ...ctx, assume: "healthy" }` to let a card's own stated healthy reading stand in for a
 * missing model: a reading it decides says `basis: "assumed-healthy"`, names `missing`, lists `assumed`; nothing is written back.
 * Opt in with `unknown: "report"` and `runState` returns the undecidable gates in `unknownGates` and decides `alive` from decided gates only.
 */
/**
 * Public API of src/lab (spec 5, virtual-lab). Pure: no React, DOM, clock,
 * randomness, network or Node-only API. Imports only the public entries of
 * src/parts, src/rules and src/planner; never src/render.
 *
 * Name resolution (design.md, "Name resolution"): the connectivity stand-in's
 * `measure`/`meetsExpect` and the bench fault model's `Fault`/`enumerateFaults`/
 * `applyFault` are re-exported here under Bench names. The plain names
 * `measure`, `meetsReading`, `applyFault`, `injectableFaults` and `Fault` belong to
 * the solver-backed lab. `faults.test.ts` and `connectivity.test.ts` import from
 * the file paths and are unchanged.
 */
export * from "./breadboard";

// Connectivity stand-in: kept as the independent same-net oracle (requirement 6).
export { groupsOf, heldJoins, joined, terminalSignature } from "./connectivity";
export { measure as measureBench, meetsExpect as meetsBenchExpect } from "./connectivity";
export type { Bench, BenchLeg, BenchPart, BenchPin, BenchWire, MeterContext, MeterExpect, MeterReading } from "./connectivity";

// Bench single-fault model: the lab's extra "leg moved" kinds (requirement 7.5).
export { faultApplies, faultMatters, faultTarget, faultWords } from "./faults";
export { applyFault as applyBenchFault, enumerateFaults as enumerateBenchFaults } from "./faults";
export type { Fault as BenchFault, FaultTarget } from "./faults";

// Circuit model and DC solver (task group 3).
export { boardNode, circuitFromBench, elementEnds, interfaceOf, nodesOf, partAloneCircuit, partNode, statedPairCircuit } from "./circuit";
export type { AssumedFact, BenchCircuitOptions, Circuit, CircuitBoard, CircuitResult, Element, MeterMode, MissingValue, NodeId, ValueRange } from "./circuit";
export { MAX_ITERATIONS, R_ON, STATE_EPS_V, solveDC } from "./solve";
export type { DiodeState, Solution, SolveReason, SolveResult } from "./solve";
export { PIVOT_EPS } from "./linsolve";

// Meter (task group 4).
export { BEEP_OHM, BRACKET_REL_TOL, MAX_CORNER_ELEMENTS, METER_OPEN_V, METER_TEST_CURRENT_MA, measure, meetsReading } from "./meter";
export { missingWords } from "./meter";
export type { GateExpect, MissingFact, Reading } from "./meter";

// Circuit of a planner guide, gate readings, planner faults and simulated devices (task groups 3.1, 4, 5).
export { benchAt, circuitAt, flatSteps, poweredAt, stepOfGate } from "./build";
export type { CircuitAtOptions, FlatStep } from "./build";
export { applyPlannerFault } from "./fault-apply";
export { heldOf, modeOf, nodeOfKey, probeNode, readAllGates, readGate } from "./gate-read";
export { measureBased } from "./gate-read";
export { readGateAt, readProbes, runState, stepOf } from "./reading-api";
export type { BenchState, GateReading, ProbeReading, Verdict } from "./reading-api";
export type { BasedReading, Basis, GateRead, LabContext } from "./gate-read";
export { applyFault, injectableFaults, injectableLegFaults, judgeFault, plannerFaults } from "./faults-planner";
export type { Fault, InjectableFault, JudgeFault, PlannerFault } from "./faults-planner";
export { notAlive, runOf, simulateRun, simulateSelfTest } from "./devices";
export type { CannotSimulate, Harm, RunState, SelfTestResult, UnknownGate, UnmodelledPart } from "./devices";
export { REVERSE_TOLERATED_V } from "./devices";
export { conditionLeaves, displayLines, evaluateRules, isJoined, readingValue, WAITED_MS } from "./rules-run";
export type { Command, ConditionLeaf, Readings, RuleFire } from "./rules-run";
