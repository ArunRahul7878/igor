"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import type { IGORPlan } from "../../src/parts";
import { GUIDE_PLAN_KEY, circuitKey, isExampleCircuit } from "../../src/render/build-link";
import { planVerdict } from "../../src/render/plan-verdict";
import { plannedBuild } from "../../src/render/planner-guide";
import { benchSpec } from "../../src/render/workbench";
import { EXAMPLES } from "../check/examples";
import { context } from "../check/library";
import Workbench from "./workbench";

/** The plan handed over by the home page, or null; undefined until the browser has been asked. */
function useHandedPlan(): IGORPlan | null | undefined {
  const [plan, setPlan] = useState<IGORPlan | null | undefined>(undefined);
  useEffect(() => {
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
  }, []);
  return plan;
}

/** `/bench/<id>`: an example plan (after IGOR's fixes), or the pasted plan at `/bench/plan`, on the Workbench. */
export default function BenchPage({ id }: { id: string }) {
  const params = useSearchParams();
  const handed = useHandedPlan();
  const example = EXAMPLES.find((e) => e.id === id);
  const fixedExample = useMemo(() => (example === undefined ? null : planVerdict(example.plan as IGORPlan, context).plan), [example]);
  let plan: IGORPlan | null = fixedExample;
  if (handed !== undefined && handed !== null) {
    if (id === "plan") plan = handed;
    else if (fixedExample !== null && isExampleCircuit(handed, fixedExample)) plan = handed;
  }
  const key = plan === null ? "" : circuitKey(plan);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const built = useMemo(() => (plan === null ? null : plannedBuild(id, plan, context)), [id, key]);
  const spec = useMemo(() => {
    if (plan === null || built === null || !built.ok) return null;
    const s = benchSpec(id, plan, built.build.planner, context);
    return s.ok ? s.spec : null;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [built]);

  if (plan === null) {
    if (id === "plan" && handed === undefined) return <p className="p-6 text-lg text-[#9ba39c]">Reading your plan…</p>;
    return <Blocked title="No plan to build" sentences={["Paste a wiring plan on the home page and tap “Build it” there; the workbench builds the plan you pasted."]} />;
  }
  if (built === null || !built.ok || spec === null) {
    return <Blocked title={plan.title} sentences={built !== null && !built.ok ? built.sentences : ["IGOR could not lay out this plan on a bench."]} />;
  }
  return <Workbench spec={spec} screen={built.build.guide} storageKey={`igor-bench:${id}:${hash(key)}:${hash(JSON.stringify(spec.items.map((i) => (i.kind === "part" ? i.legs.map((l) => l.hole) : [i.from, i.to]))))}`} params={params} />;
}

function hash(s: string): string {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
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
        <p className="text-lg font-semibold text-[#f6d48a]">IGOR cannot set out a workbench for this plan yet.</p>
        <ul className="mt-2 space-y-2 text-[16px] leading-snug text-[#ebe7db]">
          {sentences.map((s, i) => <li key={i}>{s}</li>)}
        </ul>
      </section>
      <Link href="/bench/blink-button" className="self-start rounded-lg bg-[#f2b33d] px-4 py-3 text-base font-bold text-[#1a1405]">Try the Blink + button bench</Link>
    </main>
  );
}
