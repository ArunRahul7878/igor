"use client";

import Link from "next/link";
import { useState } from "react";
import { checkPlan } from "../../src/rules";
import { BLINK_BUTTON_GUIDE } from "../../src/render/fixtures/blink-button-guide";
import { buildReel } from "../../src/render/home-reel";
import { HomeReel } from "../../src/render/home-reel-view";
import { readPastedPlan } from "../../src/render/plan-verdict";
import type { IGORPlan } from "../../src/parts";
import { AiProgress } from "../check/ai-progress";
import { AiRefusalBox } from "../check/ai-refusal";
import { EXAMPLES } from "../check/examples";
import { baseContext, useLibraryContext } from "../check/library";
import { BlockerResult } from "../check/paste-flow";
import { ProjectBox, btnPrimary } from "../check/project-box";
import { tryOpenSheetsForPlan } from "../check/sheet-handoff";
import { DEMO_SHEETS_HREF } from "./demo-example";

const REPO_URL = "https://github.com/ArunRahul7878/igor";

const REEL_FRAME = { w: 400, h: 230 };
const guide = BLINK_BUTTON_GUIDE;
const profileEntry = baseContext.library.boardProfiles.get(guide.plan.board);
const aiBlinkPlan = (EXAMPLES.find((e) => e.id === "blink-button")?.plan ?? null) as IGORPlan | null;
const reel =
  profileEntry === undefined
    ? null
    : buildReel(
        guide,
        profileEntry.board,
        { guide, profile: profileEntry.board, library: baseContext.library, ruleGates: checkPlan(guide.plan, baseContext).gates },
        aiBlinkPlan,
        REEL_FRAME.w / REEL_FRAME.h,
      );

const QUIET_LINKS: readonly { href: string; label: string }[] = [
  { href: "/check#paste-plan", label: "I already have an AI's answer" },
  { href: "/make", label: "Pick from parts" },
  { href: "/check#ex", label: "See an example" },
];

