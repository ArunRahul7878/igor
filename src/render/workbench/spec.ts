/**
 * The Workbench's fixed inputs (brief workbench). Pure.
 *
 * Everything the bench knows about a build comes from the planner's guide for
 * the plan: the parts and wires to place (with their planned holes), the board
 * placement, the planned netlist (the planner's own `replayGuide`), the words
 * the planner uses for parts, pins and holes, and the rules' resolved plan for
 * the planner's Damaging_Fault test. Nothing here is written per build.
 */
import type { IGORBoardProfile, IGORBuildGuide, IGORPlan, Library } from "../../parts";
import { elementsOf, gridOf, headerNodes, holeId, netMembers, replayGuide, wordsFor } from "../../planner";
import type { Build, BreadboardGrid, Elements, Words } from "../../planner";
import { labelNode, resolvePlan } from "../../rules";
import type { ResolvedPlan, RuleContext } from "../../rules";

export interface PartItem {
  readonly kind: "part";
  /** `part:<ref>`. */
  readonly id: string;
  readonly ref: string;
  /** Part card id. */
  readonly card: string;
  /** The planner's name for it ("LED", "push button"). */
  readonly name: string;
  /** Planned legs, in the placement's order (the first leg is the one the person taps for). */
  readonly legs: readonly { readonly pin: string; readonly hole: string }[];
  readonly placement: "footprint" | "lead-terminal";
  readonly stageIndex: number;
}

export interface WireItem {
  readonly kind: "wire";
  /** `wire:<id>`. */
  readonly id: string;
  readonly wire: string;
  readonly from: string;
  readonly to: string;
  /** The planner's colour name. */
  readonly colour: string;
  /** The planner's net name for it (`GND`, `board:D26`). */
  readonly net: string;
  readonly connectionIndex: number | null;
  readonly stageIndex: number;
}

export type Item = PartItem | WireItem;

export interface BoardPin {
  /** `header.label`, unique even for GND. */
  readonly id: string;
  readonly label: string;
  readonly hole: string;
}

export interface BenchSpec {
  readonly id: string;
  readonly plan: IGORPlan;
  readonly guide: IGORBuildGuide;
  readonly library: Library;
  readonly profile: IGORBoardProfile;
  readonly resolved: ResolvedPlan;
  readonly words: Words;
  readonly elements: Elements;
  readonly grid: BreadboardGrid;
  readonly headers: Build["headers"];
  /** Parts then wires in guide step order. */
  readonly items: readonly Item[];
  readonly boardPins: readonly BoardPin[];
  /** `netMembers(replayGuide(guide))`: the planned netlist, as membership strings. */
  readonly plannedNets: readonly string[];
  readonly stages: readonly { readonly id: string; readonly title: string }[];
}

export const partItemId = (ref: string): string => `part:${ref}`;
export const wireItemId = (wire: string): string => `wire:${wire}`;

/** The bench spec of a planner guide, or the reason there is none. */
export function benchSpec(
  id: string,
  plan: IGORPlan,
  guide: IGORBuildGuide,
  context: RuleContext,
): { ok: true; spec: BenchSpec } | { ok: false; reason: string } {
  const library = context.library;
  const profile = library.boardProfiles.get(plan.board)?.board;
  if (profile === undefined) return { ok: false, reason: `IGOR has no board profile for ${plan.board}.` };
  const resolved = resolvePlan(plan, library).resolved;
  if (resolved === null) return { ok: false, reason: "The plan does not resolve against the part cards." };
  const words = wordsFor(resolved, guide.placements, guide.wires);
  const items: Item[] = [];
  guide.stages.forEach((stage, stageIndex) => {
    for (const step of stage.steps) {
      if (step.kind === "place-part") {
        const p = guide.placements.find((x) => x.ref === step.ref);
        const entry = plan.parts.find((x) => x.ref === step.ref);
        if (p === undefined || entry === undefined) continue;
        items.push({
          kind: "part",
          id: partItemId(step.ref),
          ref: step.ref,
          card: entry.part,
          name: words.part(step.ref).replace(/^the /, ""),
          legs: p.holes.map((h) => ({ pin: h.pin_id, hole: holeId(h.hole) })),
          placement: p.kind === "lead-terminal" ? "lead-terminal" : "footprint",
          stageIndex,
        });
      } else if (step.kind === "place-wire") {
        const w = guide.wires.find((x) => x.id === step.wire_id);
        if (w === undefined) continue;
        items.push({
          kind: "wire",
          id: wireItemId(w.id),
          wire: w.id,
          from: holeId(w.from),
          to: holeId(w.to),
          colour: w.colour,
          net: w.net,
          connectionIndex: w.connection_index,
          stageIndex,
        });
      }
    }
  });
  const board = guide.placements.find((p) => p.ref === null);
  const boardPins: BoardPin[] = (board?.holes ?? []).map((h) => ({
    id: h.pin_id,
    label: h.pin_id.slice(h.pin_id.indexOf(".") + 1),
    hole: holeId(h.hole),
  }));
  return {
    ok: true,
    spec: {
      id,
      plan,
      guide,
      library,
      profile,
      resolved,
      words,
      elements: elementsOf(resolved),
      grid: gridOf(profile),
      headers: headerNodes(guide.placements, (label) => labelNode(label, resolved.board)),
      items,
      boardPins,
      plannedNets: netMembers(replayGuide(guide, library)),
      stages: guide.stages.map((s) => ({ id: s.id, title: s.title })),
    },
  };
}

export function itemOf(spec: BenchSpec, id: string): Item | undefined {
  return spec.items.find((i) => i.id === id);
}
