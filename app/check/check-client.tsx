"use client";

import Link from "next/link";
import type { CheckView, FindingCard, VariantQuestion } from "../../src/render";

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
      <p className="text-sm text-[#9ba39c]">
        <Link href="/parts" className="underline underline-offset-4 hover:text-[#ebe7db]">
          Manage your own parts in My parts
        </Link>
      </p>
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
