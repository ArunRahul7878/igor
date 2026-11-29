/**
 * Gate placement (spec planner, Requirement 8, with 7.3-7.6 and 7.9). Pure.
 *
 * One guide gate per GateRequirement (8.1), except the ones the naive meter
 * cannot decide (9.5, `omitted`). Each probe point becomes the Hole of its pin
 * or header pin, keeping the rules' text (8.2, reconciliation 003c defect 5).
 *
 * A probe touches the pin it names: a part pin's leg wherever that leg is (so a
 * part put in the wrong way round moves the pin under the probe), or the header
 * pin. `red`/`black` are the Holes where those legs belong.
 *
 * Where a gate sits:
 * - part-alone: before the place-part step of its part, in its part's stage (8.3).
 * - unpowered, with no `order_before`: in the stage that places the last part it
 *   probes (or its own part), directly after the first place-wire step at which
 *   the naive meter reads inside the expected interval (8.4). A reading that is
 *   already inside the interval before the stage's first wire (an isolation
 *   check, a held-button check) says nothing about this stage's wires at that
 *   point, so such a gate goes after the stage's last wire instead, in the
 *   unpowered-gate slot of 6.4, where it reads every wire of the stage (design
 *   defect recorded in docs/briefs/003c-planner-reconciliation.md, section 5).
 *   A gate that probes an end of a Held_Back_Wire, or reads inside its interval
 *   only once such a wire is in (7.6), goes to that wire's Sub_Stage.
 * - unpowered with `order_before`: directly before that wire (7.3).
 * - `board-short:<rail>`: in its stage, and again after the last wire of every
 *   later stage as `board-short:<rail>@<stage>` (8.5).
 * - powered after plug-in, self-test after the powered gates (8.7). A self-test of
 *   a module with Held_Back_Wires runs in the last Sub_Stage, where its signal
 *   wire is in.
 * No reading in the stage inside the interval: GATE_NOT_DETERMINED (8.6); no
 * decided reading at all: omitted as NEEDS_SOLVER (9.5).
 *
 * Planner additions, recorded in the reconciliation: a continuity gate per
 * Feeder_Wire in S0 (header pin to the far end of its rail, source
 * `planner-layout`), so a missing or misplaced feeder is caught before first
 * power; and a held part: a card meter check with a `user_action` that expects
 * continuity between two pins is read with those pins joined (the person holds
 * the button), the same rule as the lab's `heldJoins`.
 */
import type { GuideGate, GuideStage, Hole, IGORPartCard, Placement, Probe, Wire } from "../../parts";
import { labelNode, probeNode, readingMatches } from "../../rules";
import type { GateRequirement, Reading, ResolvedPlan } from "../../rules";
import { compareText, plannerBlocker } from "../types";
import type { PlannerProblem } from "../types";
import { holeId, isRailHole, railHole, stripOf } from "../layout/breadboard-model";
import type { BreadboardGrid } from "../layout/breadboard-model";
import { buildSteps } from "../stages/steps";
import type { GatePositions, GateSlots, StageDraft, StepTexts } from "../stages/steps";
import type { OrderBeforeResult } from "../stages/order-before";
import { circuitOf, metered, stripNode } from "./as-built";
import type { Elements } from "./as-built";
import { classifyReading, decides, isMeterKind, readAt, staticKind } from "./reading";
import type { Expectation, ReadPoints } from "./reading";
import { Timeline } from "./timeline";
import type { Moment } from "./timeline";

export const GATES_RULE = "gates";
const BOARD_SHORT = "board-short:";
export const SOURCE_LAYOUT = "planner-layout";
export const SOURCE_ISOLATION = "planner-isolation";

/** Where and how a guide gate is read: everything fault signatures need. */
export interface GateRead {
  gate: GuideGate;
  stageId: string;
  moment: Moment;
  /** The rules' mode (the guide's `kind` folds continuity and isolation). */
  mode: GateRequirement["check"]["mode"];
  points: ReadPoints;
  held: [string, string][];
  /** For a part-alone gate, the part read on its own. */
  alone: string | null;
}

export interface PlacedGates {
  stages: GuideStage[];
  gates: GuideGate[];
  omitted: { id: string; reason: "NEEDS_SOLVER" }[];
  reads: GateRead[];
  timeline: Timeline;
  /** Slots and positions per stage, so gates added later (11.3) can be slotted in. */
  slots: Map<string, { slots: GateSlots; positions: Required<GatePositions> }>;
}

