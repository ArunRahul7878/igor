/**
 * Pin assignment (spec planner, Requirement 2). Pure.
 *
 * A plan that passed the Rule_Check already names a board pin in every board
 * connection, so nothing is chosen here: each board endpoint is tied to the
 * header pin(s) printed with that label, and the legality of every GPIO is
 * re-asserted with the rules' own `pinLegalityFor`. When the re-assertion fails,
 * the rules' own `chooseBoardPin` says what it would propose. No preference order
 * and no legality logic of its own (Requirement 2.6).
 */
import type { BoardPin } from "../../parts";
import { chooseBoardPin, labelNode, netOf, pinLegalityFor } from "../../rules";
import type { Netlist, ResolvedEndpoint, ResolvedPlan } from "../../rules";
import { compareText, plannerBlocker } from "../types";
import type { PlannerProblem } from "../types";

export const PINS_RULE = "pins";

/** One physical header pin: header id, label exactly as printed, 1-based position from the antenna end. */
export interface HeaderPinRef {
  header: string;
  label: string;
  position: number;
}

export interface Assignment {
  /** Index of the plan connection. */
  connectionIndex: number;
  /** Board endpoint exactly as written in the plan, for example `board.D26`. */
  endpoint: string;
  kind: "gpio" | "rail";
  /** Netlist node of the board end: `board:<label>` or `rail:<provides>`. */
  node: string;
  /** Part ref at the other end of the connection, or null when the other end is the board. */
  partRef: string | null;
  /**
   * Header pins that carry the endpoint. One for a GPIO. For a rail printed on
   * both headers (GND) there is one per header; the layout narrows it to the
   * header on the part's breadboard (Requirement 2.2, 2.3) with `narrowAssignment`.
   */
  candidates: HeaderPinRef[];
}

/** Every header pin of the board, in header order then position. */
export function headerPins(board: ResolvedPlan["board"]): HeaderPinRef[] {
  const out: HeaderPinRef[] = [];
  for (const header of board.headers) {
    header.pins.forEach((label, i) => out.push({ header: header.id, label, position: i + 1 }));
  }
  return out;
}

/** Header pins whose label is the node `node` (the two GND pins share `rail:GND`). */
export function headerPinsOfNode(board: ResolvedPlan["board"], node: string): HeaderPinRef[] {
  return headerPins(board).filter((p) => labelNode(p.label, board) === node);
}

function boardEnds(c: ResolvedPlan["connections"][number]): { board: ResolvedEndpoint; other: ResolvedEndpoint | null }[] {
  const out: { board: ResolvedEndpoint; other: ResolvedEndpoint | null }[] = [];
  if (c.from !== null && c.from.kind !== "part") out.push({ board: c.from, other: c.to });
  if (c.to !== null && c.to.kind !== "part") out.push({ board: c.to, other: c.from });
  return out;
}

function boardPinByLabel(resolved: ResolvedPlan, label: string): BoardPin | undefined {
  return resolved.board.pins.find((p) => p.label === label);
}

/**
 * Requirement 2: one Assignment per board endpoint of every connection, and the
 * re-assertion of pin legality on every GPIO Assignment.
 */
export function assignPins(
  resolved: ResolvedPlan,
  netlist: Netlist,
): { assignments: Assignment[] } | { blocker: PlannerProblem } {
  const assignments: Assignment[] = [];
  for (const c of resolved.connections) {
    for (const { board, other } of boardEnds(c)) {
      const candidates = headerPinsOfNode(resolved.board, board.key);
      if (candidates.length === 0) {
        return {
          blocker: plannerBlocker("PIN_ASSIGNMENT_ILLEGAL", PINS_RULE, {
            endpoints: [board.text],
            message: `${board.text} is not a pin on either header of the ${resolved.board.identity.name}.`,
            reason: `No header pin of ${resolved.board.id} has the node ${board.key}. Proposed instead: null.`,
          }),
        };
      }
      assignments.push({
        connectionIndex: c.index,
        endpoint: board.text,
        kind: board.kind === "rail" ? "rail" : "gpio",
        node: board.key,
        partRef: other !== null && other.kind === "part" && other.ref !== undefined ? other.ref : null,
        candidates,
      });
    }
  }
  const illegal = reassertLegality(resolved, netlist, assignments);
  if (illegal !== null) return { blocker: illegal };
  assignments.sort((a, b) => a.connectionIndex - b.connectionIndex || compareText(a.endpoint, b.endpoint));
  return { assignments };
}

/** Requirement 2.4, 2.5: every GPIO Assignment passes `pinLegalityFor` for every part pin on its net. */
function reassertLegality(
  resolved: ResolvedPlan,
  netlist: Netlist,
  assignments: readonly Assignment[],
): PlannerProblem | null {
  const lookup = netOf(netlist);
  const used = new Set<string>();
  for (const net of netlist.nets) {
    for (const m of net.members) if (m.startsWith("board:")) used.add(m.slice("board:".length));
  }
  for (const a of assignments) {
    if (a.kind !== "gpio") continue;
    const label = a.candidates[0].label;
    const pin = boardPinByLabel(resolved, label);
    const net = lookup.get(a.node);
    if (pin === undefined || net === undefined) continue;
    const partPins = net.members.filter((m) => m.startsWith("part:")).map((m) => m.slice("part:".length));
    for (const partPin of partPins) {
      const isLegal = pinLegalityFor(resolved, netlist, partPin);
      if (isLegal(pin)) continue;
      const proposal = chooseBoardPin({
        board: resolved.board,
        analog: isAnalogPartPin(resolved, partPin),
        isFree: (candidate) => !used.has(candidate.label),
        isLegal,
      });
      const proposed = proposal === null ? "null" : proposal.label;
      return plannerBlocker("PIN_ASSIGNMENT_ILLEGAL", PINS_RULE, {
        refs: [partPin.split(".")[0]],
        endpoints: [a.endpoint, partPin],
        message: `${label} is not a legal pin for ${partPin}. ${proposal === null ? "No free legal pin is left." : `Use ${proposal.label} instead.`}`,
        reason: `pinLegalityFor rejected board pin ${label} for ${partPin} on the final assignment. Proposed instead: ${proposed}.`,
      });
    }
  }
  return null;
}

/** True when the card says the part pin carries an analog output (the chooser then uses the analog pins). */
function isAnalogPartPin(resolved: ResolvedPlan, partPin: string): boolean {
  const dot = partPin.indexOf(".");
  const part = resolved.parts.find((p) => p.ref === partPin.slice(0, dot));
  const pin = part?.pins.find((p) => p.id === partPin.slice(dot + 1));
  return pin?.role === "analog-out";
}

/**
 * Narrows an Assignment to one header pin once the layout knows the part's
 * breadboard (Requirement 2.2, 2.3): the candidate on the header mounted on that
 * breadboard; the first header (the left one) when the part is on neither.
 */
export function narrowAssignment(a: Assignment, headerOnBreadboard: (header: string) => boolean): HeaderPinRef {
  return a.candidates.find((c) => headerOnBreadboard(c.header)) ?? a.candidates[0];
}
