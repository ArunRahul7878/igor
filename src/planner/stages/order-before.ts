/**
 * `order_before` across phases (spec planner, Requirement 7). Pure.
 *
 * `order_before: T` on gate G means "G comes before the step that places the
 * wire of gate T" (7.1), never an order between two gates. The wire of T is the
 * plan connection whose two endpoints are T's two probe points (7.2).
 *
 * - G unpowered: G sits directly before that wire's place-wire step, in the same
 *   stage (7.3). The wire moves to the end of its stage's wires (keeping the
 *   order among such wires), so that G reads the stage with everything else in.
 * - G part-alone: G already comes before its part is placed (8.3), which is
 *   before any wire of the part; nothing moves.
 * - G powered or self-test: the wire becomes a Held_Back_Wire in a new
 *   Sub_Stage right after its stage (and that stage's earlier Sub_Stages), and G
 *   is a powered gate of the parent stage (7.4). Sub_Stage ids are the parent id
 *   with a letter: `S2a`, `S2b`.
 *
 * Which unpowered gates move into a Sub_Stage (7.6) and the phase-order check
 * (7.9) need gate readings, so `placeGates` does them; it throws on a 7.9
 * violation (a planner defect, caught as PLANNER_FAILED).
 */
import type { Wire } from "../../parts";
import { probeNode } from "../../rules";
import type { GateRequirement, ResolvedPlan } from "../../rules";
import { compareText, plannerBlocker } from "../types";
import type { PlannerProblem } from "../types";
import type { StageDraft } from "./steps";

export const ORDER_RULE = "order-before";

export interface OrderBeforeResult {
  stages: StageDraft[];
  /** Unpowered source gate id -> the wire id it comes directly before. */
  beforeWire: Map<string, string>;
  /** Powered or self-test source gate id -> the parent stage it is a powered gate of. */
  poweredIn: Map<string, string>;
  /** Held_Back_Wire id -> its Sub_Stage id. */
  heldIn: Map<string, string>;
}

const SUB_LETTERS = "abcdefghijklmnopqrstuvwxyz";

/** Requirement 7.1-7.8. */
export function applyOrderBefore(
  stages: readonly StageDraft[],
  gateRequirements: readonly GateRequirement[],
  resolved: ResolvedPlan,
  wires: readonly Wire[],
): OrderBeforeResult | { blocker: PlannerProblem } {
  const drafts: StageDraft[] = stages.map((s) => ({ ...s, refs: [...s.refs], wires: [...s.wires] }));
  const beforeWire = new Map<string, string>();
  const poweredIn = new Map<string, string>();
  const heldIn = new Map<string, string>();
  const byId = new Map(gateRequirements.map((g) => [g.id, g] as const));

  const sources = gateRequirements
    .filter((g) => g.order_before !== undefined)
    .sort((a, b) => phaseRank(b.phase) - phaseRank(a.phase) || compareText(a.id, b.id));

  for (const g of sources) {
    const targetId = g.order_before as string;
    const target = byId.get(targetId);
    if (target === undefined) {
      return {
        blocker: plannerBlocker("ORDER_TARGET_MISSING", ORDER_RULE, {
          refs: g.ref === null ? [] : [g.ref],
          message: `The check "${g.check.title}" must come before another check that does not exist, so IGOR cannot place it.`,
          reason: `Gate ${g.id} has order_before ${targetId}, and the rule check has no gate ${targetId}.`,
        }),
      };
    }
    const wire = wireOfGate(target, resolved, wires);
    if (wire === null) {
      return {
        blocker: plannerBlocker("ORDER_TARGET_NOT_A_WIRE", ORDER_RULE, {
          refs: g.ref === null ? [] : [g.ref],
          message: `The check "${g.check.title}" must come before a wire, but IGOR finds no wire for the check it names.`,
          reason: `Gate ${g.id} has order_before ${targetId}; no plan connection joins the two probe points of ${targetId} (${target.check.red}, ${target.check.black}).`,
        }),
      };
    }
    if (g.phase === "part-alone") continue;
    const home = drafts.find((d) => d.wires.includes(wire.id));
    if (home === undefined) throw new Error(`wire ${wire.id} is in no stage`);

    if (g.phase === "unpowered") {
      home.wires = [...home.wires.filter((w) => w !== wire.id), wire.id];
      beforeWire.set(g.id, wire.id);
      continue;
    }
    // powered or self-test: hold the wire back.
    if (home.kind === "sub") {
      poweredIn.set(g.id, home.parent as string);
      continue;
    }
    home.wires = home.wires.filter((w) => w !== wire.id);
    const subs = drafts.filter((d) => d.parent === home.id);
    const sub: StageDraft = {
      id: `${home.id}${SUB_LETTERS[subs.length] ?? `x${subs.length}`}`,
      kind: "sub",
      parent: home.id,
      leadRef: home.leadRef,
      refs: [],
      wires: [wire.id],
    };
    const last = subs.length === 0 ? home : subs[subs.length - 1];
    drafts.splice(drafts.indexOf(last) + 1, 0, sub);
    heldIn.set(wire.id, sub.id);
    poweredIn.set(g.id, home.id);
  }
  return { stages: drafts, beforeWire, poweredIn, heldIn };
}

function phaseRank(phase: GateRequirement["phase"]): number {
  return phase === "powered" || phase === "self-test" ? 1 : 0;
}

/** Requirement 7.2: the wire of the connection whose endpoints are the gate's two probe points. */
export function wireOfGate(gate: GateRequirement, resolved: ResolvedPlan, wires: readonly Wire[]): Wire | null {
  const red = probeNode(gate.check.red, gate.ref, resolved.board);
  const black = probeNode(gate.check.black, gate.ref, resolved.board);
  if (red === null || black === null) return null;
  const connection = resolved.connections.find((c) => {
    if (c.from === null || c.to === null) return false;
    return (c.from.key === red && c.to.key === black) || (c.from.key === black && c.to.key === red);
  });
  if (connection === undefined) return null;
  return wires.find((w) => w.connection_index === connection.index) ?? null;
}

/**
 * Requirement 5.1: wire ids `W01`, `W02`, ... in step order, and each wire's
 * `stage_id` set to the stage that places it. Returns the renamed wires (in step
 * order), the drafts with the new ids, and the old -> new id map.
 */
export function renumberWires(
  drafts: readonly StageDraft[],
  wires: readonly Wire[],
): { stages: StageDraft[]; wires: Wire[]; rename: Map<string, string> } {
  const byId = new Map(wires.map((w) => [w.id, w] as const));
  const rename = new Map<string, string>();
  const out: Wire[] = [];
  const stages = drafts.map((d) => {
    const ids = d.wires.map((old) => {
      const w = byId.get(old);
      if (w === undefined) throw new Error(`stage ${d.id} names unknown wire ${old}`);
      const id = `W${String(out.length + 1).padStart(2, "0")}`;
      rename.set(old, id);
      out.push({ ...w, id, stage_id: d.id });
      return id;
    });
    return { ...d, refs: [...d.refs], wires: ids };
  });
  if (out.length !== wires.length) throw new Error("a wire is in no stage");
  return { stages, wires: out, rename };
}
