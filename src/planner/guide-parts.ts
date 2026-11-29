/**
 * The planner pipeline up to the guide's parts (spec planner, task groups 2 to 5).
 * Pure. `planBuild` (task 6.4, entry.ts) calls this after `checkPlan`, then adds
 * words, assembly and replay. Every stage function returns its result or a
 * blocker; the first blocker stops the pipeline (Requirement 1.4).
 *
 *   assignPins -> requireFootprint / gridOf -> groupModules -> placeAll ->
 *   buildWires -> draftStages -> applyOrderBefore -> renumberWires ->
 *   placeGates -> enumerateFaults -> buildSignatures -> checkGuideCoverage
 */
import type { GuideGate, GuideStage, Hole, IGORBuildGuide, Placement, Wire } from "../parts";
import { buildNetlist } from "../rules";
import type { CheckResult, ResolvedEndpoint, ResolvedPlan } from "../rules";
import { compareText, plannerBlocker } from "./types";
import type { Footprint, Module, PlannerProblem, UnverifiedFact } from "./types";
import { assignPins } from "./pins/assign";
import { collectBoardFacts, collectUnverifiedFacts, mergeFacts, requireFootprint } from "./footprint/read";
import { BoardGridUnknownError, gridOf, holeId, isRailHole, stripOf } from "./layout/breadboard-model";
import type { BreadboardGrid } from "./layout/breadboard-model";
import { placeAll } from "./layout/place";
import { buildWires } from "./layout/wires";
import { groupModules } from "./stages/group";
import { applyOrderBefore, renumberWires } from "./stages/order-before";
import { draftStages } from "./stages/steps";
import type { StageDraft, StepTexts } from "./stages/steps";
import { elementsOf } from "./gates/as-built";
import { assembleStages, placeGates } from "./gates/place";
import type { GateRead } from "./gates/place";
import type { Timeline } from "./gates/timeline";
import { enumerateFaults } from "./faults/enumerate";
import type { Fault } from "./faults/enumerate";
import { FaultBench, buildSignatures } from "./faults/signature";
import { checkGuideCoverage } from "./faults/coverage";
import type { FaultWordsContext, WireWords } from "./words";

export interface GuideParts {
  modules: Module[];
  grid: BreadboardGrid;
  breadboards: IGORBuildGuide["breadboards"];
  placements: Placement[];
  wires: Wire[];
  stages: GuideStage[];
  /** Every gate, sorted by id, with its fault signature. */
  gates: GuideGate[];
  omitted_gates: IGORBuildGuide["omitted_gates"];
  unverified_facts: UnverifiedFact[];
  /** Every enumerated fault, stage by stage. */
  faults: Fault[];
  /** Gates added by coverage (11.3). */
  added: GuideGate[];
  /** Where each gate is read (for tests and the lab). */
  reads: GateRead[];
  timeline: Timeline;
  drafts: StageDraft[];
}

/** Runs task groups 2 to 5 on a plan the rules passed. `check` is that plan's `checkPlan` result. */
export function planGuideParts(resolved: ResolvedPlan, check: CheckResult): { value: GuideParts } | { blocker: PlannerProblem } {
  const netlist = check.netlist ?? buildNetlist(resolved);
  const pins = assignPins(resolved, netlist);
  if ("blocker" in pins) return pins;

  let grid: BreadboardGrid;
  try {
    grid = gridOf(resolved.board);
  } catch (e) {
    if (!(e instanceof BoardGridUnknownError)) throw e;
    return {
      blocker: plannerBlocker("BOARD_GRID_UNKNOWN", "layout", {
        message: `IGOR does not know the breadboard layout for the ${resolved.board.identity.name}, so it will not guess one.`,
        reason: e.message,
      }),
    };
  }

  const footprints = new Map<string, Footprint | null>();
  const facts: UnverifiedFact[][] = [collectBoardFacts(resolved.board)];
  for (const p of [...resolved.parts].sort((a, b) => compareText(a.ref, b.ref))) {
    const r = requireFootprint(p);
    if ("blocker" in r) return r;
    footprints.set(p.ref, r.footprint);
    if (p.card !== null) facts.push(collectUnverifiedFacts(p.card, p.variantId, r.footprint));
  }

  const modules = groupModules(resolved);
  const layout = placeAll(resolved, grid, footprints, modules);
  if ("blocker" in layout) return layout;
  const wired = buildWires(resolved, layout, grid, modules);
  if ("blocker" in wired) return wired;

  const ob = applyOrderBefore(draftStages(modules, wired.wires), check.gates, resolved, wired.wires);
  if ("blocker" in ob) return ob;
  const { stages: drafts, wires, rename } = renumberWires(ob.stages, wired.wires);
  const remap = (m: ReadonlyMap<string, string>, keys: boolean) =>
    new Map([...m].map(([k, v]) => (keys ? [rename.get(k) ?? k, v] : [k, rename.get(v) ?? v]) as [string, string]));
  const orderBefore = { beforeWire: remap(ob.beforeWire, false), poweredIn: ob.poweredIn, heldIn: remap(ob.heldIn, true) };

  const placements = layout.placements;
  const words = wordsOf(resolved, placements, wires);
  const elements = elementsOf(resolved);
  const ctx = { resolved, grid, placements, wires, elements, orderBefore, texts: words.steps };
  const placed = placeGates(drafts, check.gates, ctx);
  if ("blocker" in placed) return placed;

  const timeline = placed.timeline;
  const faultsByStage = new Map<string, Fault[]>();
  drafts.forEach((d, i) => {
    faultsByStage.set(d.id, enumerateFaults(d, placements, wires, grid, { build: timeline.build(timeline.end(i)), elements }));
  });
  const bench = new FaultBench(timeline);
  const signed = buildSignatures(placed.reads, faultsByStage, bench, words.faults);
  const covered = checkGuideCoverage(signed, faultsByStage, { resolved, placements, elements, bench, words: words.faults });
  if ("blocker" in covered) return covered;

  // Slot every gate (with its signature) back into its stage, the added ones after the last wire.
  const byId = new Map(covered.reads.map((r) => [r.gate.id, r.gate] as const));
  const slots = new Map(
    [...placed.slots].map(([sid, e]) => {
      const swap = (gs: readonly GuideGate[]) => gs.map((g) => byId.get(g.id) ?? g);
      const added = covered.added.filter((r) => r.stageId === sid).map((r) => r.gate);
      return [
        sid,
        {
          slots: {
            partAlone: swap(e.slots.partAlone),
            unpowered: [...swap(e.slots.unpowered), ...added].sort((a, b) => compareText(a.id, b.id)),
            powered: swap(e.slots.powered),
            selfTest: swap(e.slots.selfTest),
          },
          positions: e.positions,
        },
      ] as const;
    }),
  );
  const stages = titled(assembleStages(drafts, slots, ctx), drafts, resolved);

  return {
    value: {
      modules,
      grid,
      breadboards: grid.breadboards.map((id) => ({
        id,
        columns: grid.columns,
        rails: grid.rails.map((r) => ({ name: r.name, holes: grid.railHoleColumns.length })),
      })),
      placements,
      wires,
      stages,
      gates: covered.reads.map((r) => r.gate).sort((a, b) => compareText(a.id, b.id)),
      omitted_gates: placed.omitted,
      unverified_facts: mergeFacts(facts),
      faults: [...faultsByStage.values()].flat(),
      added: covered.added.map((r) => r.gate),
      reads: covered.reads,
      timeline,
      drafts,
    },
  };
}

