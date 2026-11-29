/**
 * Screens of a guided build (guide-quality work on spec render-guide-print). Pure.
 *
 * The planner's guide is right but long: plant alarm has 93 steps. A beginner
 * will not tap through that. This module groups the planner's steps into
 * screens, at the presentation layer only: the planner's guide, its gates and
 * its checks stay exactly as they are (P6 and P12 are planner properties and
 * do not move), and every planner step lands on exactly one screen.
 *
 * Three rules, nothing else:
 *
 * 1. Labels. A part's "read the labels" step (`confirm-labels`) and its
 *    `label-confirm` gate become a callout on that part's placement screen:
 *    the part drawn large with its printed labels, and its own "labels match"
 *    answer. No screen of their own.
 * 2. Trivial acknowledgements (unplug USB, stage done, plug in USB) that
 *    follow each other merge, and the run goes on the screen that comes next
 *    as its banner ("Unplug USB", "Plug in USB"): the instruction is on the
 *    screen of the step it opens, never on a later one.
 * 3. Gates of one kind and phase in one stage share one screen, a list of
 *    probe pairs, each with its own pass or fail. The screen sits where the
 *    last of them sat, so no gate is read before the planner had it read.
 *    A gate is never moved later past a wire it must come before
 *    (`order_before` in the rules: `pinned`), and never across a stage, a
 *    `plug-in` step or a change of phase; it only ever moves later, never
 *    earlier, so every reading is taken on at least the circuit the planner
 *    read it on, and still before power (P9: a decided reading does not
 *    depend on later steps).
 */
import type { GuideGate, GuideStep, IGORBuildGuide } from "../parts";

export type ScreenKind = "board" | "part" | "wire" | "gates" | "ack" | "alive";

export interface ScreenPlan {
  /** Id of the step that leads the screen. */
  id: string;
  stageId: string;
  kind: ScreenKind;
  /** Every planner step id on this screen, in planner order. */
  steps: string[];
  /** Planner gate ids read on this screen, in planner order (the label gate of a part screen included). */
  gates: string[];
  /** For a part screen: the label-confirm gate ids and the `confirm-labels` step folded into it. */
  labels: { stepId: string | null; gateIds: string[] } | null;
  /** Acknowledgement steps (unplug, stage-done, plug-in) shown as this screen's banner, in order. */
  acks: string[];
}

const ACKS = new Set<string>(["unplug", "stage-done", "plug-in"]);

type Flat = { stageId: string; stageIndex: number; step: GuideStep; index: number };

function groupKey(g: GuideGate): string {
  return `${g.phase}:${g.kind}`;
}

/**
 * Groups the planner's steps into screens. `pinned` holds gate ids (planner
 * ids; a repeated `board-short:<rail>@<stage>` gate is matched by its base id
 * too) that must stay exactly where the planner put them.
 */