export interface PlaceContext {
  resolved: ResolvedPlan;
  grid: BreadboardGrid;
  placements: readonly Placement[];
  wires: readonly Wire[];
  elements: Elements;
  orderBefore: Pick<OrderBeforeResult, "beforeWire" | "poweredIn" | "heldIn">;
  texts?: StepTexts;
}

/** Requirement 8.1-8.9. */
export function placeGates(
  stages: readonly StageDraft[],
  gateRequirements: readonly GateRequirement[],
  ctx: PlaceContext,
): PlacedGates | { blocker: PlannerProblem } {
  const { resolved } = ctx;
  const board = resolved.board;
  const headers = boardHeaders(ctx.placements, (label) => labelNode(label, board));
  const timeline = new Timeline(stages, ctx.placements, ctx.wires, headers.nodes, ctx.elements);
  const stageOfRef = new Map<string, number>();
  stages.forEach((s, i) => s.refs.forEach((r) => stageOfRef.set(r, i)));
  const wireStage = new Map<string, number>();
  stages.forEach((s, i) => s.wires.forEach((w) => wireStage.set(w, i)));
  const subsOf = (i: number): number[] => stages.flatMap((s, j) => (s.parent === stages[i].id ? [j] : []));

  const reads: GateRead[] = [];
  const omitted: { id: string; reason: "NEEDS_SOLVER" }[] = [];
  const positions = new Map<string, { beforeWire: Map<string, string>; afterWire: Map<string, string> }>();
  for (const s of stages) positions.set(s.id, { beforeWire: new Map(), afterWire: new Map() });

  const notDetermined = (g: GateRequirement | { id: string; ref: string | null; title: string }, stage: string): { blocker: PlannerProblem } => {
    const title = "check" in g ? g.check.title : g.title;
    return {
      blocker: plannerBlocker("GATE_NOT_DETERMINED", GATES_RULE, {
        refs: g.ref === null ? [] : [g.ref],
        message: `IGOR cannot say what the meter should read for "${title}" at any point of stage ${stage}, so it will not write a guide that asks for it.`,
        reason: `Gate ${g.id}: no place-wire step of stage ${stage} gives a naive-meter reading inside the expected interval.`,
      }),
    };
  };

  const heldWireEnds = [...ctx.orderBefore.heldIn.entries()].map(([wireId, sub]) => {
    const w = ctx.wires.find((x) => x.id === wireId);
    const c = resolved.connections.find((x) => x.index === w?.connection_index);
    const ends = [c?.from, c?.to].filter((e) => e != null && e.kind !== "rail").map((e) => e!.key);
    return { sub: timeline.indexOf(sub), ends };
  });

  const sorted = [...gateRequirements].sort((a, b) => compareText(a.id, b.id));
  for (const g of sorted) {
    const probes = probesOf(g, resolved, ctx.placements, headers);
    const held = heldJoins(g, resolved);
    const kind0 = staticKind(g.check);

    if (g.phase === "part-alone") {
      const stage = g.ref !== null ? (stageOfRef.get(g.ref) ?? 0) : 0;
      const moment = { stage, k: -1 };
      const alone = partAloneCircuit(g.ref, ctx.elements, held);
      const nodes: ReadPoints = { red: probes.redNode, black: probes.blackNode };
      const cls = classifyReading(g.check, nodes, alone, alone, board);
      const kind = "omit" in cls ? kind0 : cls.kind;
      const gate = toGate(g, kind, g.check.expect ?? null, { ...probes, red: null, black: null });
      reads.push({ gate, stageId: stages[stage].id, moment, mode: g.check.mode, points: nodes, held, alone: g.ref });
      continue;
    }

    // Stage of the gate.
    let stage: number;
    const pinnedBefore = ctx.orderBefore.beforeWire.get(g.id);
    const poweredIn = ctx.orderBefore.poweredIn.get(g.id);
    if (pinnedBefore !== undefined) stage = wireStage.get(pinnedBefore) ?? 0;
    else if (poweredIn !== undefined) stage = timeline.indexOf(poweredIn);
    else {
      const refs = [g.ref, ...[probes.redNode, probes.blackNode].map(partOfNode)].filter((r): r is string => r !== null);
      stage = Math.max(0, ...refs.map((r) => stageOfRef.get(r) ?? 0));
      if (g.phase === "self-test") {
        const subs = subsOf(stage);
        if (subs.length > 0) stage = subs[subs.length - 1];
      }
      if (g.phase === "unpowered") {
        // A gate on an end of a Held_Back_Wire reads it in that wire's Sub_Stage.
        for (const h of heldWireEnds) {
          if ([probes.redNode, probes.blackNode].some((n) => n !== null && h.ends.includes(n))) stage = Math.max(stage, h.sub);
        }
      }
    }

    if (g.phase === "powered" || g.phase === "self-test") {
      const moment = timeline.end(stage);
      const at = timeline.at(moment, held);
      const cls = classifyReading(g.check, probes.points, at, at, board);
      if ("omit" in cls) {
        omitted.push({ id: g.id, reason: "NEEDS_SOLVER" });
        continue;
      }
      const gate = toGate(g, cls.kind, cls.expect, probes);
      reads.push({ gate, stageId: stages[stage].id, moment, mode: g.check.mode, points: probes.points, held, alone: null });
      continue;
    }

    // Unpowered.
    const expect = g.check.expect;
    if (expect === undefined || !isMeterKind(kind0)) {
      omitted.push({ id: g.id, reason: "NEEDS_SOLVER" });
      continue;
    }
    if (pinnedBefore !== undefined) {
      const k = stages[stage].wires.indexOf(pinnedBefore);
      const moment = { stage, k };
      const reading = readAt(g.check.mode, probes.points, timeline.at(moment, held));
      if (!decides(reading, expect)) {
        omitted.push({ id: g.id, reason: "NEEDS_SOLVER" });
        continue;
      }
      if (!matchesAt(reading, expect)) return notDetermined(g, stages[stage].id);
      positions.get(stages[stage].id)?.beforeWire.set(g.id, pinnedBefore);
      reads.push({ gate: toGate(g, kind0, expect, probes), stageId: stages[stage].id, moment, mode: g.check.mode, points: probes.points, held, alone: null });
      continue;
    }

    // 8.4 with the end-of-wiring rule for readings that hold before any wire; 7.6 Sub_Stages next.
    const candidates = [stage, ...(stages[stage].kind === "sub" ? [] : subsOf(stage))];
    let placed: { moment: Moment; after: string | null } | null = null;
    let anyDecided = false;
    for (const s of candidates) {
      const found = firstMoment(timeline, s, (m) => {
        const r = readAt(g.check.mode, probes.points, timeline.at(m, held));
        if (decides(r, expect)) anyDecided = true;
        return matchesAt(r, expect);
      });
      if (found !== null) {
        placed = found;
        break;
      }
    }
    if (placed === null) {
      if (!anyDecided) {
        omitted.push({ id: g.id, reason: "NEEDS_SOLVER" });
        continue;
      }
      return notDetermined(g, stages[stage].id);
    }
    const sid = stages[placed.moment.stage].id;
    if (placed.after !== null) positions.get(sid)?.afterWire.set(g.id, placed.after);
    reads.push({ gate: toGate(g, kind0, expect, probes), stageId: sid, moment: placed.moment, mode: g.check.mode, points: probes.points, held, alone: null });

    // 8.5: board-short repeated after the last wire of every later stage.
    if (g.id.startsWith(BOARD_SHORT)) {
      for (let s = placed.moment.stage + 1; s < stages.length; s++) {
        const moment = timeline.end(s);
        const r = readAt(g.check.mode, probes.points, timeline.at(moment, held));
        const id = `${g.id}@${stages[s].id}`;
        if (!matchesAt(r, expect)) return notDetermined({ id, ref: g.ref, title: g.check.title }, stages[s].id);
        reads.push({ gate: { ...toGate(g, kind0, expect, probes), id }, stageId: stages[s].id, moment, mode: g.check.mode, points: probes.points, held, alone: null });
      }
    }
  }

  // Planner addition: one continuity gate per Feeder_Wire, after that wire.
  const feederReads = feederGates(stages, ctx, headers, timeline);
  if ("blocker" in feederReads) return feederReads;
  for (const r of feederReads.reads) {
    reads.push(r);
    positions.get(r.stageId)?.afterWire.set(r.gate.id, stages[r.moment.stage].wires[r.moment.k - 1]);
  }

  const slots = new Map<string, { slots: GateSlots; positions: Required<GatePositions> }>();
  for (const s of stages) {
    const mine = reads.filter((r) => r.stageId === s.id).map((r) => r.gate).sort((a, b) => compareText(a.id, b.id));
    const pos = positions.get(s.id) ?? { beforeWire: new Map(), afterWire: new Map() };
    slots.set(s.id, {
      slots: {
        partAlone: mine.filter((g) => g.phase === "part-alone"),
        unpowered: mine.filter((g) => g.phase === "unpowered"),
        powered: mine.filter((g) => g.phase === "powered"),
        selfTest: mine.filter((g) => g.phase === "self-test"),
      },
      positions: pos,
    });
  }
  const gates = reads.map((r) => r.gate).sort((a, b) => compareText(a.id, b.id));
  const assembled = assembleStages(stages, slots, ctx);
  return { stages: assembled, gates, omitted: omitted.sort((a, b) => compareText(a.id, b.id)), reads, timeline, slots };
}

