/**
 * Fixtures for part cards carried in plan links (built by a Claude agent on 4 December 2026, outside any Kiro
 * spec). `SCRATCH_CARD` is a test-only card that is not in data/parts and not in data/published-parts.json; it
 * plays a card a stranger added in their own folder. `KNOCK_PLAN` uses it.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { baseContext } from "../../app/check/library";
import type { IGORPartCard, IGORPlan } from "../../src/parts";
import type { RuleContext } from "../../src/rules";

const DIR = resolve(__dirname, "..", "fixtures", "link-parts");

export const SCRATCH_CARD = JSON.parse(readFileSync(resolve(DIR, "zz-scratch-knock-sensor.json"), "utf8")) as IGORPartCard;
export const KNOCK_PLAN = JSON.parse(readFileSync(resolve(DIR, "knock-light.igor.json"), "utf8")) as IGORPlan;

/** The site's library with `cards` added as library cards (the stranger's folder). */
export function contextWith(cards: readonly IGORPartCard[], base: RuleContext = baseContext): RuleContext {
  const partCards = new Map(base.library.partCards);
  for (const card of cards) partCards.set(card.id, { fileName: `${card.id}.json`, card });
  return { library: { ...base.library, partCards }, validator: base.validator };
}
