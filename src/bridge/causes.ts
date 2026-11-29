/**
 * From a failed step to its likely causes (spec firmware-and-bridge task 3.3).
 * Order: the gate's `fault_signature` by `rank` (most likely first), then the
 * card's or gate's `if_fail` cases, then, for an answer the board refused, the
 * sentence for its `err.code`. `err.msg` is never read. A failed step with none
 * of these is an internal gap naming the card and the check, never "something is
 * wrong". A cause with a `suspect` is passed through for the drawing. Pure.
 */
import type { Suspect } from "../planner";
import { boardErrorText } from "./messages";
import { isKnownErrorCode } from "./protocol";
import type { Verdict } from "./judge";
import type { StageCheckStep } from "./stage-steps";

export interface Cause {
  source: "if_fail" | "fault_signature" | "code";
  sentence: string;
  fix: string;
  suspect?: Suspect;
  rank?: number;
}

/** The bridge's own checks (no card hint exists for them). Plain words, no numbers. */
const SCAN_TEXT: Record<string, { sentence: string; fix: string }> = {
  SHORT_FOUND: {
    sentence: "Two of this stage's board pins are joined to each other.",
    fix: "Unplug USB. Look for a wire or a part leg in the wrong row, so two signal rows touch.",
  },
  PIN_STUCK: {
    sentence: "A board pin of this stage stays high or low whatever the board does.",
    fix: "Unplug USB. Check that the pin's wire is not in a power or ground row.",
  },
  PULLUP_NOT_SEEN: {
    sentence: "The pull-up resistor this pin needs is not reaching it.",
    fix: "Unplug USB. Check that the resistor sits between the pin's row and the 3V3 row.",
  },
};

const what = (step: StageCheckStep): string =>
  step.kind === "card_self_test" ? `${step.card} self-test (${step.gateId})` : step.kind === "powered_gate" ? `check ${step.gateId}` : step.kind === "manual_only" ? `${step.card}` : step.kind;

export function causesOf(step: StageCheckStep, verdict: Verdict): Cause[] | { gap: string } {
  if (verdict.status !== "failed") return [];
  const out: Cause[] = [];
  if (step.kind === "card_self_test" || step.kind === "powered_gate") {
    for (const f of [...step.faults].sort((a, b) => a.rank - b.rank)) {
      out.push({ source: "fault_signature", sentence: f.sentence, fix: f.fix, rank: f.rank, ...(f.suspect !== undefined ? { suspect: f.suspect } : {}) });
    }
    for (const h of step.ifFail) out.push({ source: "if_fail", sentence: `${h.reading}: ${h.likely}`, fix: h.fix });
  }
  const scan = SCAN_TEXT[verdict.code];
  if (scan !== undefined && (step.kind === "short_scan" || step.kind === "line_probe")) out.push({ source: "code", ...scan });
  if (isKnownErrorCode(verdict.code)) {
    const subject = step.kind === "card_self_test" ? `${step.ref}'s self-test: ` : "";
    out.push({ source: "code", sentence: `${subject}${boardErrorText({ code: verdict.code })}`, fix: "Unplug USB, check this step's wires against the drawing, plug in and run the check again." });
  }
  if (out.length === 0) return { gap: `STEP_NO_CAUSE: the ${what(step)} failed (${verdict.code}) and neither the card nor the guide says what to try. This is a gap in IGOR's data.` };
  return out;
}
