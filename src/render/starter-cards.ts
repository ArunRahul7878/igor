/**
 * The "starter builds" row on the home page. Pure: one card per example plan,
 * with a picture made from the part cards' categories and a status that comes
 * from `buildLink` (so a plan turns "guided build ready" by itself once the
 * planner's `guideFor` exists).
 */
import type { IGORPlan, Library } from "../parts";
import type { RuleContext } from "../rules";
import { buildLink, fixtureGuideFor } from "./build-link";
import type { GuideFor } from "./build-link";
import { planVerdict } from "./plan-verdict";
import type { VerdictTone } from "./plan-verdict";

/** What a part looks like on a card. `unknown` when the library has no card for it. */
export type PartGlyph =
  | "indicator"
  | "sensor"
  | "passive"
  | "amplifier"
  | "input"
  | "actuator"
  | "display"
  | "unknown";

const GLYPHS: readonly PartGlyph[] = ["indicator", "sensor", "passive", "amplifier", "input", "actuator", "display"];

export interface StarterCard {
  id: string;
  title: string;
  description: string;
  /** One glyph per distinct part card in the plan, in plan order. */
  glyphs: PartGlyph[];
  status: "guided" | "check-only";
  /** Where the guided build is, when `status` is `guided`. */
  href: string | null;
  tone: VerdictTone;
}

export interface StarterExample {
  id: string;
  title: string;
  description: string;
  plan: unknown;
}

export function partGlyph(cardId: string, library: Library): PartGlyph {
  const cat = library.partCards.get(cardId)?.card.identity?.category;
  return GLYPHS.find((g) => g === cat) ?? "unknown";
}

/** Cards in example order, with the plans that have a guided build first. */
export function starterCards(
  examples: readonly StarterExample[],
  context: RuleContext,
  guideFor: GuideFor = fixtureGuideFor,
): StarterCard[] {
  const cards = examples.map((ex): StarterCard => {
    const plan = ex.plan as IGORPlan;
    const seen = new Set<string>();
    const glyphs: PartGlyph[] = [];
    for (const p of plan.parts) {
      if (seen.has(p.part)) continue;
      seen.add(p.part);
      glyphs.push(partGlyph(p.part, context.library));
    }
    const verdict = planVerdict(plan, context);
    const link = verdict.open === 0 ? buildLink(verdict.plan, guideFor) : { ready: false as const };
    return {
      id: ex.id,
      title: ex.title,
      description: ex.description,
      glyphs,
      status: link.ready ? "guided" : "check-only",
      href: link.ready ? link.href : null,
      tone: verdict.tone,
    };
  });
  return [...cards.filter((c) => c.status === "guided"), ...cards.filter((c) => c.status !== "guided")];
}
