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
import type { FaultEntry, GuideGate, GuideStep, Hole, IGORBoardProfile, IGORBuildGuide, IGORPlan, Library, Placement } from "../parts";
import { expectWords, faultsOfGuide, holeId, planBuild, probeWords, wordsFor } from "../planner";
import type { GuideFault, Words } from "../planner";
import { conditionLeaves, evaluateRules, isJoined } from "../lab";
import { checkPlan, resolvePlan } from "../rules";
import type { RuleContext } from "../rules";
import { gateMembers } from "./guide";
import type { BuildGuide, CheckLine, DevkitPlacement, FaultSignature, Gate, PartPlacement, ProbeAt, Stage, Step, UsbBanner, WireColour, WirePlacement } from "./guide";
import { mergeScreens } from "./screens";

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

/** The button of a plain "REF.pressed eq 1" condition, or null. */
function pressedRef(cond: unknown): string | null {
  const c = cond as { reading?: unknown; op?: unknown; value?: unknown } | undefined;
  const [ref, what] = typeof c?.reading === "string" ? c.reading.split(".") : [];
  return what === "pressed" && c?.op === "eq" && c.value === 1 && ref !== undefined ? ref : null;
}

/**
 * For a rule that joins conditions with "all" / "any": the one button whose holding alone makes it true
 * (and nothing held false), when every condition is a button press; else null (the drawing cannot act it out).
 */
function joinedButton(plan: IGORPlan, rule: { when?: unknown }): string | null {
  const refs = conditionLeaves(rule.when).map((l) => pressedRef(l));
  if (refs.length === 0 || refs.some((ref) => ref === null)) return null;
  const only = { ...plan, behavior: { ...plan.behavior, rules: [rule] } } as IGORPlan;
  const holds = (held: Set<string>) => evaluateRules(only, held, new Map()).fires[0]?.holds;
  if (holds(new Set()) !== false) return null;
  return (refs as string[]).find((ref) => holds(new Set([ref])) === true) ?? null;
}

/** A behaviour the drawing can act out: a button that lights an LED while held, from the plan's own rules (a joined rule of button presses too). */
export function aliveOf(plan: IGORPlan, library: Library): BuildGuide["alive"] {
  const rules = (plan.behavior as { rules?: { when?: { reading?: string; op?: string; value?: unknown }; then?: { target?: string; action?: string }[]; otherwise?: { target?: string; action?: string }[] }[] } | undefined)?.rules ?? [];
  for (const r of rules) {
    const buttonRef = isJoined(r.when) ? joinedButton(plan, r) : pressedRef(r.when);
    if (buttonRef === null) continue;
    const on = (r.then ?? []).find((t) => t.action === "on");
    if (on?.target === undefined) continue;
    const led = plan.parts.find((p) => p.ref === on.target);
    const iface = led === undefined ? undefined : (library.partCards.get(led.part)?.card.interface as { load_kind?: string } | undefined);
    if (iface?.load_kind !== "led") continue;
    if ((r.otherwise ?? []).some((t) => t.target === on.target && t.action === "off")) return { buttonRef, ledRef: on.target, whilePressed: "on" };
  }
  return null;
}

/** The screen's name for a stage: "Power rails", "Buzzer", "LED + resistor", "Soil sensor, last wire". */
export function stageName(pg: IGORBuildGuide, stageId: string, words: Pick<Words, "part">): string {
  const stage = pg.stages.find((s) => s.id === stageId);
  if (stage === undefined) return stageId;
  const own = stage.parent === null ? stage : (pg.stages.find((s) => s.id === stage.parent) ?? stage);
  const refs = own.steps.flatMap((x) => (x.kind === "place-part" ? [x.ref] : []));
  const base = refs.length === 0 ? stage.title : refs.map((r) => words.part(r).replace(/^the /, "")).join(" + ");
  return cap(stage.parent === null ? base : `${base}, last wire`);
}

/** The USB banner a run of acknowledgement steps leaves: the last one decides. */
function bannerOf(steps: readonly GuideStep[]): UsbBanner | undefined {
  if (steps.length === 0) return undefined;
  const last = steps[steps.length - 1];
  return last.kind === "plug-in" ? { usb: "plugged", text: "Plug in USB now." } : { usb: "unplugged", text: "Unplug USB first." };
}

function shortHole(h: Hole): string {
  if ("rail" in h) return `the ${h.rail.endsWith("+") ? "+" : "−"} rail`;
  return `${h.row}${h.column}`;
}

