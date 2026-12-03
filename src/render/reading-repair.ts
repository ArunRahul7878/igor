/**
 * IGOR's repair of a rule on a reading the board cannot give a value. A card
 * reading that needs a calibration is null on the board until one is stored
 * (contract C-06), and a plan has no place for calibration numbers, so such a
 * rule never switches anything on. When the same part has an uncalibrated
 * reading from the same pin that the card says rises the same way, and IGOR's
 * own example plans use a number for it, the rule is switched to that reading
 * with that number as a starting value, and one sentence says so. Otherwise
 * the plan is left as it is and the sentence says why it cannot run.
 *
 * Pure. Starting numbers come from the example plans in data/plans/examples,
 * never from this file.
 */
import blinkButton from "../../data/plans/examples/blink-button.igor.json";
import dualMpu6050 from "../../data/plans/examples/dual-mpu6050.igor.json";
import loadcellScale from "../../data/plans/examples/loadcell-scale.igor.json";
import motionAlarm from "../../data/plans/examples/motion-alarm.igor.json";
import nightLight from "../../data/plans/examples/night-light.igor.json";
import plantAlarm from "../../data/plans/examples/plant-alarm.igor.json";
import servoPotVin from "../../data/plans/examples/servo-pot-vin.igor.json";
import servoPot from "../../data/plans/examples/servo-pot.igor.json";
import tiltLight from "../../data/plans/examples/tilt-light.igor.json";
import ultrasonicDistance from "../../data/plans/examples/ultrasonic-distance.igor.json";
import ultrasonicNoDivider from "../../data/plans/examples/ultrasonic-no-divider.igor.json";
import waterLevelAlarm from "../../data/plans/examples/water-level-alarm.igor.json";
import weatherStation from "../../data/plans/examples/weather-station.igor.json";
import { uncalibratedLeaves, uncalibratedSentence } from "../bridge/uncalibrated";
import type { UncalibratedLeaf } from "../bridge/uncalibrated";
import type { IGORPlan, Library } from "../parts";

/** IGOR's example plans: where a starting number for a raw reading comes from. */
const EXAMPLE_PLANS: readonly unknown[] = [
  blinkButton,
  dualMpu6050,
  loadcellScale,
  motionAlarm,
  nightLight,
  plantAlarm,
  servoPotVin,
  servoPot,
  tiltLight,
  ultrasonicDistance,
  ultrasonicNoDivider,
  waterLevelAlarm,
  weatherStation,
];

export interface ReadingRepair {
  /** Stable id: `uncalibrated-reading:<ref>:<rule>[-path]`. */
  id: string;
  ref: string;
  rule: number;
  path: number[];
  from: string;
  to: string;
  value: number;
  /** One plain sentence group for the list of what IGOR changed. */
  sentence: string;
}

export interface DeadRule {
  ref: string;
  key: string;
  /** One sentence: why the rule can never switch anything on. */
  sentence: string;
}

export interface RepairResult {
  plan: IGORPlan;
  repairs: ReadingRepair[];
  /** Rules IGOR could not repair: they still use a reading the board cannot give. */
  dead: DeadRule[];
}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);

const OP_WORDS: Readonly<Record<string, string>> = { gt: "above", ge: "at least", lt: "below", le: "at most" };

function leaves(cond: unknown, out: { part: string; reading: string; value: number }[], parts: { ref: string; part: string }[]): void {
  if (!isObj(cond)) return;
  const kids = Array.isArray(cond.all) ? cond.all : Array.isArray(cond.any) ? cond.any : null;
  if (kids !== null) {
    for (const k of kids) leaves(k, out, parts);
    return;
  }
  const key = cond.reading;
  if (typeof key !== "string" || typeof cond.value !== "number") return;
  const dot = key.indexOf(".");
  const part = parts.find((p) => p.ref === key.slice(0, dot))?.part;
  if (part !== undefined) out.push({ part, reading: key.slice(dot + 1), value: cond.value });
}

/** The number IGOR's own example plans compare this card's reading with, or null. */
export function exampleThreshold(part: string, reading: string, examples: readonly unknown[] = EXAMPLE_PLANS): number | null {
  for (const ex of examples) {
    if (!isObj(ex) || !Array.isArray(ex.parts) || !isObj(ex.behavior) || !Array.isArray(ex.behavior.rules)) continue;
    const parts = ex.parts.filter(isObj).map((p) => ({ ref: String(p.ref), part: String(p.part) }));
    const found: { part: string; reading: string; value: number }[] = [];
    for (const r of ex.behavior.rules) if (isObj(r)) leaves(r.when, found, parts);
    const hit = found.find((f) => f.part === part && f.reading === reading);
    if (hit !== undefined) return hit.value;
  }
  return null;
}