/** Steps of every stage from its slots (6.4), with the 7.9 check. */
export function assembleStages(
  stages: readonly StageDraft[],
  slots: ReadonlyMap<string, { slots: GateSlots; positions: Required<GatePositions> }>,
  ctx: Pick<PlaceContext, "wires" | "texts">,
): GuideStage[] {
  const byId = new Map(ctx.wires.map((w) => [w.id, w] as const));
  const out: GuideStage[] = stages.map((s) => {
    const entry = slots.get(s.id);
    const empty: GateSlots = { partAlone: [], unpowered: [], powered: [], selfTest: [] };
    const wires = s.wires.map((id) => byId.get(id)).filter((w): w is Wire => w !== undefined);
    return {
      id: s.id,
      kind: s.kind,
      title: s.id,
      parent: s.parent,
      steps: buildSteps(s, wires, entry?.slots ?? empty, entry?.positions, ctx.texts),
    };
  });
  const phase = new Map<string, GuideGate["phase"]>();
  for (const e of slots.values()) for (const list of Object.values(e.slots) as GuideGate[][]) for (const g of list) phase.set(g.id, g.phase);
  assertPhaseOrder(out, phase);
  return out;
}

/** Requirement 7.9: powered and self-test gates after plug-in, part-alone and unpowered before it. Throws (a planner defect). */
export function assertPhaseOrder(stages: readonly GuideStage[], phaseOf: ReadonlyMap<string, GuideGate["phase"]>): void {
  for (const s of stages) {
    const plug = s.steps.findIndex((x) => x.kind === "plug-in");
    s.steps.forEach((step, i) => {
      if (step.kind !== "gate") return;
      const p = phaseOf.get(step.gate_id);
      const early = p === "part-alone" || p === "unpowered";
      if (plug < 0 || (early && i > plug) || (!early && i < plug)) {
        throw new Error(`gate ${step.gate_id} (${p}) is on the wrong side of plug-in in stage ${s.id} (Requirement 7.9)`);
      }
    });
  }
}

