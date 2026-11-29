/**
 * State of the make page: what the person has and what it should do. Pure functions only;
 * every change returns a new `Choices`, and the page re-plans from it.
 */
import type { IGORPartCard, Library } from "../../src/parts";
import { behaviourOptions, defaultValue, nextRef, pickOf, undoOf } from "../../src/compose";
import type { BehaviourOptions, Choices, PartChoice, RuleChoice, ShowChoice, StockChoice } from "../../src/compose";

export const EMPTY: Choices = { parts: [], stock: [], rules: [], shows: [] };

/** Parts the person keeps in a drawer: the rules add them where they are needed, so they are not drafted. */
export function isHelper(card: IGORPartCard): boolean {
  const i = card.interface as { type: string; passive_kind?: string };
  return i.type === "passive" && (i.passive_kind === "resistor" || i.passive_kind === "capacitor");
}

/** Shelf order: what you press or sense first, then what shows, then what moves. */
const CATEGORY_ORDER = ["input", "sensor", "indicator", "display", "actuator", "amplifier", "passive"];

export function shelfCards(library: Library): IGORPartCard[] {
  return [...library.partCards.values()]
    .map((e) => e.card)
    .filter((c) => !isHelper(c))
    .sort((a, b) => {
      const ra = CATEGORY_ORDER.indexOf(a.identity.category);
      const rb = CATEGORY_ORDER.indexOf(b.identity.category);
      return ra - rb || (a.identity.short_name ?? a.identity.name).localeCompare(b.identity.short_name ?? b.identity.name);
    });
}

export function spareCards(library: Library): IGORPartCard[] {
  return [...library.partCards.values()].map((e) => e.card).filter(isHelper).sort((a, b) => a.id.localeCompare(b.id));
}

/** The variant a new part starts with: the card's default, else the one the person chose for the last part of that card. */
function startingVariant(card: IGORPartCard, parts: readonly PartChoice[]): string | undefined {
  const variants = card.variants ?? [];
  if (variants.length === 0) return undefined;
  const last = [...parts].reverse().find((p) => p.part === card.id && p.variant !== undefined);
  if (last?.variant !== undefined) return last.variant;
  return variants.find((v) => v.default === true)?.id;
}

export function addPart(c: Choices, library: Library, partId: string): Choices {
  const card = library.partCards.get(partId)?.card;
  const ref = nextRef(c.parts, library, partId);
  if (card === undefined || ref === null || c.parts.length >= 24) return c;
  const variant = startingVariant(card, c.parts);
  return { ...c, parts: [...c.parts, { ref, part: partId, ...(variant === undefined ? {} : { variant }) }] };
}

/** Drops a part and every rule and display that names it. Other parts keep their refs. */
export { removePart } from "../../src/compose";

export function setVariant(c: Choices, ref: string, variant: string): Choices {
  return { ...c, parts: c.parts.map((p) => (p.ref === ref ? { ...p, variant } : p)) };
}

/** The last part of a kind, for the "−" button on a tile. */
export function lastOf(c: Choices, partId: string): PartChoice | undefined {
  return [...c.parts].reverse().find((p) => p.part === partId);
}

// ---------------------------------------------------------------------------
// Spare parts
// ---------------------------------------------------------------------------

const same = (a: StockChoice, b: StockChoice): boolean => a.part === b.part && a.variant === b.variant && a.value === b.value;

export function toggleStock(c: Choices, s: StockChoice): Choices {
  const has = c.stock.some((x) => same(x, s));
  return { ...c, stock: has ? c.stock.filter((x) => !same(x, s)) : [...c.stock, s] };
}

// ---------------------------------------------------------------------------
// Rules
// ---------------------------------------------------------------------------

export const MAX_RULES = 4;

/** A new rule from the first reading and the first action, with the card's own undo. Null when there is nothing to say yet. */
export function newRule(opts: BehaviourOptions, id: string): RuleChoice | null {
  const r = opts.readings[0];
  const a = opts.actions.find((x) => x.index === 0 && x.ref !== r?.ref) ?? opts.actions[0];
  if (r === undefined || a === undefined) return null;
  const undo = undoOf(a, opts.actions);
  return {
    id,
    ref: r.ref,
    reading: r.reading,
    op: r.kind === "bool" ? "eq" : "lt",
    value: defaultValue(r),
    then: [pickOf(a)],
    ...(undo === null ? {} : { otherwise: [pickOf(undo)] }),
  };
}

export function nextRuleId(c: Choices): string {
  let n = c.rules.length + 1;
  while (c.rules.some((r) => r.id === `r${String(n)}`)) n++;
  return `r${String(n)}`;
}

export function addRule(c: Choices, rule: RuleChoice): Choices {
  if (c.rules.length >= MAX_RULES) return c;
  return { ...c, rules: [...c.rules, { ...rule, id: nextRuleId(c) }] };
}

export function updateRule(c: Choices, id: string, patch: Partial<RuleChoice>): Choices {
  return { ...c, rules: c.rules.map((r) => (r.id === id ? { ...r, ...patch } : r)) };
}

export function removeRule(c: Choices, id: string): Choices {
  return { ...c, rules: c.rules.filter((r) => r.id !== id) };
}

export function setShow(c: Choices, show: ShowChoice | null, target: string): Choices {
  const rest = c.shows.filter((s) => s.target !== target);
  return { ...c, shows: show === null ? rest : [...rest, show] };
}

/** Options for the current parts, and a rule list cleaned of anything the parts no longer allow. */
export function optionsFor(c: Choices, library: Library): BehaviourOptions {
  return behaviourOptions(c.parts, library);
}

/**
 * The starting sentence: the first idea the parts allow, added the moment the parts can say one
 * (a sensor and something to act on, or a display and something to show). Does nothing when the person
 * already has a rule or a display line.
 */
export function withDefaults(c: Choices, library: Library): Choices {
  if (c.rules.length > 0 || c.shows.length > 0) return c;
  const idea = behaviourOptions(c.parts, library).ideas[0];
  if (idea === undefined) return c;
  if (idea.rule !== undefined) return { ...c, rules: [{ ...idea.rule, id: "r1" }] };
  if (idea.show !== undefined) return { ...c, shows: [{ ...idea.show, id: "s1" }] };
  return c;
}
