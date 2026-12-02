/**
 * The sheets provider for `get_sheets` (spec mcp-sheets). It runs the same pipeline as
 * app/sheets/sheets-page.tsx (default versions, then IGOR's fixes, then the sheet pack) and
 * copies the result field for field into the types src/connect knows. No layout, rule or
 * sketch code lives here. This is the only file that lets the MCP server reach src/sheets.
 */
import type { IGORPlan } from "../../../src/parts";
import type { RuleContext } from "../../../src/rules";
import type { SheetsOutcome, SheetsProvider } from "../../../src/connect/sheets-provider";
import { isExampleCircuit } from "../../../src/render/build-link";
import { checkPicture } from "../../../src/render/check-picture";
import { planVerdict } from "../../../src/render/plan-verdict";
import { sheetStripLine } from "../../../src/render/sheet-strip";
import { resolveDefaultVariants } from "../../../src/render/variant-choice";
import { sheetPack } from "../../../src/sheets/model";
import { EXAMPLES } from "../../check/examples";

const NO_LINK_REASON =
  "No link can carry this plan. Paste it on the check page (/check) and press \u201cGet the wiring sheets\u201d.";

export function buildSheetsProvider(context: RuleContext): SheetsProvider {
  // The examples after IGOR's own fixes, made once and only when first needed. `exampleIdOf` does the
  // same match but re-checks all twelve examples on every call.
  let fixedExamples: Array<{ id: string; raw: IGORPlan; fixed: IGORPlan }> | null = null;
  const exampleIdFor = (plan: IGORPlan): string | null => {
    fixedExamples ??= EXAMPLES.map((e) => ({ id: e.id, raw: e.plan as IGORPlan, fixed: planVerdict(e.plan as IGORPlan, context).plan }));
    return fixedExamples.find((e) => isExampleCircuit(plan, e.fixed) || isExampleCircuit(plan, e.raw))?.id ?? null;
  };
  return {
    exampleIds: () => EXAMPLES.map((e) => e.id),
    examplePlan: (id) => (EXAMPLES.find((e) => e.id === id)?.plan as IGORPlan | undefined) ?? null,
    sheetsFor(plan: IGORPlan): SheetsOutcome {
      try {
        const resolved = resolveDefaultVariants(plan, context);
        const verdict = planVerdict(resolved.plan, context);
        if (verdict.tone === "refused") return { kind: "error", message: verdict.headline };
        const id = exampleIdFor(verdict.plan) ?? "plan";
        const made = sheetPack(id, verdict.plan, context);
        if (!made.ok) {
          const blockers = (verdict.accepted?.result ?? verdict.check).problems.filter((p) => p.severity === "blocker");
          return blockers.length > 0 ? { kind: "blocked", problems: blockers } : { kind: "error", message: made.message };
        }
        const { pack } = made;
        const picture = checkPicture(resolved.plan, verdict, context);
        const autoPicked = resolved.defaults.filter((d) => d.autoPicked !== undefined).length;
        return {
          kind: "ok",
          verdictHeadline: verdict.headline,
          stripLine: sheetStripLine(verdict, picture, 0, autoPicked),
          fixes: picture.marks.map((m) => ({ chip: m.chip, what: m.what, why: m.why })),
          partVersions: resolved.defaults.map((d) => ({
            ref: d.ref,
            partLabel: d.partLabel,
            variantId: d.variantId,
            variantName: d.variantName,
            reason: d.autoPicked?.reason ?? `the plan did not say which version, so IGOR used ${d.variantName}`,
          })),
          steps: pack.steps.map((s) => ({ number: s.number, title: s.title, before: [...s.before], works: [...s.works] })),
          wires: pack.wires.map((w) => ({
            number: w.number,
            step: w.step,
            from: w.from,
            to: w.to,
            colour: w.colour,
            jumper: w.jumper,
            net: w.net,
          })),
          aiText: pack.aiText,
          sketch: pack.sketch.ok
            ? { ok: true, fileName: pack.sketch.fileName, text: pack.sketch.text, needsNumbers: pack.sketch.needsNumbers }
            : { ok: false, reason: pack.sketch.reason },
          sheets: id === "plan" ? { url: null, reason: NO_LINK_REASON } : { url: `/sheets/${id}` },
        };
      } catch {
        return { kind: "error", message: "IGOR could not make the wiring sheets for this plan." };
      }
    },
  };
}