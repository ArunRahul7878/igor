"use client";
/**
 * Real-stage progress block for hosted AI jobs (FIX-ROUND-2 item 2).
 * Shows a moving bar, the true current stage, elapsed seconds, and a calm
 * note past 25 seconds.
 */
import { useEffect, useState } from "react";

export type AiProgressJob = "plan" | "part";
export type AiProgressStage = "asking" | "checking" | "drawing";

export const SLOW_NOTICE_SECONDS = 25;
export const VERY_SLOW_NOTICE_SECONDS = 50;

/** Human label for each true stage. */
export function aiStageLabel(job: AiProgressJob, stage: AiProgressStage): string {
  if (stage === "asking") {
    return job === "plan" ? "Asking the AI for a plan" : "Reading your photos";
  }
  if (stage === "checking") {
    return "Checking it against IGOR's rules";
  }
  return "Drawing your wiring sheets";
}

/** Calm waiting note shown past 25 s and updated at 50 s. */
export function aiWaitingNotice(elapsedSec: number): string | null {
  if (elapsedSec >= VERY_SLOW_NOTICE_SECONDS) {
    return "Almost there. Some AI models think for a while.";
  }
  if (elapsedSec >= SLOW_NOTICE_SECONDS) {
    return "Still working. Bigger projects take longer.";
  }
  return null;
}

/**
 * Computes bar width percentage [0..99].
 * During "asking" it follows a slowing asymptotic curve that never reaches 100%.
 */
export function aiProgressPercent(stage: AiProgressStage, elapsedMs: number): number {
  const ms = Math.max(0, elapsedMs);
  if (stage === "asking") {
    const pct = 8 + 70 * (1 - Math.exp(-ms / 15_000));
    return Math.min(78, Math.round(pct));
  }
  if (stage === "checking") return 86;
  return 96;
}

export function AiProgress({
  job,
  stage,
  startedAt,
  testId = "ai-waiting",
}: {
  job: AiProgressJob;
  stage: AiProgressStage;
  startedAt: number;
  testId?: string;
}) {
  const [nowMs, setNowMs] = useState<number>(startedAt);

  useEffect(() => {
    const id = setInterval(() => {
      setNowMs(Date.now());
    }, 250);
    return () => clearInterval(id);
  }, [startedAt]);

  const elapsedMs = Math.max(0, nowMs - startedAt);
  const elapsedSec = Math.floor(elapsedMs / 1000);
  const pct = aiProgressPercent(stage, elapsedMs);
  const label = aiStageLabel(job, stage);
  const slowNotice = aiWaitingNotice(elapsedSec);

  return (
    <div
      role="status"
      aria-live="polite"
      data-testid={testId}
      className="space-y-2 rounded-lg border border-[#3a443f] bg-[#151a18] p-3"
    >
      <div className="flex items-baseline justify-between gap-2 text-[14px]">
        <span className="font-semibold text-[#f6d48a]" data-testid={`${testId}-stage`}>
          {label}
        </span>
        <span className="font-mono text-xs text-[#9ba39c]" data-testid={`${testId}-elapsed`}>
          {elapsedSec}s
        </span>
      </div>
      <div
        role="progressbar"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={pct}
        className="h-2 w-full overflow-hidden rounded-full bg-[#242b28]"
      >
        <div
          className="h-full rounded-full bg-[#f2b33d] transition-[width] duration-300 ease-out"
          style={{ width: `${pct}%` }}
        />
      </div>
      {slowNotice !== null && (
        <p className="text-[13px] text-[#c9c5b9]" data-testid={`${testId}-slow`}>
          {slowNotice}
        </p>
      )}
    </div>
  );
}
