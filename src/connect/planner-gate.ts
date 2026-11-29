/** True only when `planBuild` is exported from `src/planner/index.ts` (assumption A5). */
import * as planner from "../planner";

export function hasPlanBuild(): boolean {
  return typeof (planner as { planBuild?: unknown }).planBuild === "function";
}
