/** Builds the `RuleContext` that `checkPlan` needs from the library. No rule logic. Pure. */
import { createSchemaValidator } from "../../parts";
import type { Library, SchemaSources } from "../../parts";
import type { CheckResult, Problem, RuleContext } from "../../rules";
import { SCHEMA_SOURCES } from "../schema-docs";
import { refusalResult } from "../results";
import type { RefusalResult } from "../results";
import type { ConnectContext, ResultEnvelope, UnverifiedEntry } from "../envelope";

let validator: ReturnType<typeof createSchemaValidator> | null = null;

export function ruleContext(library: Library): RuleContext {
  if (validator === null) validator = createSchemaValidator(SCHEMA_SOURCES as unknown as SchemaSources);
  return { library, validator };
}

/** The refusal blockers of a check result: the rules module reports them alone (codes `REFUSED_*`). */
export function refusalsOf(result: CheckResult): Problem[] {
  return result.problems.filter((p) => p.code.startsWith("REFUSED_"));
}

/** A Refusal result from the refusal problems: the reason and the refused item, no fix, no workaround. */
export function refusalFrom(
  ctx: ConnectContext,
  refusals: Problem[],
  unverified: readonly UnverifiedEntry[],
): ResultEnvelope<RefusalResult> {
  const first = refusals[0];
  const item = [...new Set(refusals.flatMap((p) => (p.refs.length > 0 ? p.refs : p.endpoints)))].sort().join(", ");
  return refusalResult(ctx, refusals.map((p) => p.message).join(" "), item === "" ? "the plan" : item, first.code, unverified);
}
