"use client";
/**
 * AddPartFlow (spec own-parts, Requirements 1.2, 1.5, 6, 7, 14).
 * Shared three-step flow used inline on /check (from PART_NEEDS_IDENTIFY) and
 * standalone on /parts. No file upload, no <img>, no network calls.
 */
import { useMemo, useState } from "react";
import type { IGORPartCard } from "../../src/parts";
import {
  buildPartPrompt,
  checkSketch,
  mapSketchToCard,
  readPastedSketch,
  saveOwnCard,
} from "../../src/ownparts";
import type { UnknownEntryInput } from "../../src/ownparts";
import { baseContext, notifyMyPartsChanged, useLibraryContext } from "../check/library";
import { PartBlock } from "./part-block";

export interface AddPartFlowProps {
  /** Optional unknown part from a pasted plan (omitted on /parts). */
  unknown?: UnknownEntryInput;
  /** Optional ISO date string (YYYY-MM-DD) for deterministic tests. */
  draftedOn?: string;
  /** Called after saving (storageNote is non-null when falling back to session-only). */
  onSaved?: (card: IGORPartCard, storageNote: string | null) => void;
  /** Optional cancel handler when rendered inline on /check. */
  onCancel?: () => void;
}

const btnPrimary =
  "flex min-h-12 w-full items-center justify-center rounded-lg bg-[#f2b33d] px-4 text-base font-bold text-[#1a1405] hover:bg-[#f7c560]";
const btnSecondary =
  "flex min-h-11 w-full items-center justify-center rounded-lg border-2 border-[#f2b33d] px-4 text-[15px] font-bold text-[#f2b33d] hover:bg-[#2b2412]";
const btnQuiet =
  "flex min-h-10 items-center justify-center rounded-lg border border-[#3a443f] px-3 text-sm font-semibold text-[#c9c5b9] hover:border-[#555e66]";

async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText !== undefined) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall through to textarea copy.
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

