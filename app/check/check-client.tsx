"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { acceptFixes, checkPlan } from "../../src/rules";
import type { IGORPlan } from "../../src/parts";
import {
  buildCheckView,
  buildRevisionView,
  parsePlanText,
  variantQuestions,
  withVariant,
} from "../../src/render";
import type { CheckView, FindingCard, VariantQuestion } from "../../src/render";
import { EXAMPLES } from "./examples";
import { context } from "./library";

type Source = { kind: "example"; id: string } | { kind: "paste" } | null;

const SEVERITY_STYLE: Record<FindingCard["severity"], string> = {
  blocker: "border-l-[#e5604d] [--tag:#e5604d]",
  warning: "border-l-[#e8b44a] [--tag:#e8b44a]",
  info: "border-l-[#6d7a80] [--tag:#9aa6ab]",
};

function VerdictLine({ text, buildable }: { text: string; buildable: boolean }) {
  return (
    <p
      className={`text-xl leading-snug font-semibold ${buildable ? "text-[#e9e6dc]" : "text-[#e5604d]"}`}
    >
      {text}
    </p>
  );
}

function Card({ card }: { card: FindingCard }) {
  return (
    <li
      className={`rounded-md border border-[#2a3033] border-l-[6px] bg-[#161a1c] p-4 ${SEVERITY_STYLE[card.severity]}`}
    >
      <p className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <span className="rounded-sm border border-[var(--tag)] px-2 py-0.5 text-sm font-bold text-[var(--tag)]">
          {card.severityWord}
        </span>
        <span className="text-lg font-semibold">{card.title}</span>
      </p>
      {card.why !== null && (
        <p className="mt-2 text-sm leading-relaxed text-[#a9aca4]">
          <span className="font-semibold">What could go wrong: </span>
          {card.why}
        </p>
      )}
      <p className="mt-3 text-base leading-relaxed">{card.message}</p>
      {(card.parts.length > 0 || card.pins.length > 0) && (
        <dl className="mt-3 space-y-1 text-sm text-[#a9aca4]">
          {card.parts.length > 0 && (
            <div className="flex gap-2">
              <dt className="shrink-0">Parts</dt>
              <dd className="font-mono">{card.parts.join(", ")}</dd>
            </div>
          )}
          {card.pins.length > 0 && (
            <div className="flex gap-2">
              <dt className="shrink-0">Pins</dt>
              <dd className="font-mono">{card.pins.join(", ")}</dd>
            </div>
          )}
        </dl>
      )}
      {card.fix !== null && (
        <p className="mt-3 rounded-sm bg-[#1f2417] p-3 text-base">
          <span className="font-bold text-[#e8b44a]">Fix </span>
          {card.fix}
        </p>
      )}
      <details className="mt-3 text-sm text-[#a9aca4]">
        <summary className="cursor-pointer py-1">How IGOR got there</summary>
        <p className="mt-1 leading-relaxed">{card.reason}</p>
        <p className="mt-1 font-mono text-xs">{card.code}</p>
      </details>
    </li>
  );
}

export function Report({ view }: { view: CheckView }) {
  return (
    <div className="space-y-4">
      <VerdictLine text={view.verdict.text} buildable={view.verdict.buildable} />
      {view.unverifiedBanner !== null && (
        <div className="rounded-md border border-[#2a3033] p-3 text-sm leading-relaxed text-[#a9aca4]">
          <p>{view.unverifiedBanner}</p>
          <details className="mt-1">
            <summary className="cursor-pointer py-1">Which parts</summary>
            <ul className="mt-1 list-disc pl-5 font-mono text-xs">
              {view.unverifiedParts.map((id) => (
                <li key={id}>{id}</li>
              ))}
            </ul>
          </details>
        </div>
      )}
      {view.cards.length === 0 ? (
        <p className="text-base text-[#a9aca4]">Nothing found. The plan is clean.</p>
      ) : (
        <ul className="space-y-3">
          {view.cards.map((c, i) => (
            <Card key={`${c.code}-${i}`} card={c} />
          ))}
        </ul>
      )}
    </div>
  );
}