/**
 * The card's uncalibrated reading from the same pin, when the card's own words
 * say it rises the same way as the calibrated one ("Higher is more water" for
 * "100 = strips fully under water"). Null otherwise: IGOR does not guess a direction.
 */
function sameWaySibling(library: Library, part: string, reading: string): string | null {
  const card = library.partCards.get(part)?.card;
  if (card === undefined || card.runtime.driver !== "adc") return null;
  const target = card.runtime.readings.find((r) => r.id === reading);
  if (target === undefined) return null;
  const raw = card.runtime.readings.find((r) => (r.calibration ?? "none") === "none" && r.id.endsWith("_mv"));
  if (raw === undefined) return null;
  const more = /\bhigher is more (\w+)/i.exec(raw.description)?.[1]?.toLowerCase();
  const top = /\b100\s*=\s*([^,.;]+)/i.exec(target.description)?.[1]?.toLowerCase();
  if (more === undefined || top === undefined || !new RegExp(`\\b${more}\\b`).test(top)) return null;
  return raw.id;
}

function nameOf(plan: IGORPlan, ref: string): string {
  const name = plan.parts.find((p) => p.ref === ref)?.name;
  return typeof name === "string" && name.trim() !== "" ? name.trim() : ref;
}

function setLeaf(plan: IGORPlan, leaf: Pick<UncalibratedLeaf, "rule" | "path">, reading: string, value: number): void {
  const rule = (plan.behavior?.rules ?? [])[leaf.rule] as { when?: unknown } | undefined;
  let node: unknown = rule?.when;
  for (const i of leaf.path) {
    const o = node as Obj;
    node = (Array.isArray(o.all) ? o.all : (o.any as unknown[]))[i];
  }
  if (isObj(node)) {
    node.reading = reading;
    node.value = value;
  }
}

function opOf(plan: IGORPlan, leaf: Pick<UncalibratedLeaf, "rule" | "path">): string {
  let node: unknown = ((plan.behavior?.rules ?? [])[leaf.rule] as { when?: unknown } | undefined)?.when;
  for (const i of leaf.path) {
    const o = node as Obj;
    node = (Array.isArray(o.all) ? o.all : (o.any as unknown[]))[i];
  }
  return isObj(node) && typeof node.op === "string" ? node.op : "";
}

/**
 * Repairs every rule condition on a reading that needs a calibration the plan
 * does not give. `calibrated(ref)` says a calibration for that part will be on
 * the board (none today). Never mutates the input.
 */
export function repairUncalibratedRules(plan: IGORPlan, library: Library, calibrated: (ref: string) => boolean = () => false): RepairResult {
  const found = uncalibratedLeaves(plan, library, calibrated);
  if (found.length === 0) return { plan, repairs: [], dead: [] };
  const out = structuredClone(plan);
  const repairs: ReadingRepair[] = [];
  const dead: DeadRule[] = [];
  for (const leaf of found) {
    const sibling = sameWaySibling(library, leaf.part, leaf.reading);
    const value = sibling === null ? null : exampleThreshold(leaf.part, sibling);
    const op = OP_WORDS[opOf(plan, leaf)];
    const name = nameOf(plan, leaf.ref);
    if (sibling === null || value === null || op === undefined) {
      dead.push({ ref: leaf.ref, key: leaf.key, sentence: uncalibratedSentence(leaf, name) });
      continue;
    }
    setLeaf(out, leaf, `${leaf.ref}.${sibling}`, value);
    const unit = library.partCards.get(leaf.part)?.card.runtime.readings.find((r) => r.id === leaf.reading)?.unit;
    const asked = unit === "%" ? "a percent" : "a calibrated reading";
    repairs.push({
      id: `uncalibrated-reading:${leaf.ref}:${[leaf.rule, ...leaf.path].join("-")}`,
      ref: leaf.ref,
      rule: leaf.rule,
      path: leaf.path,
      from: leaf.key,
      to: `${leaf.ref}.${sibling}`,
      value,
      sentence: `Changed the rule to ${name}'s raw reading (${op} ${value} mV). The plan asked for ${asked}, which needs a two-point calibration the plan does not give. ${value} mV is a starting value: adjust it while it runs.`,
    });
  }
  return { plan: repairs.length > 0 ? out : plan, repairs, dead };
}
