/**
 * The Connect page's board settings come from an example plan: `planBuild` for
 * the guide, then `runConfigFor` for the run config and the expected pins
 * (spec firmware-and-bridge task 7.2). This file only wires module calls; the
 * pins, options and limits are decided in src/bridge from the cards and the
 * board profile. Problems are shown as the modules' sentences.
 */
import { pinMapOf, runConfigFor } from "../../src/bridge";
import type { ExpectedBuild, RunConfig } from "../../src/bridge";
import type { IGORBoardProfile, IGORPlan } from "../../src/parts";
import { blockerSentences, planBuild } from "../../src/planner";
import type { RuleContext } from "../../src/rules";
import { EXAMPLES } from "../check/examples";
import { baseContext } from "../check/library";

export interface PinChoice {
  ref: string;
  label: string;
  gpio: number;
  active: "high" | "low";
}

export type ConnectPlan =
  | { ok: true; id: string; title: string; config: RunConfig; expected: ExpectedBuild; light: PinChoice | null; button: PinChoice | null }
  | { ok: false; id: string; title: string; sentences: string[] };

export const CONNECT_EXAMPLES = EXAMPLES.map((e) => ({ id: e.id, title: e.title }));
export const DEFAULT_CONNECT_PLAN = "plant-alarm";

export function boardProfileOf(
  plan: IGORPlan,
  ctx: RuleContext = baseContext,
): IGORBoardProfile | null {
  return ctx.library.boardProfiles.get(plan.board)?.board ?? null;
}

export function connectPlanFor(id: string, ctx: RuleContext = baseContext): ConnectPlan {
  const ex = EXAMPLES.find((e) => e.id === id);
  if (ex === undefined) return { ok: false, id, title: id, sentences: [`There is no example plan "${id}".`] };
  const plan = ex.plan as IGORPlan;
  const profile = boardProfileOf(plan, ctx);
  if (profile === null) return { ok: false, id, title: ex.title, sentences: [`IGOR does not know the board "${plan.board}".`] };
  const built = planBuild(plan, ctx);
  if (!built.ok) return { ok: false, id, title: ex.title, sentences: blockerSentences(built) };
  const run = runConfigFor(plan, built.guide, ctx.library, profile);
  if (!run.ok) return { ok: false, id, title: ex.title, sentences: run.problems.map((p) => p.sentence) };
  const map = pinMapOf(built.guide, plan, ctx.library, profile);
  const labelOf = (gpio: number) => (map.ok ? map.entries.find((e) => e.gpio === gpio)?.label : undefined) ?? `GPIO${gpio}`;
  const kindOf = (ref: string) => {
    const part = plan.parts.find((p) => p.ref === ref);
    const card = part === undefined ? undefined : ctx.library.partCards.get(part.part)?.card;
    return (card?.interface as { load_kind?: string } | undefined)?.load_kind;
  };
  const pick = (driver: string, prefer?: (ref: string) => boolean): PinChoice | null => {
    const ds = run.config.devices.filter((d) => d.driver === driver && d.pins.signal !== undefined);
    const d = ds.find((x) => prefer?.(x.ref) ?? true) ?? ds[0];
    if (d === undefined) return null;
    const active = d.opts?.active === "low" ? "low" : "high";
    return { ref: d.ref, label: labelOf(d.pins.signal!), gpio: d.pins.signal!, active };
  };
  return { ok: true, id, title: ex.title, config: run.config, expected: run.expected, light: pick("digital-out", (r) => kindOf(r) === "led"), button: pick("digital-in") };
}
