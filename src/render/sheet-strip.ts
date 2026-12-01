/**
 * Pure one-line status strip summary for `/sheets/plan` (FIX-ROUND-2 item 1).
 * Never uses technical jargon ("fault", "net", "gate").
 */
import type { CheckPicture } from "./check-picture";
import type { PlanVerdict } from "./plan-verdict";

function lowercaseLead(chip: string): string {
  const m = /^([A-Z][a-z]+):\s*(.+)$/.exec(chip);
  if (m !== null) {
    return `${m[1].toLowerCase()} ${m[2]}`;
  }
  return chip.charAt(0).toLowerCase() + chip.slice(1);
}

/**
 * Formats what IGOR did in one compact line for the screen-only strip above the sheets,
 * for example "IGOR checked this plan · fixed 1 thing: added 2 resistors · 1 note".
 */
export function sheetStripLine(
  verdict: PlanVerdict,
  picture: CheckPicture,
  replacementCount = 0,
  autoPickedCount = 0,
): string {
  const segments: string[] = ["IGOR checked this plan"];

  const fixCount = picture.marks.length > 0 ? picture.marks.length : verdict.fixed;
  if (fixCount > 0) {
    const actions = picture.marks.map((m) => lowercaseLead(m.chip));
    const countWord = fixCount === 1 ? "1 thing" : `${fixCount} things`;
    segments.push(
      actions.length > 0 ? `fixed ${countWord}: ${actions.join(", ")}` : `fixed ${countWord}`,
    );
  } else if (autoPickedCount > 0) {
    segments.push(
      autoPickedCount === 1
        ? "chose a buildable version for 1 part"
        : `chose buildable versions for ${autoPickedCount} parts`,
    );
  } else if (replacementCount > 0) {
    segments.push(
      replacementCount === 1 ? "used 1 of your saved parts" : `used ${replacementCount} of your saved parts`,
    );
  } else if (picture.stillOpen.length > 0) {
    const n = picture.stillOpen.length;
    segments.push(n === 1 ? "1 item still open" : `${n} items still open`);
  } else {
    segments.push("safe as written");
  }

  const finalProblems = (verdict.accepted?.result ?? verdict.check).problems;
  const noteCount = finalProblems.filter(
    (p) => p.severity === "warning" || p.severity === "info",
  ).length;
  if (noteCount > 0) {
    segments.push(noteCount === 1 ? "1 note" : `${noteCount} notes`);
  }

  return segments.join(" · ");
}
