/**
 * Whose limit is it? The board profile marks each current limit as IGOR's own conservative
 * design limit or as a manufacturer figure (`limit_origins`, `external_budget_origin`). Messages
 * that cite a limit say so with these helpers, so a design limit never reads as a datasheet
 * maximum. A limit with no origin recorded is worded as IGOR's, the safe reading. Pure.
 */
import type { IGORBoardProfile } from "../parts";
import { REPORT_DECIMALS, roundMaxUp } from "./interval";

type Origin = { origin: "igor-design-limit" | "datasheet" } | undefined;

function num(v: number): string {
  return String(roundMaxUp(v, REPORT_DECIMALS));
}

function owned(origin: Origin): "igor" | "datasheet" {
  return origin?.origin === "datasheet" ? "datasheet" : "igor";
}

/** "IGOR keeps each pin under 12 mA" or "the datasheet limit for a pin is 12 mA". */
export function pinLimitSentence(board: IGORBoardProfile): string {
  const g = board.gpio_electrical;
  return owned(g.limit_origins?.design_limit_ma) === "igor"
    ? `IGOR keeps each pin under ${num(g.design_limit_ma)} mA`
    : `the datasheet limit for a pin is ${num(g.design_limit_ma)} mA`;
}

/** A noun phrase for the per-pin limit: "IGOR's 12 mA limit for a pin". */
export function pinLimitPhrase(board: IGORBoardProfile): string {
  const g = board.gpio_electrical;
  return owned(g.limit_origins?.design_limit_ma) === "igor"
    ? `IGOR's ${num(g.design_limit_ma)} mA limit for a pin`
    : `the ${num(g.design_limit_ma)} mA datasheet limit for a pin`;
}

/** "IGOR keeps all pins together under 100 mA". */
export function totalLimitSentence(board: IGORBoardProfile): string {
  const g = board.gpio_electrical;
  return owned(g.limit_origins?.total_design_limit_ma) === "igor"
    ? `IGOR keeps all the pins together under ${num(g.total_design_limit_ma)} mA`
    : `the datasheet limit for all pins together is ${num(g.total_design_limit_ma)} mA`;
}

/** "IGOR's 200 mA budget for 3V3" or "the 200 mA datasheet limit for 3V3". */
export function railBudgetPhrase(rail: IGORBoardProfile["power"]["rails"][number], budget: number): string {
  return owned(rail.external_budget_origin) === "igor"
    ? `IGOR's ${num(budget)} mA budget for ${rail.pin}`
    : `the ${num(budget)} mA datasheet limit for ${rail.pin}`;
}
