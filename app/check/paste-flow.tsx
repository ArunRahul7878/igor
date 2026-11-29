"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { checkPlan } from "../../src/rules";
import type { IGORPlan } from "../../src/parts";
import { buildCheckView, buildRevisionView } from "../../src/render";
import { GUIDE_PLAN_KEY, buildLink, plannerGuideFor } from "../../src/render/build-link";
import { checkPicture } from "../../src/render/check-picture";
import { fillPromptUrl } from "../../src/render/igor-prompt";
import { planVerdict, readPastedPlan } from "../../src/render/plan-verdict";
import { CopyAiButton } from "../../src/render/sheets/copy-ai-button";
import { variantQuestions, withVariant } from "../../src/render/variant-choice";
import type { VariantQuestion } from "../../src/render/variant-choice";
import { sheetPack } from "../../src/sheets/model";
import { Report } from "./check-client";
import { EXAMPLES } from "./examples";
import { FixedPicture } from "./fixed-picture";
import { context } from "./library";

const GUIDE_FOR = plannerGuideFor(context, EXAMPLES);

const btnPrimary = "flex min-h-14 w-full items-center justify-center rounded-lg bg-[#f2b33d] px-5 text-lg font-bold text-[#1a1405]";
const btnSecondary = "flex min-h-12 w-full items-center justify-center rounded-lg border-2 border-[#f2b33d] px-5 text-base font-bold text-[#f2b33d]";
const btnQuiet = "flex min-h-11 w-full items-center justify-center rounded-lg border border-[#3a443f] px-4 text-[15px] font-semibold text-[#ebe7db] hover:border-[#555e66]";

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

function Top({ right }: { right?: React.ReactNode }) {
  return (
    <header className="flex items-center justify-between gap-3">
      <Link href="/" className="text-xl font-bold tracking-tight text-[#ebe7db]">IGOR</Link>
      {right}
    </header>
  );
}

/** Words that show up when a chat answer talks about wiring in prose. */
const WIRING_WORDS = [/\bpins?\b/i, /\bGPIO\b/i, /\bD\d{1,2}\b/, /\bresistor\b/i, /\bLED\b/, /\bwires?\b/i, /\bGND\b/i, /\b3V3\b|\b3\.3 ?V\b/i, /\bESP32\b/i, /\bsensor\b/i, /\bservo\b/i];

/** True when the text reads like an ordinary chat answer about parts and pins. */
export function looksLikeChatAnswer(text: string): boolean {
  return WIRING_WORDS.filter((w) => w.test(text)).length >= 2;
}

/** Whether the bench can set an example out (asked of the planner, with the first version of any part that has several). */
function benchCanSetOut(plan: unknown): boolean {
  try {
    let p = plan as IGORPlan;
    for (const q of variantQuestions(p, checkPlan(p, context), context.library)) if (q.choices[0] !== undefined) p = withVariant(p, q.ref, q.choices[0].id);
    return checkPicture(p, planVerdict(p, context), context).build.state === "ready";
  } catch {
    return false;
  }
}

function CopyPrompt({ prompt, className }: { prompt: string | null; className: string }) {
  const [copied, setCopied] = useState<"idle" | "copied" | "failed">("idle");
  if (prompt === null) return null;
  return (
    <button
      type="button"
      onClick={async () => setCopied((await copyText(fillPromptUrl(prompt, window.location.origin))) ? "copied" : "failed")}
      className={className}
    >
      {copied === "copied" ? "Copied. Paste it into your AI chat" : copied === "failed" ? "Copy did not work. Try again" : "Copy the IGOR prompt"}
    </button>
  );
}

