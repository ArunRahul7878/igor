/**
 * The build's pin map (planner gap 4): each part pin the guide puts on a board
 * GPIO, with the printed header label and the GPIO number. Derived from the
 * guide's placements and wires (see `guide-graph.ts`), passing through two
 * terminal passives, because the GPIO that reads an echo sits behind its
 * divider. Never guesses: a pin the plan puts on a GPIO that the guide does not
 * reach is `PIN_MAP_MISSING`; a pin that reaches two GPIOs is
 * `PIN_MAP_AMBIGUOUS`. A GPIO the profile marks `never` is returned as is;
 * `runConfigFor` refuses it. Pure.
 */
import type { IGORBoardProfile, IGORPlan, Library } from "../parts";
import type { BuildGuide } from "../planner";
import { guideGraph, isTwoTerminalPassive, planGraph, resolvedParts } from "./guide-graph";
import type { BridgeProblem } from "./problems";
import { problem } from "./problems";

export type PartLibrary = Library;

export interface PinMapEntry {
  ref: string;
  pin_id: string;
  role: string;
  label: string;
  gpio: number;
  header: string;
}

export type PinMapResult = { ok: true; entries: PinMapEntry[] } | { ok: false; problems: BridgeProblem[] };

export function pinMapOf(guide: BuildGuide, plan: IGORPlan, library: PartLibrary, profile: IGORBoardProfile): PinMapResult {
  const parts = resolvedParts(plan, library);
  const planned = planGraph(plan, library, profile);
  if (parts === null || planned === null) {
    return { ok: false, problems: [problem("PIN_MAP_MISSING", `IGOR does not know the board "${plan.board}", so it cannot say which pin is which.`, { field: "board" })] };
  }
  const graph = guideGraph(guide, parts, profile);
  const entries: PinMapEntry[] = [];
  const problems: BridgeProblem[] = [];
  for (const entry of plan.parts) {
    const part = parts.get(entry.ref);
    if (part === undefined || part.card === null || isTwoTerminalPassive(part.card, part.pins)) continue;
    for (const pin of part.pins) {
      const planNode = planned.nodeOfPin(entry.ref, pin.id);
      const planGpios = planNode === null ? [] : planned.gpiosReached(planNode);
      const node = graph.nodeOfPin(entry.ref, pin.id);
      const hits = node === null ? [] : graph.gpiosReached(node);
      if (hits.length > 1) {
        problems.push(
          problem("PIN_MAP_AMBIGUOUS", `In the build, ${entry.ref} pin ${pin.label} reaches more than one board pin (${hits.map((h) => h.label).join(" and ")}), so IGOR cannot tell which one the code should use.`, {
            ref: entry.ref,
            pin: pin.id,
            card: part.card.id,
          }),
        );
        continue;
      }
      if (hits.length === 1) {
        const h = hits[0]!;
        entries.push({ ref: entry.ref, pin_id: pin.id, role: pin.role, label: h.label, gpio: h.gpio!, header: h.header });
        continue;
      }
      if (planGpios.length > 0) {
        problems.push(
          problem("PIN_MAP_MISSING", `The plan puts ${entry.ref} pin ${pin.label} on board pin ${planGpios.map((h) => h.label).join(" or ")}, but the build's wires do not reach any board pin from it.`, {
            ref: entry.ref,
            pin: pin.id,
            card: part.card.id,
          }),
        );
      }
    }
  }
  return problems.length > 0 ? { ok: false, problems } : { ok: true, entries };
}
