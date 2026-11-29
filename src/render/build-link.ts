/**
 * Where the "Build it" button goes for a plan. Pure.
 *
 * THE SEAM FOR THE PLANNER
 * ------------------------
 * The home page never decides by itself whether a plan has a guided build. It
 * calls `buildLink(plan)`, which asks a `GuideFor` function. Today the only
 * `GuideFor` is `fixtureGuideFor`: it knows the one hand-authored guide
 * (Blink + button) and answers null for every other plan, so the page says the
 * guided build is being finished.
 *
 * When the planner (spec planner, `src/planner`) can turn a checked plan into a
 * guide, give `buildLink` a `guideFor(plan)` that wraps `planBuild(plan, context)`
 * and returns its guide (or null on `{ ok: false }`), and change the default
 * argument below from `fixtureGuideFor` to it. Nothing on the home page changes:
 * every plan whose guide comes back non-null gets a working "Build it" button.
 * A planner guide that is not the fixture is handed over in sessionStorage
 * under `GUIDE_PLAN_KEY` (the fixed plan, as JSON), and the link points at
 * `/build/preview?from=plan`; the preview page reads that key when it learns
 * to draw planner guides.
 */
import type { IGORPlan } from "../parts";
import type { BuildGuide } from "./guide";
import { BLINK_BUTTON_GUIDE } from "./fixtures/blink-button-guide";

/** Turns a plan IGOR would build (fixes already applied) into a guided build, or null. */
export type GuideFor = (plan: IGORPlan) => BuildGuide | null;

/** sessionStorage key for the plan handed to the guided build. */
export const GUIDE_PLAN_KEY = "igor.guide-plan";

const norm = (s: string | undefined): string => (s ?? "").trim().toLowerCase();

/** A plan's circuit as text: board, parts (ref, card, variant, value) and connections (either direction). */
export function circuitKey(plan: IGORPlan): string {
  const parts = plan.parts
    .map((p) => [p.ref, p.part, norm(p.variant), norm(p.value)].join("|"))
    .sort();
  const conns = plan.connections
    .map((c) => [c.from, c.to].sort().join("~"))
    .sort();
  return JSON.stringify([plan.board, parts, conns]);
}

/** True when two plans describe the same circuit; titles, names and notes do not matter. */
export function sameCircuit(a: IGORPlan, b: IGORPlan): boolean {
  return circuitKey(a) === circuitKey(b);
}

const FIXTURES: readonly BuildGuide[] = [BLINK_BUTTON_GUIDE];

/** Today's `GuideFor`: the hand-authored guides only, matched by circuit. */
export const fixtureGuideFor: GuideFor = (plan) =>
  FIXTURES.find((g) => sameCircuit(g.plan, plan)) ?? null;

export type BuildLink =
  | { ready: true; href: string; guideId: string; handOver: boolean }
  | { ready: false };

/** Where "Build it" goes for this plan (the plan IGOR would build, after its fixes). */
export function buildLink(plan: IGORPlan, guideFor: GuideFor = fixtureGuideFor): BuildLink {
  let guide: BuildGuide | null;
  try {
    guide = guideFor(plan);
  } catch {
    guide = null;
  }
  if (guide === null) return { ready: false };
  if (guide.id === BLINK_BUTTON_GUIDE.id) {
    return { ready: true, href: "/build/preview", guideId: guide.id, handOver: false };
  }
  return { ready: true, href: "/build/preview?from=plan", guideId: guide.id, handOver: true };
}
