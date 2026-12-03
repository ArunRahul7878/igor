/**
 * What the live panel on the sheets page shows while the board runs (spec
 * firmware-and-bridge task 9.3): each reading a rule uses, with its unit, and
 * each output's state. Pure; it reads the run config and the folded run view
 * (`reduceRunEvents`) and nothing else. It shows the readings the rules use and,
 * for a part read through an analog pin, its raw millivolts whatever the rules
 * use, so a person always sees something real.
 */
import type { RunViewState } from "./run-view";
import type { RunConfig } from "./protocol";

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);

/** Every `REF.reading` a condition names, nested `all` and `any` included. */
function conditionKeys(cond: unknown, out: string[]): void {
  if (!isObj(cond)) return;
  if (Array.isArray(cond.all)) for (const c of cond.all) conditionKeys(c, out);
  else if (Array.isArray(cond.any)) for (const c of cond.any) conditionKeys(c, out);
  else if (typeof cond.reading === "string") out.push(cond.reading);
}

/** The readings the config's rules use, once each, in first-use order. */
export function ruleReadingKeys(config: Pick<RunConfig, "rules">): string[] {
  const all: string[] = [];
  for (const r of config.rules ?? []) if (isObj(r)) conditionKeys(r.when, all);
  return [...new Set(all)];
}

export interface LiveReadingRow {
  key: string;
  ref: string;
  /** The part's name, with the reading's name when the part has several used readings. */
  label: string;
  unit: string;
  /** "1840 mV", "yes", or "no reading yet". */
  text: string;
  known: boolean;
}

export interface LiveOutputRow {
  ref: string;
  name: string;
  /** "on", "off", "beeping", "blinking", "quiet", or "waiting for the first reading". */
  text: string;
}

export interface LiveInput {
  config: Pick<RunConfig, "rules" | "devices">;
  parts: readonly { ref: string; name: string }[];
  units: Readonly<Record<string, string>>;
}

const ACTION_TEXT: Readonly<Record<string, string>> = { on: "on", off: "off", beep: "beeping", blink: "blinking", mute: "quiet" };

const shortNumber = (v: number): string => String(Math.round(v * 100) / 100);

function readingText(value: RunViewState["values"][string] | undefined, unit: string): { text: string; known: boolean } {
  if (value === undefined || value.kind !== "number") return { text: "no reading yet", known: false };
  if (unit === "bool") return { text: value.value === 0 ? "no" : "yes", known: true };
  return { text: unit === "" || unit === "counts" ? shortNumber(value.value) : `${shortNumber(value.value)} ${unit}`, known: true };
}

function actionsOf(rule: Obj, key: "then" | "otherwise"): { target: string; action: string }[] {
  const list = rule[key];
  if (!Array.isArray(list)) return [];
  return list.filter(isObj).flatMap((a) => (typeof a.target === "string" && typeof a.action === "string" ? [{ target: a.target, action: a.action }] : []));
}

/** The rules' readings, each analog part's raw `_mv` reading put first for that part when the rules do not use it. */
function shownKeys(config: LiveInput["config"]): string[] {
  const keys: string[] = [];
  const rawOf = (ref: string): string | null => {
    const d = (config.devices ?? []).find((x) => isObj(x) && x.ref === ref) as { driver?: unknown; readings?: unknown } | undefined;
    if (d === undefined || d.driver !== "adc" || !Array.isArray(d.readings)) return null;
    const mv = d.readings.find((r): r is string => typeof r === "string" && r.endsWith("_mv"));
    return mv === undefined ? null : `${ref}.${mv}`;
  };
  for (const key of ruleReadingKeys(config)) {
    const raw = rawOf(key.split(".")[0]!);
    if (raw !== null && !keys.includes(raw)) keys.push(raw);
    if (!keys.includes(key)) keys.push(key);
  }
  for (const d of config.devices ?? []) {
    if (!isObj(d) || typeof d.ref !== "string") continue;
    const raw = rawOf(d.ref);
    if (raw !== null && !keys.includes(raw)) keys.push(raw);
  }
  return keys;
}

/**
 * The unit beside a rule's number, in words a beginner understands. Millivolts
 * say where they are measured and, from the card's description, which way they
 * go ("higher is more water"); other units stay as the card writes them.
 */
export function unitWords(unit: string, description?: string): string {
  if (unit !== "mV") return unit;
  const hint = (description ?? "")
    .split(/(?<=\.)\s+/)
    .map((x) => x.trim().replace(/\.$/, ""))
    .filter((x) => x !== "" && !/^raw\b/i.test(x))
    .map((x) => x.charAt(0).toLowerCase() + x.slice(1))
    .join("; ");
  return `mV (millivolts at the part's signal pin${hint === "" ? "" : `; ${hint}`})`;
}

export function liveRows(input: LiveInput, view: RunViewState): { readings: LiveReadingRow[]; outputs: LiveOutputRow[] } {
  const keys = shownKeys(input.config);
  const usedPerRef = new Map<string, number>();
  for (const k of keys) usedPerRef.set(k.split(".")[0]!, (usedPerRef.get(k.split(".")[0]!) ?? 0) + 1);
  const nameOf = (ref: string): string => input.parts.find((p) => p.ref === ref)?.name ?? ref;
  const readings = keys.map((key): LiveReadingRow => {
    const ref = key.split(".")[0]!;
    const id = key.slice(ref.length + 1);
    const unit = input.units[key] ?? "";
    const shown = readingText(view.values[key], unit);
    const label = (usedPerRef.get(ref) ?? 0) > 1 ? `${nameOf(ref)} ${id.replace(/_(cm|mm|m|pct|mv|v|ma|c|f|g|kg|hpa|pa|us|ms|s|hz|lux|ppm)$/i, "").replace(/_/g, " ")}` : nameOf(ref);
    return { key, ref, label, unit, text: shown.text, known: shown.known };
  });

  const rules = (input.config.rules ?? []).filter(isObj);
  const targets: string[] = [];
  for (const r of rules) for (const a of [...actionsOf(r, "then"), ...actionsOf(r, "otherwise")]) if (!targets.includes(a.target)) targets.push(a.target);
  const outputs = targets.map((ref): LiveOutputRow => {
    let text = "waiting for the first reading";
    rules.forEach((r, i) => {
      const state = view.rules[i];
      if (state === undefined) return;
      const list = state === true ? actionsOf(r, "then") : actionsOf(r, "otherwise");
      const mine = list.find((a) => a.target === ref);
      if (mine !== undefined) text = ACTION_TEXT[mine.action] ?? mine.action.replace(/_/g, " ");
      else if (actionsOf(r, "then").some((x) => x.target === ref)) text = "off";
    });
    return { ref, name: nameOf(ref), text };
  });
  return { readings, outputs };
}

/** One line for a person: "Water level sensor 1840 mV · LED on". */
export function liveLine(rows: { readings: readonly LiveReadingRow[]; outputs: readonly LiveOutputRow[] }): string {
  return [...rows.readings.map((r) => `${r.label} ${r.text}`), ...rows.outputs.map((o) => `${o.name} ${o.text}`)].join(" · ");
}