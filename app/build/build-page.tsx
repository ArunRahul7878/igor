"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import type { IGORPlan } from "../../src/parts";
import { GUIDE_PLAN_KEY, circuitKey, isExampleCircuit } from "../../src/render/build-link";
import { planVerdict } from "../../src/render/plan-verdict";
import { plannedBuild } from "../../src/render/planner-guide";
import { EXAMPLES } from "../check/examples";
import { useLibraryContext } from "../check/library";
import GuidedBuild from "./guided-build";

/** The plan handed over by the home page, or null; undefined until the browser has been asked. */
function useHandedPlan(enabled: boolean): IGORPlan | null | undefined {
  const [plan, setPlan] = useState<IGORPlan | null | undefined>(enabled ? undefined : null);
  useEffect(() => {
    if (!enabled) return;
    let found: IGORPlan | null = null;
    try {
      const text = sessionStorage.getItem(GUIDE_PLAN_KEY);
      if (text !== null) found = JSON.parse(text) as IGORPlan;
    } catch {
      found = null;
    }
    // sessionStorage exists only in the browser, so the plan is read after the first render.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setPlan(found);
  }, [enabled]);
  return plan;
}

/**
 * The guided build at `/build/<id>`: an example plan (after IGOR's fixes), or
 * the plan the home page handed over when it is that example with a version
 * chosen, or any pasted plan at `/build/plan`. The guide comes from `planBuild`.
 */
export default function BuildPage({ id, preview = false }: { id: string; preview?: boolean }) {
  const context = useLibraryContext();
  const params = useSearchParams();
  const handed = useHandedPlan(!preview);
  const example = EXAMPLES.find((e) => e.id === id);
  const fixedExample = useMemo(() => (example === undefined ? null : planVerdict(example.plan as IGORPlan, context).plan), [example, context]);

  let plan: IGORPlan | null = fixedExample;
  if (handed !== undefined && handed !== null) {
    if (id === "plan") plan = handed;
    else if (fixedExample !== null && isExampleCircuit(handed, fixedExample)) plan = handed;
  }
  const key = plan === null ? "" : circuitKey(plan);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const result = useMemo(() => (plan === null ? null : plannedBuild(id, plan, context)), [id, key, context]);

  if (plan === null) {
    if (id === "plan" && handed === undefined) return <p className="p-6 text-lg text-[#9ba39c]">Reading your plan…</p>;
    return (
      <Blocked
        title="No plan to build"
        sentences={["Paste a wiring plan on the home page and tap “Build it” there; this page builds the plan you pasted."]}
      />
    );
  }
  if (result === null || !result.ok) {
    const variant = result !== null && !result.ok && result.sentences.some((s) => /comes in versions/.test(s));
    return (
      <Blocked
        title={plan.title}
        sentences={[
          ...(result === null || result.ok ? [] : result.sentences),
          ...(variant ? ["Choose which version of the part you have on the home page (tap “Check” on this plan), then tap “Build it”."] : []),
        ]}
      />
    );
  }
  return <GuidedBuild build={result.build} params={params} preview={preview} />;
}

function Blocked({ title, sentences }: { title: string; sentences: string[] }) {
  return (
    <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-4 px-4 py-6">
      <header className="flex items-center gap-3">
        <Link href="/" className="text-lg font-bold tracking-tight text-[#ebe7db]">IGOR</Link>
        <span className="text-[#5c665f]" aria-hidden>/</span>
        <h1 className="text-lg font-semibold text-[#ebe7db]">{title}</h1>
      </header>
      <section className="rounded-xl border-2 border-[#f2b33d] bg-[#221f14] p-4" role="alert">
        <p className="text-lg font-semibold text-[#f6d48a]">IGOR will not write a guided build for this plan yet.</p>
        <ul className="mt-2 space-y-2 text-[16px] leading-snug text-[#ebe7db]">
          {sentences.map((s, i) => (
            <li key={i}>{s}</li>
          ))}
        </ul>
      </section>
      <div className="flex gap-3">
        <Link href="/" className="rounded-lg bg-[#f2b33d] px-4 py-3 text-base font-bold text-[#1a1405]">Back to the home page</Link>
        <Link href="/build/preview?demo=judge" className="rounded-lg border border-[#3a443f] px-4 py-3 text-base font-semibold text-[#ebe7db]">Try the 30-second demo</Link>
      </div>
    </main>
  );
}
