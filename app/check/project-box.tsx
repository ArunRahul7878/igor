"use client";
/**
 * Shared "What do you want to build?" input box reused by both `/` (home) and `/check`
 * (FIX-ROUND-2 item 8). Handles empty-box validation, copying the IGOR prompt with the
 * MY PROJECT line filled in, and calling POST /api/ai with real progress stages when
 * hosted AI is enabled.
 */
import { useMemo, useRef, useState } from "react";
import { MAX_AI_OWN_PARTS } from "../../src/ai/env";
import { MAX_PROJECT_CHARS, igorPrompt, sanitizeProjectText } from "../../src/connect/igor-prompt";
import { loadMyParts } from "../../src/ownparts";
import { fillPromptUrl } from "../../src/render/igor-prompt";
import { AiProgress } from "./ai-progress";
import type { AiProgressStage } from "./ai-progress";
import { baseContext, useLibraryContext } from "./library";

export const btnPrimary =
  "flex min-h-14 w-full items-center justify-center rounded-lg bg-[#f2b33d] px-5 text-lg font-bold text-[#1a1405]";
export const btnSecondary =
  "flex min-h-12 w-full items-center justify-center rounded-lg border-2 border-[#f2b33d] px-5 text-base font-bold text-[#f2b33d]";

export async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText !== undefined) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // fall through to the old way
  }
  try {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

function applyProjectLine(prompt: string, project: string): string {
  const clean = sanitizeProjectText(project);
  if (clean === "") return prompt;
  if (prompt.startsWith("MY PROJECT:")) {
    const nl = prompt.indexOf("\n");
    return nl === -1 ? `MY PROJECT: ${clean}` : `MY PROJECT: ${clean}${prompt.slice(nl)}`;
  }
  return prompt;
}

export function CopyPromptButton({
  prompt,
  project,
  onEmptyProject,
  label = "Copy the prompt for my AI",
  className,
  fallbackToLibrary = false,
}: {
  prompt: string | null;
  project: string;
  onEmptyProject: () => void;
  label?: string;
  className: string;
  fallbackToLibrary?: boolean;
}) {
  const context = useLibraryContext();
  const [copied, setCopied] = useState<"idle" | "copied" | "failed">("idle");
  const effectivePrompt = useMemo(() => {
    const hasOwn = [...context.library.partCards.values()].some(
      (e) => e.card.trust.origin === "user-import",
    );
    if (!hasOwn && prompt !== null) return applyProjectLine(prompt, project);
    if (prompt === null && !fallbackToLibrary) return null;
    const profile = context.library.boardProfiles.get("esp32-devkit-v1-30pin")?.board;
    if (profile === undefined) return prompt === null ? null : applyProjectLine(prompt, project);
    return igorPrompt(context.library, profile, project);
  }, [context.library, prompt, project, fallbackToLibrary]);

  if (effectivePrompt === null) return null;
  return (
    <button
      type="button"
      onClick={async () => {
        if (sanitizeProjectText(project) === "") {
          setCopied("idle");
          onEmptyProject();
          return;
        }
        setCopied(
          (await copyText(fillPromptUrl(effectivePrompt, window.location.origin))) ? "copied" : "failed",
        );
      }}
      className={className}
    >
      {copied === "copied"
        ? "Copied. Paste it into your AI chat"
        : copied === "failed"
          ? "Copy did not work. Try again"
          : label}
    </button>
  );
}

function aiFallbackSentence(reason: unknown): string {
  if (reason === "timeout") {
    return "The AI took too long this time. Try again, or copy the prompt for your own AI.";
  }
  if (reason === "limit") {
    return "IGOR's AI has reached its limit for now, so copy the prompt for your own AI instead.";
  }
  if (reason === "off") {
    return "IGOR's AI is turned off right now, so copy the prompt for your own AI instead.";
  }
  if (reason === "bad_input") {
    return "IGOR could not send that sentence, so shorten it or copy the prompt for your own AI instead.";
  }
  return "IGOR's AI is busy right now, so copy the prompt for your own AI instead.";
}

export interface ProjectBoxProps {
  prompt: string | null;
  aiEnabled?: boolean;
  /** Controlled project text when a parent (like /check) also needs it for chat-alert copy buttons. */
  project?: string;
  onProjectChange?: (value: string) => void;
  /** Optional external error + ref when parent coordinates validation (e.g. /check alert copy button). */
  projectError?: string | null;
  onProjectErrorChange?: (value: string | null) => void;
  projectRef?: React.RefObject<HTMLTextAreaElement | null>;
  /** Optional step badge prefix ("1" on /check, omitted on home). */
  stepNumber?: string;
  /** Emphasize Copy button as primary when AI is off on home page. */
  emphasizeCopyWhenOff?: boolean;
  /** Allow building prompt from library if `prompt` prop is omitted. */
  fallbackToLibrary?: boolean;
  /** Called with the model's answer text after /api/ai responds ok. Returns true if it navigated to sheets. */
  onAiAnswer: (text: string, startedAt: number) => boolean;
  /** Optional callback whenever the user starts an AI request (e.g. clear prior paste problem). */
  onBeforeAiRequest?: () => void;
  /** Whether to show the privacy line directly inside this box (true on home; /check shows it at column bottom). */
  showPrivacyLine?: boolean;
  /** A second button that sits next to the main one (the home page's one-click example), with hosted AI on or off. */
  secondaryAction?: React.ReactNode;
  /**
   * With hosted AI on, keep "Copy the prompt for my own AI" out of the box until it is the
   * next thing to do: IGOR's AI failed, or the parent says so with `copyNeeded`.
   */
  quietCopy?: boolean;
  copyNeeded?: boolean;
}

export function ProjectBox({
  prompt,
  aiEnabled = false,
  project: controlledProject,
  onProjectChange,
  projectError: controlledError,
  onProjectErrorChange,
  projectRef: externalRef,
  stepNumber,
  emphasizeCopyWhenOff = false,
  fallbackToLibrary = false,
  onAiAnswer,
  onBeforeAiRequest,
  showPrivacyLine = false,
  secondaryAction,
  quietCopy = false,
  copyNeeded = false,
}: ProjectBoxProps) {
  const [innerProject, setInnerProject] = useState("");
  const [innerError, setInnerError] = useState<string | null>(null);
  const innerRef = useRef<HTMLTextAreaElement | null>(null);
  const [aiStage, setAiStage] = useState<AiProgressStage | null>(null);
  const [aiStartedAt, setAiStartedAt] = useState<number>(0);
  const [aiFallback, setAiFallback] = useState<string | null>(null);

  const project = controlledProject !== undefined ? controlledProject : innerProject;
  const setProject = onProjectChange ?? setInnerProject;
  const projectError = controlledError !== undefined ? controlledError : innerError;
  const setProjectError = onProjectErrorChange ?? setInnerError;
  const textareaRef = externalRef ?? innerRef;

  const requireProject = () => {
    setProjectError("Say what you want to build first.");
    textareaRef.current?.focus();
  };

  const askAiForPlan = async () => {
    if (sanitizeProjectText(project) === "") {
      requireProject();
      return;
    }
    setProjectError(null);
    setAiFallback(null);
    onBeforeAiRequest?.();
    const started = Date.now();
    setAiStartedAt(started);
    setAiStage("asking");
    try {
      const ownParts = loadMyParts(baseContext.validator).cards.slice(0, MAX_AI_OWN_PARTS);
      const res = await fetch("/api/ai", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ job: "plan", project, ownParts }),
      });
      let data: unknown = null;
      try {
        data = await res.json();
      } catch {
        data = null;
      }
      if (
        res.ok &&
        data !== null &&
        typeof data === "object" &&
        (data as { ok?: unknown }).ok === true &&
        typeof (data as { text?: unknown }).text === "string"
      ) {
        const answer = (data as { text: string }).text;
        setAiStage("checking");
        await new Promise((r) => setTimeout(r, 0));
        const navigated = onAiAnswer(answer, started);
        setAiStage(navigated ? "drawing" : null);
        return;
      }
      const reason =
        data !== null && typeof data === "object" ? (data as { reason?: unknown }).reason : undefined;
      setAiStage(null);
      setAiFallback(aiFallbackSentence(reason));
    } catch {
      setAiStage(null);
      setAiFallback(aiFallbackSentence("busy"));
    }
  };

  const copyLabel = aiEnabled ? "Copy the prompt for my own AI" : "Copy the prompt for my AI";
  const copyClass = !aiEnabled && emphasizeCopyWhenOff ? btnPrimary : btnSecondary;
  const besideAction = secondaryAction !== undefined && secondaryAction !== null;
  // Side by side from tablet width up: the main button takes the room the second one leaves.
  const mainInRow = besideAction ? " sm:w-auto sm:flex-1" : "";
  const copyButton = (className: string) => (
    <CopyPromptButton
      prompt={prompt}
      project={project}
      onEmptyProject={requireProject}
      label={copyLabel}
      className={className}
      fallbackToLibrary={fallbackToLibrary}
    />
  );
  const showCopyBelow = aiEnabled && (!quietCopy || aiFallback !== null || copyNeeded);

  return (
    <div className="space-y-2">
      <label htmlFor="project-idea" className="block text-[16px] leading-snug font-medium text-[#ebe7db]">
        {stepNumber !== undefined && <span className="mr-2 font-bold text-[#f2b33d]">{stepNumber}</span>}
        What do you want to build?
      </label>
      <textarea
        ref={textareaRef}
        id="project-idea"
        value={project}
        maxLength={MAX_PROJECT_CHARS}
        onChange={(e) => {
          setProject(e.target.value.slice(0, MAX_PROJECT_CHARS));
          if (projectError !== null) setProjectError(null);
          if (aiFallback !== null) setAiFallback(null);
        }}
        rows={2}
        placeholder="A plant alarm that beeps when the soil is dry"
        className="w-full rounded-lg border border-[#2a3033] bg-[#0b0d0e] p-3 text-[15px] text-[#ebe7db] placeholder:text-[#6f7872]"
      />
      {projectError !== null && (
        <p role="alert" data-testid="project-error" className="text-[14px] font-semibold text-[#ffd9d2]">
          {projectError}
        </p>
      )}
      <div className={besideAction ? "flex flex-col gap-2 sm:flex-row" : undefined} data-testid="main-actions">
        {aiEnabled ? (
          <button
            type="button"
            disabled={aiStage !== null}
            onClick={askAiForPlan}
            className={`${btnPrimary}${mainInRow} disabled:cursor-wait disabled:opacity-75`}
          >
            Make my plan
          </button>
        ) : (
          copyButton(`${copyClass}${mainInRow}`)
        )}
        {secondaryAction}
      </div>
      {aiStage !== null && (
        <AiProgress job="plan" stage={aiStage} startedAt={aiStartedAt} testId="ai-waiting" />
      )}
      {aiFallback !== null && (
        <p
          role="alert"
          data-testid="ai-fallback"
          className="rounded-lg border-2 border-[#e5604d] bg-[#2a1714] p-3 text-[15px] leading-snug text-[#ffd9d2]"
        >
          {aiFallback}
        </p>
      )}
      {showCopyBelow && copyButton(copyClass)}
      {showPrivacyLine && (
        <p className="text-[13px] text-[#6f7872]" data-testid="privacy-line">
          {aiEnabled
            ? "Make my plan sends your sentence to IGOR's server and an AI service. Nothing is stored. Everything else stays in your browser."
            : "Nothing leaves your browser."}
        </p>
      )}
    </div>
  );
}