export default function PasteFlow({ prompt }: { prompt: string | null }) {
  const [text, setText] = useState("");
  const [submitted, setSubmitted] = useState<string | null>(null);
  const [problem, setProblem] = useState<{ words: string; chat: boolean } | null>(null);
  // Only examples the bench can set out are offered (decided by the planner, not by a list of ids).
  const examples = useMemo(() => EXAMPLES.filter((ex) => benchCanSetOut(ex.plan)), []);

  /** Reads the text first: a text with no plan stays on this screen, text kept, with one sentence saying what to do. */
  const submit = (t: string) => {
    const read = readPastedPlan(t, context.validator);
    if (read.ok) {
      setProblem(null);
      setSubmitted(t);
      return;
    }
    if (read.headline.startsWith("IGOR could not find a plan")) {
      const chat = looksLikeChatAnswer(t);
      setProblem({
        chat,
        words: chat
          ? "This looks like a normal chat answer. Ask the AI again with the IGOR prompt so IGOR can read it."
          : "IGOR could not find a plan in that text: paste the AI's whole answer, which starts with { once it was written with the IGOR prompt.",
      });
      return;
    }
    setProblem({ chat: false, words: `${read.headline} ${read.issues[0] ?? ""}`.trim() });
  };

  if (submitted !== null) {
    return (
      <main className="mx-auto flex w-full max-w-xl flex-col gap-3 px-4 pt-3 pb-8 lg:max-w-6xl lg:px-8 lg:pt-6">
        <Top right={<button type="button" onClick={() => setSubmitted(null)} className="min-h-10 text-[15px] text-[#9ba39c] underline underline-offset-4">Paste another plan</button>} />
        <Result key={submitted} text={submitted} />
      </main>
    );
  }

  return (
    <main className="mx-auto flex w-full max-w-xl flex-col gap-3 px-4 pt-3 pb-8 lg:max-w-5xl lg:px-8 lg:pt-6">
      <Top />
      <h1 className="text-2xl font-semibold tracking-tight text-[#ebe7db] lg:text-4xl">Paste the AI&apos;s plan</h1>
      <div className="grid gap-x-10 gap-y-3 lg:grid-cols-2 lg:items-start">
        <div className="flex flex-col gap-3">
          <p className="text-[16px] leading-snug text-[#ebe7db]"><span className="mr-2 font-bold text-[#f2b33d]">1</span>Copy the IGOR prompt and give it to your AI with your idea.</p>
          <CopyPrompt prompt={prompt} className={btnSecondary} />
          <p className="text-[16px] leading-snug text-[#ebe7db]"><span className="mr-2 font-bold text-[#f2b33d]">2</span>Paste its answer here.</p>
          <label htmlFor="paste-plan" className="sr-only">The AI&apos;s answer</label>
          <textarea
            id="paste-plan"
            value={text}
            onChange={(e) => {
              setText(e.target.value);
              setProblem(null);
            }}
            rows={5}
            spellCheck={false}
            placeholder="Paste the whole answer here. IGOR finds the plan in it."
            className="w-full rounded-lg border border-[#2a3033] bg-[#0b0d0e] p-3 font-mono text-[13px] text-[#ebe7db] placeholder:font-sans placeholder:text-[#6f7872] lg:min-h-48"
          />
          {problem !== null && (
            <div className="space-y-2 rounded-lg border-2 border-[#e5604d] bg-[#2a1714] p-3" role="alert">
              <p className="text-[15px] leading-snug text-[#ffd9d2]">{problem.words}</p>
              {problem.chat && <CopyPrompt prompt={prompt} className="min-h-11 rounded-lg border-2 border-[#f2b33d] px-4 text-[15px] font-bold text-[#f2b33d]" />}
            </div>
          )}
          <button type="button" onClick={() => submit(text)} className={btnPrimary}>Check it</button>
          <p className="text-[13px] text-[#6f7872]">Nothing leaves your browser.</p>
        </div>
        <section aria-labelledby="ex">
          <h2 id="ex" className="text-base font-semibold text-[#ebe7db]">No plan yet? Try an example answer</h2>
          <ul className="mt-2 flex flex-wrap gap-2">
            {examples.map((ex) => (
              <li key={ex.id}>
                <button
                  type="button"
                  onClick={() => {
                    const t = JSON.stringify(ex.plan, null, 2);
                    setText(t);
                    submit(t);
                  }}
                  className="min-h-11 rounded-full border border-[#3a443f] px-4 text-[15px] font-semibold text-[#ebe7db]"
                >
                  {ex.title}
                </button>
              </li>
            ))}
          </ul>
        </section>
      </div>
    </main>
  );
}

/** One row: which version of a part the person holds. */
function VersionRow({ question, chosen, onChoose }: { question: VariantQuestion; chosen: string | undefined; onChoose: (id: string) => void }) {
  const label = question.label.replace(/^[A-Z]+\d+\s+(?=\S)/, "");
  return (
    <fieldset className="rounded-lg border-2 border-[#f2b33d] p-3">
      <legend className="px-2 text-[17px] font-semibold text-[#ebe7db]">Which {label} do you have?</legend>
      <div className="grid gap-2" style={{ gridTemplateColumns: `repeat(${Math.min(question.choices.length, 2)}, minmax(0, 1fr))` }}>
        {question.choices.map((c) => (
          <button
            key={c.id}
            type="button"
            aria-pressed={chosen === c.id}
            onClick={() => onChoose(c.id)}
            className={`min-h-14 rounded-lg border px-3 py-2 text-left ${chosen === c.id ? "border-[#f2b33d] bg-[#2b2412]" : "border-[#3a443f] bg-[#151a18]"}`}
          >
            <span className="block text-[15px] font-semibold text-[#ebe7db]">{c.name}</span>
            <span className="block text-[13px] leading-snug text-[#a9b1aa]">{c.fact}</span>
          </button>
        ))}
      </div>
    </fieldset>
  );
}

