"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import type { CSSProperties } from "react";
import type { IGORPlan } from "../../src/parts";
import { GUIDE_PLAN_KEY, circuitKey, isExampleCircuit } from "../../src/render/build-link";
import { planVerdict } from "../../src/render/plan-verdict";
import { SheetPackView, CopyAiButton, downloadSheetsPdf, sheetPageCount } from "../../src/render/sheets";
import { variantQuestions, withVariant } from "../../src/render/variant-choice";
import { checkPlan } from "../../src/rules";
import { SHEET_WIDTH, layoutSheet } from "../../src/sheets/layout";
import { sheetPack } from "../../src/sheets/model";
import { VariantChooser } from "../check/check-client";
import { EXAMPLES } from "../check/examples";
import { useLibraryContext } from "../check/library";

/** Reads the plan handed over from /check or /make, or null; undefined before mount. */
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

/** Scales the 1123 px on-screen sheet to fit narrow screens (e.g. 360 px phones) without affecting print or PDF. */
export function sheetPreviewScale(availableWidth: number): number {
  if (!Number.isFinite(availableWidth) || availableWidth <= 0) return 1;
  const usable = Math.max(200, availableWidth - 24);
  return Math.round(Math.min(1, usable / SHEET_WIDTH) * 10000) / 10000;
}

