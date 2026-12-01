"use client";
/**
 * /make: the door for "I have these parts". One screen: tap the parts you have, say what they
 * should do (with hosted AI when enabled, or the rule sentences by hand), read what IGOR adds,
 * and open the wiring sheets.
 * Every offer comes from the cards, the rules and the planner (`verdict.ts`); nothing here names a part.
 */
import Link from "next/link";
import { useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { MAX_AI_OWN_PARTS, MAX_AI_PICKED_PARTS } from "../../src/ai/env";
import { behaviourOptions } from "../../src/compose";
import type { Choices } from "../../src/compose";
import { MAX_PROJECT_CHARS, sanitizeProjectText } from "../../src/connect/igor-prompt";
import { loadMyParts } from "../../src/ownparts";
import { GUIDE_PLAN_KEY } from "../../src/render/build-link";
import { readPastedPlan } from "../../src/render/plan-verdict";
import { AiProgress } from "../check/ai-progress";
import type { AiProgressStage } from "../check/ai-progress";
import { AiRefusalBox } from "../check/ai-refusal";
import { baseContext, useLibraryContext } from "../check/library";
import { tryOpenSheetsForPlan } from "../check/sheet-handoff";
import { Adds, BuildBar } from "./result";
import { Sentences } from "./sentences";
import { Shelf, Spares, YourParts } from "./shelf";
import { planJson } from "./plan-view";
import { EMPTY, removePart, setVariant } from "./state";
import { useOffers } from "./use-offers";
import { addBest, culpritOf, staticOffer, versionOffers, viewFor } from "./verdict";

/** The one board IGOR knows. */
const BOARD_ID = "esp32-devkit-v1-30pin";

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

function makeAiFallbackSentence(reason: unknown): string {
  if (reason === "timeout") {
    return "The AI took too long this time. Try again, or set the rules by hand below.";
  }
  if (reason === "limit") {
    return "IGOR's AI has reached its limit for now. You can set the rules by hand below.";
  }
  if (reason === "off") {
    return "IGOR's AI is turned off right now. You can set the rules by hand below.";
  }
  if (reason === "bad_input") {
    return "IGOR could not send that sentence. Shorten it or set the rules by hand below.";
  }
  return "IGOR's AI is busy right now. You can set the rules by hand below.";
}

export default function MakeClient({
  aiEnabled = false,
  onNavigateToSheets,
}: {
  aiEnabled?: boolean;
  onNavigateToSheets?: () => void;
}) {
  const context = useLibraryContext();
  const [choices, setChoices] = useState<Choices>(EMPTY);
  const [openRef, setOpenRef] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ name: string; why: string; tone?: "error" | "neutral"; linkToCheck?: boolean } | null>(null);
  const [copied, setCopied] = useState(false);
  const [showSpares, setShowSpares] = useState(false);

  // Hosted AI sentence box state (used only when aiEnabled is true).
  const [aiIdea, setAiIdea] = useState("");
  const [aiIdeaError, setAiIdeaError] = useState<string | null>(null);
  const aiIdeaRef = useRef<HTMLTextAreaElement | null>(null);
  const [aiStage, setAiStage] = useState<AiProgressStage | null>(null);
  const [aiStartedAt, setAiStartedAt] = useState<number>(0);
  const [aiFallback, setAiFallback] = useState<string | null>(null);
  const [aiRefusal, setAiRefusal] = useState<string | null>(null);

  const library = context.library;

  const settled = useDeferredValue(choices);
  const opts = useMemo(() => behaviourOptions(choices.parts, library), [choices.parts, library]);
  const view = useMemo(() => (settled.parts.length === 0 ? ({ kind: "empty" } as const) : viewFor(settled, context, BOARD_ID)), [settled, context]);
  const offers = useOffers(choices, context, BOARD_ID);
  const versions = useMemo(() => (openRef === null ? new Map() : versionOffers(choices, openRef, context, BOARD_ID)), [choices, openRef, context]);
  const culprit = culpritOf(view, settled);

  // The plan the build pages read.
  useEffect(() => {
    if (view.kind !== "ready") return;
    try {
      sessionStorage.setItem(GUIDE_PLAN_KEY, planJson(view.made.plan));
    } catch {
      // Private mode: the Copy button still works.
    }
  }, [view]);

  const change = (c: Choices) => {
    setChoices(c);
    setCopied(false);
    setNotice(null);
  };

  const add = (cardId: string) => {
    const card = library.partCards.get(cardId)?.card;
    if (card === undefined) return;
    const name = card.identity.short_name ?? card.identity.name;
    const fixed = staticOffer(card, library);
    if (fixed !== null) {
      if (fixed.status === "needs-ai") {
        setNotice({ name, why: fixed.why, tone: "neutral", linkToCheck: true });
      } else {
        setNotice({ name, why: fixed.status === "ok" ? "" : fixed.why, tone: "error" });
      }
      return;
    }
    const r = addBest(choices, card, context, BOARD_ID);
    if (!r.ok) {
      setNotice({ name, why: r.why });
      return;
    }
    change(r.next);
    // When the usual version was refused, say so and ask which one they have.
    const added = r.next.parts[r.next.parts.length - 1];
    if (!r.usedDefault && added !== undefined) setOpenRef(added.ref);
  };

  const askAiForMakePlan = async () => {
    if (sanitizeProjectText(aiIdea) === "") {
      setAiIdeaError("Say what it should do first.");
      aiIdeaRef.current?.focus();
      return;
    }
    setAiIdeaError(null);
    setAiFallback(null);
    setAiRefusal(null);
    setAiStartedAt(Date.now());
    setAiStage("asking");

    try {
      const ownParts = loadMyParts(baseContext.validator).cards.slice(0, MAX_AI_OWN_PARTS);
      const pickedIds = [...new Set(choices.parts.map((p) => p.part))].slice(0, MAX_AI_PICKED_PARTS);
      const res = await fetch("/api/ai", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          job: "plan",
          project: aiIdea,
          ownParts,
          parts: pickedIds,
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
        setAiStage("checking");
        await new Promise((r) => setTimeout(r, 0));
        const read = readPastedPlan(answer, context.validator);
        if (!read.ok) {
          setAiStage(null);
          if (read.headline.startsWith("IGOR could not find a plan") && answer.trim() !== "") {
            setAiRefusal(answer);
          } else {
            setAiFallback(
              "IGOR could not read a valid plan from that answer. Try again or set the rules by hand below.",
            );
          }
          return;
        }
        const outcome = tryOpenSheetsForPlan(read.plan, context, [], onNavigateToSheets);
        if (outcome.navigated) {
          setAiStage("drawing");
          return;
        }
        setAiStage(null);
        setAiFallback(
          "That plan still had an issue IGOR could not fix on its own. Try again or set the rules by hand below.",
        );
        return;
      }
      const reason =
        data !== null && typeof data === "object" ? (data as { reason?: unknown }).reason : undefined;
      setAiStage(null);
      setAiFallback(makeAiFallbackSentence(reason));
    } catch {
      setAiStage(null);
      setAiFallback(makeAiFallbackSentence("busy"));
    }
  };

  const hint = culprit !== null ? "Fix the part marked red first." : view.kind === "stuck" ? view.why : "";

  return (
    <main className="mx-auto w-full max-w-3xl px-4 pt-4 pb-40 sm:px-6 sm:pb-12">
      <header className="flex items-baseline justify-between gap-3">
        <div className="flex items-baseline gap-3">
          <Link href="/" className="text-2xl font-bold tracking-tight text-[#ebe7db]">IGOR</Link>
          <span className="text-sm text-[#9ba39c]">start from the parts you have</span>
        </div>
        <Link href="/parts" className="min-h-10 py-2 text-[15px] text-[#9ba39c] underline underline-offset-4 hover:text-[#ebe7db]">
          My parts
        </Link>
      </header>
      <h1 className="mt-3 text-[22px] leading-[1.25] font-semibold tracking-tight text-[#ebe7db] sm:text-3xl">
        Tap the parts you have. <span className="text-[#f2b33d]">IGOR plans the wiring.</span>
      </h1>

      <section className="mt-4" aria-label="Parts">
        <Shelf library={library} board={BOARD_ID} choices={choices} offers={offers} onAdd={add} onRemoveOne={(ref) => change(removePart(choices, ref))} />
        {notice !== null && (
          <p
            role="status"
            className={`mt-2 rounded-lg border-2 p-2.5 text-[15px] leading-snug ${
              notice.tone === "neutral"
                ? "border-[#3a443f] bg-[#1b211e] text-[#ebe7db]"
                : "border-[#e5604d] bg-[#2a1714] text-[#ffd9d2]"
            }`}
            data-testid="notice"
            data-tone={notice.tone ?? "error"}
          >
            {notice.tone === "neutral" ? (
              <>
                {notice.why}{" "}
                {notice.linkToCheck && (
                  <Link href="/check" className="font-semibold text-[#f2b33d] underline underline-offset-4">
                    Go to Check a plan
                  </Link>
                )}
              </>
            ) : (
              <>
                <span className="font-bold">{notice.name}: </span>
                {notice.why}
              </>
            )}
          </p>
        )}
        <div className="mt-3">
          <YourParts
            library={library}
            choices={choices}
            openRef={openRef}
            versions={versions}
            culprit={culprit}
            why={view.kind === "stuck" ? view.why : null}
            onOpen={setOpenRef}
            onPick={(ref, v) => {
              change(setVariant(choices, ref, v));
              setOpenRef(null);
            }}
            onRemove={(ref) => change(removePart(choices, ref))}
          />
        </div>
        <div className="mt-2">
          <button type="button" aria-expanded={showSpares} onClick={() => setShowSpares((v) => !v)} className="min-h-11 text-[15px] font-semibold text-[#c9c5b9] underline underline-offset-4">
            {showSpares ? "Hide spare parts" : "I have spare resistors or capacitors"}
          </button>
          {showSpares && (
            <div className="mt-2 rounded-lg border border-[#2a322e] bg-[#1b211e] p-3">
              <Spares library={library} choices={choices} onChange={change} />
            </div>
          )}
        </div>
      </section>

      {choices.parts.length > 0 && (
        <section className="mt-4" aria-labelledby="when-h">
          <h2 id="when-h" className="text-xl font-bold tracking-tight text-[#ebe7db]">What should it do?</h2>
          {aiEnabled ? (
            <div className="mt-2 space-y-3">
              <div className="space-y-2 rounded-xl border border-[#3a443f] bg-[#151a18] p-3">
                <label htmlFor="make-behavior-idea" className="block text-[15px] font-semibold text-[#ebe7db]">
                  Say what it should do
                </label>
                <textarea
                  ref={aiIdeaRef}
                  id="make-behavior-idea"
                  value={aiIdea}
                  maxLength={MAX_PROJECT_CHARS}
                  onChange={(e) => {
                    setAiIdea(e.target.value.slice(0, MAX_PROJECT_CHARS));
                    if (aiIdeaError !== null) setAiIdeaError(null);
                    if (aiFallback !== null) setAiFallback(null);
                    if (aiRefusal !== null) setAiRefusal(null);
                  }}
                  rows={2}
                  placeholder="buzz when there is no water, light the LED when there is"
                  className="w-full rounded-lg border border-[#2a3033] bg-[#0b0d0e] p-3 text-[15px] text-[#ebe7db] placeholder:text-[#6f7872]"
                />
                {aiIdeaError !== null && (
                  <p role="alert" data-testid="make-ai-error" className="text-[14px] font-semibold text-[#ffd9d2]">
                    {aiIdeaError}
                  </p>
                )}
                <button
                  type="button"
                  disabled={aiStage !== null}
                  onClick={askAiForMakePlan}
                  className="flex min-h-12 w-full items-center justify-center rounded-lg bg-[#f2b33d] px-5 text-base font-bold text-[#1a1405] disabled:cursor-wait disabled:opacity-75"
                >
                  Make my plan
                </button>
                {aiStage !== null && (
                  <AiProgress
                    job="plan"
                    stage={aiStage}
                    startedAt={aiStartedAt}
                    testId="make-ai-waiting"
                  />
                )}
                {aiRefusal !== null && (
                  <AiRefusalBox kind="plan" text={aiRefusal} testId="ai-plan-refusal" />
                )}
                {aiFallback !== null && (
                  <p
                    role="alert"
                    data-testid="make-ai-fallback"
                    className="rounded-lg border-2 border-[#e5604d] bg-[#2a1714] p-3 text-[14px] leading-snug text-[#ffd9d2]"
                  >
                    {aiFallback}
                  </p>
                )}
                <p className="text-[13px] text-[#9ba39c]">
                  Make my plan sends your sentence and picked parts to IGOR&apos;s server and an AI service. Nothing is stored.
                </p>
              </div>
              <details
                data-testid="make-rules-by-hand"
                className="rounded-lg border border-[#2a322e] bg-[#151a18] p-3"
              >
                <summary className="cursor-pointer text-[15px] font-semibold text-[#c9c5b9]">
                  Set the rules by hand
                </summary>
                <div className="mt-3">
                  <Sentences choices={choices} opts={opts} onChange={change} />
                </div>
              </details>
            </div>
          ) : (
            <div className="mt-2">
              <Sentences choices={choices} opts={opts} onChange={change} />
            </div>
          )}
        </section>
      )}

      {view.kind === "ready" && (
        <div className="mt-4">
          <Adds view={view} />
        </div>
      )}

      <BuildBar
        view={view}
        empty={choices.parts.length === 0}
        hint={hint}
        copied={copied}
        onCopy={async () => {
          if (view.kind === "ready") setCopied(await copyText(JSON.stringify(view.made.plan, null, 2)));
        }}
      />
    </main>
  );
}
