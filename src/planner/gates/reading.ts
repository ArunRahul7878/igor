/**
 * Gate kinds and expected readings (spec planner, Requirement 9). Pure.
 *
 * The naive meter is the rules' own (`readProbes`, `readingMatches`,
 * `readingDisjoint`); nothing here models electricity. A reading is "decided"
 * for a gate when the meter can say it is inside the expected interval or
 * cannot be: a diode reading against a volt interval, or `undecided`, is not.
 *
 * - continuity mode: `continuity`, or `isolation` when no continuity is expected;
 *   resistance and diode modes keep their names;
 * - dc-voltage: `rail-voltage` when both probes sit on nets that hold a board
 *   rail (ground included) in the As_Built_Circuit, with the interval worked out
 *   from the board profile's rail intervals and rounded outward (9.3); otherwise
 *   `bound` when the rules give an interval (a safety limit or a card's output
 *   range, 9.4); otherwise the gate needs a solver and is omitted (9.5);
 * - self-test and label-confirm pass through.
 */
import type { GuideGate, IGORBoardProfile } from "../../parts";
import { REPORT_DECIMALS, readProbes, readingDisjoint, readingMatches, roundOutward } from "../../rules";
import type { GateCheck, Reading } from "../../rules";
import type { MeteredCircuit } from "./as-built";

export type GateKind = GuideGate["kind"];
export type Expectation = NonNullable<GateCheck["expect"]>;

/** Kind by mode and expectation alone (dc-voltage is refined by `classifyReading`). */
export function staticKind(check: GateCheck): GateKind {
  switch (check.mode) {
    case "continuity":
      return check.expect !== undefined && "state" in check.expect && check.expect.state !== "continuity" ? "isolation" : "continuity";
    case "resistance":
      return "resistance";
    case "diode":
      return "diode";
    case "dc-voltage":
      return "bound";
    case "self-test":
      return "self-test";
    case "label-confirm":
      return "label-confirm";
  }
}

/** Kinds the naive meter must decide (Requirement 9.2, 9.6). */
export function isMeterKind(kind: GateKind): boolean {
  return kind === "continuity" || kind === "isolation" || kind === "resistance" || kind === "diode";
}

/** True when the reading is decided with respect to the expectation: inside it, or certainly outside. */
export function decides(reading: Reading, expect: Expectation): boolean {
  return readingMatches(reading, expect) || readingDisjoint(reading, expect);
}

/** Probe nodes a gate reads in the As_Built_Circuit (the Strip of its probe Hole, or a node key). */
export interface ReadPoints {
  red: string | null;
  black: string | null;
}

export function readAt(mode: GateCheck["mode"], points: ReadPoints, at: MeteredCircuit): Reading {
  return readProbes(mode, points.red, points.black, at.circuit, at.nets);
}

export type Classified =
  | { kind: GateKind; expect: Expectation | null; reading: Reading | null; matches: boolean }
  | { omit: true };

/**
 * Requirement 9.1-9.7 for one gate at one step. `circuitWithoutLaterSteps` is the
 * same build with every later wire and part removed; for a resistance gate the
 * two readings must be equal (9.7), and a difference is a planner defect (throws).
 */
export function classifyReading(
  check: GateCheck,
  points: ReadPoints,
  circuitAtStep: MeteredCircuit,
  circuitWithoutLaterSteps: MeteredCircuit,
  board: IGORBoardProfile,
): Classified {
  const kind = staticKind(check);
  const expect = check.expect ?? null;
  if (kind === "self-test" || kind === "label-confirm") return { kind, expect, reading: null, matches: false };
  if (check.mode === "dc-voltage") {
    const rails = railIntervals(board, points, circuitAtStep);
    if (rails !== null) return { kind: "rail-voltage", expect: rails, reading: null, matches: false };
    if (expect !== null) return { kind: "bound", expect, reading: null, matches: false };
    return { omit: true };
  }
  if (expect === null) return { omit: true };
  const reading = readAt(check.mode, points, circuitAtStep);
  if (!decides(reading, expect)) return { omit: true };
  if (kind === "resistance") {
    const alone = readAt(check.mode, points, circuitWithoutLaterSteps);
    if (JSON.stringify(alone) !== JSON.stringify(reading)) {
      throw new Error(`resistance reading of "${check.title}" depends on later steps (Requirement 9.7)`);
    }
  }
  return { kind, expect, reading, matches: readingMatches(reading, expect) };
}

/** 9.3: when both probes sit on rail nets, the difference of the two rails' intervals, rounded outward. */
function railIntervals(board: IGORBoardProfile, points: ReadPoints, at: MeteredCircuit): Expectation | null {
  if (points.red === null || points.black === null) return null;
  const railOf = (node: string) => {
    const root = at.nets.root(node);
    return board.power.rails.find((r) => at.nets.root(`rail:${r.provides}`) === root) ?? null;
  };
  const red = railOf(points.red);
  const black = railOf(points.black);
  if (red === null || black === null) return null;
  const range = roundOutward({ min: red.min_v - black.max_v, max: red.max_v - black.min_v }, REPORT_DECIMALS);
  return { min: range.min, max: range.max, unit: "V" };
}
