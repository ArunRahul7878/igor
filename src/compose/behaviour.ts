/**
 * What can be said with the chosen parts, read from part cards only.
 *
 * A reading is offered when a card lists it in `runtime.readings`; an action when a
 * card lists it in `runtime.actions`. Units, ranges and parameters come from the card
 * text. A card that declares neither offers nothing: that is a gap in the card for a
 * person to fill, not something this file works around. No part is named here.
 */
import type { IGORPartCard, IGORPlan, Library } from "../parts";
import type { ActionPick, Choices, Cmp, PartChoice, RuleChoice, ShowChoice } from "./types";

type PlanBehavior = NonNullable<IGORPlan["behavior"]>;
export type PlanRule = NonNullable<PlanBehavior["rules"]>[number];
export type PlanDisplay = NonNullable<PlanBehavior["display"]>[number];

// ---------------------------------------------------------------------------
// Options
// ---------------------------------------------------------------------------

export interface ReadingOption {
  ref: string;
  reading: string;
  partName: string;
  /** Plain words: "distance", "moisture", "pressed". */
  label: string;
  /** Unit as the card writes it ("cm", "%", "bool"). */
  unit: string;
  /** Unit for a person ("°C" for "C", empty for a yes/no reading). */
  unitText: string;
  kind: "bool" | "number";
  min?: number;
  max?: number;
  step: number;
  /** The card says the reading needs a tare or a two-point calibration first. */
  needsCalibration: boolean;
  description: string;
}

export interface ParamSpec {
  key: string;
  label: string;
  min?: number;
  max?: number;
  step: number;
  default: number;
  /** The card's own words for the parameter. */
  hint: string;
  /** A parameter that sets how long something lasts, so it is not undone by the opposite action. */
  duration: boolean;
}

export interface ActionOption {
  ref: string;
  action: string;
  partName: string;
  /** Plain words: "on", "set angle". */
  label: string;
  description: string;
  params: ParamSpec[];
  /** Position in the card's action list. Cards list the pair they want undone next to each other. */
  index: number;
}

export interface DisplayOption {
  ref: string;
  partName: string;
}

export interface Idea {
  id: string;
  /** One sentence, ready to show. */
  text: string;
  rule?: RuleChoice;
  show?: ShowChoice;
}

export interface BehaviourOptions {
  readings: ReadingOption[];
  actions: ActionOption[];
  displays: DisplayOption[];
  ideas: Idea[];
  /** Parts that sense nothing and do nothing the plan can say: card gaps, one sentence each. */
  silent: { ref: string; partName: string; why: string }[];
}

// ---------------------------------------------------------------------------
// Words
// ---------------------------------------------------------------------------

/** Names for the parts as a person says them: "LED 1", "LED 2" when there are two of a kind. */
export function partNames(parts: readonly PartChoice[], library: Library): Map<string, string> {
  const out = new Map<string, string>();
  const total = new Map<string, number>();
  for (const p of parts) total.set(p.part, (total.get(p.part) ?? 0) + 1);
  const seen = new Map<string, number>();
  for (const p of parts) {
    const card = library.partCards.get(p.part)?.card;
    const base = card === undefined ? p.part : (card.identity.short_name ?? card.identity.name);
    const n = (seen.get(p.part) ?? 0) + 1;
    seen.set(p.part, n);
    out.set(p.ref, (total.get(p.part) ?? 1) > 1 ? `${base} ${String(n)}` : base);
  }
  return out;
}

const words = (id: string): string => id.replace(/_/g, " ");

function unitText(unit: string): string {
  if (unit === "bool") return "";
  if (unit === "C") return "°C";
  return unit;
}

/** The suffixes of a reading id that only repeat its unit: distance_cm, moisture_pct. */
function unitTokens(unit: string): string[] {
  const u = unit.toLowerCase();
  return [u, u.replace(/[^a-z]/g, ""), u === "%" ? "pct" : u, u === "deg/s" ? "dps" : u];
}

