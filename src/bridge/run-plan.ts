/**
 * One call from a plan to everything a page needs to put it on a board: the
 * build guide (`planBuild`), the run config and the pins it expects
 * (`runConfigFor`), and the names and units a live panel shows (spec
 * firmware-and-bridge task 9.1). The Connect page and the sheets page both call
 * it with the plan after IGOR's accepted fixes. Pure: no I/O, no clock.
 */
import type { IGORPlan } from "../parts";
import { blockerSentences, planBuild } from "../planner";
import type { BuildGuide } from "../planner";
import type { RuleContext } from "../rules";
import { pinMapOf } from "./pin-map";
import type { PinMapEntry } from "./pin-map";
import type { ExpectedBuild } from "./pin-sync";
import type { RunConfig } from "./protocol";
import { runConfigFor } from "./run-config";
import type { RunPart } from "./run-view";
import { uncalibratedLeaves, uncalibratedSentence } from "./uncalibrated";

export type RunPlan =
  | {
      ok: true;
      plan: IGORPlan;
      guide: BuildGuide;
      config: RunConfig;
      expected: ExpectedBuild;
      /** The build's pin map, one entry per part pin on a board pin. */
      map: PinMapEntry[];
      /** The parts the board runs, with the plan's own name for each (the card's name when the plan gives none). */
      parts: RunPart[];
      /** `"U1.level_mv"` to the card's unit for that reading. */
      units: Record<string, string>;
      /** `"U1.level_mv"` to the card's description of that reading, for the words beside a number. */
      descriptions?: Record<string, string>;
    }
  | { ok: false; sentences: string[] };

export function runPlanFor(plan: IGORPlan, ctx: RuleContext): RunPlan {
  const profile = ctx.library.boardProfiles.get(plan.board)?.board ?? null;
  if (profile === null) return { ok: false, sentences: [`IGOR does not know the board "${plan.board}".`] };
  // A rule on a reading the board can never give a value would wait forever with its outputs off: say so instead.
  const dead = uncalibratedLeaves(plan, ctx.library);
  if (dead.length > 0) {
    const entry = plan.parts.find((p) => p.ref === dead[0]!.ref);
    const own = typeof entry?.name === "string" && entry.name.trim() !== "" ? entry.name.trim() : dead[0]!.ref;
    return { ok: false, sentences: [uncalibratedSentence(dead[0]!, own)] };
  }
  const built = planBuild(plan, ctx);
  if (!built.ok) return { ok: false, sentences: blockerSentences(built) };
  const run = runConfigFor(plan, built.guide, ctx.library, profile);
  if (!run.ok) return { ok: false, sentences: run.problems.map((p) => p.sentence) };
  const map = pinMapOf(built.guide, plan, ctx.library, profile);
  const parts: RunPart[] = [];
  const units: Record<string, string> = {};
  const descriptions: Record<string, string> = {};
  for (const d of run.config.devices) {
    const entry = plan.parts.find((p) => p.ref === d.ref);
    const card = entry === undefined ? undefined : ctx.library.partCards.get(entry.part)?.card;
    // The plan's own name for the part when it gives one ("Water sensor"); the card's catalogue name only as a fallback.
    const own = typeof entry?.name === "string" && entry.name.trim() !== "" ? entry.name.trim() : null;
    parts.push({ ref: d.ref, name: own ?? card?.identity.name ?? d.ref, driver: d.driver });
    for (const r of card?.runtime.readings ?? []) {
      units[`${d.ref}.${r.id}`] = r.unit;
      descriptions[`${d.ref}.${r.id}`] = r.description;
    }
  }
  return { ok: true, plan, guide: built.guide, config: run.config, expected: run.expected, map: map.ok ? map.entries : [], parts, units, descriptions };
}