function Result({ text }: { text: string }) {
  const [picks, setPicks] = useState<Record<string, string>>({});
  const [picked, setPicked] = useState<string | null>(null);
  const out = useMemo(() => {
    const read = readPastedPlan(text, context.validator);
    if (!read.ok) return { kind: "unreadable", read } as const;
    try {
      const questions = variantQuestions(read.plan, checkPlan(read.plan, context), context.library);
      let plan = read.plan;
      for (const [ref, id] of Object.entries(picks)) plan = withVariant(plan, ref, id);
      const waiting = questions.filter((q) => picks[q.ref] === undefined);
      if (waiting.length > 0) return { kind: "ask", questions, waiting } as const;
      const verdict = planVerdict(plan, context);
      return { kind: "done", questions, plan, verdict, picture: checkPicture(plan, verdict, context) } as const;
    } catch {
      return { kind: "unreadable", read: { ok: false, headline: "IGOR could not check this plan.", issues: [], more: 0 } } as const;
    }
  }, [text, picks]);

  const aiText = useMemo(() => {
    if (out.kind !== "done") return null;
    const res = sheetPack("plan", out.verdict.plan, context);
    return res.ok ? res.pack.aiText : null;
  }, [out]);

  if (out.kind === "unreadable") {
    const r = out.read;
    if (r.ok) return null;
    return (
      <div className="rounded-lg border-2 border-[#e5604d] bg-[#2a1714] p-3" role="alert">
        <p className="text-[17px] font-semibold text-[#ffd9d2]">{r.headline}</p>
        <ul className="mt-2 list-disc space-y-1 pl-5 text-[15px] leading-snug text-[#c9c5b9]">
          {r.issues.map((i) => <li key={i}>{i}</li>)}
          {r.more > 0 && <li>and {r.more} more.</li>}
        </ul>
      </div>
    );
  }

  const chooser = (questions: readonly VariantQuestion[]) =>
    questions.map((q) => <VersionRow key={q.ref} question={q} chosen={picks[q.ref]} onChoose={(id) => setPicks((p) => ({ ...p, [q.ref]: id }))} />);

  if (out.kind === "ask") {
    return (
      <div className="space-y-3">
        <p className="text-[19px] leading-snug font-semibold text-[#ebe7db]">One question first. The versions of this part have their pins in different places.</p>
        {chooser(out.questions)}
      </div>
    );
  }

  const { verdict, picture } = out;
  const plan = verdict.plan; // the plan IGOR would build: the AI's plan after IGOR's fixes
  const tone = picture.tone === "safe" ? "border-[#7fcf6a] bg-[#16221a] text-[#c9e8bf]" : picture.tone === "fixed" ? "border-[#f2b33d] bg-[#221f14] text-[#f6d48a]" : "border-[#e5604d] bg-[#2a1714] text-[#ffd9d2]";
  const marks = picture.marks;
  const selected = marks.find((m) => m.id === picked) ?? marks[0] ?? null;
  const link = picture.build.state === "ready" ? buildLink(plan, GUIDE_FOR) : { ready: false as const };
  const handOver = () => {
    try {
      sessionStorage.setItem(GUIDE_PLAN_KEY, JSON.stringify(plan));
    } catch {
      // storage off: the bench page says there is no plan
    }
  };
  const before = buildCheckView(out.plan, verdict.check, context.library);
  // From the cards' own verification status (every card still waits for a person's hand check).
  const unchecked = buildCheckView(plan, verdict.check, context.library).unverifiedBanner;
  const note = unchecked === null ? null : <p className="text-[13px] leading-snug text-[#9ba39c]" data-testid="unchecked-note">{unchecked}</p>;
  const revision = verdict.accepted === null ? null : buildRevisionView(verdict.check, verdict.accepted, context.library);

  const ready = picture.build.state === "ready";
  return (
    <div className="space-y-3">
      {chooser(out.questions)}
      <div className={ready ? "grid gap-3 lg:grid-cols-[minmax(0,1.45fr)_minmax(0,1fr)] lg:grid-rows-[auto_1fr] lg:items-start lg:gap-x-8 lg:gap-y-4" : "max-w-xl space-y-3"}>
        <div className={`rounded-lg border-2 p-3 ${tone} ${ready ? "lg:col-start-2 lg:row-start-1" : ""}`} role="status">
          <p className="text-[19px] leading-snug font-bold lg:text-[22px]" data-testid="verdict-line">{picture.headline}</p>
          {picture.open.map((o) => (
            <p key={o} className="mt-1.5 text-[15px] leading-snug text-[#e9e6dc]">{o}</p>
          ))}
          {picture.openMore > 0 && <p className="mt-1.5 text-[15px] text-[#e9e6dc]">and {picture.openMore} more in the full findings.</p>}
          {picture.notes.map((o) => (
            <p key={o} className="mt-1.5 text-[13px] leading-snug text-[#c9c5b9]" data-testid="quiet-note">Note: {o}</p>
          ))}
          {picture.stillOpen.map((o) => (
            <p key={o} className="mt-1.5 text-[15px] leading-snug text-[#e9e6dc]" data-testid="still-open">Still open: {o}</p>
          ))}
        </div>

        {picture.build.state === "ready" && (
          <div className="space-y-2 lg:col-start-1 lg:row-span-2 lg:row-start-1">
            <FixedPicture guide={picture.build.guide} plan={plan} library={context.library} marks={marks} selected={selected?.id ?? null} onSelect={setPicked} />
            {note}
          </div>
        )}

        <div className={`space-y-3 ${ready ? "lg:col-start-2 lg:row-start-2" : ""}`}>
          {picture.build.state === "ready" && marks.length > 0 && selected !== null && (
            <div className="space-y-2">
              <ul className="flex flex-wrap gap-2" aria-label="What IGOR added or changed">
                {marks.map((m) => (
                  <li key={m.id}>
                    <button
                      type="button"
                      aria-pressed={m.id === selected.id}
                      onClick={() => setPicked(m.id)}
                      className={`min-h-10 rounded-full border px-3 text-[14px] font-semibold ${m.id === selected.id ? "border-[#f2b33d] bg-[#f2b33d] text-[#1a1405]" : "border-[#f2b33d] text-[#f2b33d]"}`}
                    >
                      {m.chip}
                    </button>
                  </li>
                ))}
              </ul>
              <p className="text-[16px] leading-snug text-[#ebe7db]" data-testid="mark-reason">
                {selected.what}
                {selected.why !== null && <span className="text-[#a9b1aa]"> {selected.why}</span>}
              </p>
            </div>
          )}
          {picture.build.state === "ready" && (
            <div className="space-y-2">
              <Link href="/sheets/plan" onClick={handOver} className={btnPrimary}>Get the wiring sheets</Link>
              <Link href="/bench/plan" onClick={handOver} className={btnQuiet}>Build it on screen</Link>
              {aiText !== null && (
                <CopyAiButton
                  text={aiText}
                  label="Copy for your coding AI"
                  copiedLabel="Copied for your coding AI"
                  className={`${btnQuiet} cursor-pointer`}
                />
              )}
            </div>
          )}
          {picture.build.state === "cannot" && (
            <div className="space-y-3">
              <p className="rounded-lg border border-[#3a443f] bg-[#151a18] p-3 text-[15px] leading-snug text-[#ebe7db]" role="status">{picture.build.sentence}</p>
              {note}
              <p className="text-[15px] leading-snug text-[#c9c5b9]">Next: have that part measured, or build the rest of your idea from parts IGOR can already place.</p>
              <Link href="/make" className={btnPrimary}>Build the rest from parts</Link>
              {aiText !== null && (
                <CopyAiButton
                  text={aiText}
                  label="Copy for your coding AI"
                  copiedLabel="Copied for your coding AI"
                  className={`${btnQuiet} cursor-pointer`}
                />
              )}
            </div>
          )}
          <div className="flex flex-wrap gap-x-5 gap-y-1 text-[15px] text-[#9ba39c]">
            {link.ready && (
              <Link href={link.href} onClick={link.handOver ? handOver : undefined} className="min-h-10 py-2 underline underline-offset-4">Step-by-step pages</Link>
            )}
          </div>
      <details className="rounded-lg border border-[#2a322e] bg-[#151a18] p-3">
        <summary className="cursor-pointer text-[15px] font-semibold text-[#9ba39c]">
          Full findings{picture.warnings > 0 ? ` (${picture.warnings === 1 ? "1 warning" : `${picture.warnings} warnings`})` : ""}
        </summary>
        <div className="mt-3 space-y-5">
          <div>
            <p className="mb-2 text-sm font-semibold text-[#9ba39c]">The plan as the AI wrote it: {before.title}</p>
            <Report view={before} />
          </div>
          {revision !== null && (
            <div className="border-t border-[#2a322e] pt-4">
              <p className="text-base font-semibold text-[#ebe7db]">What IGOR changed (revision {revision.rev})</p>
              <ul className="mt-1 mb-3 list-disc space-y-1 pl-5 text-[15px] text-[#d9d5c9]">
                {revision.changes.map((c, i) => <li key={i}>{c}</li>)}
              </ul>
              <Report view={revision.after} />
            </div>
          )}
        </div>
      </details>
        </div>
      </div>
    </div>
  );
}

