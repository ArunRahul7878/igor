"use client";

import Link from "next/link";
import { Component, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import { checkPlan } from "../../src/rules";
import { MAX_AI_OWN_PARTS } from "../../src/ai/env";
import { MAX_PROJECT_CHARS, igorPrompt, sanitizeProjectText } from "../../src/connect/igor-prompt";
import { loadMyParts } from "../../src/ownparts";
import type { IGORPartCard, IGORPlan } from "../../src/parts";
import { buildCheckView, buildRevisionView } from "../../src/render";
import { GUIDE_PLAN_KEY, buildLink, plannerGuideFor } from "../../src/render/build-link";
import { checkPicture } from "../../src/render/check-picture";
import type { PictureMark } from "../../src/render/check-picture";
import { fillPromptUrl } from "../../src/render/igor-prompt";
import { planVerdict, readPastedPlan } from "../../src/render/plan-verdict";
import { CopyAiButton } from "../../src/render/sheets/copy-ai-button";
import { variantQuestions, withVariant } from "../../src/render/variant-choice";
import type { VariantQuestion } from "../../src/render/variant-choice";
import { sheetPack } from "../../src/sheets/model";
import { AddPartFlow } from "../parts/add-flow";
import { Report } from "./check-client";
import { EXAMPLES } from "./examples";
import { FixedPicture } from "./fixed-picture";
import { baseContext, useLibraryContext, withExtraOwnCards } from "./library";
import { replaceUnknownEntry, unknownEntryInputFor } from "./replace-unknown";

const GUIDE_FOR = plannerGuideFor(baseContext, EXAMPLES);

const btnPrimary = "flex min-h-14 w-full items-center justify-center rounded-lg bg-[#f2b33d] px-5 text-lg font-bold text-[#1a1405]";
const btnSecondary = "flex min-h-12 w-full items-center justify-center rounded-lg border-2 border-[#f2b33d] px-5 text-base font-bold text-[#f2b33d]";
const btnQuiet = "flex min-h-11 w-full items-center justify-center rounded-lg border border-[#3a443f] px-4 text-[15px] font-semibold text-[#ebe7db] hover:border-[#555e66]";

class AddFlowErrorBoundary extends Component<
  { children: ReactNode; onReset: () => void },
  { hasError: boolean }
> {
  constructor(props: { children: ReactNode; onReset: () => void }) {
    super(props);
    this.state = { hasError: false };
  }

  static getDerivedStateFromError(): { hasError: boolean } {
    return { hasError: true };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div
          className="space-y-2 rounded-lg border-2 border-[#e5604d] bg-[#2a1714] p-3 text-[15px] text-[#ffd9d2]"
          role="alert"
        >
          <p>
            IGOR hit an unexpected error while adding that part. Your plan is still safe; close this
            box and try again.
          </p>
          <button
            type="button"
            onClick={() => {
              this.setState({ hasError: false });
              this.props.onReset();
            }}
            className="min-h-10 rounded-lg border border-[#ffd9d2]/50 px-3 text-sm font-semibold text-[#ffd9d2]"
          >
            Close
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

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
      <div className="flex items-center gap-4">
        <Link href="/parts" className="min-h-10 py-2 text-[15px] text-[#9ba39c] underline underline-offset-4 hover:text-[#ebe7db]">
          My parts
        </Link>
        {right}
      </div>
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
    for (const q of variantQuestions(p, checkPlan(p, baseContext), baseContext.library)) if (q.choices[0] !== undefined) p = withVariant(p, q.ref, q.choices[0].id);
    return checkPicture(p, planVerdict(p, baseContext), baseContext).build.state === "ready";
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

function CopyPrompt({
  prompt,
  project,
  onEmptyProject,
  label = "Copy the prompt for my AI",
  className,
}: {
  prompt: string | null;
  project: string;
  onEmptyProject: () => void;
  label?: string;
  className: string;
}) {
  const context = useLibraryContext();
  const [copied, setCopied] = useState<"idle" | "copied" | "failed">("idle");
  const effectivePrompt = useMemo(() => {
    const hasOwn = [...context.library.partCards.values()].some(
      (e) => e.card.trust.origin === "user-import",
    );
    if (!hasOwn) return prompt === null ? null : applyProjectLine(prompt, project);
    const profile = context.library.boardProfiles.get("esp32-devkit-v1-30pin")?.board;
    if (profile === undefined) return prompt === null ? null : applyProjectLine(prompt, project);
    return igorPrompt(context.library, profile, project);
  }, [context.library, prompt, project]);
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
      {copied === "copied" ? "Copied. Paste it into your AI chat" : copied === "failed" ? "Copy did not work. Try again" : label}
    </button>
  );
}

function aiFallbackSentence(reason: unknown): string {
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

export default function PasteFlow({
  prompt,
  aiEnabled = false,
}: {
  prompt: string | null;
  aiEnabled?: boolean;
}) {
  const context = useLibraryContext();
  const [project, setProject] = useState("");
  const [projectError, setProjectError] = useState<string | null>(null);
  const projectRef = useRef<HTMLTextAreaElement | null>(null);
  const [aiAsking, setAiAsking] = useState(false);
  const [aiFallback, setAiFallback] = useState<string | null>(null);
  const [text, setText] = useState("");
  const [submitted, setSubmitted] = useState<string | null>(null);
  const [problem, setProblem] = useState<{ words: string; chat: boolean } | null>(null);
  // Only examples the bench can set out are offered (decided by the planner, not by a list of ids).
  const examples = useMemo(() => EXAMPLES.filter((ex) => benchCanSetOut(ex.plan)), []);

  const requireProject = () => {
    setProjectError("Say what you want to build first.");
    projectRef.current?.focus();
  };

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

  const askAiForPlan = async () => {
    if (sanitizeProjectText(project) === "") {
      requireProject();
      return;
    }
    setProjectError(null);
    setAiFallback(null);
    setProblem(null);
    setAiAsking(true);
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
        setText(answer);
        submit(answer);
        return;
      }
      const reason =
        data !== null && typeof data === "object" ? (data as { reason?: unknown }).reason : undefined;
      setAiFallback(aiFallbackSentence(reason));
    } catch {
      setAiFallback(aiFallbackSentence("busy"));
    } finally {
      setAiAsking(false);
    }
  };

  if (submitted !== null) {
    return (
      <main className="mx-auto flex w-full max-w-xl flex-col gap-3 px-4 pt-3 pb-8 lg:max-w-6xl lg:px-8 lg:pt-6">
        <Top right={<button type="button" onClick={() => setSubmitted(null)} className="min-h-10 text-[15px] text-[#9ba39c] underline underline-offset-4">Paste another plan</button>} />
        <Result key={submitted} text={submitted} aiEnabled={aiEnabled} />
      </main>
    );
  }

  const copyLabel = aiEnabled ? "Copy the prompt for my own AI" : "Copy the prompt for my AI";

  return (
    <main className="mx-auto flex w-full max-w-xl flex-col gap-3 px-4 pt-3 pb-8 lg:max-w-5xl lg:px-8 lg:pt-6">
      <Top />
      <h1 className="text-2xl font-semibold tracking-tight text-[#ebe7db] lg:text-4xl">Paste the AI&apos;s plan</h1>
      <div className="grid gap-x-10 gap-y-3 lg:grid-cols-2 lg:items-start">
        <div className="flex flex-col gap-3">
          <div className="space-y-2">
            <label htmlFor="project-idea" className="block text-[16px] leading-snug text-[#ebe7db]">
              <span className="mr-2 font-bold text-[#f2b33d]">1</span>What do you want to build?
            </label>
            <textarea
              ref={projectRef}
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
            {aiEnabled && (
              <button
                type="button"
                disabled={aiAsking}
                onClick={askAiForPlan}
                className={`${btnPrimary} disabled:cursor-wait disabled:opacity-75`}
              >
                Make my plan
              </button>
            )}
            {aiAsking && (
              <p role="status" data-testid="ai-waiting" className="text-[14px] text-[#f6d48a]">
                Asking the AI. This can take up to half a minute.
              </p>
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
            <CopyPrompt
              prompt={prompt}
              project={project}
              onEmptyProject={requireProject}
              label={copyLabel}
              className={btnSecondary}
            />
          </div>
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
              {problem.chat && (
                <CopyPrompt
                  prompt={prompt}
                  project={project}
                  onEmptyProject={requireProject}
                  label={copyLabel}
                  className="min-h-11 rounded-lg border-2 border-[#f2b33d] px-4 text-[15px] font-bold text-[#f2b33d]"
                />
              )}
            </div>
          )}
          <button type="button" onClick={() => submit(text)} className={btnPrimary}>Check it</button>
          <p className="text-[13px] text-[#6f7872]" data-testid="privacy-line">
            {aiEnabled
              ? "Make my plan sends your sentence to IGOR's server and an AI service. Nothing is stored. Everything else stays in your browser."
              : "Nothing leaves your browser."}
          </p>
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

interface ReplacementInfo {
  cardId: string;
  cardName: string;
}

function Result({ text, aiEnabled = false }: { text: string; aiEnabled?: boolean }) {
  const libContext = useLibraryContext();
  const [picks, setPicks] = useState<Record<string, string>>({});
  const [picked, setPicked] = useState<string | null>(null);
  const [replacements, setReplacements] = useState<Record<string, ReplacementInfo>>({});
  const [sessionCards, setSessionCards] = useState<IGORPartCard[]>([]);
  const [sessionNote, setSessionNote] = useState<string | null>(null);
  const [addingRef, setAddingRef] = useState<string | null>(null);

  const context = useMemo(
    () => withExtraOwnCards(libContext, sessionCards),
    [libContext, sessionCards],
  );

  const out = useMemo(() => {
    const read = readPastedPlan(text, context.validator);
    if (!read.ok) return { kind: "unreadable", read } as const;
    try {
      let plan = read.plan;
      const appliedReplacements: Array<{ ref: string; info: ReplacementInfo }> = [];
      for (const [ref, info] of Object.entries(replacements)) {
        // Apply a replacement only while that Own_Card is still in the merged library (Req 9.7).
        if (context.library.partCards.has(info.cardId)) {
          plan = replaceUnknownEntry(plan, ref, info.cardId);
          appliedReplacements.push({ ref, info });
        }
      }
      const questions = variantQuestions(plan, checkPlan(plan, context), context.library);
      for (const [ref, id] of Object.entries(picks)) plan = withVariant(plan, ref, id);
      const waiting = questions.filter((q) => picks[q.ref] === undefined);
      if (waiting.length > 0) return { kind: "ask", questions, waiting } as const;
      const verdict = planVerdict(plan, context);
      return {
        kind: "done",
        questions,
        plan,
        verdict,
        picture: checkPicture(plan, verdict, context),
        appliedReplacements,
      } as const;
    } catch {
      return { kind: "unreadable", read: { ok: false, headline: "IGOR could not check this plan.", issues: [], more: 0 } } as const;
    }
  }, [text, picks, replacements, context]);

  const aiText = useMemo(() => {
    if (out.kind !== "done") return null;
    const res = sheetPack("plan", out.verdict.plan, context);
    return res.ok ? res.pack.aiText : null;
  }, [out, context]);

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

  const { verdict, picture, appliedReplacements } = out;
  const plan = verdict.plan; // the plan IGOR would build: the AI's plan after IGOR's fixes
  const tone = picture.tone === "safe" ? "border-[#7fcf6a] bg-[#16221a] text-[#c9e8bf]" : picture.tone === "fixed" ? "border-[#f2b33d] bg-[#221f14] text-[#f6d48a]" : "border-[#e5604d] bg-[#2a1714] text-[#ffd9d2]";

  const replacementMarks: PictureMark[] = appliedReplacements.map(({ ref, info }) => ({
    id: `own-part:${ref}`,
    kind: "changed",
    refs: [ref],
    chip: `Changed: ${info.cardName}`,
    what: `IGOR pointed ${ref} at your saved part ${info.cardName}.`,
    why: "You added this part from your own photos, so IGOR checked the plan with it.",
  }));
  const marks: PictureMark[] = [...replacementMarks, ...picture.marks];
  const selected = marks.find((m) => m.id === picked) ?? marks[0] ?? null;

  // Unknown_Entry blockers that offer "Add this part" (Req 1.1, 9.5).
  const unknownBlockers: Array<{ ref: string; message: string; label: string }> = [];
  const seenUnknown = new Set<string>();
  for (const p of verdict.check.problems) {
    if (p.code !== "PART_NEEDS_IDENTIFY") continue;
    const ref = p.refs[0];
    if (ref === undefined || seenUnknown.has(ref)) continue;
    seenUnknown.add(ref);
    const entry = out.plan.parts.find((part) => part.ref === ref);
    const label = entry?.name ?? ref;
    unknownBlockers.push({ ref, message: p.message, label });
  }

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
  const replacementLines = appliedReplacements.map(
    ({ ref, info }) => `Replaced unknown part ${ref} with your saved part ${info.cardName} (${info.cardId}).`,
  );

  const ready = picture.build.state === "ready";
  return (
    <div className="space-y-3">
      {chooser(out.questions)}
      {sessionNote !== null && (
        <p role="alert" className="rounded-lg border border-[#f2b33d] bg-[#221f14] p-3 text-[14px] text-[#f6d48a]">
          {sessionNote}
        </p>
      )}
      <div className={ready ? "grid gap-3 lg:grid-cols-[minmax(0,1.45fr)_minmax(0,1fr)] lg:grid-rows-[auto_1fr] lg:items-start lg:gap-x-8 lg:gap-y-4" : "max-w-xl space-y-3"}>
        <div className={`rounded-lg border-2 p-3 ${tone} ${ready ? "lg:col-start-2 lg:row-start-1" : ""}`} role="status">
          <p className="text-[19px] leading-snug font-bold lg:text-[22px]" data-testid="verdict-line">{picture.headline}</p>
          {picture.open.map((o, idx) => (
            <p key={`${o}-${idx}`} className="mt-1.5 text-[15px] leading-snug text-[#e9e6dc]">{o}</p>
          ))}
          {picture.openMore > 0 && <p className="mt-1.5 text-[15px] text-[#e9e6dc]">and {picture.openMore} more in the full findings.</p>}
          {picture.notes.map((o) => (
            <p key={o} className="mt-1.5 text-[13px] leading-snug text-[#c9c5b9]" data-testid="quiet-note">Note: {o}</p>
          ))}
          {picture.stillOpen.map((o) => (
            <p key={o} className="mt-1.5 text-[15px] leading-snug text-[#e9e6dc]" data-testid="still-open">Still open: {o}</p>
          ))}
        </div>

        {unknownBlockers.length > 0 && (
          <div className="space-y-3" data-testid="unknown-part-actions">
            {unknownBlockers.map((item) => (
              <div
                key={item.ref}
                className="space-y-2 rounded-lg border border-[#f2b33d]/60 bg-[#181d1b] p-3"
                data-testid={`unknown-part-${item.ref}`}
              >
                <p className="text-[15px] leading-snug text-[#ebe7db]">
                  <span className="font-semibold">{item.ref}</span>
                  {item.label !== item.ref ? ` (${item.label})` : ""}: {item.message}
                </p>
                {addingRef !== item.ref ? (
                  <button
                    type="button"
                    onClick={() => setAddingRef(item.ref)}
                    className={btnSecondary}
                  >
                    Add this part
                  </button>
                ) : (
                  <AddFlowErrorBoundary onReset={() => setAddingRef(null)}>
                    <AddPartFlow
                      aiEnabled={aiEnabled}
                      unknown={unknownEntryInputFor(out.plan, item.ref)}
                      onCancel={() => setAddingRef(null)}
                      onSaved={(card, storageNote) => {
                        if (storageNote !== null) {
                          setSessionNote(storageNote);
                          setSessionCards((prev) => [...prev.filter((c) => c.id !== card.id), card]);
                        }
                        setReplacements((prev) => ({
                          ...prev,
                          [item.ref]: { cardId: card.id, cardName: card.identity.name },
                        }));
                        setAddingRef(null);
                      }}
                    />
                  </AddFlowErrorBoundary>
                )}
              </div>
            ))}
          </div>
        )}

        {picture.build.state === "ready" && (
          <div className="space-y-2 lg:col-start-1 lg:row-span-2 lg:row-start-1">
            <FixedPicture guide={picture.build.guide} plan={plan} library={context.library} marks={marks} selected={selected?.id ?? null} onSelect={setPicked} />
            {note}
          </div>
        )}

        <div className={`space-y-3 ${ready ? "lg:col-start-2 lg:row-start-2" : ""}`}>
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
          {(revision !== null || replacementLines.length > 0) && (
            <div className="border-t border-[#2a322e] pt-4">
              <p className="text-base font-semibold text-[#ebe7db]">
                What IGOR changed{revision !== null ? ` (revision ${revision.rev})` : ""}
              </p>
              <ul className="mt-1 mb-3 list-disc space-y-1 pl-5 text-[15px] text-[#d9d5c9]">
                {replacementLines.map((line) => <li key={line}>{line}</li>)}
                {revision?.changes.map((c, i) => <li key={i}>{c}</li>)}
              </ul>
              {revision !== null && <Report view={revision.after} />}
            </div>
          )}
        </div>
      </details>
        </div>
      </div>
    </div>
  );
}
