/**
 * Refusals (Requirement 4). IGOR refuses mains, anything above 12 V DC, loads
 * above 1 A and hazardous parts. A refusal names the reason in one plain
 * sentence, offers no fix, and when any refusal applies it is the only thing
 * `checkPlan` returns. Limits come from REFUSAL_LIMITS; part facts from cards.
 */
import type { IGORPartCard, IGORPlan, Library } from "../parts";
import { REFUSAL_LIMITS } from "./defaults";
import { REFUSAL_CODES, defaultSeverity } from "./problems";
import type { ProblemCode } from "./problems";
import type { Rule } from "./runner";
import type { Problem } from "./types";

export const REFUSAL_RULE_ID = "refusal";
export const DATA_MISSING_RULE_ID = "data-missing";

function compareText(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

/** The distinct cards of the plan's parts that are in the library, sorted by id. */
function planCards(
  plan: IGORPlan,
  library: Library,
): Array<{ ref: string; card: IGORPartCard }> {
  const out: Array<{ ref: string; card: IGORPartCard }> = [];
  for (const entry of plan.parts) {
    if (entry.part === "unknown") continue;
    const found = library.partCards.get(entry.part);
    if (found !== undefined) out.push({ ref: entry.ref, card: found.card });
  }
  return out.sort(
    (a, b) => compareText(a.card.id, b.card.id) || compareText(a.ref, b.ref),
  );
}

function refusal(
  code: ProblemCode,
  refs: string[],
  message: string,
  reason: string,
): Problem {
  return {
    code,
    severity: defaultSeverity(code),
    refs: [...new Set(refs)].sort(),
    endpoints: [],
    message,
    reason,
    rule: REFUSAL_RULE_ID,
    fix: null,
  };
}

function highestCurrentMa(card: IGORPartCard): number {
  const values: number[] = [];
  const { typ, max } = card.electrical.current_ma;
  if (typ !== null) values.push(typ);
  if (max !== null) values.push(max);
  if (card.interface.type === "load") values.push(card.interface.current_ma);
  return values.length === 0 ? 0 : Math.max(...values);
}

/**
 * Returns the refusal blockers that apply, in the order REFUSED_VOLTAGE,
 * REFUSED_HIGH_POWER, REFUSED_HAZARD (at most one of each). Empty when none.
 */
export function refusalProblems(plan: IGORPlan, library: Library): Problem[] {
  const cards = planCards(plan, library);
  const problems: Problem[] = [];

  // Voltage
  const volts = REFUSAL_LIMITS.max_dc_v;
  const highV = cards.filter(
    ({ card }) =>
      card.electrical.supply !== null && card.electrical.supply.min_v > volts,
  );
  const externalV = plan.power?.external_v;
  if ((externalV !== undefined && externalV > volts) || highV.length > 0) {
    const what =
      externalV !== undefined && externalV > volts
        ? `The supply is ${String(externalV)} V`
        : `${highV[0].card.identity.name} needs more than ${String(volts)} V`;
    problems.push(
      refusal(
        "REFUSED_VOLTAGE",
        highV.map((c) => c.ref),
        `${what}, and IGOR does not guide anything above ${String(volts)} V DC.`,
        `power.external_v or a card supply min_v exceeds ${String(volts)} V.`,
      ),
    );
  }

  // High power
  const maxMa = REFUSAL_LIMITS.max_load_ma;
  const highP = cards.filter(({ card }) => highestCurrentMa(card) > maxMa);
  if (highP.length > 0) {
    problems.push(
      refusal(
        "REFUSED_HIGH_POWER",
        highP.map((c) => c.ref),
        `${highP[0].card.identity.name} can draw more than ${String(maxMa)} mA, and IGOR does not guide high-power loads.`,
        `A card's current_ma.typ, current_ma.max or load current_ma exceeds ${String(maxMa)} mA.`,
      ),
    );
  }

  // Hazard
  const hazards: readonly string[] = REFUSAL_LIMITS.hazards;
  const risky = cards.filter(
    ({ card }) => card.hazard !== undefined && hazards.includes(card.hazard),
  );
  if (risky.length > 0) {
    const hazard = risky[0].card.hazard;
    const kind =
      hazard === "mains"
        ? "mains voltage"
        : hazard === "lithium-cell"
          ? "a bare lithium cell"
          : "a battery charger";
    problems.push(
      refusal(
        "REFUSED_HAZARD",
        risky.map((c) => c.ref),
        `${risky[0].card.identity.name} involves ${kind}, and IGOR does not guide that.`,
        `A card has hazard "${String(hazard)}".`,
      ),
    );
  }

  // Keep the documented order whatever the code above does.
  return problems.sort(
    (a, b) =>
      REFUSAL_CODES.indexOf(a.code as (typeof REFUSAL_CODES)[number]) -
      REFUSAL_CODES.indexOf(b.code as (typeof REFUSAL_CODES)[number]),
  );
}

/**
 * Requirement 4.6: a non-passive card with no current figure at all cannot be
 * checked against the high-power refusal, so the plan fails closed.
 */
export const dataMissingRule: Rule = {
  id: DATA_MISSING_RULE_ID,
  run(model) {
    const problems: Problem[] = [];
    for (const { ref, card } of planCards(
      model.plan,
      model.context.library,
    )) {
      const { typ, max } = card.electrical.current_ma;
      if (
        card.interface.type !== "passive" &&
        card.interface.type !== "load" &&
        typ === null &&
        max === null
      ) {
        problems.push({
          code: "DATA_MISSING",
          severity: defaultSeverity("DATA_MISSING"),
          refs: [ref],
          endpoints: [],
          message: `${card.identity.name} has no current figure, so IGOR cannot tell whether it is a high-power part.`,
          reason: `Card ${card.id} has electrical.current_ma.typ and .max both null.`,
          rule: DATA_MISSING_RULE_ID,
          fix: null,
        });
      }
    }
    return { problems };
  },
};