function readingLabel(id: string, unit: string): string {
  const bits = id.split("_");
  if (bits.length > 1 && unitTokens(unit).includes(bits[bits.length - 1])) bits.pop();
  return bits.join(" ");
}

const NUM = "-?\\d+(?:\\.\\d+)?";

/** Range of a reading, from the card's own words: "2 to 400 cm", a percent, or an analog output range in mV. */
function rangeOf(card: IGORPartCard, unit: string, description: string): { min: number; max: number } | null {
  const m = new RegExp(`(${NUM})\\s*(?:to|\\.\\.|–|-)\\s*(${NUM})`).exec(description);
  if (m !== null && Number(m[2]) > Number(m[1])) return { min: Number(m[1]), max: Number(m[2]) };
  if (unit === "%") return { min: 0, max: 100 };
  if (unit === "mV") {
    const i = card.interface as { out_min_v?: unknown; out_max_v?: unknown };
    if (typeof i.out_min_v === "number" && typeof i.out_max_v === "number" && i.out_max_v > i.out_min_v) {
      return { min: i.out_min_v * 1000, max: i.out_max_v * 1000 };
    }
  }
  return null;
}

function stepFor(min: number | undefined, max: number | undefined): number {
  if (min === undefined || max === undefined) return 1;
  return max - min >= 10 ? 1 : 0.1;
}

/** A round number near x: 101.5 becomes 100, 41.9 becomes 40. */
export function niceRound(x: number): number {
  if (!Number.isFinite(x) || x === 0) return 0;
  const mag = 10 ** Math.floor(Math.log10(Math.abs(x)));
  const step = mag / 2;
  const r = Math.round(x / step) * step;
  return Math.abs(r) >= 1 ? r : Number(r.toFixed(2));
}

function paramSpec(key: string, hint: string): ParamSpec {
  const range = new RegExp(`(${NUM})\\s*\\.\\.\\s*(${NUM})`).exec(hint);
  const min = range === null ? undefined : Number(range[1]);
  const max = range === null ? undefined : Number(range[2]);
  const lead = new RegExp(`(${NUM})\\s*=`).exec(hint);
  const duration = /^for_/.test(key);
  let def = 0;
  if (min !== undefined && max !== undefined) def = Math.round((min + max) / 2);
  else if (lead !== null) def = Number(lead[1]);
  else if (/_ms$/.test(key)) def = 500;
  else if (/_s$/.test(key)) def = 10;
  const label = key.endsWith("_ms")
    ? `${words(key.slice(0, -3))} (ms)`
    : key.endsWith("_s")
      ? `${words(key.slice(0, -2))} (seconds)`
      : key === "deg"
        ? "angle (degrees)"
        : words(key);
  const step = /_ms$/.test(key) ? 50 : min !== undefined && max !== undefined && max - min < 10 ? 0.1 : 1;
  return { key, label, ...(min === undefined ? {} : { min }), ...(max === undefined ? {} : { max }), step, default: def, hint, duration };
}

// ---------------------------------------------------------------------------
// Reading the cards
// ---------------------------------------------------------------------------

interface CardRef {
  choice: PartChoice;
  card: IGORPartCard;
  name: string;
}

function cardsOf(parts: readonly PartChoice[], library: Library): CardRef[] {
  const names = partNames(parts, library);
  const out: CardRef[] = [];
  for (const choice of parts) {
    const card = library.partCards.get(choice.part)?.card;
    if (card !== undefined) out.push({ choice, card, name: names.get(choice.ref) ?? choice.ref });
  }
  return out;
}

