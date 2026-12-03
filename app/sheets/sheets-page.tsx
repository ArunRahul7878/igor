"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import type { CSSProperties } from "react";
import type { IGORPlan } from "../../src/parts";
import { buildCheckView, buildRevisionView } from "../../src/render";
import {
  GUIDE_PLAN_KEY,
  SHEET_HANDOFF_KEY,
  circuitKey,
  isExampleCircuit,
} from "../../src/render/build-link";
import type { SheetHandoff } from "../../src/render/build-link";
import { checkPicture } from "../../src/render/check-picture";
import { planVerdict } from "../../src/render/plan-verdict";
import { sheetStripLine } from "../../src/render/sheet-strip";
import {
  SheetPackView,
  CopyAiButton,
  downloadSheetsPdf,
  downloadSketchFile,
  sheetPageCount,
  sketchFallbackLine,
} from "../../src/render/sheets";
import {
  resolveDefaultVariants,
  shortVariantTitle,
  variantButtonLabel,
  withVariant,
} from "../../src/render/variant-choice";
import { SHEET_WIDTH, layoutSheet } from "../../src/sheets/layout";
import { sheetPack } from "../../src/sheets/model";
import { runPlanFor } from "../../src/bridge/run-plan";
import { Report, VariantChooser } from "../check/check-client";
import { EXAMPLES } from "../check/examples";
import { useLibraryContext } from "../check/library";
import BoardStrip from "./board-strip";

interface LoadedSessionPlan {
  plan: IGORPlan | null;
  handoff: SheetHandoff | null;
}

