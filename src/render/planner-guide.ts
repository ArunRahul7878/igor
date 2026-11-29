/**
 * The planner's guide on screen. Pure.
 *
 * `adaptGuide` maps the planner's `BuildGuide` (spec planner, schema
 * build-guide) to the shape the guide view and the virtual bench read
 * (`src/render/guide.ts`), by the table in docs/briefs/003c section 3:
 * stages and steps one to one (a gate step becomes a meter-check screen when it
 * is read on the bench before power, and a check screen otherwise), the board
 * placement becomes the DevKit step, placements become parts, wires keep their
 * holes and the planner's colour names, gates keep the planner's expectation,
 * probes on a part pin follow the leg, and every fault signature keeps the
 * planner's sentence, suspect and correct hole.
 *
 * `plannedBuild` runs `planBuild` and adds what the screen needs beside the
 * guide: the planner's faults of the finished guide (to draw an injected
 * fault where it is), and the judge path's start and fault.
 *
 * No rule or electrical logic: readings and faults are the planner's.
 */
import type { FaultEntry, GuideGate, Hole, IGORBoardProfile, IGORBuildGuide, IGORPlan, Library } from "../parts";
import { faultsOfGuide, holeId, planBuild, probeWords, wordsFor } from "../planner";
import type { GuideFault, Words } from "../planner";
import { resolvePlan } from "../rules";
import type { RuleContext } from "../rules";
import type { BuildGuide, DevkitPlacement, FaultSignature, Gate, GuideItem, PartPlacement, ProbeAt, Stage, Step, WireColour, WirePlacement } from "./guide";

const METER_KINDS = new Set(["continuity", "isolation", "resistance", "diode"]);

/** True when the virtual bench reads this gate with its meter: unpowered, a meter kind, with an expectation. */
export function isBenchGate(g: GuideGate): boolean {
  return g.phase === "unpowered" && METER_KINDS.has(g.kind) && g.expect !== null;
}

