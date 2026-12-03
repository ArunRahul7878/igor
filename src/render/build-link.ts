/**
 * Where the "Build it" button goes for a plan. Pure.
 *
 * THE SEAM FOR THE PLANNER (now on)
 * ---------------------------------
 * The home page never decides by itself whether a plan has a guided build. It
 * calls `buildLink(plan, guideFor)`. `plannerGuideFor(context, examples)` wraps
 * `planBuild`: every plan the planner writes a guide for gets a working "Build
 * it" button. A plan that is one of the examples (the same circuit, with any
 * variant the example leaves open now chosen) opens `/build/<example id>`;
 * any other plan opens `/build/plan`. The plan itself is handed over in
 * sessionStorage under `GUIDE_PLAN_KEY` (the fixed plan, as JSON), and the
 * build page reads it. `fixtureGuideFor` (the hand-authored Blink + button
 * guide only) stays for tests of the old path.
 */
import type { IGORPlan } from "../parts";
import type { RuleContext } from "../rules";
import type { BuildGuide } from "./guide";
import { BLINK_BUTTON_GUIDE } from "./fixtures/blink-button-guide";
import { plannedBuild } from "./planner-guide";
import { planVerdict } from "./plan-verdict";

/** Turns a plan IGOR would build (fixes already applied) into a guided build, or null. */
export type GuideFor = (plan: IGORPlan) => BuildGuide | null;

/** sessionStorage key for the plan handed to the guided build. */
export const GUIDE_PLAN_KEY = "igor.guide-plan";

/** sessionStorage key for the pre-fix plan & default variants handed to /sheets/plan. */
export const SHEET_HANDOFF_KEY = "igor.sheet-handoff.v1";

export interface SheetHandoff {
  /** Plan before IGOR's automatic fixes and before default variants were filled in. */
  rawPlan: IGORPlan;
  /** Default variants chosen automatically by IGOR, keyed by part ref. */
  defaultVariants: Record<string, string>;
  /** Unknown-part replacements made on /check before arriving on /sheets/plan. */
  replacements?: Array<{ ref: string; cardId: string; cardName: string }>;
}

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

/**
 * True when `plan` is the example's circuit, with variants the example leaves
 * unset free to be anything (the person chose which version they hold).
 */
export function isExampleCircuit(plan: IGORPlan, example: IGORPlan): boolean {
  const open = new Set(example.parts.filter((p) => p.variant === undefined).map((p) => p.ref));
  const blank = (p: IGORPlan): IGORPlan => ({ ...p, parts: p.parts.map((x) => (open.has(x.ref) ? { ...x, variant: undefined } : x)) }) as IGORPlan;
  return circuitKey(blank(plan)) === circuitKey(blank(example));
}

/** True when two plans describe the same circuit; titles, names and notes do not matter. */
export function sameCircuit(a: IGORPlan, b: IGORPlan): boolean {
  return circuitKey(a) === circuitKey(b);
}

const FIXTURES: readonly BuildGuide[] = [BLINK_BUTTON_GUIDE];

/** Today's `GuideFor`: the hand-authored guides only, matched by circuit. */
export const fixtureGuideFor: GuideFor = (plan) =>
  FIXTURES.find((g) => sameCircuit(g.plan, plan)) ?? null;

export interface ExampleSource {
  id: string;
  plan: unknown;
}

/** The id of the example a plan is (compared after the example's own fixes), or null. */
export function exampleIdOf(plan: IGORPlan, examples: readonly ExampleSource[], context: RuleContext): string | null {
  for (const ex of examples) {
    const fixed = planVerdict(ex.plan as IGORPlan, context).plan;
    if (isExampleCircuit(plan, fixed) || isExampleCircuit(plan, ex.plan as IGORPlan)) return ex.id;
  }
  return null;
}

/**
 * The planner's `GuideFor`: `planBuild` on the plan, adapted for the screen, with
 * the example's id (or `plan`) as the guide id. Results are kept per circuit.
 */
export function plannerGuideFor(context: RuleContext, examples: readonly ExampleSource[]): GuideFor {
  const cache = new Map<string, BuildGuide | null>();
  return (plan) => {
    const key = circuitKey(plan);
    if (cache.has(key)) return cache.get(key) ?? null;
    const id = exampleIdOf(plan, examples, context) ?? "plan";
    const r = plannedBuild(id, plan, context);
    const guide = r.ok ? r.build.guide : null;
    cache.set(key, guide);
    return guide;
  };
}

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
  if (guide.provenance === "hand-authored-fixture") {
    return { ready: true, href: "/build/preview", guideId: guide.id, handOver: false };
  }
  return { ready: true, href: `/build/${guide.id}`, guideId: guide.id, handOver: true };
}
