"use client";
/**
 * AddPartFlow (spec own-parts, Requirements 1.2, 1.5, 6, 7, 14, and Amendment 2).
 * Shared flow used inline on /check (from PART_NEEDS_IDENTIFY) and standalone on /parts.
 * With aiEnabled=false (the default), renders no file upload, no <img>, and makes no network calls.
 * With aiEnabled=true, offers "Take or choose photos" (1 to 3 images, shrunk client-side)
 * and POSTs to /api/ai while keeping the copy-prompt flow below as fallback.
 */
import { useMemo, useRef, useState } from "react";
import type { AiImageInput } from "../../src/ai";
import { MAX_PROJECT_CHARS } from "../../src/connect/igor-prompt";
import type { IGORPartCard } from "../../src/parts";
import {
  buildPartPrompt,
  checkSketch,
  FC51_WORKED_EXAMPLE,
  mapSketchToCard,
  readPastedSketch,
  saveOwnCard,
} from "../../src/ownparts";
import type { UnknownEntryInput } from "../../src/ownparts";
import { baseContext, notifyMyPartsChanged, useLibraryContext } from "../check/library";
import { AiProgress } from "../check/ai-progress";
import type { AiProgressStage } from "../check/ai-progress";
import { AiRefusalBox } from "../check/ai-refusal";
import { PartBlock } from "./part-block";
import { MAX_PART_PHOTOS, shrinkPhotoFile } from "./shrink-image";

export interface AddPartFlowProps {
  /** Optional unknown part from a pasted plan (omitted on /parts). */
  unknown?: UnknownEntryInput;
  /** Optional ISO date string (YYYY-MM-DD) for deterministic tests. */
  draftedOn?: string;
  /** Enables the hosted AI photo path (read on the server from AI_ENABLED). */
  aiEnabled?: boolean;
  /** Optional override for client photo shrinking in tests. */
  shrinkPhoto?: (file: File) => Promise<AiImageInput>;
  /** Called after saving (storageNote is non-null when falling back to session-only). */
  onSaved?: (card: IGORPartCard, storageNote: string | null) => void;
  /** Optional cancel handler when rendered inline on /check. */
  onCancel?: () => void;
  /**
   * Shows a small "Try the example" link that fills the paste box with the FC-51 IR obstacle
   * sensor sketch from the part prompt. On /parts only: inline on /check the box is for the
   * person's own unknown part.
   */
  showExample?: boolean;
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

function initialNoteFromUnknown(unknown?: UnknownEntryInput): string {
  if (unknown === undefined) return "";
  const pieces: string[] = [unknown.description];
  if (unknown.markings !== undefined && unknown.markings.length > 0) {
    pieces.push(`Markings: ${unknown.markings.join(", ")}`);
  }
  if (unknown.pins !== undefined && unknown.pins.length > 0) {
    pieces.push(`Pins: ${unknown.pins.join(", ")}`);
  }
  return pieces.join(". ").slice(0, MAX_PROJECT_CHARS);
}

function partAiFallbackSentence(reason: unknown): string {
  if (reason === "timeout") {
    return "The AI took too long this time. Try again, or copy the part prompt for your own AI.";
  }
  if (reason === "limit") {
    return "IGOR's AI has reached its limit for now, so copy the part prompt for your own AI below.";
  }
  if (reason === "off") {
    return "IGOR's AI is turned off right now, so copy the part prompt for your own AI below.";
  }
  if (reason === "bad_input") {
    return "IGOR could not send those photos, so choose 1 to 3 smaller photos or copy the part prompt below.";
  }
  return "IGOR's AI is busy right now, so copy the part prompt for your own AI below.";
}

type EvaluatedSketch =
  | { kind: "empty" }
  | { kind: "error"; message: string }
  | { kind: "refused"; headline: string }
  | { kind: "ready"; card: IGORPartCard; notes: string[] };

export function AddPartFlow({
  unknown,
  draftedOn,
  aiEnabled = false,
  shrinkPhoto = shrinkPhotoFile,
  onSaved,
  onCancel,
  showExample = false,
}: AddPartFlowProps) {
  const context = useLibraryContext();
  const [pasted, setPasted] = useState("");
  const [copyState, setCopyState] = useState<"idle" | "copied" | "failed">("idle");
  const [saveError, setSaveError] = useState<string | null>(null);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);
  const [dateStamp, setDateStamp] = useState<string>(draftedOn ?? "2026-11-30");

  // Ephemeral state for hosted AI photo reading (used only when aiEnabled is true).
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [selectedFiles, setSelectedFiles] = useState<File[]>([]);
  const [photoNote, setPhotoNote] = useState<string>(() => initialNoteFromUnknown(unknown));
  const [photoStage, setPhotoStage] = useState<AiProgressStage | null>(null);
  const [photoStartedAt, setPhotoStartedAt] = useState<number>(0);
  const [photoError, setPhotoError] = useState<string | null>(null);
  const [aiDecline, setAiDecline] = useState<string | null>(null);
  const photoReading = photoStage !== null;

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

  const clearSelectedPhotos = () => {
    setSelectedFiles([]);
    if (fileInputRef.current !== null) {
      fileInputRef.current.value = "";
    }
  };

  const handlePhotoChange = (files: FileList | null) => {
    setPhotoError(null);
    setAiDecline(null);
    if (files === null || files.length === 0) {
      setSelectedFiles([]);
      return;
    }
    const list = Array.from(files);
    if (list.length > MAX_PART_PHOTOS) {
      clearSelectedPhotos();
      setPhotoError(`Choose at most ${MAX_PART_PHOTOS} photos at a time.`);
      return;
    }
    setSelectedFiles(list);
  };

