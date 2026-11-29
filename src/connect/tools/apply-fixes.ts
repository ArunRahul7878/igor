/**
 * `apply_fixes` (spec connect, Requirement 5). Applies fixes the rules offer, and only
 * those: with fix ids, exactly those ids; without, every fix the rules offer
 * (`acceptFixes`). Returns the revised plan in canonical form and the findings that
 * remain from a fresh `checkPlan`. A blocker leaves only through an offered fix. Pure.
 */
import { serializeDocument } from "../../parts";
import type { IGORBoardProfile, IGORPlan, Library } from "../../parts";
import { acceptFixes, applyFixes, checkPlan } from "../../rules";
import type { CheckResult, Problem } from "../../rules";
import { envelope } from "../envelope";
import type { ConnectContext, ResultEnvelope } from "../envelope";
import { schemaErrorResult } from "../results";
import type { RefusalResult, SchemaErrorResult } from "../results";
import { unverifiedForPlan } from "../unverified";
import { validateInput } from "../validate-input";
import { refusalFrom, refusalsOf, ruleContext } from "./rule-context";

export interface ApplyFixesInput {
  plan: IGORPlan;
  fix_ids?: string[];
}
export interface ApplyFixesOutput {
  plan: IGORPlan;
  problems: Problem[];
  buildable: boolean;
  /** The ids of the fixes that were applied, sorted. */
  applied: string[];
}

/**
 * The plan as `serializeDocument` writes it, read back as an object, so key order is the
 * canonical one. If the serializer refuses the value, the plan is returned as it is.
 */
function canonical(plan: IGORPlan): IGORPlan {
  const r = serializeDocument(plan, "igor-plan");
  return r.ok ? (JSON.parse(r.text) as IGORPlan) : plan;
}

function offered(result: CheckResult): Map<string, Problem> {
  const m = new Map<string, Problem>();
  for (const p of result.problems) if (p.fix !== null && !m.has(p.fix.id)) m.set(p.fix.id, p);
  return m;
}

export function applyFixesTool(
  input: unknown,
  lib: Library,
  _profile: IGORBoardProfile,
  ctx: ConnectContext,
): ResultEnvelope<ApplyFixesOutput | RefusalResult | SchemaErrorResult> {
  const checked = validateInput("apply_fixes", input);
  if (!checked.ok) return schemaErrorResult(ctx, checked.issues);
  const { plan, fix_ids } = checked.value as ApplyFixesInput;
  const rc = ruleContext(lib);
  const first = checkPlan(plan, rc);
  const refusals = refusalsOf(first);
  if (refusals.length > 0) return refusalFrom(ctx, refusals, unverifiedForPlan(lib, plan));

  const available = offered(first);
  let revised: IGORPlan;
  let applied: string[];
  if (fix_ids === undefined) {
    revised = acceptFixes(plan, rc).plan;
    applied = [...available.keys()];
  } else {
    const unknown = [...new Set(fix_ids)].filter((id) => !available.has(id)).sort();
    if (unknown.length > 0) {
      return schemaErrorResult(
        ctx,
        unknown.map((id) => ({ path: "/fix_ids", message: `fix id "${id}" is not offered by the rules for this plan` })),
      );
    }
    const wanted = new Set(fix_ids);
    const filtered: CheckResult = {
      ...first,
      problems: first.problems.map((p) => (p.fix !== null && !wanted.has(p.fix.id) ? { ...p, fix: null } : p)),
    };
    revised = applyFixes(plan, filtered);
    applied = [...wanted].sort();
  }
  const after = checkPlan(revised, rc);
  const afterRefusals = refusalsOf(after);
  if (afterRefusals.length > 0) return refusalFrom(ctx, afterRefusals, unverifiedForPlan(lib, revised));
  return envelope(ctx, unverifiedForPlan(lib, revised), {
    plan: canonical(revised),
    problems: after.problems,
    buildable: after.buildable,
    applied: applied.sort(),
  });
}
