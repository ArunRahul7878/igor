"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { checkPlan } from "../../src/rules";
import { BLINK_BUTTON_GUIDE } from "../../src/render/fixtures/blink-button-guide";
import { buildReel } from "../../src/render/home-reel";
import { HomeReel } from "../../src/render/home-reel-view";
import type { IGORPlan } from "../../src/parts";
import { EXAMPLES } from "../check/examples";
import { context } from "../check/library";

const REPO_URL = "https://github.com/ArunRahul7878/igor";

const REEL_FRAME = { w: 400, h: 230 };
const guide = BLINK_BUTTON_GUIDE;
const profileEntry = context.library.boardProfiles.get(guide.plan.board);
const aiBlinkPlan = (EXAMPLES.find((e) => e.id === "blink-button")?.plan ?? null) as IGORPlan | null;
const reel =
  profileEntry === undefined
    ? null
    : buildReel(
        guide,
        profileEntry.board,
        { guide, profile: profileEntry.board, library: context.library, ruleGates: checkPlan(guide.plan, context).gates },
        aiBlinkPlan,
        REEL_FRAME.w / REEL_FRAME.h,
      );

/** The three ways in, one line each. Each ends on the workbench. */
const DOORS: { href: string; title: string; line: string; icon: ReactNode; primary?: boolean }[] = [
  { href: "/check", title: "Paste an AI plan", line: "Give your AI the IGOR prompt, paste its answer.", icon: <PasteIcon />, primary: true },
  { href: "/make", title: "Start from my parts", line: "Tap what you have. IGOR plans it.", icon: <PartsIcon /> },
  { href: "/bench/blink-button", title: "Try an example", line: "Wire an LED and a button on screen.", icon: <BenchIcon /> },
];

export default function HomeClient() {
  return (
    <main className="mx-auto flex w-full max-w-xl flex-1 flex-col gap-3 px-4 pt-3 pb-4 lg:max-w-6xl lg:px-8 lg:pt-8">
      <header className="flex items-baseline gap-2">
        <span className="text-2xl font-bold tracking-tight text-[#ebe7db]">IGOR</span>
        <span className="text-sm text-[#9ba39c]">for ESP32</span>
      </header>

      <div className="grid gap-3 lg:grid-cols-2 lg:items-center lg:gap-x-14 lg:gap-y-5">
      <h1 className="text-[21px] leading-[1.25] font-semibold tracking-tight text-[#ebe7db] lg:col-start-1 lg:row-start-1 lg:self-end lg:text-[2.6rem] lg:leading-[1.15]">
        AI wiring advice can damage your board.{" "}
        <span className="text-[#f2b33d]">IGOR checks it, fixes it, then lets you build it on screen before you touch a wire.</span>
      </h1>

      {reel !== null && profileEntry !== undefined && (
        <div className="lg:col-start-2 lg:row-span-3 lg:row-start-1">
        <HomeReel guide={guide} profile={profileEntry.board} library={context.library} reel={reel} frame={REEL_FRAME} dots={false} />
        </div>
      )}

      <nav aria-label="Ways in" className="grid gap-2 lg:col-start-1 lg:row-start-2">
        {DOORS.map((d) => (
          <Link
            key={d.href}
            href={d.href}
            className={`flex min-h-16 items-center gap-3 rounded-xl px-4 py-2 ${d.primary ? "bg-[#f2b33d] text-[#1a1405]" : "border border-[#3a443f] bg-[#1b211e] text-[#ebe7db]"}`}
          >
            <span className="shrink-0">{d.icon}</span>
            <span className="min-w-0">
              <span className="block text-[18px] leading-tight font-bold">{d.title}</span>
              <span className={`block text-[14px] leading-snug ${d.primary ? "text-[#3b3010]" : "text-[#a9b1aa]"}`}>{d.line}</span>
            </span>
          </Link>
        ))}
      </nav>

      <p className="flex flex-wrap items-center gap-x-5 text-[14px] text-[#9ba39c] lg:col-start-1 lg:row-start-3 lg:self-start">
        <Link href="/build/preview?demo=judge" className="min-h-9 py-1.5 underline underline-offset-4">Watch the 30-second demo</Link>
        <Link href="/connect" className="min-h-9 py-1.5 underline underline-offset-4">Connect a board</Link>
        <a href={REPO_URL} className="min-h-9 py-1.5 underline underline-offset-4">GitHub</a>
      </p>
      </div>
    </main>
  );
}

function PasteIcon() {
  return (
    <svg viewBox="0 0 40 40" className="h-9 w-9" aria-hidden>
      <rect x="8" y="7" width="24" height="29" rx="3" fill="none" stroke="currentColor" strokeWidth="2.2" />
      <rect x="14" y="4" width="12" height="6" rx="2" fill="none" stroke="currentColor" strokeWidth="2.2" />
      <path d="M13 18h14M13 23h14M13 28h9" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
    </svg>
  );
}

function PartsIcon() {
  return (
    <svg viewBox="0 0 40 40" className="h-9 w-9 text-[#f2b33d]" aria-hidden>
      <rect x="6" y="6" width="12" height="12" rx="2" fill="none" stroke="currentColor" strokeWidth="2.2" />
      <rect x="22" y="6" width="12" height="12" rx="2" fill="none" stroke="currentColor" strokeWidth="2.2" />
      <rect x="6" y="22" width="12" height="12" rx="2" fill="none" stroke="currentColor" strokeWidth="2.2" />
      <path d="M28 23v10M23 28h10" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" />
    </svg>
  );
}

function BenchIcon() {
  return (
    <svg viewBox="0 0 40 40" className="h-9 w-9 text-[#f2b33d]" aria-hidden>
      <rect x="4" y="9" width="32" height="22" rx="3" fill="none" stroke="currentColor" strokeWidth="2.2" />
      <path d="M10 16h4M18 16h4M26 16h4M10 24h4M18 24h4M26 24h4" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" />
    </svg>
  );
}
