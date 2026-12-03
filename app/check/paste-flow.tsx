"use client";

import Link from "next/link";
import { Component, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import { checkPlan } from "../../src/rules";
import type { IGORPartCard, IGORPlan } from "../../src/parts";
import { buildCheckView, buildRevisionView } from "../../src/render";
import { checkPicture } from "../../src/render/check-picture";
import type { PictureMark } from "../../src/render/check-picture";
import { planVerdict, readPastedPlan } from "../../src/render/plan-verdict";
import { resolveDefaultVariants, variantQuestions, withVariant } from "../../src/render/variant-choice";
import { AddPartFlow } from "../parts/add-flow";
import { saveOwnCard } from "../../src/ownparts";
import { AiProgress } from "./ai-progress";
import { AiRefusalBox } from "./ai-refusal";
import { Report } from "./check-client";
import { EXAMPLES } from "./examples";
import { baseContext, notifyMyPartsChanged, useLibraryContext, withExtraOwnCards } from "./library";
import { linkCardOffers, linkCardSentence, NO_INFLATE_SENTENCE, PARTS_UNREADABLE_SENTENCE } from "./link-parts";
import type { LinkPartsState } from "./link-parts";
import { CopyPromptButton, ProjectBox, btnPrimary, btnSecondary } from "./project-box";
import {
  replaceUnknownWithRemap,
  unknownEntryInputFor,
} from "./replace-unknown";
import type { UnmappedPinQuestion } from "./replace-unknown";
import { tryOpenSheetsForPlan } from "./sheet-handoff";
import { decodePlanLink } from "../../src/connect/plan-link";
import { canStreamInflate, decodePartsLink, splitPlanLinkHash, streamInflateRaw } from "../../src/connect/parts-link";

const PLAN_HASH = "#plan=";
const SESSION_ONLY_FALLBACK = "IGOR could not save this. It will be gone when you close this page.";

function todayIsoDate(): string {
  const now = new Date();
  return `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, "0")}-${String(now.getUTCDate()).padStart(2, "0")}`;
}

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
    for (const q of variantQuestions(p, checkPlan(p, baseContext), baseContext.library)) if (q.choices[0] !== undefined) p = withVariant(p, q.ref, q.choices[0].id, baseContext.library);
    return checkPicture(p, planVerdict(p, baseContext), baseContext).build.state === "ready";
  } catch {
    return false;
  }
}

