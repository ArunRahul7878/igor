/**
 * Pin chooser (Requirement 5.12, 5.13). Picks the first label of the board's
 * `assignment_order` (or `analog_pins` for analog) that is free and passes the
 * caller's legality test, and builds the "move the wire" fix. Every fact comes
 * from the board profile; the legality test is supplied by the pin rules.
 */
import type { BoardPin, IGORBoardProfile } from "../../parts";
import type { ResolvedPlan } from "../resolve";
import type { Fix, PatchOp } from "../types";

export interface ChooserInput {
  board: IGORBoardProfile;
  /** True when the moved wire carries an analog signal: candidates then come from `analog_pins`. */
  analog: boolean;
  /** The candidate is not wired to anything (or may share its bus). */
  isFree: (pin: BoardPin) => boolean;
  /** The candidate passes every pin legality test for the role. */
  isLegal: (pin: BoardPin) => boolean;
}

/** First legal, free pin in preference order, or null when none is left. */
export function chooseBoardPin(input: ChooserInput): BoardPin | null {
  const order = input.analog
    ? input.board.planner.analog_pins
    : input.board.planner.assignment_order;
  for (const label of order) {
    const pin = input.board.pins.find((p) => p.label === label);
    if (pin === undefined) continue;
    if (pin.class === "never") continue;
    if (!input.isFree(pin)) continue;
    if (!input.isLegal(pin)) continue;
    return pin;
  }
  return null;
}

/**
 * The fix that moves the wire(s) from one board pin to another. Only
 * connections that touch the old pin and, when `otherKeys` is given, whose
 * other end is one of those node keys, are moved. Null when none qualifies.
 */
export function buildMoveFix(
  resolved: ResolvedPlan,
  from: string,
  to: string,
  otherKeys: ReadonlySet<string> | null,
  /** Node key of the old end. Default is the board pin `from`; a rail passes `rail:<provides>`. */
  fromKey: string = `board:${from}`,
): Fix | null {
  const ops: PatchOp[] = [];
  const oldKey = fromKey;
  for (const c of resolved.connections) {
    if (c.from === null || c.to === null) continue;
    let end: "from" | "to";
    let other: string;
    if (c.from.key === oldKey) {
      end = "from";
      other = c.to.key;
    } else if (c.to.key === oldKey) {
      end = "to";
      other = c.from.key;
    } else {
      continue;
    }
    if (otherKeys !== null && !otherKeys.has(other)) continue;
    ops.push({ op: "move-end", connection: c.index, end, to: `board.${to}` });
  }
  if (ops.length === 0) return null;
  const via = otherKeys === null ? "" : `:${[...otherKeys].sort().join(",")}`;
  return {
    id: `move-wire:${from}->${to}${via}`,
    summary: `Move the wire from ${from} to ${to}.`,
    ops,
  };
}