/** Stage titles (Requirement 16.1 form for module stages; planner-3's words.ts may refine). */
function titled(stages: GuideStage[], drafts: readonly StageDraft[], resolved: ResolvedPlan): GuideStage[] {
  const modules = drafts.filter((d) => d.kind === "module");
  const name = (ref: string) => partName(resolved, ref);
  return stages.map((s, i) => {
    const d = drafts[i];
    if (d.kind === "power") return { ...s, title: "Power rails" };
    const n = modules.findIndex((m) => m.id === (d.parent ?? d.id)) + 1;
    const owner = modules[n - 1];
    const base = `STEP ${n}/${modules.length} — ${(owner?.refs ?? []).map(name).join(" + ")}`;
    return { ...s, title: d.kind === "sub" ? `${base} (one wire held back)` : base };
  });
}

export function partName(resolved: ResolvedPlan, ref: string): string {
  const p = resolved.parts.find((x) => x.ref === ref);
  return p?.entry.name ?? p?.card?.identity.name ?? ref;
}

function pinLabelOf(resolved: ResolvedPlan, ref: string, pin: string): string {
  return resolved.parts.find((p) => p.ref === ref)?.pins.find((p) => p.id === pin)?.label ?? pin;
}

/** Words for wires, parts and holes, shared by step texts and fault sentences. */
function wordsOf(resolved: ResolvedPlan, placements: readonly Placement[], wires: readonly Wire[]): { steps: StepTexts; faults: FaultWordsContext } {
  const board = placements.find((p) => p.ref === null);
  const headerAt = (h: Hole): string | null => {
    const found = board?.holes.find((x) => stripOf(x.hole) === stripOf(h));
    return found === undefined ? null : found.pin_id.slice(found.pin_id.indexOf(".") + 1);
  };
  const end = (e: ResolvedEndpoint | null): string => {
    if (e === null) return "?";
    if (e.kind === "part" && e.ref !== undefined && e.pinId !== undefined) return `${partName(resolved, e.ref)} ${pinLabelOf(resolved, e.ref, e.pinId)}`;
    return `board ${e.label ?? e.text}`;
  };
  const cache = new Map<string, WireWords>();
  const wire = (id: string): WireWords => {
    const known = cache.get(id);
    if (known !== undefined) return known;
    const w = wires.find((x) => x.id === id);
    let out: WireWords = { text: id, from: id, to: id };
    if (w !== undefined && w.connection_index === null) {
      const label = headerAt(w.from) ?? holeId(w.from);
      const rail = isRailHole(w.to) ? `the ${w.to.rail} rail of breadboard ${w.to.breadboard}` : holeId(w.to);
      out = { text: `board ${label} to ${rail}`, from: `board ${label}`, to: rail };
    } else if (w !== undefined) {
      const c = resolved.connections.find((x) => x.index === w.connection_index);
      out = { text: `${end(c?.from ?? null)} to ${end(c?.to ?? null)}`, from: end(c?.from ?? null), to: end(c?.to ?? null) };
    }
    cache.set(id, out);
    return out;
  };
  const steps: StepTexts = {
    confirmLabels: (ref) => `Before ${partName(resolved, ref)} (${ref}) goes in, check the labels printed on it and do the checks on the part alone.`,
    placePart: (ref) => `Place ${partName(resolved, ref)} (${ref}) in the holes shown.`,
    placeWire: (w) => {
      const ww = wire(w.id);
      return `Connect ${ww.from} to ${ww.to} with ${/^[aeiou]/i.test(w.colour) ? "an" : "a"} ${w.colour} wire.`;
    },
  };
  const faults: FaultWordsContext = {
    wire,
    part: (ref) => partName(resolved, ref),
    pinLabel: (ref, pin) => pinLabelOf(resolved, ref, pin),
    hole: (h) => holeId(h),
  };
  return { steps, faults };
}
