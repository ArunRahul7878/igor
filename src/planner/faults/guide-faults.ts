/**
 * The planner's faults of a finished guide, for the Virtual Lab (spec
 * virtual-lab, "planner gap"; spec planner Requirement 10, 11.1). Pure.
 *
 * Rebuilds the stage-by-stage build from the guide's own place-part and
 * place-wire steps, enumerates the faults of every stage exactly as the planner
 * did for the fault signatures (same ids), and classifies each one at the end
 * of its own stage's wiring with the planner's Damaging_Fault test.
 */
import type { IGORBuildGuide } from "../../parts";
import { labelNode } from "../../rules";
import type { ResolvedPlan } from "../../rules";
import { elementsOf, headerNodes } from "../gates/as-built";
import { Timeline } from "../gates/timeline";
import { gridOf } from "../layout/breadboard-model";
import type { StageDraft } from "../stages/steps";
import { damage } from "./coverage";
import { FAULT_RANK, enumerateFaults } from "./enumerate";
import type { Fault } from "./enumerate";
import { FaultBench } from "./signature";

export interface GuideFault extends Fault {
  /** Requirement 10.5 rank of the fault kind. */
  rank: number;
  /** Why the fault is damaging at the end of its stage (Requirement 11.1), or null. */
  damaging: string | null;
}

/** Stage drafts from a guide's steps. */
export function draftsOfGuide(guide: Pick<IGORBuildGuide, "stages">): StageDraft[] {
  return guide.stages.map((s) => ({
    id: s.id,
    kind: s.kind,
    parent: s.parent,
    leadRef: null,
    refs: s.steps.flatMap((x) => (x.kind === "place-part" ? [x.ref] : [])),
    wires: s.steps.flatMap((x) => (x.kind === "place-wire" ? [x.wire_id] : [])),
  }));
}

/** Every planner fault of the guide, stage by stage, in rank then id order within a stage. */
export function faultsOfGuide(guide: Pick<IGORBuildGuide, "stages" | "placements" | "wires">, resolved: ResolvedPlan): GuideFault[] {
  const grid = gridOf(resolved.board);
  const drafts = draftsOfGuide(guide);
  const elements = elementsOf(resolved);
  const headers = headerNodes(guide.placements, (label) => labelNode(label, resolved.board));
  const timeline = new Timeline(drafts, guide.placements, guide.wires, headers, elements);
  const bench = new FaultBench(timeline);
  return drafts.flatMap((d, i) => {
    const end = timeline.end(i);
    const asBuilt = timeline.at(end);
    return enumerateFaults(d, guide.placements, guide.wires, grid, { build: timeline.build(end), elements }).map((f) => ({
      ...f,
      rank: FAULT_RANK[f.klass],
      damaging: damage(asBuilt, bench.faulted(f, end), { resolved, elements }),
    }));
  });
}