function readingsOf(c: CardRef): ReadingOption[] {
  return (c.card.runtime.readings ?? []).map((r) => {
    const kind = r.unit === "bool" ? "bool" : "number";
    const range = kind === "bool" ? { min: 0, max: 1 } : rangeOf(c.card, r.unit, r.description);
    return {
      ref: c.choice.ref,
      reading: r.id,
      partName: c.name,
      label: readingLabel(r.id, r.unit),
      unit: r.unit,
      unitText: unitText(r.unit),
      kind,
      ...(range === null ? {} : { min: range.min, max: range.max }),
      step: kind === "bool" ? 1 : stepFor(range?.min, range?.max),
      needsCalibration: r.calibration !== "none",
      description: r.description,
    } satisfies ReadingOption;
  });
}

function actionsOf(c: CardRef): ActionOption[] {
  return (c.card.runtime.actions ?? []).map((a, index) => ({
    ref: c.choice.ref,
    action: a.id,
    partName: c.name,
    label: words(a.id),
    description: a.description,
    params: Object.entries((a.params ?? {}) as Record<string, string>).map(([k, v]) => paramSpec(k, String(v))),
    index,
  }));
}

/** The value a new rule starts with for a reading: yes for a yes/no reading, else the middle of its range. */
export function defaultValue(r: ReadingOption): number {
  if (r.kind === "bool") return 1;
  if (r.min !== undefined && r.max !== undefined) return niceRound((r.min + r.max) / 2);
  return 0;
}

/** A new action pick with the card's parameters at their starting values. */
export function pickOf(a: ActionOption): ActionPick {
  return {
    target: a.ref,
    action: a.action,
    ...(a.params.length === 0 ? {} : { params: Object.fromEntries(a.params.map((p) => [p.key, p.default])) }),
  };
}

/**
 * The action that undoes `a`: the next one on the same card, offered only for the first. Cards list
 * the pair they want undone next to each other (on, off). A card that does not is a gap: the
 * person picks "otherwise" by hand.
 */
export function undoOf(a: ActionOption, all: readonly ActionOption[]): ActionOption | null {
  if (a.index !== 0 || a.params.some((p) => p.duration)) return null;
  return all.find((x) => x.ref === a.ref && x.index === 1) ?? null;
}

const OP_WORDS: Record<Cmp, string> = {
  lt: "under",
  le: "at most",
  gt: "over",
  ge: "at least",
  eq: "exactly",
  ne: "not",
};

/** Words for the comparison operators, in the order a picker lists them. */
export const OPS: readonly { op: Cmp; words: string }[] = (["lt", "gt", "le", "ge"] as Cmp[]).map((op) => ({ op, words: OP_WORDS[op] }));

const trimNumber = (n: number): string => String(Number(n.toFixed(2)));

/** "distance is under 20 cm", "button is pressed". */
export function conditionWords(r: ReadingOption, op: Cmp, value: number, for_ms?: number): string {
  const hold = for_ms !== undefined && for_ms > 0 ? ` for ${trimNumber(for_ms / 1000)} s` : "";
  if (r.kind === "bool") {
    const yes = (op === "eq" && value >= 0.5) || (op === "ne" && value < 0.5);
    return `${r.partName} is ${yes ? "" : "not "}${r.label}${hold}`;
  }
  const unit = r.unitText === "" ? "" : r.unitText === "%" || r.unitText === "°C" ? r.unitText : ` ${r.unitText}`;
  return `${r.partName} ${r.label} is ${OP_WORDS[op]} ${trimNumber(value)}${unit}${hold}`;
}

export function actionWords(a: ActionOption, pick?: ActionPick): string {
  const params = a.params
    .map((p) => {
      const v = pick?.params?.[p.key] ?? p.default;
      return `${p.label.replace(/ \(.*\)$/, "")} ${trimNumber(v)}`;
    })
    .join(", ");
  return `${a.partName} ${a.label}${params === "" ? "" : ` (${params})`}`;
}

// ---------------------------------------------------------------------------
// Public: options and ideas
// ---------------------------------------------------------------------------

const isDisplay = (c: CardRef): boolean => c.card.identity.category === "display";