export function VariantChooser({
  question,
  chosen,
  onChoose,
}: {
  question: VariantQuestion;
  chosen: string | undefined;
  onChoose: (variantId: string) => void;
}) {
  return (
    <fieldset className="rounded-md border border-[#e8b44a] p-4">
      <legend className="px-2 text-lg font-semibold">Which {question.label} do you have?</legend>
      <p className="text-sm text-[#a9aca4]">
        Look at the part in your hand and pick the one that matches. IGOR checks the plan again.
      </p>
      <div className="mt-3 grid gap-2">
        {question.choices.map((c) => {
          const on = chosen === c.id;
          return (
            <label
              key={c.id}
              className={`flex min-h-14 cursor-pointer items-start gap-3 rounded-md border px-4 py-3 ${
                on ? "border-[#e8b44a] bg-[#1f2417]" : "border-[#2a3033] bg-[#161a1c]"
              }`}
            >
              <input
                type="radio"
                name={`variant-${question.ref}`}
                value={c.id}
                checked={on}
                onChange={() => onChoose(c.id)}
                className="mt-1.5 h-5 w-5"
              />
              <span>
                <span className="block text-base font-semibold">{c.name}</span>
                <span className="block text-sm text-[#a9aca4]">{c.fact}</span>
                {c.extras.map((x) => (
                  <span key={x} className="block text-sm text-[#a9aca4]">
                    {x}
                  </span>
                ))}
              </span>
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}

export default function CheckClient() {
  const [source, setSource] = useState<Source>(null);
  const [text, setText] = useState("");
  const [applied, setApplied] = useState(false);
  const [picks, setPicks] = useState<Record<string, string>>({});

  const outcome = useMemo(() => {
    if (source === null) return null;
    let plan: IGORPlan;
    if (source.kind === "example") {
      const ex = EXAMPLES.find((e) => e.id === source.id);
      if (ex === undefined) return null;
      plan = ex.plan as IGORPlan;
    } else {
      const parsed = parsePlanText(text, context.validator);
      if (!parsed.ok) return { kind: "errors", errors: parsed.errors } as const;
      plan = parsed.plan;
    }
    // Questions come from the plan as given; the picks are written into a copy.
    const questions = variantQuestions(plan, checkPlan(plan, context), context.library);
    for (const [ref, id] of Object.entries(picks)) plan = withVariant(plan, ref, id);
    const result = checkPlan(plan, context);
    const view = buildCheckView(plan, result, context.library);
    const revision = view.hasFixes
      ? buildRevisionView(result, acceptFixes(plan, context), context.library)
      : null;
    return { kind: "report", view, revision, questions } as const;
  }, [source, text, picks]);

  const choose = (s: Source) => {
    setSource(s);
    setApplied(false);
    setPicks({});
  };

  return (
    <main className="mx-auto w-full max-w-xl px-4 pt-6 pb-16">
      <Link href="/" className="text-sm text-[#a9aca4] underline underline-offset-4">
        IGOR
      </Link>
      <h1 className="mt-2 text-3xl font-bold tracking-tight">Check a plan</h1>
      <p className="mt-2 text-base leading-relaxed text-[#a9aca4]">
        Pick an example or paste a plan. Rules read the part data and report. Nothing leaves
        your browser.
      </p>

      <div className="mt-5 grid gap-2">
        {EXAMPLES.map((ex) => {
          const on = source?.kind === "example" && source.id === ex.id;
          return (
            <button
              key={ex.id}
              type="button"
              aria-pressed={on}
              onClick={() => choose({ kind: "example", id: ex.id })}
              className={`min-h-14 rounded-md border px-4 py-3 text-left ${
                on ? "border-[#e8b44a] bg-[#1f2417]" : "border-[#2a3033] bg-[#161a1c]"
              }`}
            >
              <span className="block text-lg font-semibold">{ex.title}</span>
              <span className="block text-sm text-[#a9aca4]">{ex.description}</span>
            </button>
          );
        })}
      </div>

      <div className="mt-5">
        <label htmlFor="plan-json" className="text-base font-semibold">
          Or paste an IGOR Plan (JSON)
        </label>
        <textarea
          id="plan-json"
          value={text}
          onChange={(e) => setText(e.target.value)}
          rows={6}
          spellCheck={false}
          className="mt-2 w-full rounded-md border border-[#2a3033] bg-[#0b0d0e] p-3 font-mono text-sm"
        />
        <button
          type="button"
          onClick={() => choose({ kind: "paste" })}
          className="mt-2 min-h-12 rounded-md bg-[#e8b44a] px-5 text-base font-bold text-[#14110a]"
        >
          Check pasted plan
        </button>
      </div>

      <section className="mt-8" aria-live="polite">
        {outcome === null ? null : outcome.kind === "errors" ? (
          <div className="space-y-2">
            <p className="text-xl font-semibold text-[#e5604d]">This plan could not be read.</p>
            <ul className="list-disc space-y-1 pl-5 font-mono text-sm leading-relaxed">
              {outcome.errors.map((e, i) => (
                <li key={i}>{e}</li>
              ))}
            </ul>
          </div>
        ) : (
          <div className="space-y-6">
            <h2 className="text-2xl font-bold">{outcome.view.title}</h2>
            {outcome.questions.map((q) => (
              <VariantChooser
                key={q.ref}
                question={q}
                chosen={picks[q.ref]}
                onChoose={(id) => {
                  setPicks({ ...picks, [q.ref]: id });
                  setApplied(false);
                }}
              />
            ))}
            <Report view={outcome.view} />
            {outcome.revision !== null && !applied && (
              <button
                type="button"
                onClick={() => setApplied(true)}
                className="min-h-14 w-full rounded-md bg-[#e8b44a] px-5 text-lg font-bold text-[#14110a]"
              >
                Apply fixes
              </button>
            )}
            {outcome.revision !== null && applied && (
              <div className="space-y-4 border-t border-[#2a3033] pt-6">
                <h2 className="text-2xl font-bold">Revision {outcome.revision.rev}</h2>
                <div>
                  <p className="text-base font-semibold">What changed</p>
                  <ul className="mt-1 list-disc space-y-1 pl-5 text-base">
                    {outcome.revision.changes.map((c, i) => (
                      <li key={i}>{c}</li>
                    ))}
                  </ul>
                </div>
                <p className="text-sm text-[#a9aca4]">Before: {outcome.revision.before.text}</p>
                <Report view={outcome.revision.after} />
              </div>
            )}
          </div>
        )}
      </section>
    </main>
  );
}
