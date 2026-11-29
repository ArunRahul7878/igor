"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { checkPlan } from "../../src/rules";
import { buildCheckView, buildRevisionView } from "../../src/render";
import { GUIDE_PLAN_KEY, buildLink, plannerGuideFor } from "../../src/render/build-link";
import { checkPicture } from "../../src/render/check-picture";
import { fillPromptUrl } from "../../src/render/igor-prompt";
import { planVerdict, readPastedPlan } from "../../src/render/plan-verdict";
import { variantQuestions, withVariant } from "../../src/render/variant-choice";
import type { VariantQuestion } from "../../src/render/variant-choice";
import { Report } from "./check-client";
import { EXAMPLES } from "./examples";
import { FixedPicture } from "./fixed-picture";
import { context } from "./library";

const GUIDE_FOR = plannerGuideFor(context, EXAMPLES);

const btnPrimary = "flex min-h-14 w-full items-center justify-center rounded-lg bg-[#f2b33d] px-5 text-lg font-bold text-[#1a1405]";
const btnSecondary = "flex min-h-12 w-full items-center justify-center rounded-lg border-2 border-[#f2b33d] px-5 text-base font-bold text-[#f2b33d]";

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

export default function PasteFlow({ prompt }: { prompt: string | null }) {
  const [text, setText] = useState("");
  const [submitted, setSubmitted] = useState<string | null>(null);
  const [copied, setCopied] = useState<"idle" | "copied" | "failed">("idle");
  const [problem, setProblem] = useState<string | null>(null);

  /** Reads the text first: a text with no plan stays on this screen, text kept, with one sentence saying what to do. */
  const submit = (t: string) => {
    const read = readPastedPlan(t, context.validator);
    if (read.ok) {
      setProblem(null);
      setSubmitted(t);
      return;
    }
    setProblem(
      read.headline.startsWith("IGOR could not find a plan")
        ? "IGOR could not find a plan in that text: paste the AI's whole answer, or ask the AI again with the IGOR prompt."
        : `${read.headline} ${read.issues[0] ?? ""}`.trim(),
    );
  };

  if (submitted !== null) {
    return (
      <main className="mx-auto flex w-full max-w-xl flex-col gap-3 px-4 pt-3 pb-8">
        <Top right={<button type="button" onClick={() => setSubmitted(null)} className="min-h-10 text-[15px] text-[#9ba39c] underline underline-offset-4">Paste another plan</button>} />
        <Result key={submitted} text={submitted} />
      </main>
    );
  }

  return (
    <main className="mx-auto flex w-full max-w-xl flex-col gap-3 px-4 pt-3 pb-8">
      <Top />
      <h1 className="text-2xl font-semibold tracking-tight text-[#ebe7db]">Paste the AI&apos;s plan</h1>
      {prompt !== null && (
        <button
          type="button"
          onClick={async () => setCopied((await copyText(fillPromptUrl(prompt, window.location.origin))) ? "copied" : "failed")}
          className={btnSecondary}
        >
          {copied === "copied" ? "Copied. Paste it into your AI chat" : copied === "failed" ? "Copy did not work. Try again" : "Copy the IGOR prompt"}
        </button>
      )}
      <p className="-mt-1 text-[15px] leading-snug text-[#a9b1aa]">Give that prompt to any AI chat with your idea. Then paste its whole answer here.</p>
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
        className="w-full rounded-lg border border-[#2a3033] bg-[#0b0d0e] p-3 font-mono text-[13px] text-[#ebe7db] placeholder:font-sans placeholder:text-[#6f7872]"
      />
      {problem !== null && (
        <p className="rounded-lg border-2 border-[#e5604d] bg-[#2a1714] p-3 text-[15px] leading-snug text-[#ffd9d2]" role="alert">{problem}</p>
      )}
      <button type="button" onClick={() => submit(text)} className={btnPrimary}>Check it</button>
      <p className="text-[13px] text-[#6f7872]">Nothing leaves your browser.</p>
      <section aria-labelledby="ex">
        <h2 id="ex" className="text-base font-semibold text-[#ebe7db]">No plan yet? Try an example answer</h2>
        <ul className="mt-2 flex flex-wrap gap-2">
          {EXAMPLES.map((ex) => (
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

  return (
    <div className="space-y-3">
      {chooser(out.questions)}
      <div className={`rounded-lg border-2 p-3 ${tone}`} role="status">
        <p className="text-[19px] leading-snug font-bold" data-testid="verdict-line">{picture.headline}</p>
        {picture.open.map((o) => (
          <p key={o} className="mt-1.5 text-[15px] leading-snug text-[#e9e6dc]">{o}</p>
        ))}
        {picture.openMore > 0 && <p className="mt-1.5 text-[15px] text-[#e9e6dc]">and {picture.openMore} more in the full findings.</p>}
      </div>

      {picture.build.state === "ready" && (
        <>
          <FixedPicture guide={picture.build.guide} plan={plan} library={context.library} marks={marks} selected={selected?.id ?? null} onSelect={setPicked} />
          {note}
          {marks.length > 0 && selected !== null && (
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
          <Link href="/bench/plan" onClick={handOver} className={btnPrimary}>Build it</Link>
        </>
      )}
      {picture.build.state === "cannot" && (
        <p className="rounded-lg border border-[#3a443f] bg-[#151a18] p-3 text-[15px] leading-snug text-[#ebe7db]" role="status">{picture.build.sentence}</p>
      )}
      {picture.build.state === "cannot" && note}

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
  );
}