export function mergeScreens(pg: IGORBuildGuide, pinned: ReadonlySet<string> = new Set()): ScreenPlan[] {
  const gates = new Map(pg.gates.map((g) => [g.id, g]));
  const isPinned = (id: string) => pinned.has(id) || pinned.has(id.split("@")[0]);
  const lastStage = pg.stages.length - 1;

  // Rule 1: label steps and label gates, by ref.
  const labelSteps = new Map<string, string>();
  const labelGates = new Map<string, string[]>();
  for (const s of pg.stages) {
    for (const x of s.steps) {
      if (x.kind === "confirm-labels") labelSteps.set(x.ref, x.id);
      if (x.kind === "gate") {
        const g = gates.get(x.gate_id);
        if (g?.kind === "label-confirm" && g.ref !== null) labelGates.set(g.ref, [...(labelGates.get(g.ref) ?? []), x.gate_id]);
      }
    }
  }
  const placedRefs = new Set(pg.stages.flatMap((s) => s.steps.flatMap((x) => (x.kind === "place-part" ? [x.ref] : []))));

  const out: ScreenPlan[] = [];
  // Rule 2 runs across stage boundaries: "stage done" and the next stage's "unplug USB" ride on the
  // next stage's first screen.
  let pending: string[] = [];
  const push = (screen: Omit<ScreenPlan, "acks">) => {
    out.push({ ...screen, steps: [...pending, ...screen.steps], acks: pending });
    pending = [];
  };
  pg.stages.forEach((stage, stageIndex) => {
    const flat: Flat[] = stage.steps.map((step, index) => ({ stageId: stage.id, stageIndex, step, index }));

    // Rule 3: gate groups. A gate joins the group of its phase and kind; the group's
    // screen goes where its last member is. A group never spans a plug-in step.
    const plugAt = flat.findIndex((f) => f.step.kind === "plug-in");
    const segmentOf = (i: number) => (plugAt >= 0 && i > plugAt ? 1 : 0);
    const groups = new Map<string, number[]>();
    for (const f of flat) {
      if (f.step.kind !== "gate") continue;
      const g = gates.get(f.step.gate_id);
      if (g === undefined || g.kind === "label-confirm") continue;
      if (isPinned(g.id)) continue;
      const key = `${segmentOf(f.index)}|${groupKey(g)}`;
      groups.set(key, [...(groups.get(key) ?? []), f.index]);
    }
    const groupAt = new Map<number, number[]>(); // index of last member -> member indices
    const moved = new Set<number>();
    for (const members of groups.values()) {
      const last = members[members.length - 1];
      groupAt.set(last, members);
      for (const m of members) if (m !== last) moved.add(m);
    }

    for (const f of flat) {
      const x = f.step;
      if (moved.has(f.index)) continue;
      if (x.kind === "confirm-labels" && placedRefs.has(x.ref)) continue;
      if (x.kind === "gate" && gates.get(x.gate_id)?.kind === "label-confirm") {
        const g = gates.get(x.gate_id);
        if (g?.ref !== null && g?.ref !== undefined && placedRefs.has(g.ref)) continue;
      }
      const isAlive = x.kind === "stage-done" && stageIndex === lastStage;
      if (ACKS.has(x.kind) && !isAlive) {
        pending = [...pending, x.id];
        continue;
      }
      if (isAlive) {
        push({ id: x.id, stageId: stage.id, kind: "alive", steps: [x.id], gates: [], labels: null });
        continue;
      }
      switch (x.kind) {
        case "place-board":
          push({ id: x.id, stageId: stage.id, kind: "board", steps: [x.id], gates: [], labels: null });
          break;
        case "place-wire":
          push({ id: x.id, stageId: stage.id, kind: "wire", steps: [x.id], gates: [], labels: null });
          break;
        case "place-part": {
          const labelStep = labelSteps.get(x.ref) ?? null;
          const labelIds = labelGates.get(x.ref) ?? [];
          const labelGateSteps = flatStepIdsOfGates(pg, labelIds);
          push({
            id: x.id,
            stageId: stage.id,
            kind: "part",
            steps: sortByOrder(pg, [...(labelStep === null ? [] : [labelStep]), ...labelGateSteps, x.id]),
            gates: labelIds,
            labels: labelStep === null && labelIds.length === 0 ? null : { stepId: labelStep, gateIds: labelIds },
          });
          break;
        }
        case "gate": {
          const members = groupAt.get(f.index) ?? [f.index];
          push({
            id: flat[members[0]].step.id,
            stageId: stage.id,
            kind: "gates",
            steps: members.map((m) => flat[m].step.id),
            gates: members.map((m) => {
              const s = flat[m].step;
              return s.kind === "gate" ? s.gate_id : "";
            }),
            labels: null,
          });
          break;
        }
        case "confirm-labels":
          // A part that is never placed (not expected): its label step stands alone.
          push({ id: x.id, stageId: stage.id, kind: "ack", steps: [x.id], gates: [], labels: null });
          break;
      }
    }
  });
  if (pending.length > 0) {
    const last = pg.stages[pg.stages.length - 1];
    out.push({ id: pending[0], stageId: last?.id ?? "", kind: "ack", steps: pending, gates: [], labels: null, acks: pending });
  }
  return out;
}

function sortByOrder(pg: IGORBuildGuide, ids: string[]): string[] {
  const order = new Map<string, number>();
  let n = 0;
  for (const s of pg.stages) for (const x of s.steps) order.set(x.id, n++);
  return [...ids].sort((a, b) => (order.get(a) ?? 0) - (order.get(b) ?? 0));
}

function flatStepIdsOfGates(pg: IGORBuildGuide, gateIds: readonly string[]): string[] {
  const want = new Set(gateIds);
  return pg.stages.flatMap((s) => s.steps.flatMap((x) => (x.kind === "gate" && want.has(x.gate_id) ? [x.id] : [])));
}
