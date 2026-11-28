/**
 * Recipe validation (Requirement 14.1, 14.13).
 *
 * Checks the references inside each recipe against the library: pins exist on
 * the target card, `new.<ref>` is defined before use, `param.<name>` is
 * declared, `when` facts are inside the fact vocabulary and gate probe points
 * name existing pins. Pure: no I/O, no clock, no randomness.
 */
import type { IGORPartCard, Library, RecipeAction, RecipeCondition } from "../../parts";
import type { RecipeIssue } from "../types";
import { isKnownFact, paramNameOf, pinIdOf } from "./facts";

function compareText(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

function fold(text: string): string {
  return text.toLowerCase();
}

/** Pin ids of the default variant and of every variant with its own pin list. */
function cardPinIds(card: IGORPartCard): Set<string> {
  const ids = new Set(card.pins.map((p) => p.id));
  for (const variant of card.variants ?? []) {
    for (const pin of variant.pins ?? []) ids.add(pin.id);
  }
  return ids;
}

function boardLabels(library: Library): Set<string> {
  const labels = new Set<string>();
  for (const { board } of library.boardProfiles.values()) {
    for (const pin of board.pins) labels.add(fold(pin.label));
    for (const rail of board.power.rails) labels.add(fold(rail.pin));
  }
  return labels;
}

function leafFacts(condition: RecipeCondition, path: string, out: { fact: string; path: string }[]): void {
  if ("always" in condition) return;
  if ("all" in condition) {
    condition.all.forEach((c, i) => leafFacts(c, `${path}.all[${String(i)}]`, out));
  } else if ("any" in condition) {
    condition.any.forEach((c, i) => leafFacts(c, `${path}.any[${String(i)}]`, out));
  } else if ("not" in condition) {
    leafFacts(condition.not, `${path}.not`, out);
  } else {
    out.push({ fact: condition.fact, path: `${path}.fact` });
  }
}

/** Reports every broken reference in every recipe, sorted by recipe, path, message. */
export function validateRecipes(library: Library): RecipeIssue[] {
  const issues: RecipeIssue[] = [];
  const labels = boardLabels(library);
  const haveBoards = library.boardProfiles.size > 0;

  for (const { recipe } of library.recipes.values()) {
    const report = (path: string, message: string): void => {
      issues.push({ recipe: recipe.id, path, message });
    };
    const cards: IGORPartCard[] = [];
    recipe.applies_to.parts.forEach((id, i) => {
      const found = library.partCards.get(id);
      if (found === undefined) report(`applies_to.parts[${String(i)}]`, `Part card "${id}" does not exist.`);
      else cards.push(found.card);
    });
    const declared = new Set(Object.keys(recipe.params ?? {}));
    const pinExists = (pin: string): boolean => cards.some((c) => cardPinIds(c).has(pin));
    const boardExists = (label: string): boolean => !haveBoards || labels.has(fold(label));

    const checkParam = (fact: string, path: string): void => {
      const name = paramNameOf(fact);
      if (name !== null && !declared.has(name)) report(path, `Param "${name}" is not declared in params.`);
    };

    const facts: { fact: string; path: string }[] = [];
    leafFacts(recipe.when, "when", facts);
    for (const { fact, path } of facts) {
      if (!isKnownFact(fact)) {
        report(path, `Fact "${fact}" is not in the fact vocabulary.`);
        continue;
      }
      checkParam(fact, path);
      const pinId = pinIdOf(fact);
      if (pinId !== null && !pinExists(pinId)) report(path, `Pin "${pinId}" is not a pin of the target card.`);
    }

    const defined = new Map<string, string>();
    const checkEndpoint = (endpoint: string, path: string): void => {
      const dot = endpoint.indexOf(".");
      const kind = endpoint.slice(0, dot);
      const rest = endpoint.slice(dot + 1);
      if (kind === "self") {
        if (!pinExists(rest)) report(path, `Pin "${rest}" is not a pin of the target card.`);
      } else if (kind === "board") {
        if (!boardExists(rest)) report(path, `Board pin "${rest}" is not on any board in the library.`);
      } else if (kind === "rail") {
        if (rest !== "3V3" && rest !== "5V" && rest !== "GND") report(path, `Rail "${rest}" is not 3V3, 5V or GND.`);
      } else if (kind === "new") {
        const split = rest.lastIndexOf(".");
        const prefix = split < 0 ? rest : rest.slice(0, split);
        const pin = split < 0 ? "" : rest.slice(split + 1);
        const partId = defined.get(prefix);
        if (partId === undefined) {
          report(path, `"${prefix}" is used before an add-component with that ref_prefix.`);
        } else {
          const card = library.partCards.get(partId)?.card;
          if (card !== undefined && !cardPinIds(card).has(pin)) {
            report(path, `Pin "${pin}" is not a pin of "${partId}".`);
          }
        }
      }
    };

    const probe = (value: string, path: string): void => {
      const colon = value.indexOf(":");
      const kind = value.slice(0, colon);
      const rest = value.slice(colon + 1);
      if (kind === "pin" && !pinExists(rest)) report(path, `Pin "${rest}" is not a pin of the target card.`);
      if (kind === "board" && !boardExists(rest)) report(path, `Board pin "${rest}" is not on any board in the library.`);
    };

    recipe.actions.forEach((action: RecipeAction, i) => {
      const at = `actions[${String(i)}]`;
      switch (action.do) {
        case "constrain-pin":
          if (!pinExists(action.pin)) report(`${at}.pin`, `Pin "${action.pin}" is not a pin of the target card.`);
          break;
        case "add-component":
          if (!library.partCards.has(action.part)) {
            report(`${at}.part`, `Part card "${action.part}" does not exist.`);
          }
          action.between.forEach((e, j) => checkEndpoint(e, `${at}.between[${String(j)}]`));
          defined.set(action.ref_prefix, action.part);
          break;
        case "add-gate":
          probe(action.gate.red, `${at}.gate.red`);
          probe(action.gate.black, `${at}.gate.black`);
          break;
        case "set-runtime":
          if (typeof action.value === "string") checkParam(action.value, `${at}.value`);
          break;
        default:
          break;
      }
    });
  }

  return issues.sort(
    (a, b) =>
      compareText(a.recipe, b.recipe) || compareText(a.path, b.path) || compareText(a.message, b.message),
  );
}
