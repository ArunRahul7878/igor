/**
 * The words in the home page's "what IGOR does" panel. Pure.
 *
 * Nothing here is written by hand except the sentence the person types: the
 * mistake and the fix come from the rule check of the example plan, the page
 * count and the plan text for a coding AI from its sheet pack. When the example
 * or a rule changes, the panel changes with it.
 */
import type { ReactElement } from "react";
import type { IGORPlan } from "../../src/parts";
import { checkPicture } from "../../src/render/check-picture";
import { planVerdict } from "../../src/render/plan-verdict";
import { problemText } from "../../src/render/problem-text";
import { sheetPageSvgElements } from "../../src/render/sheets/svg-page";
import { resolveDefaultVariants } from "../../src/render/variant-choice";
import type { RuleContext } from "../../src/rules";
import { layoutSheet } from "../../src/sheets/layout";
import { sheetPack } from "../../src/sheets/model";
import { EXAMPLES } from "../check/examples";
import { DEMO_EXAMPLE_ID, DEMO_SENTENCE, DEMO_SHEETS_HREF } from "./demo-example";

export interface HomeDemo {
  exampleId: string;
  /** The example's wiring sheets. */
  sheetsHref: string;
  /** Frame 1: what the person typed. */
  sentence: string;
  /** Frame 2: the wire the AI got wrong, as the plan wrote it, and the rule's name for the mistake. */
  mistake: { wire: string; title: string; why: string | null };
  /** Frame 2: what IGOR did about it, in the fix's own words. */
  fix: { chip: string; what: string };
  /** Frame 3: which sheet is drawn (1-based page) out of how many. */
  sheet: { page: number; pages: number; stepTitle: string };
  /** Frame 4: two or three lines of the plan text for a coding AI. */
  planText: string[];
}

export interface BuiltHomeDemo {
  demo: HomeDemo;
  /** Frame 3: that sheet as the app's own standalone SVG page (1123 x 794), the same one the PDF is made from. */
  sheet: ReactElement;
}

/** At most three lines of the plan text: the header, the part the fix touched, and the behaviour. */
function pickPlanText(aiText: string, ref: string | null): string[] {
  const lines = aiText.split("\n").filter((l) => l.trim() !== "");
  const picked: string[] = [];
  const take = (line: string | undefined) => {
    if (line !== undefined && !picked.includes(line)) picked.push(line);
  };
  take(lines[0]);
  if (ref !== null) take(lines.find((l) => l.startsWith(`${ref} `)));
  take(lines.find((l) => l.startsWith("Behaviour:")));
  for (const l of lines) {
    if (picked.length >= 3) break;
    take(l);
  }
  return picked.slice(0, 3);
}

/**
 * Checks the example with the real rules and reads the panel's words off the
 * result. Null when the example is no longer a plan IGOR fixes (then the home
 * page shows no panel rather than a made-up story).
 */
export function buildHomeDemo(context: RuleContext, exampleId: string = DEMO_EXAMPLE_ID): BuiltHomeDemo | null {
  const example = EXAMPLES.find((e) => e.id === exampleId);
  if (example === undefined) return null;
  const raw = example.plan as IGORPlan;
  const { plan } = resolveDefaultVariants(raw, context);
  const verdict = planVerdict(plan, context);
  if (verdict.tone !== "fixed" || verdict.open > 0) return null;

  const problem = verdict.check.problems.find((p) => p.severity === "blocker" && p.fix !== null);
  const mark = checkPicture(plan, verdict, context).marks[0];
  if (problem === undefined || mark === undefined) return null;

  const ends = new Set(problem.endpoints);
  const wrongWire = raw.connections.find((c) => ends.has(c.from) && ends.has(c.to));
  const wire = wrongWire !== undefined ? `${wrongWire.from} → ${wrongWire.to}` : problem.endpoints.join(" → ");
  const text = problemText(problem.code);

  const packed = sheetPack(exampleId, verdict.plan, context);
  if (!packed.ok) return null;
  const { pack } = packed;
  // The sheet to show is the step that wires in what IGOR added; the first step otherwise.
  const step = pack.steps.find((s) => mark.refs.some((r) => s.partRefs.includes(r))) ?? pack.steps[0];
  if (step === undefined) return null;
  // Page 1 is the overview, so step n is page n + 1.
  const pages = sheetPageSvgElements(pack, layoutSheet(pack));
  const sheet = pages[step.number];
  if (sheet === undefined) return null;

  return {
    demo: {
      exampleId,
      sheetsHref: exampleId === DEMO_EXAMPLE_ID ? DEMO_SHEETS_HREF : `/sheets/${exampleId}`,
      sentence: DEMO_SENTENCE,
      mistake: { wire, title: text?.title ?? problem.message, why: text?.why ?? null },
      fix: { chip: mark.chip, what: mark.what },
      sheet: { page: step.number + 1, pages: pages.length, stepTitle: step.title },
      planText: pickPlanText(pack.aiText, problem.refs[0] ?? null),
    },
    sheet,
  };
}