/** Everything the chosen parts allow people to say. Deterministic. */
export function behaviourOptions(parts: readonly PartChoice[], library: Library): BehaviourOptions {
  const cards = cardsOf(parts, library);
  const readings = cards.flatMap(readingsOf);
  const actions = cards.filter((c) => !isDisplay(c)).flatMap(actionsOf);
  const displays: DisplayOption[] = cards.filter(isDisplay).map((c) => ({ ref: c.choice.ref, partName: c.name }));
  const silent = cards
    .filter((c) => readingsOf(c).length === 0 && actionsOf(c).length === 0 && !isDisplay(c))
    .map((c) => ({
      ref: c.choice.ref,
      partName: c.name,
      why: `${c.name} does not say what it can sense or do, so it has no sentences yet.`,
    }));

  const ideas: Idea[] = [];
  const usable = readings.filter((r) => r.kind === "bool" || (r.min !== undefined && r.max !== undefined));
  const firstActions = actions.filter((a) => a.index === 0);
  let n = 0;
  outer: for (const r of usable) {
    for (const a of firstActions) {
      if (a.ref === r.ref) continue;
      const undo = undoOf(a, actions);
      const value = r.kind === "bool" ? 1 : niceRound((r.min as number) + 0.25 * ((r.max as number) - (r.min as number)));
      const rule: RuleChoice = {
        id: `idea-${String(n + 1)}`,
        ref: r.ref,
        reading: r.reading,
        op: r.kind === "bool" ? "eq" : "lt",
        value,
        then: [pickOf(a)],
        ...(undo === null ? {} : { otherwise: [pickOf(undo)] }),
      };
      const text = `When ${conditionWords(r, rule.op, rule.value)}, ${actionWords(a, rule.then[0])}${undo === null ? "" : `, otherwise ${actionWords(undo, pickOf(undo))}`}.`;
      ideas.push({ id: rule.id, text, rule });
      n += 1;
      if (n >= 2) break outer;
    }
  }
  for (const d of displays) {
    const shown = readings.filter((r) => r.kind === "number").slice(0, 3);
    if (shown.length === 0) continue;
    const show: ShowChoice = { id: "idea-show", target: d.ref, readings: shown.map((r) => ({ ref: r.ref, reading: r.reading })) };
    const list = shown.map((r) => r.label).join(", ");
    ideas.push({ id: "idea-show", text: `Always show ${list} on the ${d.partName}.`, show });
    break;
  }
  return { readings, actions, displays, ideas: ideas.slice(0, 3), silent };
}

/** One sentence for a rule, using the same words as the pickers. Null if a part or reading is missing. */
export function describeRule(rule: RuleChoice, parts: readonly PartChoice[], library: Library): string | null {
  const opts = behaviourOptions(parts, library);
  const r = opts.readings.find((x) => x.ref === rule.ref && x.reading === rule.reading);
  if (r === undefined) return null;
  const say = (list: ActionPick[]): string[] =>
    list.flatMap((p) => {
      const a = opts.actions.find((x) => x.ref === p.target && x.action === p.action);
      return a === undefined ? [] : [actionWords(a, p)];
    });
  const then = say(rule.then);
  if (then.length === 0) return null;
  const other = say(rule.otherwise ?? []);
  return `When ${conditionWords(r, rule.op, rule.value, rule.for_ms)}, ${then.join(" and ")}${other.length === 0 ? "" : `, otherwise ${other.join(" and ")}`}.`;
}

// ---------------------------------------------------------------------------
// Into the plan's own behaviour format
// ---------------------------------------------------------------------------

export interface PlannedBehaviour {
  rules: PlanRule[];
  display: PlanDisplay[];
  /** Why a rule or display was left out. */
  dropped: string[];
  summary: string;
  sample_ms: number;
}

