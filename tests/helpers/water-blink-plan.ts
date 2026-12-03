/**
 * The owner's plan of 3 Dec 2026 ("led on when water sensor detects water and blinks when
 * it is off"): the water-level fixture with "otherwise LED1 blink", after IGOR's fixes.
 * `params` undefined gives the AI's plan, a blink with no params at all.
 */
import type { IGORPlan } from "../../src/parts";
import { planVerdict } from "../../src/render/plan-verdict";
import waterLed from "../fixtures/water-level-led.igor.json";
import { ruleContext } from "./bridge-guides";

export function waterBlinkPlan(params?: Record<string, unknown>): IGORPlan {
  const plan = structuredClone(waterLed) as unknown as IGORPlan;
  const rule = (plan.behavior!.rules as unknown as { otherwise: unknown[] }[])[0]!;
  rule.otherwise = [{ target: "LED1", action: "blink", ...(params === undefined ? {} : { params }) }];
  return planVerdict(plan, ruleContext).plan;
}