export default function PasteFlow({
  prompt,
  aiEnabled = false,
  onNavigateToSheets,
}: {
  prompt: string | null;
  aiEnabled?: boolean;
  onNavigateToSheets?: () => void;
}) {
  const context = useLibraryContext();
  const [project, setProject] = useState("");
  const [projectError, setProjectError] = useState<string | null>(null);
  const projectRef = useRef<HTMLTextAreaElement | null>(null);
  const [aiStartedAt, setAiStartedAt] = useState<number>(0);
  const [text, setText] = useState("");
  const [submitted, setSubmitted] = useState<string | null>(null);
  const [openingSheets, setOpeningSheets] = useState(false);
  // Part cards carried by the link this page was opened with, for that link's plan text only.
  const [linkParts, setLinkParts] = useState<{ planText: string; state: LinkPartsState } | null>(null);
  const [problem, setProblem] = useState<
    | { kind: "paste"; words: string; chat: boolean }
    | { kind: "ai-refusal"; text: string }
    | null
  >(null);
  // Next.js keeps this page (hidden) after the person moves on to the sheets. This cleanup runs as the
  // page is hidden, so coming back shows the paste form again and not the last run's progress card.
  useLayoutEffect(() => {
    return () => setOpeningSheets(false);
  }, []);
  // Only examples the bench can set out are offered (decided by the planner, not by a list of ids).
  const examples = useMemo(() => EXAMPLES.filter((ex) => benchCanSetOut(ex.plan)), []);

  const requireProject = () => {
    setProjectError("Say what you want to build first.");
    projectRef.current?.focus();
  };

  /**
   * Reads the text first: a text with no plan stays on this screen with one sentence;
   * a plan with zero blockers after automatic fixes and default versions goes straight
   * to /sheets/plan; a plan with remaining blockers stays here to show only the blockers.
   */
  const submit = (t: string, startedAt?: number, fromAiRoute = false): boolean => {
    const read = readPastedPlan(t, context.validator);
    if (read.ok) {
      setProblem(null);
      const outcome = tryOpenSheetsForPlan(read.plan, context, [], onNavigateToSheets);
      if (outcome.navigated) {
        setSubmitted(null);
        setAiStartedAt(startedAt ?? Date.now());
        setOpeningSheets(true);
        return true;
      }
      setOpeningSheets(false);
      setSubmitted(t);
      return false;
    }
    if (read.headline.startsWith("IGOR could not find a plan")) {
      if (fromAiRoute && t.trim() !== "") {
        setProblem({ kind: "ai-refusal", text: t });
        return false;
      }
      const chat = looksLikeChatAnswer(t);
      setProblem({
        kind: "paste",
        chat,
        words: chat
          ? "This looks like a normal chat answer. Ask the AI again with the IGOR prompt so IGOR can read it."
          : "IGOR could not find a plan in that text: paste the AI's whole answer, which starts with { once it was written with the IGOR prompt.",
      });
      return false;
    }
    setProblem({
      kind: "paste",
      chat: false,
      words: `${read.headline} ${read.issues[0] ?? ""}`.trim(),
    });
    return false;
  };

  // A link that carries a plan (#plan=...) is turned into the text a person would have pasted and
  // handed to the same submit() as the "Check it" button. Runs once; no check is added or skipped.
  // A link may also carry part cards (&parts=...). They are read after the plan, never change how the plan is read,
  // and are only offered in the box of an unknown part (see link-parts.ts); unreadable cards give one sentence.
  const openPlanLink = (hash: string): void => {
    window.history.replaceState(window.history.state, "", window.location.pathname + window.location.search);
    const split = splitPlanLinkHash(hash) ?? { plan: hash.slice(PLAN_HASH.length), parts: null };
    const decoded = decodePlanLink(split.plan);
    if (!decoded.ok) {
      setProblem({
        kind: "paste",
        chat: false,
        words:
          "IGOR could not read the plan in that link. It may have been cut short when it was copied. You can paste the plan below instead.",
      });
    } else {
      const planText = JSON.stringify(decoded.plan);
      if (split.parts !== null) {
        const partsText = split.parts;
        if (!canStreamInflate()) {
          setLinkParts({ planText, state: { kind: "unreadable", sentence: NO_INFLATE_SENTENCE } });
        } else {
          setLinkParts({ planText, state: { kind: "loading" } });
          void decodePartsLink(partsText, streamInflateRaw).then((r) => {
            setLinkParts((cur) =>
              cur === null || cur.planText !== planText
                ? cur
                : { planText, state: r.ok ? { kind: "read", cards: r.cards } : { kind: "unreadable", sentence: PARTS_UNREADABLE_SENTENCE } },
            );
          });
        }
      }
      setText(JSON.stringify(decoded.plan, null, 2));
      submit(planText);
    }
  };
  useLayoutEffect(() => {
    const hash = window.location.hash;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- reads the address once on mount (an outside value) and must act at once, like a paste
    if (hash.startsWith(PLAN_HASH)) openPlanLink(hash);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs once on mount by design
  }, []);

  if (openingSheets) {
    return (
      <main className="mx-auto flex w-full max-w-xl flex-col gap-4 px-4 pt-3 pb-8 lg:max-w-3xl lg:px-8 lg:pt-6">
        <Top
          right={
            <button
              type="button"
              onClick={() => setOpeningSheets(false)}
              className="min-h-10 text-[15px] text-[#9ba39c] underline underline-offset-4"
            >
              Paste another plan
            </button>
          }
        />
        <div
          data-testid="opening-sheets"
          className="space-y-3 rounded-xl border border-[#3a443f] bg-[#151a18] p-5"
        >
          <AiProgress
            job="plan"
            stage="drawing"
            startedAt={aiStartedAt}
            testId="ai-drawing"
          />
          <Link href="/sheets/plan" className={btnPrimary}>
            Get the wiring sheets
          </Link>
        </div>
      </main>
    );
  }

  if (submitted !== null) {
    return (
      <main className="mx-auto flex w-full max-w-xl flex-col gap-3 px-4 pt-3 pb-8 lg:max-w-3xl lg:px-8 lg:pt-6">
        <Top
          right={
            <button
              type="button"
              onClick={() => {
                setLinkParts(null);
                setSubmitted(null);
              }}
              className="min-h-10 text-[15px] text-[#9ba39c] underline underline-offset-4"
            >
              Paste another plan
            </button>
          }
        />
        {linkParts !== null && linkParts.planText === submitted && linkParts.state.kind === "unreadable" && (
          <p role="alert" className="rounded-lg border border-[#f2b33d] bg-[#221f14] p-3 text-[14px] text-[#f6d48a]" data-testid="link-parts-note">
            {linkParts.state.sentence}
          </p>
        )}
        <BlockerResult
          key={submitted}
          text={submitted}
          linkParts={linkParts !== null && linkParts.planText === submitted ? linkParts.state : undefined}
          aiEnabled={aiEnabled}
          onNavigateToSheets={onNavigateToSheets}
          onHandedOff={() => {
            setSubmitted(null);
            setAiStartedAt(Date.now());
            setOpeningSheets(true);
          }}
        />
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
          <ProjectBox
            prompt={prompt}
            aiEnabled={aiEnabled}
            project={project}
            onProjectChange={setProject}
            projectError={projectError}
            onProjectErrorChange={setProjectError}
            projectRef={projectRef}
            stepNumber="1"
            onBeforeAiRequest={() => setProblem(null)}
            onAiAnswer={(answer, startedAt) => {
              setLinkParts(null);
              setText(answer);
              return submit(answer, startedAt, true);
            }}
          />
          {problem !== null && problem.kind === "ai-refusal" && (
            <AiRefusalBox kind="plan" text={problem.text} testId="ai-plan-refusal" />
          )}
          <p className="text-[16px] leading-snug text-[#ebe7db]"><span className="mr-2 font-bold text-[#f2b33d]">2</span>Paste its answer here.</p>
          <label htmlFor="paste-plan" className="sr-only">The AI&apos;s answer</label>
          <textarea
            id="paste-plan"
            value={text}
            onChange={(e) => {
              setText(e.target.value);
              setProblem(null);
              setLinkParts(null);
            }}
            rows={5}
            spellCheck={false}
            placeholder="Paste the whole answer here. IGOR finds the plan in it."
            className="w-full rounded-lg border border-[#2a3033] bg-[#0b0d0e] p-3 font-mono text-[13px] text-[#ebe7db] placeholder:font-sans placeholder:text-[#6f7872] lg:min-h-48"
          />
          {problem !== null && problem.kind === "paste" && (
            <div className="space-y-2 rounded-lg border-2 border-[#e5604d] bg-[#2a1714] p-3" role="alert">
              <p className="text-[15px] leading-snug text-[#ffd9d2]">{problem.words}</p>
              {problem.chat && (
                <CopyPromptButton
                  prompt={prompt}
                  project={project}
                  onEmptyProject={requireProject}
                  label={copyLabel}
                  className="min-h-11 rounded-lg border-2 border-[#f2b33d] px-4 text-[15px] font-bold text-[#f2b33d]"
                />
              )}
            </div>
          )}
          <button
            type="button"
            onClick={() => {
              setLinkParts(null);
              submit(text);
            }}
            className={btnPrimary}
          >
            Check it
          </button>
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
                    setLinkParts(null);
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

interface ReplacementInfo {
  cardId: string;
  cardName: string;
}

function applyAllReplacements(
  basePlan: IGORPlan,
  replacements: Readonly<Record<string, ReplacementInfo>>,
  manualPinMaps: Readonly<Record<string, Record<string, string>>>,
  library: typeof baseContext.library,
): {
  plan: IGORPlan;
  appliedReplacements: Array<{ ref: string; info: ReplacementInfo }>;
  unmapped: UnmappedPinQuestion[];
} {
  let plan = basePlan;
  const appliedReplacements: Array<{ ref: string; info: ReplacementInfo }> = [];
  const unmapped: UnmappedPinQuestion[] = [];
  for (const [ref, info] of Object.entries(replacements)) {
    // Apply a replacement only while that Own_Card is still in the merged library (Req 9.7).
    if (library.partCards.has(info.cardId)) {
      const res = replaceUnknownWithRemap(plan, ref, info.cardId, {
        library,
        manualPinMap: manualPinMaps[ref],
      });
      plan = res.plan;
      appliedReplacements.push({ ref, info });
      unmapped.push(...res.unmapped);
    }
  }
  return { plan, appliedReplacements, unmapped };
}

/**
 * Shown on /check (and inline on home if an AI answer has blockers) ONLY when blockers
 * remain after automatic fixes and default versions (FIX-ROUND-2 item 1).
 */
export function BlockerResult({
  text,
  linkParts,
  aiEnabled = false,
  onNavigateToSheets,
  onHandedOff,
}: {
  text: string;
  /** Part cards carried by the link this plan came from, if any. */
  linkParts?: LinkPartsState;
  aiEnabled?: boolean;
  onNavigateToSheets?: () => void;
  onHandedOff: () => void;
}) {
  const libContext = useLibraryContext();
  const [picked, setPicked] = useState<string | null>(null);
  const [replacements, setReplacements] = useState<Record<string, ReplacementInfo>>({});
  const [manualPinMaps, setManualPinMaps] = useState<Record<string, Record<string, string>>>({});
  const [sessionCards, setSessionCards] = useState<IGORPartCard[]>([]);
  const [sessionNote, setSessionNote] = useState<string | null>(null);
  const [addingRef, setAddingRef] = useState<string | null>(null);
  const [linkSaveError, setLinkSaveError] = useState<{ ref: string; note: string } | null>(null);
  const [draftedOn] = useState(todayIsoDate);

  const context = useMemo(
    () => withExtraOwnCards(libContext, sessionCards),
    [libContext, sessionCards],
  );

  const savedOwnCards = useMemo(
    () =>
      [...context.library.partCards.values()]
        .map((e) => e.card)
        .filter((c) => c.trust.origin === "user-import"),
    [context.library],
  );

  const out = useMemo(() => {
    const read = readPastedPlan(text, context.validator);
    if (!read.ok) return { kind: "unreadable", read } as const;
    try {
      const { plan, appliedReplacements, unmapped } = applyAllReplacements(
        read.plan,
        replacements,
        manualPinMaps,
        context.library,
      );
      const { plan: withDefaults } = resolveDefaultVariants(plan, context);
      const verdict = planVerdict(withDefaults, context);
      return {
        kind: "done",
        originalPlan: read.plan,
        rawPlan: plan,
        plan: withDefaults,
        verdict,
        picture: checkPicture(withDefaults, verdict, context),
        appliedReplacements,
        unmapped,
      } as const;
    } catch {
      return {
        kind: "unreadable",
        read: { ok: false, headline: "IGOR could not check this plan.", issues: [], more: 0 },
      } as const;
    }
  }, [text, replacements, manualPinMaps, context]);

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

  const { verdict, picture, appliedReplacements, unmapped } = out;

  const unmappedEndpoints = new Set(unmapped.map((q) => `${q.ref}.${q.oldPin}`));
  const unmappedRefs = new Set(unmapped.map((q) => q.ref));
  const unmappedProblemMessages = new Set<string>();
  const nonUnmappedBlockers = (verdict.accepted?.result ?? verdict.check).problems.filter((p) => {
    if (p.severity !== "blocker") return false;
    const isUnmappedPin =
      p.code === "ENDPOINT_UNKNOWN" &&
      p.endpoints.length > 0 &&
      p.endpoints.every((ep) => unmappedEndpoints.has(ep));
    const isUnconnectedDueToUnmapped =
      p.code === "PIN_UNCONNECTED" &&
      p.refs.length > 0 &&
      p.refs.every((r) => unmappedRefs.has(r));
    if (isUnmappedPin || isUnconnectedDueToUnmapped) {
      unmappedProblemMessages.add(p.message);
      return false;
    }
    return true;
  });
  const onlyUnmappedRemaining = unmapped.length > 0 && nonUnmappedBlockers.length === 0;

  const visibleHeadline = onlyUnmappedRemaining
    ? unmapped.length === 1
      ? "One quick question about your part's pins."
      : `${unmapped.length} quick questions about your part's pins.`
    : picture.headline;
  const visibleOpen = onlyUnmappedRemaining
    ? []
    : picture.openItems.filter((item) => !unmappedProblemMessages.has(item.text));
  const visibleStillOpen = onlyUnmappedRemaining
    ? []
    : picture.stillOpen.filter((line) => !unmappedProblemMessages.has(line));

  const tone = onlyUnmappedRemaining
    ? "border-[#f2b33d] bg-[#221f14] text-[#f6d48a]"
    : picture.tone === "safe"
      ? "border-[#7fcf6a] bg-[#16221a] text-[#c9e8bf]"
      : picture.tone === "fixed"
        ? "border-[#f2b33d] bg-[#221f14] text-[#f6d48a]"
        : "border-[#e5604d] bg-[#2a1714] text-[#ffd9d2]";

  const applyCardReplacement = (
    targetRef: string,
    card: IGORPartCard,
    storageNote: string | null = null,
  ) => {
    const nextSessionCards =
      storageNote !== null
        ? [...sessionCards.filter((c) => c.id !== card.id), card]
        : sessionCards;
    if (storageNote !== null) {
      setSessionNote(storageNote);
      setSessionCards(nextSessionCards);
    }
    const nextReplacements: Record<string, ReplacementInfo> = {
      ...replacements,
      [targetRef]: { cardId: card.id, cardName: card.identity.name },
    };
    const nextManualPinMaps: Record<string, Record<string, string>> = {
      ...manualPinMaps,
      [targetRef]: {},
    };
    setReplacements(nextReplacements);
    setManualPinMaps(nextManualPinMaps);
    setAddingRef(null);

    const nextContext = withExtraOwnCards(libContext, [
      ...nextSessionCards.filter((c) => c.id !== card.id),
      card,
    ]);
    const applied = applyAllReplacements(
      out.originalPlan,
      nextReplacements,
      nextManualPinMaps,
      nextContext.library,
    );
    if (applied.unmapped.length > 0) return;

    const outcome = tryOpenSheetsForPlan(
      applied.plan,
      nextContext,
      applied.appliedReplacements.map(({ ref, info }) => ({
        ref,
        cardId: info.cardId,
        cardName: info.cardName,
      })),
      onNavigateToSheets,
    );
    if (outcome.navigated) {
      onHandedOff();
    }
  };

  const choosePinMapping = (targetRef: string, oldPin: string, targetPinId: string) => {
    const nextManualPinMaps: Record<string, Record<string, string>> = {
      ...manualPinMaps,
      [targetRef]: {
        ...(manualPinMaps[targetRef] ?? {}),
        [oldPin]: targetPinId,
      },
    };
    setManualPinMaps(nextManualPinMaps);

    const applied = applyAllReplacements(
      out.originalPlan,
      replacements,
      nextManualPinMaps,
      context.library,
    );
    if (applied.unmapped.length > 0) return;

    const outcome = tryOpenSheetsForPlan(
      applied.plan,
      context,
      applied.appliedReplacements.map(({ ref, info }) => ({
        ref,
        cardId: info.cardId,
        cardName: info.cardName,
      })),
      onNavigateToSheets,
    );
    if (outcome.navigated) {
      onHandedOff();
    }
  };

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

  // Cards the link carries, offered only in the box of an unknown part whose id they have (link-parts.ts).
  const linkOffers =
    linkParts?.kind === "read"
      ? linkCardOffers(
          out.originalPlan,
          unknownBlockers.map((u) => u.ref),
          linkParts.cards,
          context.library,
          context.validator,
          draftedOn,
          new Set(baseContext.library.partCards.keys()),
        )
      : new Map<string, never>();

  // "Use the card from this link": saved exactly as the "Save part" button of "Add this part" saves a part.
  const takeLinkCard = (targetRef: string, card: IGORPartCard) => {
    setLinkSaveError(null);
    try {
      const res = saveOwnCard(card, libContext.validator);
      if (res.ok) {
        notifyMyPartsChanged();
        applyCardReplacement(targetRef, card, null);
        return;
      }
      if (res.note.includes("gone when you close this page")) {
        applyCardReplacement(targetRef, card, res.note);
        return;
      }
      setLinkSaveError({ ref: targetRef, note: res.note });
    } catch {
      applyCardReplacement(targetRef, card, SESSION_ONLY_FALLBACK);
    }
  };

  const before = buildCheckView(out.plan, verdict.check, context.library);
  const revision =
    verdict.accepted === null
      ? null
      : buildRevisionView(verdict.check, verdict.accepted, context.library);
  const replacementLines = appliedReplacements.map(
    ({ ref, info }) =>
      `Replaced unknown part ${ref} with your saved part ${info.cardName} (${info.cardId}).`,
  );

  return (
    <div className="space-y-3" data-testid="check-blockers">
      {sessionNote !== null && (
        <p role="alert" className="rounded-lg border border-[#f2b33d] bg-[#221f14] p-3 text-[14px] text-[#f6d48a]">
          {sessionNote}
        </p>
      )}
      <div className={`rounded-lg border-2 p-3 ${tone}`} role="status">
        <p className="text-[19px] leading-snug font-bold lg:text-[22px]" data-testid="verdict-line">
          {visibleHeadline}
        </p>
        {visibleOpen.map((item) => (
          <div key={item.text} className="mt-1.5 text-[15px] leading-snug text-[#e9e6dc]" data-testid="open-item">
            <p>{item.text}</p>
            {/* One explanation shared by several findings is said once, then the parts it is about. */}
            {item.count > 1 && item.parts.length > 0 && (
              <p className="mt-0.5" data-testid="open-item-parts">
                {item.parts.length === 1 ? "Part" : "Parts"}: {item.parts.join(", ")}.
              </p>
            )}
          </div>
        ))}
        {!onlyUnmappedRemaining && picture.openMore > 0 && (
          <p className="mt-1.5 text-[15px] text-[#e9e6dc]">and {picture.openMore} more in the full findings.</p>
        )}
        {visibleStillOpen.map((o) => (
          <p key={o} className="mt-1.5 text-[15px] leading-snug text-[#e9e6dc]" data-testid="still-open">
            Still open: {o}
          </p>
        ))}
      </div>

      {unmapped.length > 0 && (
        <div className="space-y-3" data-testid="unmapped-pin-questions">
          {unmapped.map((q) => (
            <div
              key={`${q.ref}.${q.oldPin}`}
              className="space-y-2 rounded-lg border border-[#f2b33d]/70 bg-[#181d1b] p-3"
              data-testid={`unmapped-pin-${q.ref}-${q.oldPin}`}
            >
              <p className="text-[15px] leading-snug font-semibold text-[#ebe7db]">
                Which pin on {q.partName} ({q.ref}) matches <span className="font-mono text-[#f2b33d]">{q.oldPin}</span>?
              </p>
              <div className="flex flex-wrap gap-2">
                {q.choices.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => choosePinMapping(q.ref, q.oldPin, c.id)}
                    className="min-h-11 rounded-lg border border-[#f2b33d] px-3 text-[14px] font-semibold text-[#ebe7db] hover:bg-[#2b2412]"
                  >
                    {c.label} ({c.roleLabel})
                  </button>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}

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
                <div className="space-y-2">
                  {(() => {
                    const offer = linkOffers.get(item.ref);
                    if (offer === undefined) return null;
                    if (!offer.ok) {
                      return (
                        <p className="text-[15px] leading-snug text-[#f6d48a]" data-testid={`link-card-unusable-${item.ref}`}>
                          The card in this link could not be used. {offer.reason}
                        </p>
                      );
                    }
                    return (
                      <div className="space-y-2" data-testid={`link-card-${item.ref}`}>
                        <p className="text-[15px] leading-snug text-[#ebe7db]">{linkCardSentence(offer.draftedBy)}</p>
                        <button
                          type="button"
                          onClick={() => takeLinkCard(item.ref, offer.card)}
                          className="min-h-11 rounded-lg bg-[#f2b33d] px-3 text-[14px] font-bold text-[#1a1405] hover:bg-[#f7c560]"
                        >
                          Use the card from this link
                        </button>
                        {linkSaveError !== null && linkSaveError.ref === item.ref && (
                          <p role="alert" className="text-[14px] text-[#ffd9d2]">{linkSaveError.note}</p>
                        )}
                      </div>
                    );
                  })()}
                  {savedOwnCards.length > 0 && (
                    <div className="flex flex-wrap gap-2" data-testid={`saved-own-picks-${item.ref}`}>
                      {savedOwnCards.map((card) => (
                        <button
                          key={card.id}
                          type="button"
                          onClick={() => applyCardReplacement(item.ref, card, null)}
                          className="min-h-11 rounded-lg bg-[#f2b33d] px-3 text-[14px] font-bold text-[#1a1405] hover:bg-[#f7c560]"
                        >
                          Use saved part: {card.identity.name}
                        </button>
                      ))}
                    </div>
                  )}
                  <button
                    type="button"
                    onClick={() => setAddingRef(item.ref)}
                    className={btnSecondary}
                  >
                    Add this part
                  </button>
                </div>
              ) : (
                <AddFlowErrorBoundary onReset={() => setAddingRef(null)}>
                  <AddPartFlow
                    aiEnabled={aiEnabled}
                    unknown={unknownEntryInputFor(out.plan, item.ref)}
                    onCancel={() => setAddingRef(null)}
                    onSaved={(card, storageNote) => applyCardReplacement(item.ref, card, storageNote)}
                  />
                </AddFlowErrorBoundary>
              )}
            </div>
          ))}
        </div>
      )}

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
  );
}