/** Keeps the parameters the card declares, as numbers, filling missing ones from the card's starting values. */
function commandOf(p: ActionPick, opts: BehaviourOptions): PlanRule["then"][number] | null {
  const a = opts.actions.find((x) => x.ref === p.target && x.action === p.action);
  if (a === undefined) return null;
  const params: Record<string, number> = {};
  for (const spec of a.params) {
    const given = p.params?.[spec.key];
    let v = typeof given === "number" && Number.isFinite(given) ? given : spec.default;
    if (spec.min !== undefined) v = Math.max(spec.min, v);
    if (spec.max !== undefined) v = Math.min(spec.max, v);
    params[spec.key] = v;
  }
  return { target: p.target, action: p.action, ...(a.params.length === 0 ? {} : { params }) };
}

/** How often sensors are read: twice a second unless a rule holds for long. */
const SAMPLE_MS = 200;

export function plannedBehaviour(choices: Pick<Choices, "parts" | "rules" | "shows">, library: Library): PlannedBehaviour {
  const opts = behaviourOptions(choices.parts, library);
  const names = partNames(choices.parts, library);
  const rules: PlanRule[] = [];
  const display: PlanDisplay[] = [];
  const dropped: string[] = [];
  const sentences: string[] = [];

  for (const rule of choices.rules) {
    const reading = opts.readings.find((x) => x.ref === rule.ref && x.reading === rule.reading);
    const then = rule.then.map((p) => commandOf(p, opts));
    const otherwise = (rule.otherwise ?? []).map((p) => commandOf(p, opts));
    if (reading === undefined || then.length === 0 || then.includes(null) || otherwise.includes(null)) {
      dropped.push(`A rule was left out because ${reading === undefined ? "the part that senses is not there" : "a part it acts on is not there"}.`);
      continue;
    }
    if (rules.length >= 8) {
      dropped.push("Only the first 8 rules fit in a plan.");
      break;
    }
    const hold = rule.for_ms !== undefined && Number.isInteger(rule.for_ms) && rule.for_ms > 0 ? { for_ms: Math.min(600000, rule.for_ms) } : {};
    rules.push({
      when: { reading: `${rule.ref}.${rule.reading}`, op: rule.op, value: rule.value, ...hold },
      then: (then as NonNullable<(typeof then)[number]>[]).slice(0, 4) as PlanRule["then"],
      ...(otherwise.length === 0 ? {} : { otherwise: (otherwise as NonNullable<(typeof otherwise)[number]>[]).slice(0, 4) as PlanRule["then"] }),
    });
    const s = describeRule(rule, choices.parts, library);
    if (s !== null) sentences.push(s);
  }

  for (const show of choices.shows) {
    const target = opts.displays.find((d) => d.ref === show.target);
    const lines: string[] = [];
    for (const rd of show.readings.slice(0, 4)) {
      const r = opts.readings.find((x) => x.ref === rd.ref && x.reading === rd.reading);
      if (r === undefined) continue;
      const label = r.label.charAt(0).toUpperCase() + r.label.slice(1, 9);
      const decimals = r.step >= 1 ? 0 : 1;
      lines.push(`${label} {${rd.ref}.${rd.reading}:${String(decimals)}}${r.unit === "bool" || r.unit === "" ? "" : ` ${r.unit}`}`);
    }
    if (target === undefined || lines.length === 0) {
      dropped.push("A display was left out because the display or what it shows is not there.");
      continue;
    }
    if (display.length >= 2) {
      dropped.push("Only 2 displays fit in a plan.");
      break;
    }
    display.push({ target: show.target, lines: lines as PlanDisplay["lines"] });
    sentences.push(`Show ${show.readings.map((rd) => opts.readings.find((x) => x.ref === rd.ref && x.reading === rd.reading)?.label ?? "").filter((x) => x !== "").join(", ")} on the ${names.get(show.target) ?? show.target}.`);
  }

  return { rules, display, dropped, summary: sentences.join(" ").slice(0, 300), sample_ms: SAMPLE_MS };
}