export default function HomeClient({
  prompt = null,
  aiEnabled = false,
  onNavigateToSheets,
}: {
  prompt?: string | null;
  aiEnabled?: boolean;
  onNavigateToSheets?: () => void;
}) {
  const context = useLibraryContext();
  const [blockedText, setBlockedText] = useState<string | null>(null);
  const [answerError, setAnswerError] = useState<
    { kind: "error"; message: string } | { kind: "refusal"; text: string } | null
  >(null);
  const [openingSheets, setOpeningSheets] = useState(false);
  const [startedAt, setStartedAt] = useState(0);

  const handleAiAnswer = (answer: string, started: number): boolean => {
    setAnswerError(null);
    const read = readPastedPlan(answer, context.validator);
    if (!read.ok) {
      setBlockedText(null);
      if (read.headline.startsWith("IGOR could not find a plan") && answer.trim() !== "") {
        setAnswerError({ kind: "refusal", text: answer });
      } else {
        setAnswerError({ kind: "error", message: read.headline });
      }
      return false;
    }
    const outcome = tryOpenSheetsForPlan(read.plan, context, [], onNavigateToSheets);
    if (outcome.navigated) {
      setBlockedText(null);
      setStartedAt(started);
      setOpeningSheets(true);
      return true;
    }
    setOpeningSheets(false);
    setBlockedText(answer);
    return false;
  };

  if (openingSheets) {
    return (
      <main className="mx-auto flex w-full max-w-xl flex-1 flex-col gap-4 px-4 pt-3 pb-8 lg:max-w-3xl lg:px-8 lg:pt-8">
        <header className="flex items-baseline justify-between gap-2">
          <span className="text-2xl font-bold tracking-tight text-[#ebe7db]">IGOR</span>
          <button
            type="button"
            onClick={() => setOpeningSheets(false)}
            className="min-h-10 text-[15px] text-[#9ba39c] underline underline-offset-4"
          >
            Start again
          </button>
        </header>
        <div
          data-testid="opening-sheets"
          className="space-y-3 rounded-xl border border-[#3a443f] bg-[#151a18] p-5"
        >
          <AiProgress job="plan" stage="drawing" startedAt={startedAt} testId="ai-drawing" />
          <Link href="/sheets/plan" className={btnPrimary}>
            Get the wiring sheets
          </Link>
        </div>
      </main>
    );
  }

  if (blockedText !== null) {
    return (
      <main className="mx-auto flex w-full max-w-xl flex-1 flex-col gap-4 px-4 pt-3 pb-8 lg:max-w-3xl lg:px-8 lg:pt-8">
        <header className="flex items-baseline justify-between gap-2">
          <span className="text-2xl font-bold tracking-tight text-[#ebe7db]">IGOR</span>
          <button
            type="button"
            onClick={() => setBlockedText(null)}
            className="min-h-10 text-[15px] text-[#9ba39c] underline underline-offset-4"
          >
            Start again
          </button>
        </header>
        <BlockerResult
          key={blockedText}
          text={blockedText}
          aiEnabled={aiEnabled}
          onNavigateToSheets={onNavigateToSheets}
          onHandedOff={() => {
            setBlockedText(null);
            setStartedAt(Date.now());
            setOpeningSheets(true);
          }}
        />
      </main>
    );
  }

  return (
    <main className="mx-auto flex w-full max-w-xl flex-1 flex-col gap-4 px-4 pt-3 pb-6 lg:max-w-6xl lg:px-8 lg:pt-8">
      <header className="flex items-baseline justify-between gap-2">
        <div className="flex items-baseline gap-2">
          <span className="text-2xl font-bold tracking-tight text-[#ebe7db]">IGOR</span>
          <span className="text-sm text-[#9ba39c]">for ESP32</span>
        </div>
        <Link href="/parts" className="min-h-9 py-1.5 text-[14px] text-[#9ba39c] underline underline-offset-4 hover:text-[#ebe7db]">
          My parts
        </Link>
      </header>

      <div className="grid gap-4 lg:grid-cols-2 lg:items-center lg:gap-x-14 lg:gap-y-5">
        <h1 className="text-[22px] leading-[1.2] font-semibold tracking-tight text-[#ebe7db] lg:col-start-1 lg:row-start-1 lg:self-end lg:text-[2.5rem] lg:leading-[1.15]">
          AI wiring advice can damage your board.{" "}
          <span className="text-[#f2b33d]">IGOR checks it, fixes it, and draws your wiring sheets.</span>
        </h1>

        {reel !== null && profileEntry !== undefined && (
          <div className="lg:col-start-2 lg:row-span-3 lg:row-start-1">
            <HomeReel guide={guide} profile={profileEntry.board} library={baseContext.library} reel={reel} frame={REEL_FRAME} dots={false} />
          </div>
        )}

        <div className="space-y-3 lg:col-start-1 lg:row-start-2">
          <ProjectBox
            prompt={prompt}
            aiEnabled={aiEnabled}
            emphasizeCopyWhenOff={true}
            fallbackToLibrary={true}
            showPrivacyLine={true}
            secondaryAction={
              <Link
                href={DEMO_SHEETS_HREF}
                data-testid="demo-proof"
                className="flex min-h-12 w-full items-center justify-center rounded-lg border-2 border-[#f2b33d] px-4 text-center text-[15px] leading-tight font-bold text-[#f2b33d] hover:bg-[#2b2412] sm:min-h-14 sm:w-auto sm:shrink-0 sm:whitespace-nowrap"
              >
                See IGOR catch a 5 V mistake
              </Link>
            }
            onBeforeAiRequest={() => setAnswerError(null)}
            onAiAnswer={handleAiAnswer}
          />
          {answerError !== null && answerError.kind === "refusal" && (
            <AiRefusalBox kind="plan" text={answerError.text} testId="ai-plan-refusal" />
          )}
          {answerError !== null && answerError.kind === "error" && (
            <p
              role="alert"
              className="rounded-lg border-2 border-[#e5604d] bg-[#2a1714] p-3 text-[14px] leading-snug text-[#ffd9d2]"
            >
              {answerError.message}
            </p>
          )}
          <nav aria-label="Ways in" className="flex flex-wrap items-center gap-x-5 gap-y-1 text-[15px] text-[#d6d2c4]">
            {QUIET_LINKS.map((item) => (
              <Link
                key={item.href}
                href={item.href}
                className="min-h-10 py-2 underline underline-offset-4 hover:text-[#f2b33d]"
              >
                {item.label}
              </Link>
            ))}
          </nav>
        </div>

        <p className="flex flex-wrap items-center gap-x-5 text-[14px] text-[#9ba39c] lg:col-start-1 lg:row-start-3 lg:self-start">
          <Link href="/build/preview?demo=judge" className="min-h-9 py-1.5 underline underline-offset-4">Watch the 30-second demo</Link>
          <Link href="/connect" className="min-h-9 py-1.5 underline underline-offset-4">Connect a board</Link>
          <a href={REPO_URL} className="min-h-9 py-1.5 underline underline-offset-4">GitHub</a>
        </p>
      </div>
    </main>
  );
}