/** "Push the buzzer in: VCC in e16, I/O in e17, GND in e18." One sentence, the holes drawn on the picture too. */
function partSentence(p: Placement, words: Words): string {
  const name = words.part(p.ref ?? "").replace(/^the /, "");
  const legs = p.holes.map((h) => ({ label: words.pinLabel(p.ref ?? "", h.pin_id), hole: shortHole(h.hole) }));
  const uniq = [...new Set(legs.map((l) => l.label))];
  const verb = p.kind === "lead-terminal" ? `Plug the ${name}'s lead in` : `Push the ${name} in`;
  if (uniq.length < legs.length || legs.every((l) => /\bleg\b/.test(l.label) && !/[+-]/.test(l.label))) {
    // Legs with no label of their own (a resistor), or several legs per pin (a four-leg button).
    return `${verb}${legs.some((l) => l.hole.startsWith("e")) && legs.some((l) => l.hole.startsWith("f")) ? " across the gap" : ""}, legs in ${listWords(legs.map((l) => l.hole))}.`;
  }
  if (legs.length <= 3) return `${verb} with ${listWords(legs.map((l) => `${l.label} in ${l.hole}`))}.`;
  const a = legs[0];
  const b = legs[legs.length - 1];
  return `${verb}, ${a.label} in ${a.hole} through to ${b.label} in ${b.hole}.`;
}

