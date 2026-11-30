"use client";
/**
 * /make: the door for "I have these parts". One screen: tap the parts you have, check or change the
 * sentence IGOR wrote ("When ... then ..."), read what IGOR adds, press Build it.
 * Every offer comes from the cards, the rules and the planner (`verdict.ts`); nothing here names a part.
 */
import Link from "next/link";
import { useDeferredValue, useEffect, useMemo, useState } from "react";
import { behaviourOptions } from "../../src/compose";
import type { Choices } from "../../src/compose";
import { GUIDE_PLAN_KEY } from "../../src/render/build-link";
import { useLibraryContext } from "../check/library";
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

export default function MakeClient() {
  const context = useLibraryContext();
  const [choices, setChoices] = useState<Choices>(EMPTY);
  const [openRef, setOpenRef] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ name: string; why: string; tone?: "error" | "neutral"; linkToCheck?: boolean } | null>(null);
  const [copied, setCopied] = useState(false);
  const [showSpares, setShowSpares] = useState(false);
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
          <div className="mt-2">
            <Sentences choices={choices} opts={opts} onChange={change} />
          </div>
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