function matchesAt(reading: Reading, expect: Expectation): boolean {
  return readingMatches(reading, expect);
}

/**
 * 8.4 for one stage: the moment a gate first reads inside its interval, or null.
 * Inside already at k = 0 and still inside after the last wire: after the last wire.
 */
function firstMoment(timeline: Timeline, stage: number, inside: (m: Moment) => boolean): { moment: Moment; after: string | null } | null {
  const wires = timeline.stages[stage].wires;
  const n = wires.length;
  const at0 = inside({ stage, k: 0 });
  if (n === 0) return at0 ? { moment: { stage, k: 0 }, after: null } : null;
  if (at0 && inside({ stage, k: n })) return { moment: { stage, k: n }, after: wires[n - 1] };
  for (let k = 1; k <= n; k++) if (inside({ stage, k })) return { moment: { stage, k }, after: wires[k - 1] };
  return null;
}

/** Ref of a `part:<ref>.<pin>` node, else null. */
export function partOfNode(node: string | null): string | null {
  if (node === null || !node.startsWith("part:")) return null;
  const rest = node.slice("part:".length);
  return rest.slice(0, rest.indexOf("."));
}

interface HeaderHoles {
  nodes: { node: string; strip: string }[];
  /** node key -> header pin holes with that node (two for GND). */
  holes: Map<string, { header: string; label: string; hole: Hole }[]>;
}