/** `/sheets/<id>`: printable A4 landscape wiring sheets for an example plan or `/sheets/plan`. */
export default function SheetsPage({ id }: { id: string }) {
  const context = useLibraryContext();
  const handed = useHandedPlan();
  const stageRef = useRef<HTMLElement | null>(null);
  const [scale, setScale] = useState(1);
  const example = EXAMPLES.find((e) => e.id === id);
  const rawExample = (example?.plan as IGORPlan | undefined) ?? null;
  const fixedExample = useMemo(
    () => (rawExample === null ? null : planVerdict(rawExample, context).plan),
    [rawExample, context],
  );
  const handedPlan: IGORPlan | null =
    handed !== undefined &&
    handed !== null &&
    (id === "plan" || (fixedExample !== null && isExampleCircuit(handed, fixedExample)))
      ? handed
      : null;
  const basePlan: IGORPlan | null = handedPlan ?? rawExample;

  const [picks, setPicks] = useState<Record<string, string>>({});
  const [downloadingPdf, setDownloadingPdf] = useState(false);
  const [pdfError, setPdfError] = useState<string | null>(null);
  const questions = useMemo(
    () => (basePlan === null ? [] : variantQuestions(basePlan, checkPlan(basePlan, context), context.library)),
    [basePlan, context],
  );
  const plan: IGORPlan | null = useMemo(
    () =>
      basePlan === null
        ? null
        : Object.entries(picks).reduce(
            (p, [ref, v]) => (questions.some((q) => q.ref === ref) ? withVariant(p, ref, v) : p),
            basePlan,
          ),
    [basePlan, picks, questions],
  );
  const unanswered = questions.filter((q) => picks[q.ref] === undefined);

  const planKey = plan === null ? "" : circuitKey(plan) + JSON.stringify(picks);
  const ready = plan !== null && unanswered.length === 0;
  const packResult = useMemo(
    () => (ready && plan !== null ? sheetPack(id, plan, context) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [id, planKey, ready, context],
  );
  const layout = useMemo(
    () => (packResult !== null && packResult.ok ? layoutSheet(packResult.pack) : null),
    [packResult],
  );
  const hasStage = packResult !== null && packResult.ok && layout !== null;
  useEffect(() => {
    const update = () => {
      const stageWidth = stageRef.current?.clientWidth ?? 0;
      const w = stageWidth > 0 ? stageWidth : window.innerWidth;
      setScale(sheetPreviewScale(w));
    };
    update();
    window.addEventListener("resize", update);
    const el = stageRef.current;
    let ro: ResizeObserver | null = null;
    if (el !== null && typeof ResizeObserver !== "undefined") {
      ro = new ResizeObserver(update);
      ro.observe(el);
    }
    return () => {
      window.removeEventListener("resize", update);
      ro?.disconnect();
    };
  }, [hasStage]);

  if (plan === null) {
    if (id === "plan" && handed === undefined) {
      return <p className="p-6 text-lg text-[#9ba39c]">Reading your plan…</p>;
    }
    return (
      <Blocked
        title="No wiring plan yet"
        message="Paste a wiring plan on the check page or build one from parts, then tap “Get the wiring sheets”."
      />
    );
  }

  if (unanswered.length > 0) {
    return (
      <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-4 px-4 py-6">
        <header className="flex items-center gap-3">
          <Link href="/" className="text-lg font-bold tracking-tight text-[#ebe7db]">
            IGOR
          </Link>
          <span className="text-[#5c665f]" aria-hidden>
            /
          </span>
          <h1 className="text-lg font-semibold text-[#ebe7db]">{plan.title}</h1>
        </header>
        <p className="text-[16px] leading-snug text-[#ebe7db]">
          Before IGOR draws the wiring sheets, it needs to know which version of{" "}
          {unanswered.length === 1 ? "a part" : "some parts"} you have, because the versions have
          their pins in different places. Pick one to continue.
        </p>
        {unanswered.map((q) => (
          <VariantChooser
            key={q.ref}
            question={q}
            chosen={picks[q.ref]}
            onChoose={(v) => setPicks((p) => ({ ...p, [q.ref]: v }))}
          />
        ))}
      </main>
    );
  }

  if (packResult === null || !packResult.ok || layout === null) {
    return (
      <Blocked
        title={plan.title}
        message={
          packResult !== null && !packResult.ok
            ? packResult.message
            : "IGOR could not prepare wiring sheets for this plan."
        }
      />
    );
  }

  const { pack } = packResult;
  const pages = sheetPageCount(pack);

  const handleDownloadPdf = async () => {
    if (downloadingPdf) return;
    setPdfError(null);
    setDownloadingPdf(true);
    try {
      await downloadSheetsPdf(pack, layout);
    } catch {
      setPdfError("Could not build the PDF on this device. Try Print / Save as PDF.");
    } finally {
      setDownloadingPdf(false);
    }
  };

  return (
    <div className="flex min-h-full flex-1 flex-col">
      <header className="sheet-toolbar sticky top-0 z-10 flex flex-wrap items-center justify-between gap-3 border-b border-[#2a2f34] bg-[#101316]/95 px-4 py-3 backdrop-blur">
        <div className="flex items-center gap-3 min-w-0">
          <Link href="/" className="text-lg font-bold tracking-tight text-[#ebe7db]">
            IGOR
          </Link>
          <span className="text-[#5c665f]" aria-hidden>
            /
          </span>
          <h1 className="truncate text-base font-semibold text-[#ebe7db]">{pack.title}</h1>
          <span className="hidden sm:inline-block rounded-full border border-[#30363c] px-2.5 py-0.5 text-xs text-[#9ba39c]">
            {`${pages} pages · A4 landscape`}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Link
            href={id === "plan" ? "/bench/plan" : `/bench/${id}`}
            className="rounded-lg border border-[#30363c] px-3 py-2 text-sm font-medium text-[#d6d2c4] hover:border-[#555e66] hover:text-white"
          >
            Build it on screen
          </Link>
          <CopyAiButton
            text={pack.aiText}
            label="Copy for AI"
            copiedLabel="Copied!"
            resetMs={2000}
            className="cursor-pointer rounded-lg border border-[#4a5562] bg-[#1e242b] px-3.5 py-2 text-sm font-semibold text-[#ebe7db] hover:border-[#718096] hover:bg-[#272f38]"
          />
          <button
            type="button"
            onClick={handleDownloadPdf}
            disabled={downloadingPdf}
            className="cursor-pointer rounded-lg bg-[#f2b33d] px-3.5 py-2 text-sm font-bold text-[#1a1405] hover:bg-[#f7c560] disabled:cursor-wait disabled:opacity-70"
          >
            {downloadingPdf ? "Building PDF…" : "Download PDF"}
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className="cursor-pointer rounded-lg border border-[#f2b33d]/60 px-3.5 py-2 text-sm font-semibold text-[#f6d48a] hover:bg-[#2a2414]"
          >
            Print / Save as PDF
          </button>
        </div>
        {pdfError !== null && (
          <p role="alert" className="w-full text-xs text-[#f6d48a]">
            {pdfError}
          </p>
        )}
      </header>

      <main
        ref={stageRef}
        className="sheets-stage flex-1 overflow-x-hidden"
        data-sheet-scale={scale.toFixed(4)}
        style={{ "--sheet-scale": String(scale) } as CSSProperties}
      >
        <SheetPackView pack={pack} layout={layout} />
      </main>
    </div>
  );
}

function Blocked({ title, message }: { title: string; message: string }) {
  return (
    <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-4 px-4 py-6">
      <header className="flex items-center gap-3">
        <Link href="/" className="text-lg font-bold tracking-tight text-[#ebe7db]">
          IGOR
        </Link>
        <span className="text-[#5c665f]" aria-hidden>
          /
        </span>
        <h1 className="text-lg font-semibold text-[#ebe7db]">{title}</h1>
      </header>
      <section className="rounded-xl border-2 border-[#f2b33d] bg-[#221f14] p-4" role="alert">
        <p className="text-lg font-semibold text-[#f6d48a]">
          IGOR cannot draw wiring sheets for this plan yet.
        </p>
        <p className="mt-2 text-[16px] leading-snug text-[#ebe7db]">{message}</p>
      </section>
      <div className="flex flex-wrap gap-3">
        <Link
          href="/check"
          className="rounded-lg bg-[#f2b33d] px-4 py-2.5 text-base font-bold text-[#1a1405]"
        >
          Check a plan
        </Link>
        <Link
          href="/sheets/plant-alarm"
          className="rounded-lg border border-[#30363c] px-4 py-2.5 text-base font-medium text-[#ebe7db]"
        >
          See an example
        </Link>
      </div>
    </main>
  );
}
