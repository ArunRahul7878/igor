/**
 * Rules on a reading the board can never give a value. A card reading with
 * `calibration` other than "none" is `null` on the board until a calibration is
 * stored (contract C-06, fail closed), and no plan field and no screen stores
 * one today. A rule on such a reading is never true, so its outputs stay off.
 * Pure: reads the plan and the cards, nothing else.
 */
import type { IGORPlan, Library } from "../parts";

export interface UncalibratedLeaf {
  /** Index in `behavior.rules`. */
  rule: number;
  /** Child indexes under `all` or `any` down to the condition; empty for a plain condition. */
  path: number[];
  /** `"U1.level_pct"`. */
  key: string;
  ref: string;
  reading: string;
  /** The card's calibration kind for that reading. */
  calibration: string;
  /** The part's card id. */
  part: string;
  /** The card's unit for that reading. */
  unit: string;
}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);

function walk(cond: unknown, rule: number, path: number[], visit: (leaf: { rule: number; path: number[]; key: string }) => void): void {
  if (!isObj(cond)) return;
  const kids = Array.isArray(cond.all) ? cond.all : Array.isArray(cond.any) ? cond.any : null;
  if (kids !== null) {
    kids.forEach((k, i) => walk(k, rule, [...path, i], visit));
    return;
  }
  if (typeof cond.reading === "string") visit({ rule, path, key: cond.reading });
}

/**
 * Every rule condition on a reading that needs a calibration, in plan order.
 * `calibrated(ref)` says a calibration for that part will be on the board; no
 * caller has one today, so the default is none.
 */
export function uncalibratedLeaves(plan: IGORPlan, library: Library, calibrated: (ref: string) => boolean = () => false): UncalibratedLeaf[] {
  const out: UncalibratedLeaf[] = [];
  (plan.behavior?.rules ?? []).forEach((r, i) =>
    walk((r as { when?: unknown }).when, i, [], ({ rule, path, key }) => {
      const dot = key.indexOf(".");
      if (dot < 0) return;
      const ref = key.slice(0, dot);
      const reading = key.slice(dot + 1);
      const entry = plan.parts.find((p) => p.ref === ref);
      const card = entry === undefined ? undefined : library.partCards.get(entry.part)?.card;
      const r = card?.runtime.readings.find((x) => x.id === reading);
      const calibration = r?.calibration ?? "none";
      if (entry === undefined || calibration === "none" || calibrated(ref)) return;
      out.push({ rule, path, key, ref, reading, calibration, part: entry.part, unit: r?.unit ?? "" });
    }),
  );
  return out;
}

/** One sentence for a plan whose rule uses such a reading: why it cannot run as written. */
export function uncalibratedSentence(leaf: Pick<UncalibratedLeaf, "reading" | "unit" | "calibration">, partName: string): string {
  const what = leaf.calibration === "tare-and-scale" ? "a tare and a known weight" : "a two-point calibration";
  const reading = leaf.unit === "%" ? "percent" : `"${leaf.reading}"`;
  return `A rule uses ${partName}'s ${reading} reading, which needs ${what} that this plan does not give, so the board would never have a value for it and the rule would never switch anything on. Change the rule to the part's raw reading.`;
}
