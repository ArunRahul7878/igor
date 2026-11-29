"use client";

import Link from "next/link";
import { useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import { checkPlan } from "../../src/rules";
import { buildCheckView, buildRevisionView } from "../../src/render";
import { BLINK_BUTTON_GUIDE } from "../../src/render/fixtures/blink-button-guide";
import { buildReel } from "../../src/render/home-reel";
import { HomeReel } from "../../src/render/home-reel-view";
import { readPastedPlan, planVerdict } from "../../src/render/plan-verdict";
import type { PlanVerdict } from "../../src/render/plan-verdict";
import { buildLink, GUIDE_PLAN_KEY, plannerGuideFor } from "../../src/render/build-link";
import { starterCards } from "../../src/render/starter-cards";
import type { PartGlyph, StarterCard } from "../../src/render/starter-cards";
import { fillPromptUrl } from "../../src/render/igor-prompt";
import type { IGORPlan } from "../../src/parts";
import { Report, VariantChooser } from "../check/check-client";
import { variantQuestions, withVariant } from "../../src/render/variant-choice";
import { EXAMPLES } from "../check/examples";
import { context } from "../check/library";

const REPO_URL = "https://github.com/ArunRahul7878/igor";

const REEL_FRAME = { w: 400, h: 260 };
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
const GUIDE_FOR = plannerGuideFor(context, EXAMPLES);
const STARTERS = starterCards(EXAMPLES, context, GUIDE_FOR);

const btnPrimary =
  "flex min-h-14 w-full items-center justify-center rounded-lg bg-[#f2b33d] px-5 text-lg font-bold text-[#1a1405]";
const btnSecondary =
  "flex min-h-12 w-full items-center justify-center rounded-lg border border-[#3a443f] px-5 text-base font-semibold text-[#ebe7db]";

async function copyText(text: string): Promise<boolean> {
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

export default function HomeClient({ prompt }: { prompt: string | null }) {
  const [text, setText] = useState("");
  const [submitted, setSubmitted] = useState<string | null>(null);
  const resultRef = useRef<HTMLDivElement>(null);

  const check = (t: string) => {
    setSubmitted(t);
    requestAnimationFrame(() => resultRef.current?.scrollIntoView?.({ behavior: "smooth", block: "nearest" }));
  };

  return (
    <main className="mx-auto w-full max-w-6xl px-4 pt-4 pb-10 sm:px-6">
      <header className="flex items-baseline gap-3">
        <span className="text-2xl font-bold tracking-tight text-[#ebe7db]">IGOR</span>
        <span className="text-sm text-[#9ba39c]">wiring checker and build guide for ESP32</span>
      </header>

      <section className="mt-3 grid gap-x-10 gap-y-4 lg:mt-10 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)] lg:items-center" aria-label="What IGOR does">
        <div className="lg:order-1">
          <h1 className="text-[22px] leading-[1.28] font-semibold tracking-tight text-[#ebe7db] sm:text-3xl lg:text-[2.3rem] lg:leading-[1.18]">
            AI chatbots write wiring instructions that can damage your board, and a beginner cannot tell.{" "}
            <span className="text-[#f2b33d]">
              IGOR checks them, then walks you through the build one wire at a time, testing with a meter before power.
            </span>
          </h1>
          <div className="mt-6 hidden gap-3 lg:grid lg:max-w-md">
            <HeroButtons />
          </div>
        </div>
        <div className="lg:order-2">
          {reel !== null && profileEntry !== undefined && (
            <HomeReel guide={guide} profile={profileEntry.board} library={context.library} reel={reel} frame={REEL_FRAME} />
          )}
        </div>
        <div className="grid gap-2.5 lg:hidden">
          <HeroButtons />
        </div>
      </section>

      <section className="mt-14 lg:mt-20" aria-labelledby="byo">
        <h2 id="byo" className="text-2xl font-bold tracking-tight text-[#ebe7db]">Bring your own plan</h2>
        <p className="mt-1 text-base text-[#9ba39c]">Any AI chat works, free plans included. Nothing leaves your browser.</p>
        <ol className="mt-5 grid gap-4 lg:grid-cols-3">
          <StepCard n={1} icon={<ChatIcon />} title="Ask any AI for your project using the IGOR prompt">
            <p className="text-[15px] leading-snug text-[#a9b1aa]">
              Copy it, paste it into the chat, and write your idea on its first line.
            </p>
            <CopyPromptButton prompt={prompt} />
          </StepCard>
          <StepCard n={2} icon={<PasteIcon />} title="Paste what the AI gave you">
            <label htmlFor="paste-plan" className="sr-only">
              The AI&apos;s answer
            </label>
            <textarea
              id="paste-plan"
              value={text}
              onChange={(e) => setText(e.target.value)}
              rows={4}
              spellCheck={false}
              placeholder="Paste the whole answer here. IGOR finds the plan in it."
              className="w-full rounded-md border border-[#2a3033] bg-[#0b0d0e] p-3 font-mono text-[13px] text-[#ebe7db] placeholder:font-sans placeholder:text-[#6f7872]"
            />
            <div className="flex flex-wrap gap-2">
              <button type="button" onClick={() => check(text)} className="min-h-12 flex-1 rounded-lg bg-[#f2b33d] px-4 text-base font-bold text-[#1a1405]">
                Check it
              </button>
              {aiBlinkPlan !== null && (
                <button
                  type="button"
                  onClick={() => {
                    const t = JSON.stringify(aiBlinkPlan, null, 2);
                    setText(t);
                    check(t);
                  }}
                  className="min-h-12 rounded-lg border border-[#3a443f] px-3 text-[15px] font-semibold text-[#c9c5b9]"
                >
                  Use an example
                </button>
              )}
            </div>
          </StepCard>
          <StepCard n={3} icon={<ShieldIcon />} title="IGOR tells you, in one line, whether it is safe">
            <div ref={resultRef} aria-live="polite">
              {submitted === null ? (
                <p className="text-[15px] leading-snug text-[#a9b1aa]">
                  The result shows here, with the details one tap away.
                </p>
              ) : (
                <PasteResult key={submitted} text={submitted} />
              )}
            </div>
          </StepCard>
        </ol>
      </section>

      <section className="mt-14" aria-labelledby="starters">
        <h2 id="starters" className="text-2xl font-bold tracking-tight text-[#ebe7db]">Starter builds</h2>
        <p className="mt-1 text-base text-[#9ba39c]">Plans written the way an AI chat writes them, mistakes included.</p>
        <ul className="-mx-4 mt-4 flex snap-x gap-3 overflow-x-auto px-4 pb-3 lg:mx-0 lg:grid lg:grid-cols-4 lg:overflow-visible lg:px-0">
          {STARTERS.map((c) => (
            <StarterTile
              key={c.id}
              card={c}
              onCheck={() => {
                const ex = EXAMPLES.find((e) => e.id === c.id);
                if (ex === undefined) return;
                const t = JSON.stringify(ex.plan, null, 2);
                setText(t);
                check(t);
              }}
            />
          ))}
        </ul>
      </section>

      <footer className="mt-14 border-t border-[#2a322e] pt-5 text-[15px] text-[#9ba39c]">
        <nav aria-label="More" className="flex flex-wrap gap-x-6 gap-y-2">
          <Link href="/connect" className="underline underline-offset-4">Connect a board</Link>
          <Link href="/check" className="underline underline-offset-4">The raw checker</Link>
          <a href={REPO_URL} className="underline underline-offset-4">GitHub</a>
        </nav>
        <p className="mt-4 text-sm text-[#6f7872]">Every lab needs an assistant. Yes, master: bring the plan.</p>
      </footer>
    </main>
  );
}

function HeroButtons() {
  return (
    <>
      <Link href="/build/preview?demo=judge" className={btnPrimary}>
        Try the 30-second demo
      </Link>
      <Link href="/bench/blink-button" className={btnSecondary}>
        Try it yourself: wire it on screen
      </Link>
      <Link href="/build/preview" className={btnSecondary}>
        See a full guided build
      </Link>
      <Link href="/make" className="flex min-h-12 w-full items-center justify-center rounded-lg border-2 border-[#f2b33d] px-5 text-base font-bold text-[#f2b33d]">
        Start from the parts you have
      </Link>
    </>
  );
}

function StepCard({ n, icon, title, children }: { n: number; icon: ReactNode; title: string; children: ReactNode }) {
  return (
    <li className="flex flex-col gap-3 rounded-xl border border-[#2a322e] bg-[#1b211e] p-4">
      <div className="flex items-start gap-3">
        <span className="relative shrink-0">
          {icon}
          <span className="absolute -top-1.5 -left-1.5 flex h-5 w-5 items-center justify-center rounded-full bg-[#f2b33d] text-[12px] font-bold text-[#1a1405]">
            {n}
          </span>
        </span>
        <h3 className="text-[17px] font-semibold leading-snug text-[#ebe7db]">{title}</h3>
      </div>
      {children}
    </li>
  );
}

function CopyPromptButton({ prompt }: { prompt: string | null }) {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");
  if (prompt === null) {
    return <p className="text-[15px] text-[#e5604d]">The prompt could not be loaded. It is in docs/igor-prompt.md on GitHub.</p>;
  }
  return (
    <button
      type="button"
      onClick={async () => {
        const ok = await copyText(fillPromptUrl(prompt, window.location.origin));
        setState(ok ? "copied" : "failed");
      }}
      className="min-h-12 rounded-lg border-2 border-[#f2b33d] px-4 text-base font-bold text-[#f2b33d]"
    >
      {state === "copied" ? "Copied. Paste it into your AI chat" : state === "failed" ? "Copy did not work. Try again" : "Copy the IGOR prompt"}
    </button>
  );
}

const TONE: Record<PlanVerdict["tone"], { ring: string; ink: string }> = {
  fixed: { ring: "border-[#f2b33d] bg-[#221f14]", ink: "text-[#f6d48a]" },
  safe: { ring: "border-[#7fcf6a] bg-[#16221a]", ink: "text-[#c9e8bf]" },
  decide: { ring: "border-[#e5604d] bg-[#2a1714]", ink: "text-[#ffd9d2]" },
  refused: { ring: "border-[#e5604d] bg-[#2a1714]", ink: "text-[#ffd9d2]" },
};

function VerdictMark({ tone }: { tone: PlanVerdict["tone"] }) {
  const c = tone === "safe" ? "#7fcf6a" : tone === "fixed" ? "#f2b33d" : "#e5604d";
  return (
    <svg viewBox="0 0 24 24" className="mt-0.5 h-6 w-6 shrink-0" aria-hidden>
      <circle cx="12" cy="12" r="10.5" fill="none" stroke={c} strokeWidth="2" />
      {tone === "safe" && <path d="M7 12.5l3.2 3.2L17 9" stroke={c} strokeWidth="2.4" fill="none" strokeLinecap="round" />}
      {tone === "fixed" && <path d="M7 12.5l3.2 3.2L17 9" stroke={c} strokeWidth="2.4" fill="none" strokeLinecap="round" />}
      {(tone === "decide" || tone === "refused") && (
        <path d="M12 6.5v7M12 16.8v.2" stroke={c} strokeWidth="2.6" fill="none" strokeLinecap="round" />
      )}
    </svg>
  );
}

function PasteResult({ text }: { text: string }) {
  return <PasteOutcome key={text} text={text} />;
}

function PasteOutcome({ text }: { text: string }) {
  // Which version of a part the person holds, when the card has several (written into a copy of the plan).
  const [picks, setPicks] = useState<Record<string, string>>({});
  const outcome = useMemo(() => {
    const read = readPastedPlan(text, context.validator);
    if (!read.ok) return { kind: "unreadable", read } as const;
    try {
      const questions = variantQuestions(read.plan, checkPlan(read.plan, context), context.library);
      let plan = read.plan;
      for (const [ref, id] of Object.entries(picks)) plan = withVariant(plan, ref, id);
      const verdict = planVerdict(plan, context);
      return { kind: "verdict", plan, verdict, questions } as const;
    } catch {
      return {
        kind: "unreadable",
        read: { ok: false, headline: "IGOR could not check this plan.", issues: ["Try the raw checker for the full report."], more: 0 },
      } as const;
    }
  }, [text, picks]);

  if (outcome.kind === "unreadable") {
    const r = outcome.read;
    if (r.ok) return null;
    return (
      <div className="rounded-lg border border-[#3a443f] bg-[#151a18] p-3" role="alert">
        <p className="text-base font-semibold text-[#ebe7db]">{r.headline}</p>
        {r.issues.length > 0 && (
          <ul className="mt-1.5 list-disc space-y-1 pl-5 text-[15px] leading-snug text-[#a9b1aa]">
            {r.issues.map((i) => (
              <li key={i}>{i}</li>
            ))}
            {r.more > 0 && <li>and {r.more} more.</li>}
          </ul>
        )}
      </div>
    );
  }
  return (
    <div className="space-y-3">
      {outcome.questions.map((q) => (
        <VariantChooser key={q.ref} question={q} chosen={picks[q.ref]} onChoose={(id) => setPicks((p) => ({ ...p, [q.ref]: id }))} />
      ))}
      <VerdictBlock plan={outcome.plan} verdict={outcome.verdict} />
    </div>
  );
}

function VerdictBlock({ plan, verdict }: { plan: IGORPlan; verdict: PlanVerdict }) {
  const t = TONE[verdict.tone];
  const before = buildCheckView(plan, verdict.check, context.library);
  const revision = verdict.accepted === null ? null : buildRevisionView(verdict.check, verdict.accepted, context.library);
  const link = verdict.open === 0 && verdict.tone !== "refused" ? buildLink(verdict.plan, GUIDE_FOR) : { ready: false as const };
  return (
    <div className="space-y-3">
      <div className={`flex gap-2.5 rounded-lg border-2 p-3 ${t.ring}`}>
        <VerdictMark tone={verdict.tone} />
        <div>
          <p className={`text-[17px] font-bold leading-snug ${t.ink}`} data-testid="verdict-line">
            {verdict.headline}
          </p>
          {verdict.detail !== null && <p className="mt-1 text-sm text-[#c9c5b9]">{verdict.detail}</p>}
        </div>
      </div>
      <details className="rounded-lg border border-[#2a322e] bg-[#151a18] p-3">
        <summary className="cursor-pointer text-[15px] font-semibold text-[#ebe7db]">Show details</summary>
        <div className="mt-3 space-y-5">
          <div>
            <p className="mb-2 text-sm font-semibold text-[#9ba39c]">The plan as the AI wrote it: {before.title}</p>
            <Report view={before} />
          </div>
          {revision !== null && (
            <div className="border-t border-[#2a322e] pt-4">
              <p className="text-base font-semibold text-[#ebe7db]">What IGOR changed (revision {revision.rev})</p>
              <ul className="mt-1 mb-3 list-disc space-y-1 pl-5 text-[15px] text-[#d9d5c9]">
                {revision.changes.map((c, i) => (
                  <li key={i}>{c}</li>
                ))}
              </ul>
              <Report view={revision.after} />
            </div>
          )}
        </div>
      </details>
      {link.ready ? (
        <Link
          href={link.href}
          onClick={() => {
            if (!link.handOver) return;
            try {
              sessionStorage.setItem(GUIDE_PLAN_KEY, JSON.stringify(verdict.plan));
            } catch {
              // storage off: the link still opens the guide page
            }
          }}
          className={btnPrimary}
        >
          Build it
        </Link>
      ) : null}
      {link.ready && link.handOver && (
        <Link
          href={link.href.replace(/^\/build\//, "/bench/")}
          onClick={() => {
            try {
              sessionStorage.setItem(GUIDE_PLAN_KEY, JSON.stringify(verdict.plan));
            } catch {
              // storage off: the link still opens the workbench
            }
          }}
          className={btnSecondary}
        >
          Wire it on screen first (Workbench)
        </Link>
      )}
      {link.ready ? null : verdict.open === 0 && verdict.tone !== "refused" ? (
        <div className="space-y-2">
          <p className="text-[15px] leading-snug text-[#c9c5b9]">
            The guided build for this plan is still being finished. Read the details, or try the demo build.
          </p>
          <Link href="/build/preview?demo=judge" className={btnSecondary}>
            Try the 30-second demo
          </Link>
        </div>
      ) : null}
    </div>
  );
}

function StarterTile({ card, onCheck }: { card: StarterCard; onCheck: () => void }) {
  return (
    <li className="flex w-[15.5rem] shrink-0 snap-start flex-col rounded-xl border border-[#2a322e] bg-[#1b211e] p-3 lg:w-auto">
      <div className="flex h-14 items-center gap-1.5 rounded-lg bg-[#151a18] px-2.5" aria-hidden>
        {card.glyphs.map((g, i) => (
          <Glyph key={i} kind={g} />
        ))}
      </div>
      <h3 className="mt-2.5 text-base font-semibold text-[#ebe7db]">{card.title}</h3>
      <p className="mt-0.5 flex-1 text-sm leading-snug text-[#a9b1aa]">{card.description}</p>
      <p className={`mt-2 text-[13px] font-bold ${card.status === "guided" ? "text-[#9fe08c]" : "text-[#9ba39c]"}`}>
        {card.status === "guided" ? "Guided build ready" : "Check only for now"}
      </p>
      <div className="mt-2 flex gap-2">
        <button type="button" onClick={onCheck} aria-label={`Check ${card.title}`} className="min-h-11 flex-1 rounded-lg border border-[#3a443f] text-[15px] font-semibold text-[#ebe7db]">
          Check it
        </button>
        {card.href !== null && (
          <Link href={card.href} aria-label={`Build ${card.title}`} className="flex min-h-11 flex-1 items-center justify-center rounded-lg bg-[#f2b33d] text-[15px] font-bold text-[#1a1405]">
            Build it
          </Link>
        )}
      </div>
      {card.href !== null && card.href.startsWith("/build/") && card.href !== "/build/preview" && (
        <Link href={card.href.replace(/^\/build\//, "/bench/")} aria-label={`Workbench for ${card.title}`} className="mt-2 flex min-h-11 items-center justify-center rounded-lg border border-[#f2b33d] text-[15px] font-bold text-[#f2b33d]">
          Workbench: wire it on screen
        </Link>
      )}
    </li>
  );
}

/** Small pictures of part kinds, keyed by the part card's category. */
function Glyph({ kind }: { kind: PartGlyph }) {
  const s = "#c9c5b9";
  const box = (children: ReactNode) => (
    <svg viewBox="0 0 32 32" className="h-9 w-9 shrink-0">
      {children}
    </svg>
  );
  switch (kind) {
    case "indicator":
      return box(<><path d="M10 18a6 6 0 0112 0v4H10z" fill="#e3392b" /><path d="M13 22v7M19 22v5" stroke={s} strokeWidth="1.6" /></>);
    case "passive":
      return box(<><path d="M2 16h7M23 16h7" stroke={s} strokeWidth="1.6" /><rect x="9" y="12" width="14" height="8" rx="3" fill="#d9c7a0" /><path d="M13 12v8M17 12v8" stroke="#8a3b2b" strokeWidth="1.6" /></>);
    case "input":
      return box(<><rect x="7" y="7" width="18" height="18" rx="2" fill="#2a322e" stroke={s} strokeWidth="1.4" /><circle cx="16" cy="16" r="5" fill="#262422" stroke={s} strokeWidth="1.4" /></>);
    case "sensor":
      return box(<><rect x="5" y="8" width="22" height="16" rx="2" fill="#1e4f8a" /><circle cx="12" cy="16" r="3.5" fill="#cfd6dc" /><circle cx="21" cy="16" r="3.5" fill="#cfd6dc" /></>);
    case "display":
      return box(<><rect x="4" y="7" width="24" height="18" rx="2" fill="#1e2c47" /><rect x="7" y="10" width="18" height="10" fill="#0b1220" /><path d="M9 13h9M9 16h12" stroke="#7fd3ff" strokeWidth="1.4" /></>);
    case "actuator":
      return box(<><rect x="6" y="11" width="20" height="12" rx="2" fill="#2f63c7" /><circle cx="12" cy="11" r="4" fill="#e9e6dc" /><path d="M12 11L23 6" stroke="#e9e6dc" strokeWidth="2.4" strokeLinecap="round" /></>);
    case "amplifier":
      return box(<><rect x="6" y="8" width="20" height="16" rx="2" fill="#2c7a4a" /><rect x="12" y="12" width="8" height="8" fill="#151515" /></>);
    default:
      return box(<><rect x="6" y="6" width="20" height="20" rx="3" fill="none" stroke={s} strokeWidth="1.4" strokeDasharray="3 2" /><text x="16" y="21" textAnchor="middle" fontSize="13" fontWeight="700" fill={s}>?</text></>);
  }
}

function ChatIcon() {
  return (
    <svg viewBox="0 0 40 40" className="h-10 w-10" aria-hidden>
      <rect x="4" y="6" width="28" height="20" rx="5" fill="#262d29" stroke="#f2b33d" strokeWidth="1.8" />
      <path d="M11 26l-2 7 8-7" fill="#262d29" stroke="#f2b33d" strokeWidth="1.8" strokeLinejoin="round" />
      <path d="M10 13h16M10 18h10" stroke="#ebe7db" strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  );
}

function PasteIcon() {
  return (
    <svg viewBox="0 0 40 40" className="h-10 w-10" aria-hidden>
      <rect x="8" y="7" width="24" height="29" rx="3" fill="#262d29" stroke="#f2b33d" strokeWidth="1.8" />
      <rect x="14" y="4" width="12" height="6" rx="2" fill="#1b211e" stroke="#f2b33d" strokeWidth="1.8" />
      <path d="M13 17h6M13 22h14M13 27h10" stroke="#ebe7db" strokeWidth="1.8" strokeLinecap="round" />
      <path d="M21 15.5l2 2-2 2M27 15.5l-2 2 2 2" stroke="#ebe7db" strokeWidth="1.5" fill="none" />
    </svg>
  );
}

function ShieldIcon() {
  return (
    <svg viewBox="0 0 40 40" className="h-10 w-10" aria-hidden>
      <path d="M20 4l13 5v9c0 8-6 14-13 17C13 32 7 26 7 18V9z" fill="#262d29" stroke="#f2b33d" strokeWidth="1.8" />
      <path d="M14 19.5l4.2 4.2L27 15" stroke="#7fcf6a" strokeWidth="2.6" fill="none" strokeLinecap="round" />
    </svg>
  );
}
