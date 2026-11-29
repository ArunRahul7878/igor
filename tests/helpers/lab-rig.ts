import { planBuild, planBuildDetailed } from "../../src/planner";
import type { LabContext } from "../../src/lab";
import type { IGORPlan } from "../../src/parts";
import { buildablePlan, examplePlan, realContext } from "../property/helpers/example-plans";

/** The example plans that plan to a guide (the others are refused by the rules or the planner). */
export const EXAMPLE_STEMS = [
  "blink-button",
  "dual-mpu6050",
  "loadcell-scale",
  "plant-alarm",
  "servo-pot-vin",
  "servo-pot",
  "ultrasonic-distance",
  "ultrasonic-no-divider",
  "weather-station",
] as const;

export interface Rig {
  stem: string;
  plan: IGORPlan;
  ctx: LabContext;
}

/** Lab context of a plan after accepting the rules' fixes, or null when the planner gives no guide. */
export function rigOf(plan: IGORPlan, stem = plan.title): Rig | null {
  const context = realContext();
  const r = planBuild(plan, context);
  if (!r.ok) return null;
  const profile = context.library.boardProfiles.get(plan.board)?.board;
  if (profile === undefined) return null;
  return { stem, plan, ctx: { guide: r.guide, plan, library: context.library, profile } };
}

let cache: Rig[] | undefined;

/** Every example build that plans, built once per test file. */
export function exampleRigs(): Rig[] {
  if (cache !== undefined) return cache;
  const context = realContext();
  cache = EXAMPLE_STEMS.flatMap((stem) => {
    const rig = rigOf(buildablePlan(examplePlan(stem), context), stem);
    return rig === null ? [] : [rig];
  });
  return cache;
}

export function rigNamed(stem: string): Rig {
  const rig = exampleRigs().find((r) => r.stem === stem);
  if (rig === undefined) throw new Error(`example ${stem} does not plan`);
  return rig;
}

export { planBuildDetailed };
