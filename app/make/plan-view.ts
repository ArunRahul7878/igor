/**
 * What the result panel says, from the real results: `makePlan` (draft, the rules' fixes, spare
 * parts) and `plannedBuild` (the planner's layout). Pure. Every sentence about safety is the
 * rules' own Blocker or fix text, with part refs turned into part names.
 */
import { speak } from "../../src/compose";
import type { Made, MakeResult } from "../../src/compose";
import type { IGORPlan } from "../../src/parts";
import type { RuleContext } from "../../src/rules";
import { plannedBuild } from "../../src/render/planner-guide";
import type { PlannedBuild } from "../../src/render/planner-guide";

export type MadeView =
  /** No parts yet. */
  | { kind: "empty" }
  /** The plan cannot be made safe or laid out: one plain sentence, and what to change. */
  | { kind: "stuck"; why: string; change: string; made: MakeResult }
  /** A safe plan with its picture. */
  | { kind: "ready"; made: Made; build: PlannedBuild; line: string; notes: string[]; details: string[] };

const plural = (n: number, one: string, many: string): string => `${String(n)} ${n === 1 ? one : many}`;

/** The one line under the picture. */
export function fixLine(made: Made): string {
  if (made.added.length > 0) {
    const list = made.added.map((a) => a.text).join(", ");
    return `IGOR added ${plural(made.added.length, "part", "parts")} to keep your board safe: ${list}.`;
  }
  if (made.changes.length > 0) return `IGOR made ${plural(made.changes.length, "change", "changes")} to keep your board safe.`;
  return "This plan is safe as it is. IGOR added nothing.";
}

export function viewOf(made: MakeResult | null, context: RuleContext): MadeView {
  if (made === null) return { kind: "empty" };
  if (!made.ok) return { kind: "stuck", why: made.reason, change: "Add a part that connects to the board, such as a sensor, a button or an LED.", made };

  const names = made.plan.parts;
  const blocker = made.blockers[0];
  if (blocker !== undefined) {
    return { kind: "stuck", why: speak(blocker.message, names), change: "Change a part or a rule above and IGOR plans again.", made };
  }
  const unwired = made.draft.unwired.find((u) => u.blocking);
  if (unwired !== undefined) {
    return { kind: "stuck", why: unwired.why, change: "Take a part away, or add the part it needs, and IGOR plans again.", made };
  }
  const built = plannedBuild("plan", made.plan, context);
  if (!built.ok) {
    return {
      kind: "stuck",
      why: speak(built.sentences[0] ?? "IGOR could not lay this out on a breadboard.", names),
      change: "Take a part away or use fewer parts, and IGOR plans again.",
      made,
    };
  }
  const notes = [
    ...made.stockNotes,
    ...made.draft.dropped,
    ...made.warnings.map((w) => speak(w.message, names)),
  ];
  const details = [
    ...made.changes.map((c) => speak(c, names)),
    ...made.draft.unwired.filter((u) => !u.blocking).map((u) => u.why),
  ];
  return { kind: "ready", made, build: built.build, line: fixLine(made), notes, details };
}

/** The plan as JSON the build pages read. */
export function planJson(plan: IGORPlan): string {
  return JSON.stringify(plan);
}