function boardHeaders(placements: readonly Placement[], nodeOfLabel: (label: string) => string): HeaderHoles {
  const board = placements.find((p) => p.ref === null);
  const holes = new Map<string, { header: string; label: string; hole: Hole }[]>();
  const nodes: { node: string; strip: string }[] = [];
  for (const h of board?.holes ?? []) {
    const dot = h.pin_id.indexOf(".");
    const label = h.pin_id.slice(dot + 1);
    const node = nodeOfLabel(label);
    nodes.push({ node, strip: stripNode(h.hole) });
    holes.set(node, [...(holes.get(node) ?? []), { header: h.pin_id.slice(0, dot), label, hole: h.hole }]);
  }
  return { nodes, holes };
}

interface Probes {
  red: Probe;
  black: Probe;
  redNode: string | null;
  blackNode: string | null;
  points: ReadPoints;
}

/** Requirement 8.2: each probe point becomes the Hole of its pin (first leg) or header pin. */
function probesOf(g: GateRequirement, resolved: ResolvedPlan, placements: readonly Placement[], headers: HeaderHoles): Probes {
  const near = g.ref === null ? null : (placements.find((p) => p.ref === g.ref)?.breadboard ?? null);
  const one = (text: string): { probe: Probe; node: string | null } => {
    if (text.startsWith("body:")) return { probe: { body: text.slice("body:".length) }, node: null };
    const node = probeNode(text, g.ref, resolved.board);
    if (node === null) return { probe: null, node: null };
    return { probe: holeOfNode(node, placements, headers, near), node };
  };
  const r = one(g.check.red);
  const b = one(g.check.black);
  // The probe touches the pin itself: a part's leg wherever it went (the UI's "probe the leg"), or the header pin.
  return { red: r.probe, black: b.probe, redNode: r.node, blackNode: b.node, points: { red: r.node, black: b.node } };
}

/** Hole of a node: a part pin's first leg, or the header pin (on `near`'s breadboard when it is printed twice). */
export function holeOfNode(
  node: string,
  placements: readonly Placement[],
  headers: { holes: ReadonlyMap<string, { header: string; label: string; hole: Hole }[]> },
  near: string | null,
): Hole | null {
  const ref = partOfNode(node);
  if (ref !== null) {
    const pin = node.slice(`part:${ref}.`.length);
    return placements.find((p) => p.ref === ref)?.holes.find((h) => h.pin_id === pin)?.hole ?? null;
  }
  const candidates = headers.holes.get(node) ?? [];
  return (candidates.find((c) => c.hole.breadboard === near) ?? candidates[0])?.hole ?? null;
}

/**
 * Joins of a held part (reconciliation 003c, the lab's `heldJoins`): the gate is
 * a meter check of its part's card that has a `user_action` and expects
 * continuity between two of the part's pins.
 */
export function heldJoins(g: GateRequirement, resolved: ResolvedPlan): [string, string][] {
  if (g.ref === null || g.check.user_action === undefined) return [];
  const expect = g.check.expect;
  if (expect === undefined || !("state" in expect) || expect.state !== "continuity") return [];
  const card: IGORPartCard | null = resolved.parts.find((p) => p.ref === g.ref)?.card ?? null;
  const m = card?.checks.meter.find(
    (x) => x.red === g.check.red && x.black === g.check.black && x.user_action === g.check.user_action && x.mode === g.check.mode,
  );
  if (m === undefined || !m.red.startsWith("pin:") || !m.black.startsWith("pin:")) return [];
  return [[`part:${g.ref}.${m.red.slice(4)}`, `part:${g.ref}.${m.black.slice(4)}`]];
}

/** A part on its own (part-alone gates): its own resistor or diode, and any held joins. */
function partAloneCircuit(ref: string | null, elements: Elements, held: readonly [string, string][]) {
  return metered({
    edges: held.map(([a, b], index) => ({ a, b, index })),
    resistors: elements.resistors.filter((r) => r.ref === ref),
    diodes: elements.diodes.filter((d) => d.ref === ref),
  });
}

const MOVES_A_WIRE = /\b(move|moving|add|adding|remove|removing|pull|swap|put)\b[^.]*\bwire/i;