function listWords(items: readonly string[]): string {
  if (items.length <= 1) return items.join("");
  return `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

/** "Orange wire from the buzzer's VCC pin to the + rail." */
function wireSentence(w: IGORBuildGuide["wires"][number], words: Words): string {
  const ww = words.wire(w.id);
  const strip = (t: string) => t.replace(/ \((red|blue) line\)/, "");
  return `${cap(w.colour)} wire from ${strip(ww.from)} to ${strip(ww.to)}.`;
}

const SETTING_WORDS: Readonly<Record<string, string>> = {
  continuity: "beep",
  isolation: "beep",
  resistance: "ohms (Ω)",
  diode: "diode",
  "rail-voltage": "DC volts",
  bound: "DC volts",
};

function legOf(node: string | null): { ref: string; pin: string } | undefined {
  if (node === null || !node.startsWith("part:")) return undefined;
  const [ref, pin] = node.slice(5).split(".");
  return { ref, pin: pin ?? "" };
}

/** A planner check in the screen's words. */
function checkLine(g: GuideGate, words: Words, de: (t: string) => string): CheckLine {
  const meter = g.kind !== "self-test" && g.kind !== "label-confirm";
  const redLeg = legOf(g.red_node);
  const blackLeg = legOf(g.black_node);
  return {
    gate: g.id,
    title: lower(de(g.title)),
    text: g.text ?? de(g.title),
    setting: meter ? (SETTING_WORDS[g.kind] ?? null) : null,
    red: meter ? probeWords(g, "red", words) : null,
    black: meter ? probeWords(g, "black", words) : null,
    expect: meter ? cap(expectWords(g).replace(/^it should /, "")) : selfTestSentence(g, words),
    ...(redLeg !== undefined ? { redLeg } : {}),
    ...(blackLeg !== undefined ? { blackLeg } : {}),
    ...(g.required !== undefined ? { required: g.required } : {}),
    ...(g.troubleshoot !== undefined ? { troubleshoot: g.troubleshoot.map((t) => t.gate) } : {}),
  };
}

/** "Self-test: did you hear three short beeps?" from the planner's sentence. */
function selfTestSentence(g: GuideGate, words: Words): string {
  const t = g.text ?? "";
  const q = t.includes(": ") ? t.slice(t.indexOf(": ") + 2) : t;
  void words;
  return `Self-test: ${q.charAt(0).toLowerCase()}${q.slice(1)}`;
}

/** A row of a shared gate screen: a card's own check by its title, else the two probe points. */
function rowTitle(g: GuideGate, words: Words, de: (t: string) => string): string {
  if (g.id.startsWith("card:")) return lower(de(g.title));
  const short = (t: string) => t.replace(/^the far end of /, "");
  return `${short(probeWords(g, "red", words))} to ${short(probeWords(g, "black", words))}`;
}

/** A gate screen's title after "Meter check:", lower case first. */
function groupTitle(members: readonly GuideGate[], de: (t: string) => string): string {
  if (members.length === 1) {
    // A feeder check ("3V3 reaches the whole L+ rail of breadboard A") in the drawing's words.
    const t = de(members[0].title).replace(/^(\S+) reaches the whole [LR]([+-]) rail of breadboard [AB]$/, (_m, label: string, pol: string) => `${label} reaches the far end of the ${pol === "+" ? "+" : "−"} rail`);
    return lower(t);
  }
  switch (members[0].kind) {
    case "continuity":
      return "each of these beeps";
    case "isolation":
      return "none of these beeps";
    case "resistance":
      return "each reads its resistance";
    case "diode":
      return "each shows a diode reading";
    default:
      return `${members.length} checks`;
  }
}

/** Lower case first ("Closes when pressed" -> "closes when pressed"); a name in capitals gets "the" ("the LED ..."). */
function lower(s: string): string {
  if (/^[A-Z][a-z]/.test(s)) return s.charAt(0).toLowerCase() + s.slice(1);
  if (/^[A-Z0-9][A-Z0-9-]/.test(s)) return `the ${s}`;
  return s;
}

/**
 * Maps the planner's guide to the screen's guide (pure), one item per screen of
 * `mergeScreens` (src/render/screens.ts): every planner step is on exactly one
 * screen, every gate keeps its own reading and answer. `pinned` names gates that
 * must stay where the planner put them (an `order_before` gate).
 */
export function adaptGuide(
  id: string,
  plan: IGORPlan,
  pg: IGORBuildGuide,
  library: Library,
  profile: IGORBoardProfile,
  words: Words,
  pinned: ReadonlySet<string> = new Set(),
): BuildGuide {
  const refs = plan.parts.map((p) => p.ref);
  const de = (t: string) => deRef(t, refs, words);
  const gates = new Map(pg.gates.map((g) => [g.id, g]));
  const wires = new Map(pg.wires.map((w) => [w.id, w]));
  const steps = new Map(pg.stages.flatMap((s) => s.steps.map((x) => [x.id, x] as const)));
  const devkit = devkitOf(pg, profile);
  const screens = mergeScreens(pg, pinned);

  const stages: Stage[] = pg.stages.map((s) => ({ id: s.id, name: stageName(pg, s.id, words), items: [] }));
  const stageById = new Map(stages.map((s) => [s.id, s]));

  for (const sc of screens) {
    const items = stageById.get(sc.stageId)?.items;
    if (items === undefined) continue;
    const ackSteps = sc.acks.map((a) => steps.get(a)).filter((x): x is GuideStep => x !== undefined);
    const banner = bannerOf(ackSteps);
    const extra = { ...(banner === undefined ? {} : { banner }), plannerSteps: sc.steps };
    const step = (sid: string, text: string, action: Step["action"], callouts: string[] = [], hint?: string): Step => ({
      type: "step",
      id: sid,
      text,
      ...(hint !== undefined && hint !== "" ? { hint } : {}),
      action,
      callouts,
      ...extra,
    });
    const lead = steps.get(sc.id);
    switch (sc.kind) {
      case "ack": {
        const usb = banner?.usb === "plugged";
        items.push(step(sc.id, banner?.text ?? "Next.", usb ? { kind: "plug-usb" } : { kind: "unplug" }));
        break;
      }
      case "alive": {
        const summary = (plan.behavior as { summary?: string } | undefined)?.summary ?? "";
        items.push(step(sc.id, `It's alive! ${summary}`.trim(), { kind: "alive" }));
        break;
      }
      case "board": {
        const firsts = devkit.headers.map((h) => h.firstHole);
        const text = lead !== undefined && "text" in lead ? lead.text : "";
        items.push(step(sc.id, `Press the ${shortBoard(profile)} across both breadboards, antenna end at column 1.`, { kind: "devkit", devkit }, firsts, text));
        break;
      }
      case "part": {
        const x = steps.get(sc.steps[sc.steps.length - 1]);
        if (x === undefined || x.kind !== "place-part") throw new Error(`Screen ${sc.id} places no part.`);
        const p = pg.placements.find((q) => q.ref === x.ref);
        const entry = plan.parts.find((q) => q.ref === x.ref);
        if (p === undefined || entry === undefined) throw new Error(`No placement for ${x.ref}.`);
        const part: PartPlacement = {
          ref: x.ref,
          part: entry.part,
          legs: p.holes.map((h) => ({ pin: h.pin_id, hole: holeId(h.hole), net: h.net === null ? `unconnected:${x.ref}.${h.pin_id}` : screenNet(h.net) })),
          kind: p.kind === "lead-terminal" ? "lead-terminal" : "footprint",
          name: words.part(x.ref).replace(/^the /, ""),
          ...(p.covers !== undefined && p.covers.length > 0 ? { covers: p.covers.map(holeId) } : {}),
        };
        const holes = [...new Set(part.legs.map((l) => l.hole))];
        // Every hole for two legs; the first and the last for more (the drawing labels each pin).
        const s = step(x.id, partSentence(p, words), { kind: "part", part }, holes.length <= 2 || part.legs.length === 4 ? holes : [holes[0], holes[holes.length - 1]], x.text);
        if (sc.labels !== null) s.labels = { gates: sc.labels.gateIds, text: "Check that the labels printed on your part match these." };
        items.push({ ...s, id: sc.id });
        break;
      }
      case "wire": {
        const x = lead;
        if (x === undefined || x.kind !== "place-wire") throw new Error(`Screen ${sc.id} places no wire.`);
        const w = wires.get(x.wire_id);
        if (w === undefined) throw new Error(`No wire ${x.wire_id}.`);
        const wire: WirePlacement = { id: w.id, from: holeId(w.from), to: holeId(w.to), net: screenNet(w.net), ...colourOf(w.colour) };
        items.push(step(x.id, wireSentence(w, words), { kind: "wire", wire }, [wire.from, wire.to], x.text));
        break;
      }
      case "gates": {
        const members = sc.gates.map((g) => {
          const gate = gates.get(g);
          if (gate === undefined) throw new Error(`No gate ${g}.`);
          return gate;
        });
        const stepIds = sc.steps.filter((x) => !sc.acks.includes(x));
        if (members.every(isBenchGate)) {
          // On a shared screen each row names the two things the probes touch (or the card's own check).
          const all = members.map((g, k) => {
            const b = benchGate(stepIds[k] ?? sc.id, g, words, de);
            return members.length > 1 ? { ...b, title: rowTitle(g, words, de) } : b;
          });
          const first = all[0];
          items.push({
            ...first,
            id: sc.id,
            title: groupTitle(members, de),
            ...(all.length > 1 ? { members: all } : {}),
            ...extra,
          });
        } else {
          const g = members[0];
          const phase = g.phase === "unpowered" ? "part-alone" : g.phase;
          const probes = members.flatMap((m) => [m.red, m.black]).flatMap((h) => (h !== null && !("body" in h) ? [holeId(h as Hole)] : []));
          const checks = members.map((m) => checkLine(m, words, de));
          const sentence =
            g.phase === "self-test"
              ? selfTestSentence(g, words)
              : members.length === 1
                ? `Meter check: ${checks[0].title}.`
                : `Meter check: ${groupTitle(members, de)}.`;
          items.push(
            step(sc.id, sentence, { kind: "check", gate: g.id, phase, ref: g.ref, checks }, g.phase === "part-alone" ? [] : [...new Set(probes)], g.text),
          );
        }
        break;
      }
    }
  }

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
    stages: stages.filter((s) => s.items.length > 0),
    alive: aliveOf(plan, library),
    aliveText: (plan.behavior as { summary?: string } | undefined)?.summary,
  };
}