/** Reads the plan and optional check handoff from sessionStorage; undefined before mount. */
function useHandedSession(): LoadedSessionPlan | undefined {
  const [loaded, setLoaded] = useState<LoadedSessionPlan | undefined>(undefined);
  useEffect(() => {
    let plan: IGORPlan | null = null;
    let handoff: SheetHandoff | null = null;
    try {
      const text = sessionStorage.getItem(GUIDE_PLAN_KEY);
      if (text !== null) plan = JSON.parse(text) as IGORPlan;
    } catch {
      plan = null;
    }
    try {
      const raw = sessionStorage.getItem(SHEET_HANDOFF_KEY);
      if (raw !== null) {
        const parsed = JSON.parse(raw) as Partial<SheetHandoff>;
        if (parsed.rawPlan !== undefined && parsed.rawPlan !== null) {
          handoff = {
            rawPlan: parsed.rawPlan,
            defaultVariants: parsed.defaultVariants ?? {},
            replacements: parsed.replacements ?? [],
          };
        }
      }
    } catch {
      handoff = null;
    }
    // sessionStorage exists only in the browser, so the plan is read after the first render.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setLoaded({ plan, handoff });
  }, []);
  return loaded;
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
  const session = useHandedSession();
  const stageRef = useRef<HTMLElement | null>(null);
  const [scale, setScale] = useState(1);
  const example = EXAMPLES.find((e) => e.id === id);
  const rawExample = (example?.plan as IGORPlan | undefined) ?? null;
  const fixedExample = useMemo(
    () => (rawExample === null ? null : planVerdict(rawExample, context).plan),
    [rawExample, context],
  );
  const handed = session?.plan ?? null;
  const handedPlan: IGORPlan | null =
    session !== undefined &&
    handed !== null &&
    (id === "plan" || (fixedExample !== null && isExampleCircuit(handed, fixedExample)))
      ? handed
      : null;

  // Use the pre-fix rawPlan from handoff when available for /sheets/plan so the strip knows
  // exactly what IGOR fixed and which part versions were chosen by default.
  const activeHandoff: SheetHandoff | null =
    id === "plan" &&
    handedPlan !== null &&
    session?.handoff !== null &&
    session?.handoff !== undefined &&
    session.handoff.rawPlan.title === handedPlan.title &&
    session.handoff.rawPlan.board === handedPlan.board
      ? session.handoff
      : null;

  // An example always starts from the plan as the AI wrote it, so the strip says what IGOR fixed
  // even when the same example was opened earlier (the handed plan is then the fixed one, and
  // would read "safe as written"). A version the person chose for a part the example leaves open
  // is carried over from the handed plan.
  const exampleBase: IGORPlan | null = useMemo(() => {
    if (rawExample === null || handedPlan === null) return rawExample;
    const chosen = new Map(handedPlan.parts.map((p) => [p.ref, p.variant]));
    return {
      ...rawExample,
      parts: rawExample.parts.map((p) =>
        p.variant === undefined && chosen.get(p.ref) !== undefined ? { ...p, variant: chosen.get(p.ref) } : p,
      ),
    } as IGORPlan;
  }, [rawExample, handedPlan]);

  const basePlan: IGORPlan | null = activeHandoff?.rawPlan ?? (id === "plan" ? handedPlan : exampleBase);

  const [picks, setPicks] = useState<Record<string, string>>({});
  const [changingRef, setChangingRef] = useState<string | null>(null);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [downloadingPdf, setDownloadingPdf] = useState(false);
  const [pdfError, setPdfError] = useState<string | null>(null);
  const [sketchError, setSketchError] = useState<string | null>(null);

  const defaultResolution = useMemo(
    () => (basePlan === null ? null : resolveDefaultVariants(basePlan, context)),
    [basePlan, context],
  );

  const planWithChoices: IGORPlan | null = useMemo(() => {
    if (defaultResolution === null) return null;
    let next = defaultResolution.plan;
    for (const [ref, variantId] of Object.entries(picks)) {
      if (defaultResolution.defaults.some((d) => d.ref === ref)) {
        next = withVariant(next, ref, variantId, context.library);
      }
    }
    return next;
  }, [defaultResolution, picks, context.library]);

  const verdict = useMemo(
    () => (planWithChoices === null ? null : planVerdict(planWithChoices, context)),
    [planWithChoices, context],
  );
  const picture = useMemo(
    () =>
      planWithChoices === null || verdict === null
        ? null
        : checkPicture(planWithChoices, verdict, context),
    [planWithChoices, verdict, context],
  );

  const finalPlan = verdict?.plan ?? null;
  // The same plan the sheets draw, after IGOR's accepted fixes: the board gets the pins the drawing shows.
  const boardRun = useMemo(() => (finalPlan === null ? null : runPlanFor(finalPlan, context)), [finalPlan, context]);
  const planKey = finalPlan === null ? "" : circuitKey(finalPlan) + JSON.stringify(picks);
  const packResult = useMemo(
    () => (finalPlan !== null ? sheetPack(id, finalPlan, context) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [id, planKey, context],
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

  // Keep sessionStorage[GUIDE_PLAN_KEY] synced when the user switches a version on /sheets/plan.
  useEffect(() => {
    if (id !== "plan" || finalPlan === null || Object.keys(picks).length === 0) return;
    try {
      sessionStorage.setItem(GUIDE_PLAN_KEY, JSON.stringify(finalPlan));
    } catch {
      // ignore storage errors
    }
  }, [id, finalPlan, picks]);

  if (basePlan === null || planWithChoices === null || verdict === null || picture === null) {
    if (id === "plan" && session === undefined) {
      return <p className="p-6 text-lg text-[#9ba39c]">Reading your plan…</p>;
    }
    return (
      <Blocked
        title="No wiring plan yet"
        message="Paste a wiring plan on the check page or build one from parts, then tap “Get the wiring sheets”."
      />
    );
  }

  const defaults = defaultResolution?.defaults ?? [];
  const replacements = activeHandoff?.replacements ?? [];
  const autoPickedActiveCount = defaults.filter(
    (d) => d.autoPicked !== undefined && (picks[d.ref] ?? d.variantId) === d.variantId,
  ).length;
  const stripSummary = sheetStripLine(verdict, picture, replacements.length, autoPickedActiveCount);

  if (packResult === null || !packResult.ok || layout === null) {
    const activeBlockers = (verdict.accepted?.result ?? verdict.check).problems.filter(
      (p) => p.severity === "blocker",
    );
    const buildableSwitchbacks = defaults.filter(
      (d) =>
        picks[d.ref] !== undefined &&
        picks[d.ref] !== d.variantId &&
        activeBlockers.some((b) => b.refs.includes(d.ref)),
    );
    return (
      <Blocked
        title={planWithChoices.title}
        message={
          packResult !== null && !packResult.ok
            ? packResult.message
            : "IGOR could not prepare wiring sheets for this plan."
        }
        blockerMessages={activeBlockers.map((b) => b.message)}
        switchbacks={buildableSwitchbacks.map((d) => ({
          ref: d.ref,
          label: variantButtonLabel(d.partLabel, d.variantName),
          onUse: () => {
            setPicks((prev) => ({ ...prev, [d.ref]: d.variantId }));
            setChangingRef(null);
          },
        }))}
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

  // The sketch comes with the pack: the same checked plan, the same pins as the drawings.
  const sketch = pack.sketch;
  const handleDownloadSketch = () => {
    if (!sketch.ok) return;
    setSketchError(null);
    try {
      downloadSketchFile(sketch.fileName, sketch.text);
    } catch {
      setSketchError("Could not save the sketch on this device. Use Copy for AI and ask your coding AI.");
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
          {sketch.ok && (
            <button
              type="button"
              onClick={handleDownloadSketch}
              data-testid="download-sketch"
              title={sketch.fileName}
              className="cursor-pointer rounded-lg border border-[#4a5562] bg-[#1e242b] px-3.5 py-2 text-sm font-semibold text-[#ebe7db] hover:border-[#718096] hover:bg-[#272f38]"
            >
              Download the sketch
            </button>
          )}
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
        {sketchError !== null && (
          <p role="alert" className="w-full text-xs text-[#f6d48a]">
            {sketchError}
          </p>
        )}
      </header>

      <section
        aria-label="Plan check summary"
        data-testid="sheet-check-strip"
        className="sheet-no-print border-b border-[#2a2f34] bg-[#14181c] px-4 py-2.5 text-[#ebe7db]"
      >
        <div className="mx-auto flex max-w-6xl flex-col gap-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm text-[#d6d2c4]" data-testid="sheet-strip-summary">
              {stripSummary}
            </p>
            <button
              type="button"
              aria-expanded={detailsOpen}
              onClick={() => setDetailsOpen((open) => !open)}
              className="cursor-pointer text-sm font-semibold text-[#f2b33d] underline underline-offset-4 hover:text-[#f7c560]"
            >
              {detailsOpen ? "Hide details" : "Show details"}
            </button>
          </div>

          {!sketch.ok && (
            <p className="text-sm text-[#9ba39c]" data-testid="sheet-sketch-fallback">
              {sketchFallbackLine(sketch.reason)}
            </p>
          )}
          {boardRun !== null && <BoardStrip run={boardRun} context={context} hasSketch={sketch.ok} />}

          {sketch.ok && sketch.needsNumbers && (
            <p className="text-sm text-[#9ba39c]" data-testid="sheet-sketch-note">
              The sketch has numbers you must measure and type in before it works. Open it and search for NAN.
            </p>
          )}

          {defaults.map((d) => {
            const currentId = picks[d.ref] ?? d.variantId;
            const currentChoice =
              d.question.choices.find((c) => c.id === currentId) ?? d.question.choices[0];
            const currentName = currentChoice?.name ?? d.variantName;
            const isChanging = changingRef === d.ref;
            const showAutoReason =
              d.autoPicked !== undefined && currentId === d.variantId;
            return (
              <div
                key={d.ref}
                data-testid={`default-variant-${d.ref}`}
                className="space-y-2 border-t border-[#23282d] pt-2 text-sm text-[#c9c5b9]"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <span>
                    <strong className="font-semibold text-[#ebe7db]">{d.partLabel}:</strong>{" "}
                    {showAutoReason
                      ? `IGOR chose the ${shortVariantTitle(d.variantName)}, because ${d.autoPicked!.reason}. Not what you have?`
                      : `${currentName}. Not what you have?`}
                  </span>
                  <button
                    type="button"
                    onClick={() => setChangingRef(isChanging ? null : d.ref)}
                    className="cursor-pointer rounded border border-[#f2b33d]/60 px-2.5 py-0.5 text-xs font-bold text-[#f2b33d] hover:bg-[#2a2414]"
                  >
                    {isChanging ? "Cancel" : "Change"}
                  </button>
                </div>
                {isChanging && (
                  <VariantChooser
                    question={d.question}
                    chosen={currentId}
                    onChoose={(variantId) => {
                      setPicks((prev) => ({ ...prev, [d.ref]: variantId }));
                      setChangingRef(null);
                    }}
                  />
                )}
              </div>
            );
          })}

          {detailsOpen && (
            <SheetDetailsDrawer
              plan={planWithChoices}
              verdict={verdict}
              replacements={replacements}
              context={context}
            />
          )}
        </div>
      </section>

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

function SheetDetailsDrawer({
  plan,
  verdict,
  replacements,
  context,
}: {
  plan: IGORPlan;
  verdict: ReturnType<typeof planVerdict>;
  replacements: Array<{ ref: string; cardId: string; cardName: string }>;
  context: ReturnType<typeof useLibraryContext>;
}) {
  const before = buildCheckView(plan, verdict.check, context.library);
  const revision =
    verdict.accepted === null
      ? null
      : buildRevisionView(verdict.check, verdict.accepted, context.library);
  const replacementLines = replacements.map(
    ({ ref, cardId, cardName }) =>
      `Replaced unknown part ${ref} with your saved part ${cardName} (${cardId}).`,
  );

  return (
    <div
      data-testid="sheet-details-panel"
      className="mt-1 space-y-5 rounded-lg border border-[#2a322e] bg-[#151a18] p-4"
    >
      <div>
        <p className="mb-2 text-sm font-semibold text-[#9ba39c]">
          The plan as checked: {before.title}
        </p>
        <Report view={before} />
      </div>
      {(revision !== null || replacementLines.length > 0) && (
        <div className="border-t border-[#2a322e] pt-4">
          <p className="text-base font-semibold text-[#ebe7db]">
            What IGOR changed{revision !== null ? ` (revision ${revision.rev})` : ""}
          </p>
          <ul className="mt-1 mb-3 list-disc space-y-1 pl-5 text-[15px] text-[#d9d5c9]">
            {replacementLines.map((line) => (
              <li key={line}>{line}</li>
            ))}
            {revision?.changes.map((c, i) => (
              <li key={i}>{c}</li>
            ))}
          </ul>
          {revision !== null && <Report view={revision.after} />}
        </div>
      )}
    </div>
  );
}

function Blocked({
  title,
  message,
  blockerMessages = [],
  switchbacks = [],
}: {
  title: string;
  message: string;
  blockerMessages?: string[];
  switchbacks?: Array<{ ref: string; label: string; onUse: () => void }>;
}) {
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
      <section
        className={`rounded-xl border-2 p-4 ${switchbacks.length > 0 ? "border-[#e5604d] bg-[#2a1714]" : "border-[#f2b33d] bg-[#221f14]"}`}
        role="alert"
        data-testid="sheet-blocked-alert"
      >
        <p className={`text-lg font-semibold ${switchbacks.length > 0 ? "text-[#ffd9d2]" : "text-[#f6d48a]"}`}>
          IGOR cannot draw wiring sheets for this plan yet.
        </p>
        {blockerMessages.length > 0 ? (
          <ul className="mt-2 space-y-1.5 text-[16px] leading-snug text-[#ebe7db]">
            {blockerMessages.map((msg, i) => (
              <li key={`${i}-${msg}`}>{msg}</li>
            ))}
          </ul>
        ) : (
          <p className="mt-2 text-[16px] leading-snug text-[#ebe7db]">{message}</p>
        )}
        {switchbacks.length > 0 && (
          <div className="mt-4 flex flex-wrap gap-2">
            {switchbacks.map((sb) => (
              <button
                key={sb.ref}
                type="button"
                data-testid={`use-buildable-${sb.ref}`}
                onClick={sb.onUse}
                className="cursor-pointer rounded-lg bg-[#f2b33d] px-4 py-2.5 text-base font-bold text-[#1a1405] hover:bg-[#f7c560]"
              >
                {sb.label}
              </button>
            ))}
          </div>
        )}
      </section>
      <div className="flex flex-wrap gap-3">
        <Link
          href="/check"
          className="rounded-lg border border-[#f2b33d]/60 px-4 py-2.5 text-base font-semibold text-[#f6d48a]"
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