  const handleReadPhotos = async () => {
    if (selectedFiles.length === 0) {
      setPhotoError(`Choose 1 to ${MAX_PART_PHOTOS} photos first.`);
      return;
    }
    setPhotoError(null);
    setAiDecline(null);
    setSaveError(null);
    setSavedNotice(null);
    setPhotoStartedAt(Date.now());
    setPhotoStage("asking");

    const filesToSend = selectedFiles.slice(0, MAX_PART_PHOTOS);
    // Drop references to the chosen files right away; photos are never stored.
    clearSelectedPhotos();

    try {
      const images: AiImageInput[] = [];
      for (const file of filesToSend) {
        images.push(await shrinkPhoto(file));
      }
      const res = await fetch("/api/ai", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          job: "part",
          images,
          note: photoNote.slice(0, MAX_PROJECT_CHARS),
        }),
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
        setPhotoStage("checking");
        await new Promise((r) => setTimeout(r, 0));
        if (draftedOn === undefined) setDateStamp(todayIsoDate());
        setPasted(answer);
        const read = readPastedSketch(answer, context.validator);
        if (!read.ok && answer.trim() !== "" && !answer.trim().startsWith("{")) {
          setAiDecline(answer.trim());
        }
        return;
      }
      const reason =
        data !== null && typeof data === "object" ? (data as { reason?: unknown }).reason : undefined;
      setPhotoError(partAiFallbackSentence(reason));
    } catch {
      setPhotoError(partAiFallbackSentence("busy"));
    } finally {
      setPhotoStage(null);
    }
  };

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
        setAiDecline(null);
        onSaved?.(evaluated.card, null);
        return;
      }
      // Storage unavailable / quota: keep for this page session only (Requirement 7.8).
      if (res.note.includes("gone when you close this page")) {
        setSaveError(res.note);
        setPasted("");
        setAiDecline(null);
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

      {aiEnabled && (
        <div
          className="space-y-2.5 rounded-lg border border-[#3a443f] bg-[#181e1c] p-3"
          data-testid="ai-photo-section"
        >
          <p className="text-[15px] leading-snug font-semibold text-[#ebe7db]">
            Read a part from photos (1 to 3 images: front, back, pin labels)
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <label
              htmlFor="part-photos-input"
              className="flex min-h-11 cursor-pointer items-center justify-center rounded-lg border-2 border-[#f2b33d] px-4 text-[15px] font-bold text-[#f2b33d] hover:bg-[#2b2412]"
            >
              Take or choose photos
            </label>
            <input
              ref={fileInputRef}
              id="part-photos-input"
              type="file"
              accept="image/*"
              multiple
              disabled={photoReading}
              onChange={(e) => handlePhotoChange(e.target.files)}
              className="sr-only"
            />
            {selectedFiles.length > 0 && (
              <>
                <span className="text-sm text-[#c9c5b9]" data-testid="photo-count">
                  {selectedFiles.length === 1
                    ? "1 photo chosen"
                    : `${selectedFiles.length} photos chosen`}
                </span>
                <button
                  type="button"
                  disabled={photoReading}
                  onClick={clearSelectedPhotos}
                  className={btnQuiet}
                >
                  Clear
                </button>
              </>
            )}
          </div>
          <div>
            <label htmlFor="part-photo-note" className="block text-[13px] text-[#a9b1aa]">
              Optional note (for example markings or supply voltage)
            </label>
            <input
              id="part-photo-note"
              type="text"
              value={photoNote}
              maxLength={MAX_PROJECT_CHARS}
              disabled={photoReading}
              onChange={(e) => setPhotoNote(e.target.value.slice(0, MAX_PROJECT_CHARS))}
              placeholder="Front and back of the sensor"
              className="mt-1 w-full rounded-lg border border-[#2a3033] bg-[#0b0d0e] px-3 py-2 text-[14px] text-[#ebe7db] placeholder:text-[#6f7872]"
            />
          </div>
          <button
            type="button"
            disabled={photoReading}
            onClick={handleReadPhotos}
            className={`${btnPrimary} disabled:cursor-wait disabled:opacity-75`}
          >
            Read my photos
          </button>
          {photoStage !== null && (
            <AiProgress
              job="part"
              stage={photoStage}
              startedAt={photoStartedAt}
              testId="ai-part-waiting"
            />
          )}
          {photoError !== null && (
            <p
              role="alert"
              data-testid="ai-part-fallback"
              className="rounded-lg border-2 border-[#e5604d] bg-[#2a1714] p-3 text-[14px] leading-snug text-[#ffd9d2]"
            >
              {photoError}
            </p>
          )}
          {aiDecline !== null && (
            <AiRefusalBox kind="part" text={aiDecline} testId="ai-part-decline" />
          )}
          <p className="text-[13px] text-[#9ba39c]" data-testid="ai-part-privacy">
            Read my photos sends your photos to IGOR&apos;s server and an AI service. Nothing is stored.
          </p>
        </div>
      )}

      {aiEnabled && (
        <p className="text-[14px] font-semibold text-[#a9b1aa]">
          Or use your own AI chat:
        </p>
      )}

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
            {showExample && (
              <>
                {" "}
                <button
                  type="button"
                  data-testid="try-part-example"
                  onClick={() => {
                    if (draftedOn === undefined) setDateStamp(todayIsoDate());
                    setPasted(FC51_WORKED_EXAMPLE);
                    setAiDecline(null);
                    setSaveError(null);
                    setSavedNotice(null);
                  }}
                  className="cursor-pointer text-[14px] text-[#9ba39c] underline underline-offset-4 hover:text-[#f2b33d]"
                >
                  Try the example
                </button>
              </>
            )}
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
              setAiDecline(null);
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

      {aiDecline === null && evaluated.kind === "error" && (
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