/** The guide gate of a requirement (8.2, 8.8, 8.9). */
function toGate(g: GateRequirement, kind: GuideGate["kind"], expect: Expectation | null, probes: Pick<Probes, "red" | "black" | "redNode" | "blackNode">): GuideGate {
  let action = g.check.user_action ?? null;
  // 8.9: a wire-moving action in a check made with USB unplugged begins with "Unplug USB".
  if (action !== null && (g.phase === "part-alone" || g.phase === "unpowered") && MOVES_A_WIRE.test(action) && !/^(Unplug USB|USB unplugged)/.test(action)) {
    action = `Unplug USB. ${action}`;
  }
  return {
    id: g.id,
    ref: g.ref,
    phase: g.phase,
    kind,
    source: g.source,
    title: g.check.title,
    red: probes.red,
    black: probes.black,
    red_probe: g.check.red,
    black_probe: g.check.black,
    red_node: probes.redNode,
    black_node: probes.blackNode,
    expect,
    user_action: action,
    why: g.check.why,
    requires_reading: g.requires_reading,
    protects_against: g.check.protects_against === undefined ? null : [...g.check.protects_against],
    if_fail: [...(g.check.if_fail ?? [])],
    fault_signature: [],
    self_test: g.selfTest === undefined ? null : { command: g.selfTest.command, params: g.selfTest.params, pass: g.selfTest.pass, via_host: g.selfTest.via_host },
  };
}

/** S0: one continuity gate per Feeder_Wire, from the header pin to the far end of the rail. */
function feederGates(
  stages: readonly StageDraft[],
  ctx: PlaceContext,
  headers: HeaderHoles,
  timeline: Timeline,
): { reads: GateRead[] } | { blocker: PlannerProblem } {
  const s0 = stages.findIndex((s) => s.kind === "power");
  if (s0 < 0) return { reads: [] };
  const reads: GateRead[] = [];
  const byId = new Map(ctx.wires.map((w) => [w.id, w] as const));
  stages[s0].wires.forEach((id, i) => {
    const w = byId.get(id);
    if (w === undefined || !isRailHole(w.to)) return;
    const to = w.to;
    const header = [...headers.holes.entries()].flatMap(([node, hs]) => hs.map((h) => ({ node, ...h }))).find((h) => stripOf(h.hole) === stripOf(w.from));
    if (header === undefined) return;
    const columns = ctx.grid.railHoleColumns;
    const far = [...columns].sort((a, b) => Math.abs(b - to.index) - Math.abs(a - to.index) || b - a)[0];
    const end = railHole(to.breadboard, to.rail, far ?? to.index);
    const rail = `${to.breadboard}:${to.rail}`;
    const gate: GuideGate = {
      id: `feeder:${rail}`,
      ref: null,
      phase: "unpowered",
      kind: "continuity",
      source: SOURCE_LAYOUT,
      title: `${header.label} reaches the whole ${to.rail} rail of breadboard ${to.breadboard}`,
      red: header.hole,
      black: end,
      red_probe: `board:${header.label}`,
      black_probe: `hole:${holeId(end)}`,
      red_node: header.node,
      black_node: null,
      expect: { state: "continuity" },
      user_action: "USB unplugged. Red probe on the board pin, black probe in the far end of the rail.",
      why: `Shows wire ${w.id} feeds ${header.label} to the ${to.rail} rail of breadboard ${to.breadboard} before any part uses that rail.`,
      requires_reading: true,
      protects_against: ["missing-wire", "wrong-rail", "wrong-row"],
      if_fail: [
        {
          reading: "No beep",
          likely: `Wire ${w.id} is missing, one hole off, or in another rail.`,
          fix: `Unplug USB. Check wire ${w.id} from the board ${header.label} pin to the ${to.rail} rail.`,
        },
      ],
      fault_signature: [],
      self_test: null,
    };
    const points: ReadPoints = { red: stripNode(header.hole), black: stripNode(end) };
    const moment = { stage: s0, k: i + 1 };
    const reading = readAt("continuity", points, timeline.at(moment));
    if (!readingMatches(reading, { state: "continuity" })) throw new Error(`feeder gate ${gate.id} does not read continuity after its wire`);
    reads.push({ gate, stageId: stages[s0].id, moment, mode: "continuity", points, held: [], alone: null });
  });
  return { reads };
}

/** A circuit with a held join, for callers outside this file (signatures, coverage). */
export function circuitAtRead(read: GateRead, timeline: Timeline) {
  if (read.alone !== null || read.moment.k < 0) {
    return partAloneCircuit(read.alone, timeline.elements, read.held);
  }
  return read.held.length === 0 ? timeline.at(read.moment) : metered(circuitOf(timeline.build(read.moment), timeline.elements, read.held));
}