/** The board's name as a person says it: "ESP32 board". */
function shortBoard(profile: IGORBoardProfile): string {
  const name = profile.identity.name;
  return /esp32/i.test(name) ? "ESP32 board" : name.split(/ \(|,/)[0];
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
    ...(g.required !== undefined ? { required: g.required } : {}),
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
  // Gates the rules order before a wire stay exactly where the planner put them (screens.ts, rule 3).
  const pinned = new Set(checkPlan(plan, context).gates.filter((g) => (g.order_before ?? []).length > 0).map((g) => g.id));
  const guide = adaptGuide(id, plan, r.guide, context.library, profile, words, pinned);
  const faults = new Map(faultsOfGuide(r.guide, resolved).map((f) => [f.id, f] as const));
  const judge = judgeOf(guide, r.guide);
  return { ok: true, build: { guide: { ...guide, ...(judge === null ? {} : { judgeDemo: judge }) }, planner: r.guide, faults, judge } };
}

/**
 * The judge path, from the planner's fault list: the last module stage, and of
 * its own stage and its held-back wires' sub-stages the latest that has a meter
 * check catching a fault (so the path to "It's alive!" is short); there, the
 * first fault in rank order (then id) its checks catch. The path starts on the
 * first screen that catches it, with the fault already in the build, so the
 * first screen shows the wrong reading.
 */
export function judgeOf(guide: BuildGuide, pg: IGORBuildGuide): { startAt: string; faultId: string } | null {
  const modules = pg.stages.filter((s) => s.kind === "module");
  const last = modules[modules.length - 1];
  if (last === undefined) return null;
  const family = pg.stages.filter((s) => s.id === last.id || s.parent === last.id).map((s) => s.id);
  for (const stageId of [...family].reverse()) {
    const screens = guide.stages.filter((s) => s.id === stageId).flatMap((s) => s.items.filter((x): x is Gate => x.type === "gate"));
    const all = screens.flatMap((g) => gateMembers(g)).flatMap((g) => g.faults);
    if (all.length === 0) continue;
    const first = [...all].sort((a, b) => (a.rank ?? 0) - (b.rank ?? 0) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))[0];
    const at = screens.find((g) => gateMembers(g).some((m) => m.faults.some((f) => f.id === first.id)));
    if (at !== undefined) return { startAt: at.id, faultId: first.id };
  }
  return null;
}