function todayIsoDate(): string {
  const now = new Date();
  const y = now.getUTCFullYear();
  const m = String(now.getUTCMonth() + 1).padStart(2, "0");
  const d = String(now.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

type EvaluatedSketch =
  | { kind: "empty" }
  | { kind: "error"; message: string }
  | { kind: "refused"; headline: string }
  | { kind: "ready"; card: IGORPartCard; notes: string[] };

export function AddPartFlow({ unknown, draftedOn, onSaved, onCancel }: AddPartFlowProps) {
  const context = useLibraryContext();
  const [pasted, setPasted] = useState("");
  const [copyState, setCopyState] = useState<"idle" | "copied" | "failed">("idle");
  const [saveError, setSaveError] = useState<string | null>(null);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);
  const [dateStamp, setDateStamp] = useState<string>(draftedOn ?? "2026-11-30");

  const promptText = useMemo(() => buildPartPrompt(unknown), [unknown]);
  const builtInIds = useMemo(() => new Set(baseContext.library.partCards.keys()), []);

  const evaluated: EvaluatedSketch = useMemo(() => {
    if (pasted.trim() === "") return { kind: "empty" };
    try {
      const read = readPastedSketch(pasted, context.validator);
      if (!read.ok) return { kind: "error", message: read.headline };
      const checked = checkSketch(read.sketch, context.validator);
      if (!checked.ok) {
        if ("refused" in checked) {
          return { kind: "refused", headline: checked.headline };
        }
        return {
          kind: "error",
          message:
            checked.issues[0]?.message ??
            "IGOR could not use this part description. Ask the AI to check the fields.",
        };
      }
      const card = mapSketchToCard({
        sketch: checked.sketch,
        draftedOn: dateStamp,
        takenIds: builtInIds,
      });
      return { kind: "ready", card, notes: checked.notes };
    } catch {
      return {
        kind: "error",
        message: "IGOR could not read that part description. Paste the AI's answer again.",
      };
    }
  }, [pasted, context.validator, dateStamp, builtInIds]);

  const handleSave = () => {
    if (evaluated.kind !== "ready") return;
    setSaveError(null);
    setSavedNotice(null);
    try {
      const res = saveOwnCard(evaluated.card, context.validator);
      if (res.ok) {
        notifyMyPartsChanged();
        setSavedNotice(`Saved ${evaluated.card.identity.name} to My parts.`);
        setPasted("");
        onSaved?.(evaluated.card, null);
        return;
      }
      // Storage unavailable / quota: keep for this page session only (Requirement 7.8).
      if (res.note.includes("gone when you close this page")) {
        setSaveError(res.note);
        setPasted("");
        onSaved?.(evaluated.card, res.note);
        return;
      }
      setSaveError(res.note);
    } catch {
      const fallback = "IGOR could not save this. It will be gone when you close this page.";
      setSaveError(fallback);
      onSaved?.(evaluated.card, fallback);
    }
  };

  return (
    <section
      className="space-y-3 rounded-xl border border-[#3a443f] bg-[#131816] p-4"
      aria-label="Add your own part"
      data-testid="add-part-flow"
    >
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-lg font-bold text-[#ebe7db]">Add your own part</h2>
        {onCancel !== undefined && (
          <button type="button" onClick={onCancel} className={btnQuiet}>
            Close
          </button>
        )}
      </div>

      <ol className="space-y-3">
        <li className="space-y-2">
          <p className="text-[15px] leading-snug text-[#ebe7db]">
            <span className="mr-2 font-bold text-[#f2b33d]">1</span>
            Copy the part prompt.
          </p>
          <button
            type="button"
            onClick={async () =>
              setCopyState((await copyText(promptText)) ? "copied" : "failed")
            }
            className={btnSecondary}
          >
            {copyState === "copied"
              ? "Copied the part prompt"
              : copyState === "failed"
                ? "Copy did not work. Try again"
                : "Copy the part prompt"}
          </button>
        </li>

        <li>
          <p className="text-[15px] leading-snug text-[#ebe7db]">
            <span className="mr-2 font-bold text-[#f2b33d]">2</span>
            In any AI chat, attach photos of the part (front, back, and the pin labels) and paste
            the prompt. Your photos stay in your AI chat and IGOR never sees them.
          </p>
        </li>

        <li className="space-y-2">
          <p className="text-[15px] leading-snug text-[#ebe7db]">
            <span className="mr-2 font-bold text-[#f2b33d]">3</span>
            Paste the AI&apos;s answer back here.
          </p>
          <label htmlFor="paste-part-sketch" className="sr-only">
            Paste the AI&apos;s part description
          </label>
          <textarea
            id="paste-part-sketch"
            value={pasted}
            onChange={(e) => {
              if (draftedOn === undefined) setDateStamp(todayIsoDate());
              setPasted(e.target.value);
              setSaveError(null);
              setSavedNotice(null);
            }}
            rows={5}
            spellCheck={false}
            placeholder="Paste the AI's answer here. IGOR finds the part description in it."
            className="w-full rounded-lg border border-[#2a3033] bg-[#0b0d0e] p-3 font-mono text-[13px] text-[#ebe7db] placeholder:font-sans placeholder:text-[#6f7872]"
          />
        </li>
      </ol>

      {evaluated.kind === "error" && (
        <div
          className="rounded-lg border-2 border-[#e5604d] bg-[#2a1714] p-3 text-[15px] leading-snug text-[#ffd9d2]"
          role="alert"
        >
          {evaluated.message}
        </div>
      )}

      {evaluated.kind === "refused" && (
        <div
          className="rounded-lg border-2 border-[#e5604d] bg-[#2a1714] p-3 text-[15px] leading-snug font-semibold text-[#ffd9d2]"
          role="alert"
          data-testid="sketch-refused"
        >
          {evaluated.headline}
        </div>
      )}

      {evaluated.kind === "ready" && (
        <div className="space-y-2.5" data-testid="sketch-preview">
          <PartBlock card={evaluated.card} />
          <p className="text-[15px] font-semibold text-[#f6d48a]">
            Check every label against your real part.
          </p>
          {evaluated.notes.map((n) => (
            <p key={n} className="text-[13px] leading-snug text-[#a9b1aa]">
              {n}
            </p>
          ))}
          <button type="button" onClick={handleSave} className={btnPrimary}>
            Save part
          </button>
        </div>
      )}

      {saveError !== null && (
        <p
          role="alert"
          className="rounded-lg border border-[#f2b33d] bg-[#221f14] p-3 text-[14px] leading-snug text-[#f6d48a]"
        >
          {saveError}
        </p>
      )}

      {savedNotice !== null && (
        <p
          role="status"
          className="rounded-lg border border-[#7fcf6a] bg-[#16221a] p-3 text-[14px] leading-snug text-[#c9e8bf]"
        >
          {savedNotice}
        </p>
      )}
    </section>
  );
}
