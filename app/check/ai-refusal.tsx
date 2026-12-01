"use client";
/**
 * Safe plain-text display for non-JSON replies (such as safety refusals) returned
 * by the hosted `/api/ai` route (FIX-ROUND-3 item 4).
 * Never renders markup or clickable links; trims long text to 600 chars with "…".
 */

export const MAX_AI_REFUSAL_CHARS = 600;

export const AI_PLAN_REFUSAL_HEADING = "The AI did not write a plan. It said:";
export const AI_PART_REFUSAL_HEADING = "The AI could not describe this part. It said:";
export const AI_REFUSAL_FOLLOWUP =
  "Change your description and try again, or copy the prompt for your own AI.";

/** Trims an AI refusal/text reply to at most `maxChars` characters, appending "…" if longer. */
export function trimAiReply(raw: string, maxChars = MAX_AI_REFUSAL_CHARS): string {
  const clean = raw.trim();
  if (clean.length <= maxChars) return clean;
  return `${clean.slice(0, maxChars).trimEnd()}…`;
}

export function AiRefusalBox({
  kind,
  text,
  testId,
}: {
  kind: "plan" | "part";
  text: string;
  testId: string;
}) {
  const heading = kind === "plan" ? AI_PLAN_REFUSAL_HEADING : AI_PART_REFUSAL_HEADING;
  const trimmed = trimAiReply(text);

  return (
    <div
      role="alert"
      data-testid={testId}
      className="space-y-2 rounded-lg border-2 border-[#f2b33d] bg-[#221f14] p-3 text-[15px] leading-snug text-[#f6d48a]"
    >
      <p className="font-semibold text-[#f6d48a]">{heading}</p>
      <p
        data-testid={`${testId}-text`}
        className="whitespace-pre-wrap break-words text-[14px] leading-relaxed text-[#ebe7db]"
      >
        {trimmed}
      </p>
      <p className="text-[14px] text-[#c9c5b9]">{AI_REFUSAL_FOLLOWUP}</p>
    </div>
  );
}
