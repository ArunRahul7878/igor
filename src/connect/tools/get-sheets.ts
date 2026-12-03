/**
 * `get_sheets` (spec mcp-sheets). The checked wiring sheets for a plan or an example id, as
 * text and JSON. The sheet pipeline is reached only through `ctx.sheets`, so this file
 * imports nothing from src/sheets or src/render. A refusal or a blocker returns no sheets,
 * no sketch and no URL. Pure.
 */
import type { IGORBoardProfile, IGORPlan, Library } from "../../parts";
import { checkPlan } from "../../rules";
import type { Problem } from "../../rules";
import { envelope } from "../envelope";
import type { ConnectContext, ResultEnvelope } from "../envelope";
import { errorResult, schemaErrorResult } from "../results";
import type { ErrorResult, RefusalResult, SchemaErrorResult } from "../results";
import type { SheetsOutcome, SheetsOutcomeOk } from "../sheets-provider";
import { unverifiedForPlan } from "../unverified";
import { validateInput } from "../validate-input";
import { refusalFrom, refusalsOf, ruleContext } from "./rule-context";

export type GetSheetsOutput =
  | {
      kind: "ok";
      verdict: string;
      strip_line: string;
      fixes: SheetsOutcomeOk["fixes"];
      part_versions: Array<{ ref: string; part_label: string; variant_id: string; variant_name: string; reason: string }>;
      steps: SheetsOutcomeOk["steps"];
      wires: SheetsOutcomeOk["wires"];
      ai_text: string;
      sketch:
        | { ok: true; file_name: string; text: string; needs_numbers: boolean }
        | { ok: false; reason: string };
      sheets: SheetsOutcomeOk["sheets"];
    }
  | { kind: "blocked"; buildable: false; problems: Problem[] };

function published(o: SheetsOutcomeOk): GetSheetsOutput {
  return {
    kind: "ok",
    verdict: o.verdictHeadline,
    strip_line: o.stripLine,
    fixes: o.fixes,
    part_versions: o.partVersions.map((v) => ({
      ref: v.ref,
      part_label: v.partLabel,
      variant_id: v.variantId,
      variant_name: v.variantName,
      reason: v.reason,
    })),
    steps: o.steps,
    wires: o.wires,
    ai_text: o.aiText,
    sketch: o.sketch.ok
      ? { ok: true, file_name: o.sketch.fileName, text: o.sketch.text, needs_numbers: o.sketch.needsNumbers }
      : { ok: false, reason: o.sketch.reason },
    sheets: o.sheets,
  };
}

export function getSheets(
  input: unknown,
  lib: Library,
  _profile: IGORBoardProfile,
  ctx: ConnectContext,
): ResultEnvelope<GetSheetsOutput | RefusalResult | SchemaErrorResult | ErrorResult> {
  const checked = validateInput("get_sheets", input);
  if (!checked.ok) return schemaErrorResult(ctx, checked.issues);
  const provider = ctx.sheets;
  if (provider === undefined) return errorResult(ctx, "The wiring sheets are not available on this server.");
  const given = checked.value as { plan?: IGORPlan; example_id?: string };
  let plan: IGORPlan;
  if (given.example_id !== undefined) {
    const found = provider.examplePlan(given.example_id);
    if (found === null) {
      return errorResult(ctx, `There is no example plan "${given.example_id}". The example ids are: ${provider.exampleIds().join(", ")}.`);
    }
    plan = found;
  } else {
    plan = given.plan as IGORPlan;
  }
  const rc = ruleContext(lib);
  const unverified = unverifiedForPlan(lib, plan);
  const refusals = refusalsOf(checkPlan(plan, rc));
  if (refusals.length > 0) return refusalFrom(ctx, refusals, unverified);
  let outcome: SheetsOutcome;
  try {
    outcome =
      given.example_id !== undefined
        ? provider.sheetsFor(plan, { exampleId: given.example_id })
        : provider.sheetsFor(plan);
  } catch {
    return errorResult(ctx, "IGOR could not make the wiring sheets for this plan.");
  }
  if (outcome.kind === "error") return errorResult(ctx, outcome.message);
  if (outcome.kind === "blocked") {
    return envelope(ctx, unverified, { kind: "blocked" as const, buildable: false as const, problems: outcome.problems });
  }
  return envelope(ctx, unverified, published(outcome));
}