function cap(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** Text from the rules with plan refs replaced by part names ("LED1 short leg" -> "the LED short leg"). */
export function deRef(text: string, refs: readonly string[], words: Pick<Words, "part">): string {
  let out = text;
  for (const ref of [...refs].sort((a, b) => b.length - a.length)) {
    out = out.replace(new RegExp(`(^|[^A-Za-z0-9_])${ref.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![A-Za-z0-9_])`, "g"), (_m, pre: string) => `${pre}${words.part(ref)}`);
  }
  return out.replace(/(^|[.:!?]\s+)the /g, (_m, pre: string) => `${pre}The `);
}

/** What the meter shows for a planner reading, in the person's words. */
export function readingWords(r: FaultEntry["faulted_reading"]): string {
  if (r === undefined) return "A different reading";
  switch (r.kind) {
    case "continuity":
      return r.value ? "Beeps" : "No beep";
    case "diode":
      return r.conducts ? "A diode reading" : "OL (open)";
    case "open":
      return "OL (open)";
    case "resistance":
      return r.max === 0 ? "0 Ω, a short" : "A different resistance";
  }
}

/** A rule-check net name in the screen's words: a board pin's net is named by its label, as the DevKit drawing names it. */
export function screenNet(net: string): string {
  return net.startsWith("board:") ? net.slice("board:".length) : net;
}

function colourOf(name: string): { colour: WireColour; named?: string } {
  if (name === "red" || name === "orange" || name === "black") return { colour: name };
  return { colour: "signal", named: name };
}

/** The DevKit placement from the board placement's holes: the first hole of each header and the way the pins run. */
export function devkitOf(pg: IGORBuildGuide, profile: IGORBoardProfile): DevkitPlacement {
  const board = pg.placements.find((p) => p.ref === null);
  if (board === undefined) throw new Error("The guide places no board.");
  let usbEnd: DevkitPlacement["usbEnd"] = "bottom";
  const headers = profile.headers.map((hd) => {
    const at = (i: number) => board.holes.find((h) => h.pin_id === `${hd.id}.${hd.pins[i]}`)?.hole;
    const first = at(0);
    const second = at(1);
    if (first === undefined) throw new Error(`The board placement has no hole for ${hd.id}.${hd.pins[0]}.`);
    if (second !== undefined && !("rail" in second) && !("rail" in first) && second.column < first.column) usbEnd = "top";
    return { header: hd.id, firstHole: holeId(first) };
  });
  return { board: profile.id, headers, usbEnd };
}

function probeOf(node: string | null, hole: GuideGate["red"]): ProbeAt | null {
  if (node !== null && node.startsWith("part:")) {
    const [ref, pin] = node.slice(5).split(".");
    return { leg: { ref, pin: pin ?? "" } };
  }
  if (hole !== null && !("body" in hole)) return { hole: holeId(hole) };
  return null;
}

function suspectOf(e: FaultEntry): FaultSignature["suspect"] {
  if (e.suspect !== undefined && "wire" in e.suspect) return { kind: "wire", id: e.suspect.wire };
  if (e.suspect !== undefined && "ref" in e.suspect) return { kind: "part", ref: e.suspect.ref };
  return { kind: "pin", label: "" };
}

function faultOf(e: FaultEntry): FaultSignature {
  return {
    id: e.id,
    reading: readingWords(e.faulted_reading),
    text: `${e.sentence} ${e.fix}`,
    suspect: suspectOf(e),
    ...(e.should_be !== undefined && e.should_be !== null ? { shouldBe: holeId(e.should_be) } : {}),
    ...(e.moved_to !== undefined && e.moved_to !== null ? { movedTo: holeId(e.moved_to) } : {}),
    rank: e.rank,
  };
}

/** A behaviour the drawing can act out: a button that lights an LED while held, from the plan's own rules. */
export function aliveOf(plan: IGORPlan, library: Library): BuildGuide["alive"] {
  const rules = (plan.behavior as { rules?: { when?: { reading?: string; op?: string; value?: unknown }; then?: { target?: string; action?: string }[]; otherwise?: { target?: string; action?: string }[] }[] } | undefined)?.rules ?? [];
  for (const r of rules) {
    const reading = r.when?.reading ?? "";
    const [buttonRef, what] = reading.split(".");
    if (what !== "pressed" || r.when?.op !== "eq" || r.when.value !== 1) continue;
    const on = (r.then ?? []).find((t) => t.action === "on");
    if (on?.target === undefined) continue;
    const led = plan.parts.find((p) => p.ref === on.target);
    const iface = led === undefined ? undefined : (library.partCards.get(led.part)?.card.interface as { load_kind?: string } | undefined);
    if (iface?.load_kind !== "led") continue;
    if ((r.otherwise ?? []).some((t) => t.target === on.target && t.action === "off")) return { buttonRef, ledRef: on.target, whilePressed: "on" };
  }
  return null;
}

/** Maps the planner's guide to the screen's guide (pure). */
export function adaptGuide(id: string, plan: IGORPlan, pg: IGORBuildGuide, library: Library, profile: IGORBoardProfile, words: Words): BuildGuide {
  const refs = plan.parts.map((p) => p.ref);
  const de = (t: string) => deRef(t, refs, words);
  const gates = new Map(pg.gates.map((g) => [g.id, g]));
  const wires = new Map(pg.wires.map((w) => [w.id, w]));
  const devkit = devkitOf(pg, profile);
  const lastStage = pg.stages.length - 1;

  const stages: Stage[] = pg.stages.map((s, si) => {
    const items: GuideItem[] = [];
    const step = (sid: string, text: string, action: Step["action"], callouts: string[] = [], hint?: string): Step => ({
      type: "step",
      id: sid,
      text,
      ...(hint !== undefined && hint !== "" ? { hint } : {}),
      action,
      callouts,
    });
    s.steps.forEach((x, xi) => {
      switch (x.kind) {
        case "unplug":
          items.push(step(x.id, x.text, si === 0 && xi === 0 ? { kind: "boards" } : { kind: "unplug" }));
          break;
        case "place-board": {
          const board = pg.placements.find((p) => p.ref === null);
          const firsts = devkit.headers.map((h) => h.firstHole);
          items.push(step(x.id, x.text, { kind: "devkit", devkit }, board === undefined ? [] : firsts, x.hint));
          break;
        }
        case "confirm-labels":
          items.push(step(x.id, x.text, { kind: "note" }));
          break;
        case "place-part": {
          const p = pg.placements.find((q) => q.ref === x.ref);
          const entry = plan.parts.find((q) => q.ref === x.ref);
          if (p === undefined || entry === undefined) throw new Error(`No placement for ${x.ref}.`);
          const part: PartPlacement = {
            ref: x.ref,
            part: entry.part,
            legs: p.holes.map((h) => ({ pin: h.pin_id, hole: holeId(h.hole), net: h.net === null ? `unconnected:${x.ref}.${h.pin_id}` : screenNet(h.net) })),
            kind: p.kind === "lead-terminal" ? "lead-terminal" : "footprint",
            name: words.part(x.ref).replace(/^the /, ""),
          };
          const holes = [...new Set(part.legs.map((l) => l.hole))];
          items.push(step(x.id, x.text, { kind: "part", part }, holes.length <= 4 ? holes : [holes[0], holes[holes.length - 1]], x.hint));
          break;
        }
        case "place-wire": {
          const w = wires.get(x.wire_id);
          if (w === undefined) throw new Error(`No wire ${x.wire_id}.`);
          const wire: WirePlacement = { id: w.id, from: holeId(w.from), to: holeId(w.to), net: screenNet(w.net), ...colourOf(w.colour) };
          items.push(step(x.id, x.text, { kind: "wire", wire }, [wire.from, wire.to], x.hint));
          break;
        }
        case "gate": {
          const g = gates.get(x.gate_id);
          if (g === undefined) throw new Error(`No gate ${x.gate_id}.`);
          if (isBenchGate(g)) {
            items.push(benchGate(x.id, g, words, de));
          } else {
            const phase = g.phase === "unpowered" ? "part-alone" : g.phase;
            const probes = [g.red, g.black].flatMap((h) => (h !== null && !("body" in h) ? [holeId(h as Hole)] : []));
            items.push(step(x.id, g.text ?? de(g.title), { kind: "check", gate: g.id, phase }, g.phase === "part-alone" ? [] : probes));
          }
          break;
        }
        case "plug-in":
          items.push(step(x.id, x.text, { kind: "plug-usb" }));
          break;
        case "stage-done":
          if (si === lastStage) {
            const summary = (plan.behavior as { summary?: string } | undefined)?.summary ?? "";
            items.push(step(x.id, `It's alive! ${summary}`.trim(), { kind: "alive" }));
          } else items.push(step(x.id, x.text, { kind: "note" }));
          break;
      }
    });
    return { id: s.id, name: de(s.title), items };
  });

  const facts = pg.unverified_facts.reduce((n, f) => n + f.hand_check_ids.length, 0);
  return {
    id,
    title: plan.title,
    plan,
    provenance: "planner",
    trustNote:
      facts === 0
        ? "Planned by IGOR from the part cards and the board profile."
        : `Planned by IGOR from the part cards; ${facts} layout facts (footprints, the breadboard grid) still wait for a person to check them on real parts.`,
    stages,
    alive: aliveOf(plan, library),
    aliveText: (plan.behavior as { summary?: string } | undefined)?.summary,
  };
}

function benchGate(id: string, g: GuideGate, words: Words, de: (t: string) => string): Gate {
  const red = probeOf(g.red_node, g.red);
  const black = probeOf(g.black_node, g.black);
  if (red === null || black === null) throw new Error(`Gate ${g.id} has a probe with no hole.`);
  const e = g.expect as { state?: "continuity" | "no-continuity"; min?: number; max?: number; unit?: string };
  const planner =
    e.state !== undefined ? { state: e.state } : { min: e.min ?? 0, max: e.max ?? 0, unit: e.unit ?? "ohm" };
  const sameRef = g.ref !== null && g.red_node?.startsWith(`part:${g.ref}.`) === true && g.black_node?.startsWith(`part:${g.ref}.`) === true;
  const held = sameRef && g.kind === "continuity" && g.user_action !== null && /\bhold\b/i.test(g.user_action);
  return {
    type: "gate",
    id,
    title: cap(de(g.title)),
    phase: "unpowered",
    mode: g.kind === "resistance" ? "resistance" : g.kind === "diode" ? "diode" : "continuity",
    ...(g.text !== undefined ? { text: g.text } : {}),
    red,
    black,
    redText: `Red probe: ${probeWords(g, "red", words)}.`,
    blackText: `Black probe: ${probeWords(g, "black", words)}.`,
    expectFrom: { planner },
    why: de(g.why),
    ...(held && g.ref !== null ? { hold: g.ref } : {}),
    faults: g.fault_signature.map(faultOf),
    plannerGate: g.id,
  };
}

// ---------------------------------------------------------------------------
// The planned build: guide, faults, judge path
// ---------------------------------------------------------------------------

export interface PlannedBuild {
  guide: BuildGuide;
  /** The planner's own guide. */
  planner: IGORBuildGuide;
  /** Every planner fault of the finished guide, by id. */
  faults: ReadonlyMap<string, GuideFault>;
  /** The judge path: the screen it starts on and the injected planner fault. */
  judge: { startAt: string; faultId: string } | null;
}

export type PlannedBuildResult = { ok: true; build: PlannedBuild } | { ok: false; codes: string[]; sentences: string[] };

/** `planBuild` on a plan (fixes already accepted), adapted for the screen. */
export function plannedBuild(id: string, plan: IGORPlan, context: RuleContext): PlannedBuildResult {
  const r = planBuild(plan, context);
  if (!r.ok) return { ok: false, codes: r.codes, sentences: r.problems.map((p) => p.message) };
  const resolved = resolvePlan(plan, context.library).resolved;
  const profile = context.library.boardProfiles.get(plan.board)?.board;
  if (resolved === null || profile === undefined) return { ok: false, codes: ["PLANNER_FAILED"], sentences: ["IGOR could not read this plan's board."] };
  const words = wordsFor(resolved, r.guide.placements, r.guide.wires);
  const guide = adaptGuide(id, plan, r.guide, context.library, profile, words);
  const faults = new Map(faultsOfGuide(r.guide, resolved).map((f) => [f.id, f] as const));
  const judge = judgeOf(guide, r.guide);
  return { ok: true, build: { guide: { ...guide, ...(judge === null ? {} : { judgeDemo: judge }) }, planner: r.guide, faults, judge } };
}

/**
 * The judge path, from the planner's fault list: of every fault an unpowered
 * meter check of the last module stage catches, the first in rank order (then
 * id); the path starts on the first of those checks that catches it, with the
 * fault already in the build, so the first screen shows the wrong reading.
 */
export function judgeOf(guide: BuildGuide, pg: IGORBuildGuide): { startAt: string; faultId: string } | null {
  const modules = pg.stages.filter((s) => s.kind === "module");
  const last = modules[modules.length - 1];
  if (last === undefined) return null;
  const family = new Set(pg.stages.filter((s) => s.id === last.id || s.parent === last.id).map((s) => s.id));
  const gates = guide.stages.filter((s) => family.has(s.id)).flatMap((s) => s.items.filter((x): x is Gate => x.type === "gate"));
  const all = gates.flatMap((g) => g.faults);
  if (all.length === 0) return null;
  const first = [...all].sort((a, b) => (a.rank ?? 0) - (b.rank ?? 0) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))[0];
  const at = gates.find((g) => g.faults.some((f) => f.id === first.id));
  return at === undefined ? null : { startAt: at.id, faultId: first.id };
}
