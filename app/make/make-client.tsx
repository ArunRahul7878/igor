"use client";
/**
 * /make: the third door into IGOR. Pick the parts you have, say what they should do, and IGOR writes
 * the plan. Three moves on one screen; every change plans again on the spot.
 */
import Link from "next/link";
import { useDeferredValue, useEffect, useMemo, useState } from "react";
import type { ReactNode } from "react";
import { behaviourOptions, makePlan } from "../../src/compose";
import type { Choices } from "../../src/compose";
import { GUIDE_PLAN_KEY } from "../../src/render/build-link";
import { context } from "../check/library";
import { Result } from "./result";
import { Sentences } from "./sentences";
import { Shelf, Spares, YourParts } from "./shelf";
import { viewOf, planJson } from "./plan-view";
import { EMPTY, addPart, removePart, setVariant } from "./state";

/** The one board IGOR knows. */
const BOARD_ID = "esp32-devkit-v1-30pin";
const profile = context.library.boardProfiles.get(BOARD_ID)?.board;

function Move({ n, title, hint, children }: { n: number; title: string; hint?: string; children: ReactNode }) {
  return (
    <section className="rounded-2xl border border-[#2a322e] bg-[#161b19] p-3.5 sm:p-4" aria-labelledby={`move-${String(n)}`}>
      <h2 id={`move-${String(n)}`} className="flex items-center gap-2.5 text-xl font-bold tracking-tight text-[#ebe7db]">
        <span className="flex h-7 w-7 items-center justify-center rounded-full bg-[#f2b33d] text-[15px] font-bold text-[#1a1405]">{n}</span>
        {title}
      </h2>
      {hint !== undefined && <p className="mt-1 text-[15px] text-[#9ba39c]">{hint}</p>}
      <div className="mt-3">{children}</div>
    </section>
  );
}

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

export default function MakeClient() {
  const [choices, setChoices] = useState<Choices>(EMPTY);
  const [openRef, setOpenRef] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [showSpares, setShowSpares] = useState(false);
  const library = context.library;

  const settled = useDeferredValue(choices);
  const opts = useMemo(() => behaviourOptions(choices.parts, library), [choices.parts, library]);
  const view = useMemo(() => viewOf(makePlan(settled, context, BOARD_ID), context), [settled]);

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
  };

  if (profile === undefined) return <p className="p-6 text-lg text-[#e5604d]">The board profile is missing.</p>;

  return (
    <main className="mx-auto w-full max-w-6xl px-4 pt-4 pb-12 sm:px-6">
      <header className="flex items-baseline gap-3">
        <Link href="/" className="text-2xl font-bold tracking-tight text-[#ebe7db]">IGOR</Link>
        <span className="text-sm text-[#9ba39c]">start from the parts you have</span>
      </header>
      <h1 className="mt-3 text-[22px] leading-[1.25] font-semibold tracking-tight text-[#ebe7db] sm:text-3xl">
        Pick your parts, say what they should do. <span className="text-[#f2b33d]">IGOR plans the wiring.</span>
      </h1>

      <div className="mt-5 grid gap-4 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)] lg:items-start">
        <div className="grid gap-4">
          <Move n={1} title="What do you have?" hint="Tap a part to add it. Tap again for a second one.">
            <Shelf
              library={library}
              board={BOARD_ID}
              choices={choices}
              onAdd={(part) => {
                const next = addPart(choices, library, part);
                change(next);
                const added = next.parts[next.parts.length - 1];
                const card = library.partCards.get(part)?.card;
                if (next !== choices && added !== undefined && (card?.variants ?? []).length > 1) setOpenRef(added.ref);
              }}
              onRemoveOne={(ref) => change(removePart(choices, ref))}
            />
            <div className="mt-3">
              <YourParts
                library={library}
                board={BOARD_ID}
                choices={choices}
                openRef={openRef}
                onOpen={setOpenRef}
                onPick={(ref, v) => {
                  change(setVariant(choices, ref, v));
                  setOpenRef(null);
                }}
                onRemove={(ref) => change(removePart(choices, ref))}
              />
            </div>
            <div className="mt-3">
              <button type="button" aria-expanded={showSpares} onClick={() => setShowSpares((v) => !v)} className="min-h-11 text-[15px] font-semibold text-[#c9c5b9] underline underline-offset-4">
                {showSpares ? "Hide spare parts" : "I have spare resistors or capacitors"}
              </button>
              {showSpares && (
                <div className="mt-2 rounded-lg border border-[#2a322e] bg-[#1b211e] p-3">
                  <Spares library={library} choices={choices} onChange={change} />
                </div>
              )}
            </div>
          </Move>

          <Move n={2} title="What should it do?" hint="Tap an idea, or build a rule.">
            <Sentences choices={choices} opts={opts} onChange={change} />
          </Move>
        </div>

        <div className="lg:sticky lg:top-3">
          <Move n={3} title="IGOR plans it">
            <Result
              view={view}
              library={library}
              profile={profile}
              copied={copied}
              onCopy={async () => {
                if (view.kind === "ready") setCopied(await copyText(JSON.stringify(view.made.plan, null, 2)));
              }}
            />
          </Move>
        </div>
      </div>
    </main>
  );
}
