"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import type { ReactNode } from "react";
import { gridOf } from "../../src/planner";
import { BreadboardView, devkitBounds } from "../../src/render/breadboard/breadboard-view";
import { placeDevkit } from "../../src/render/breadboard/devkit";
import { boundsOf, cameraFrame, drawingMatchesGrid, holeShortLabel, holeWords, holeXY, PITCH, sceneBox } from "../../src/render/breadboard/geometry";
import type { Point } from "../../src/render/breadboard/geometry";
import { flattenGuide, focusBox, probeHole, sceneAt, suspectPointsIn } from "../../src/render/breadboard/scene";
import type { Screen } from "../../src/render/breadboard/scene";
import { faultText, gateExpectation } from "../../src/render/guide-view";
import type { FaultSignature, Gate, Step } from "../../src/render/guide";
import { applyPlannerFault, injectablePlannerFaults, plannerCauseIndex, plannerRead } from "../../src/render/planner-bench";
import type { MeterFace } from "../../src/render/planner-bench";
import type { PlannedBuild } from "../../src/render/planner-guide";
import { gateProbeHoles, judgeCoach, meterDisplay, readGate } from "../../src/render/virtual-bench";
import type { BenchContext, CoachState } from "../../src/render/virtual-bench";
import { context } from "../check/library";

const FRAME = { w: 400, h: 500 };
const ASPECT = FRAME.w / FRAME.h;

type GateMode =
  | { kind: "ask" }
  | { kind: "diagnose"; fault: number }
  | { kind: "stuck" }
  | { kind: "fixed"; cause: FaultSignature };
type BenchMode = "parts" | "virtual";
type Probes = { red: string; black: string };

function clampIndex(n: number, count: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.min(Math.max(0, Math.floor(n)), count - 1);
}

/** What one guided build needs, computed once per build. */
function useBuild(build: PlannedBuild) {
  return useMemo(() => {
    const guide = build.guide;
    const screens = flattenGuide(guide);
    const scenes = screens.map((_, i) => sceneAt(screens, i));
    const profileEntry = context.library.boardProfiles.get(guide.plan.board);
    const benchCtx: BenchContext | null =
      profileEntry === undefined ? null : { guide, profile: profileEntry.board, library: context.library, ruleGates: [] };
    const signatures = new Map(build.planner.gates.map((g) => [g.id, g.fault_signature] as const));
    // A diode check's display: the forward-voltage band of the same part's check on the part alone.
    const forward = new Map<string, { min: number; max: number }>();
    for (const g of build.planner.gates) {
      const e = g.expect as { min?: number; max?: number; unit?: string } | null;
      if (g.kind === "diode" && g.phase === "part-alone" && g.ref !== null && e?.unit === "V" && e.min !== undefined && e.max !== undefined) {
        forward.set(g.ref, { min: e.min, max: e.max });
      }
    }
    const judgeStart = Math.max(0, screens.findIndex((s) => s.item.id === guide.judgeDemo?.startAt));
    return { guide, screens, scenes, profileEntry, benchCtx, signatures, forward, judgeStart };
  }, [build]);
}

/**
 * The guided build of one plan, from the planner. `params` is the page's query:
 * `step`, `bench=virtual`, `demo=judge` (the 30-second path), `fault`.
 */
export default function GuidedBuild({ build, params, preview = false }: { build: PlannedBuild; params: URLSearchParams; preview?: boolean }) {
  // A new query (for example the 30-second demo link) starts a fresh run.
  return <Player key={`${build.guide.id}?${params.toString()}`} build={build} params={params} preview={preview} />;
}

function Player({ build, params, preview }: { build: PlannedBuild; params: URLSearchParams; preview: boolean }) {
  const { guide, screens, scenes, profileEntry, benchCtx, signatures, forward, judgeStart } = useBuild(build);
  const judge = params.get("demo") === "judge" && guide.judgeDemo !== undefined;
  const startStep = judge ? judgeStart : clampIndex(Number(params.get("step") ?? "1") - 1, screens.length);
  const startFault = params.get("fault");
  const [index, setIndex] = useState(startStep);
  const [bench, setBench] = useState<BenchMode>(judge || params.get("bench") === "virtual" ? "virtual" : "parts");
  const [faultId, setFaultId] = useState<string | null>(judge ? (guide.judgeDemo?.faultId ?? null) : null);
  const [gateMode, setGateMode] = useState<GateMode>(
    startFault === null ? { kind: "ask" } : { kind: "diagnose", fault: Math.max(0, Number(startFault) - 1) },
  );
  const [probes, setProbes] = useState<Probes | null>(null);
  const [nextProbe, setNextProbe] = useState<"red" | "black">("red");
  const [notice, setNotice] = useState<string | null>(null);
  const [pressed, setPressed] = useState(false);
  const [blinkOn, setBlinkOn] = useState(true);

  const screen = screens[index];
  const item = screen.item;
  const isAlive = item.type === "step" && item.action.kind === "alive";
  const virtual = bench === "virtual";
  const fault = virtual && faultId !== null ? (build.faults.get(faultId) ?? null) : null;
  const blinkMs = guide.alive?.blinkMs;

  useEffect(() => {
    if (!isAlive || blinkMs === undefined) return;
    const t = setInterval(() => setBlinkOn((v) => !v), blinkMs);
    return () => clearInterval(t);
  }, [isAlive, blinkMs]);
  const ledLit = pressed || (blinkMs !== undefined && blinkOn);

  const resetProbes = () => {
    setProbes(null);
    setNextProbe("red");
  };
  const go = (to: number) => {
    setIndex(clampIndex(to, screens.length));
    setGateMode({ kind: "ask" });
    setPressed(false);
    setNotice(null);
    resetProbes();
  };
  const switchBench = (b: BenchMode) => {
    setBench(b);
    setFaultId(null);
    setGateMode({ kind: "ask" });
    setNotice(null);
    resetProbes();
  };

  if (profileEntry === undefined || benchCtx === null) {
    return <p className="p-6 text-lg">The board profile {guide.plan.board} is missing from the library.</p>;
  }
  const profile = profileEntry.board;
  const grid = gridOf(profile);
  if (!drawingMatchesGrid(grid)) {
    return <p className="p-6 text-lg">The breadboard drawing does not match the rail layout of {profile.id} yet.</p>;
  }
  const correctScene = scenes[index];
  const sceneState = virtual ? applyPlannerFault(correctScene, fault) : correctScene;
  const pins = sceneState.devkit === null ? placeDevkit(profile, guideDevkitOrThrow(screens)) : placeDevkit(profile, sceneState.devkit);
  const faultIndex = item.type === "gate" && gateMode.kind === "diagnose" ? gateMode.fault : null;
  const cause = item.type === "gate" && faultIndex !== null ? item.faults[faultIndex] : undefined;

  // Virtual meter on a gate screen: the planner's reading at the check's probes; the lab's when exploring.
  let vread: MeterFace | null = null;
  let suggested: Probes | null = null;
  let gatePass = false;
  let trueIdx = -1;
  if (virtual && item.type === "gate") {
    const s = gateProbeHoles(item, sceneState, pins);
    suggested = s.red !== null && s.black !== null ? { red: s.red, black: s.black } : null;
    const sig = signatures.get(item.plannerGate ?? item.id) ?? [];
    const fwd = item.red !== undefined && "leg" in item.red ? (forward.get(item.red.leg.ref) ?? null) : null;
    const planned = plannerRead(item, fault, correctScene, sig, fwd);
    gatePass = planned?.pass === true;
    vread = planned?.face ?? null;
    if (probes !== null && suggested !== null && (probes.red !== suggested.red || probes.black !== suggested.black)) {
      const lab = readGate(item, sceneState, benchCtx, probes);
      vread = lab === null ? null : { text: meterDisplay(lab.reading).text, beep: meterDisplay(lab.reading).beep };
    }
    trueIdx = planned?.pass === false ? plannerCauseIndex(item, faultId) : -1;
  }
  const probesMoved = probes !== null && suggested !== null && (probes.red !== suggested.red || probes.black !== suggested.black);

  let focus = focusBox(grid, guide, screen, pins, faultIndex);
  if (isAlive) {
    const legs = sceneState.parts.flatMap((p) => p.legs.map((l) => l.hole));
    focus = boundsOf(legs.map(holeXY), 4 * PITCH, sceneBox(grid));
  } else if (item.type === "step" && item.action.kind === "devkit") {
    const b = devkitBounds(guide, profile, sceneState);
    focus = b === null ? focus : { x: b.x - 3 * PITCH, y: b.y - 2.5 * PITCH, w: b.w + 6 * PITCH, h: b.h + 6 * PITCH };
  } else if (virtual && item.type === "gate") {
    const pts: Point[] = [];
    const at = probes ?? suggested;
    if (at !== null) pts.push(holeXY(at.red), holeXY(at.black));
    if (item.hold !== undefined) {
      const held = sceneState.parts.find((p) => p.ref === item.hold);
      if (held !== undefined) pts.push(...held.legs.map((l) => holeXY(l.hole)));
    }
    const shown = gateMode.kind === "fixed" ? gateMode.cause : cause;
    if (shown !== undefined) {
      pts.push(...suspectPointsIn(shown.suspect, sceneState, guide, pins));
      if (shown.shouldBe !== undefined) pts.push(holeXY(shown.shouldBe));
    }
    focus = boundsOf(pts, 2.5 * PITCH, sceneBox(grid));
  }
  const camera = cameraFrame(grid, focus, ASPECT, 16 * PITCH, 14 * PITCH);

  const overlayProbes =
    item.type === "gate"
      ? virtual
        ? (probes ?? suggested ?? { red: null, black: null })
        : { red: probeHole(item.red, pins, sceneState.parts), black: probeHole(item.black, pins, sceneState.parts) }
      : undefined;

  const alive = isAlive
    ? { ledOn: ledLit, pressed, onPress: setPressed }
    : virtual && item.type === "gate" && item.hold !== undefined
      ? { ledOn: false, pressed: true }
      : undefined;

  const onHoleTap =
    virtual && item.type === "gate" && suggested !== null
      ? (hole: string) => {
          const cur = probes ?? suggested;
          setProbes(nextProbe === "red" ? { ...cur, red: hole } : { ...cur, black: hole });
          setNextProbe(nextProbe === "red" ? "black" : "red");
        }
      : undefined;

  const canInjectHere = virtual && !judge && screen.usbUnplugged && item.type === "step" && item.action.kind !== "boards" && item.action.kind !== "devkit";
  const injectable = canInjectHere && fault === null ? injectablePlannerFaults(screens, scenes, index, build.faults) : [];
  const inject = () => {
    if (injectable.length === 0) return;
    const pick = injectable[Math.floor(Math.random() * injectable.length)];
    setFaultId(pick.id);
    setGateMode({ kind: "ask" });
    resetProbes();
    setNotice("A fault is now hidden in your build, drawn exactly where it is. The meter checks ahead will find it.");
  };

  // Primary action in the bottom bar on a virtual gate.
  let virtualAction: { label: string; onClick: () => void; tone: "go" | "warn" } | null = null;
  if (virtual && item.type === "gate") {
    if (gateMode.kind === "ask") {
      if (probesMoved) virtualAction = { label: "Put the probes back", onClick: resetProbes, tone: "warn" };
      else if (gatePass) virtualAction = { label: nextLabel(screens, index), onClick: () => go(index + 1), tone: "go" };
      else virtualAction = { label: "Not what I expected", onClick: () => { resetProbes(); setGateMode({ kind: "diagnose", fault: 0 }); }, tone: "warn" };
    } else if (gateMode.kind === "diagnose") {
      const c = item.faults[gateMode.fault];
      if (gateMode.fault === trueIdx) {
        virtualAction = {
          label: "Fix it",
          onClick: () => {
            setFaultId(null);
            setNotice(null);
            setGateMode({ kind: "fixed", cause: c });
          },
          tone: "go",
        };
      } else {
        const more = gateMode.fault + 1 < item.faults.length;
        virtualAction = {
          label: more ? "Next cause" : "None of these",
          onClick: () => setGateMode(more ? { kind: "diagnose", fault: gateMode.fault + 1 } : { kind: "stuck" }),
          tone: "warn",
        };
      }
    } else {
      virtualAction = { label: "Re-test", onClick: () => { resetProbes(); setGateMode({ kind: "ask" }); }, tone: "go" };
    }
  }

  let coach: string | null = null;
  if (judge) {
    let cs: CoachState;
    if (isAlive) cs = { screen: "alive" };
    else if (item.type === "step") {
      const next = screens[index + 1]?.item;
      cs = {
        screen: "step",
        nextIsGate: next?.type === "gate",
        nextIsAlive: next?.type === "step" && next.action.kind === "alive",
        isPlug: item.action.kind === "plug-usb",
      };
    } else {
      cs = {
        screen: "gate",
        mode: gateMode.kind,
        pass: gatePass && !probesMoved,
        trueCause: gateMode.kind === "diagnose" && gateMode.fault === trueIdx,
        expect: wantWords(item),
      };
    }
    coach = judgeCoach(cs);
  }

  const progress = (index + 1) / screens.length;
  const shownCause = gateMode.kind === "fixed" ? undefined : cause;

  return (
    <main className={`mx-auto flex w-full max-w-6xl flex-1 flex-col px-3 pt-3 sm:px-5 lg:pb-8 ${coach !== null ? "pb-52" : "pb-36"}`}>
      <header className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <Link href="/" className="text-lg font-bold tracking-tight text-[#ebe7db]">IGOR</Link>
        <span className="text-[#5c665f]" aria-hidden>/</span>
        <h1 className="text-lg font-semibold text-[#ebe7db]">{guide.title}</h1>
        {preview && (
          <span className="rounded-full border border-[#f2b33d] px-2.5 py-0.5 text-sm font-semibold text-[#f2b33d]">
            Preview
          </span>
        )}
        {!judge && (
          <Link href="/build/preview?demo=judge"
            className="ml-auto rounded-full bg-[#f2b33d] px-3 py-1 text-sm font-bold text-[#1a1405]">
            30-second demo
          </Link>
        )}
      </header>
      {!judge && <p className="mt-1 text-sm leading-snug text-[#9ba39c]">{guide.trustNote}</p>}

      <BenchToggle bench={bench} onChange={switchBench} />

      <section aria-label="Progress" className="mt-3">
        <p className="flex items-baseline justify-between gap-3 text-[15px]">
          <span className="font-semibold text-[#ebe7db]">
            Stage {screen.stageIndex + 1} of {screen.stageCount}: {screen.stageName}
          </span>
          <span className="shrink-0 tabular-nums text-[#9ba39c]">
            {index + 1} / {screens.length}
          </span>
        </p>
        <div className="mt-2 flex gap-1" aria-hidden>
          {guide.stages.map((st, si) => {
            const inStage = screens.filter((s) => s.stageIndex === si);
            const done = inStage.filter((s) => s.index <= index).length;
            return (
              <div key={st.id} className="h-1.5 overflow-hidden rounded-full bg-[#2a322e]" style={{ flex: inStage.length }}>
                <div className="h-full rounded-full bg-[#f2b33d] transition-[width] duration-300"
                  style={{ width: `${(done / inStage.length) * 100}%` }} />
              </div>
            );
          })}
        </div>
        <progress className="sr-only" value={progress} max={1}>{Math.round(progress * 100)}%</progress>
      </section>

      <div className="mt-3 flex items-center gap-3 lg:hidden">
        <p className="flex-1 text-[19px] font-semibold leading-snug text-[#ebe7db]" aria-hidden>
          {item.type === "gate" ? `Meter check: ${item.title}` : isAlive ? "It's alive!" : item.text}
        </p>
        {vread !== null && virtual && item.type === "gate" && (
          <MeterBadge read={vread} pass={gatePass && !probesMoved} explore={probesMoved} />
        )}
      </div>

      <div className="mt-3 grid flex-1 content-start gap-4 lg:grid-cols-[auto_minmax(360px,1fr)] lg:items-start">
        <div className="relative overflow-hidden rounded-xl border border-[#2a322e] bg-[#151a18] lg:sticky lg:top-3 lg:w-[min(56vw,calc((100svh-190px)*0.8))]">
          <div className="aspect-[4/5] w-full">
            <BreadboardView
              guide={guide}
              profile={profile}
              library={context.library}
              scene={sceneState}
              callouts={item.type === "step" ? item.callouts : []}
              overlay={
                item.type === "gate"
                  ? {
                      probes: overlayProbes,
                      suspect: shownCause?.suspect,
                      shouldBe: shownCause?.shouldBe,
                    }
                  : undefined
              }
              alive={alive}
              camera={camera}
              frame={FRAME}
              onHoleTap={onHoleTap}
            />
          </div>
          <div className="pointer-events-none absolute bottom-2 right-2 w-[22%] min-w-16 max-w-28 overflow-hidden rounded-md border border-[#3a443f] shadow-lg shadow-black/40">
            <div style={{ aspectRatio: `${sceneBox(grid).w} / ${sceneBox(grid).h}` }}>
              <BreadboardView
                guide={guide}
                profile={profile}
                library={context.library}
                scene={{ ...sceneState, boards: true, current: null }}
                callouts={[]}
                camera={sceneBox(grid)}
                frame={{ w: sceneBox(grid).w, h: sceneBox(grid).h }}
                overview={{ camera }}
                title="Whole layout, with the zoomed area marked"
              />
            </div>
          </div>
        </div>

        <div className="flex flex-col gap-4">
          {coach !== null && (
            <p role="status"
              className="fixed inset-x-0 bottom-[84px] z-10 mx-3 rounded-lg border border-[#f2b33d] bg-[#2b2412] px-3 py-2.5 text-[15px] font-semibold leading-snug text-[#f6d48a] shadow-lg shadow-black/50 lg:static lg:mx-0 lg:text-base">
              {coach}
            </p>
          )}
          {item.type === "step" ? (
            <StepPanel step={item} alive={isAlive && guide.alive !== null ? { ledOn: ledLit, pressed, onPress: setPressed } : undefined} />
          ) : virtual ? (
            <VirtualGatePanel
              gate={item}
              read={vread}
              pass={gatePass}
              probesMoved={probesMoved}
              nextProbe={nextProbe}
              mode={gateMode}
              trueIdx={trueIdx}
              onResetProbes={resetProbes}
            />
          ) : (
            <GatePanel
              gate={item}
              mode={gateMode}
              onOk={() => go(index + 1)}
              onNotSeen={() => setGateMode({ kind: "diagnose", fault: 0 })}
              onNextCause={() =>
                setGateMode((m) =>
                  m.kind === "diagnose" && m.fault + 1 < item.faults.length
                    ? { kind: "diagnose", fault: m.fault + 1 }
                    : { kind: "stuck" },
                )
              }
              onRetest={() => setGateMode({ kind: "ask" })}
            />
          )}
          {canInjectHere && (
            <InjectPanel canInject={injectable.length > 0} faultActive={fault !== null} notice={notice} onInject={inject} />
          )}
          {screen.usbUnplugged && !(item.type === "step" && item.action.kind === "plug-usb") && <UsbMarker />}
          <nav
            aria-label="Steps"
            className="fixed inset-x-0 bottom-0 z-10 flex gap-3 border-t border-[#2a322e] bg-[#151a18]/95 px-3 py-3 backdrop-blur lg:static lg:border-0 lg:bg-transparent lg:p-0"
          >
            <button
              type="button"
              onClick={() => go(index - 1)}
              disabled={index === 0}
              className="min-h-14 flex-1 rounded-lg border border-[#3a443f] text-lg font-semibold text-[#ebe7db] disabled:opacity-35 lg:flex-none lg:px-8"
            >
              Back
            </button>
            {item.type === "step" && index < screens.length - 1 && (
              <button
                type="button"
                onClick={() => go(index + 1)}
                className="min-h-14 flex-[2] rounded-lg bg-[#f2b33d] text-lg font-bold text-[#1a1405] lg:flex-1"
              >
                {nextLabel(screens, index)}
              </button>
            )}
            {item.type === "gate" && virtualAction !== null && (
              <button
                type="button"
                onClick={virtualAction.onClick}
                className={`min-h-14 flex-[2] rounded-lg text-lg font-bold lg:flex-1 ${virtualAction.tone === "go" ? "bg-[#f2b33d] text-[#1a1405]" : "border-2 border-[#e5604d] bg-[#2a1714] text-[#ffd9d2]"}`}
              >
                {virtualAction.label}
              </button>
            )}
            {item.type === "gate" && !virtual && (
              <p className="flex min-h-14 flex-[2] items-center justify-center rounded-lg border border-dashed border-[#3a443f] px-3 text-center text-[15px] text-[#9ba39c] lg:flex-1">
                Answer the check to go on
              </p>
            )}
            {index === screens.length - 1 && (
              <Link
                href="/"
                className="flex min-h-14 flex-[2] items-center justify-center rounded-lg bg-[#f2b33d] text-lg font-bold text-[#1a1405] lg:flex-1"
              >
                Finish
              </Link>
            )}
          </nav>
        </div>
      </div>
    </main>
  );
}

function BenchToggle({ bench, onChange }: { bench: BenchMode; onChange: (b: BenchMode) => void }) {
  const opt = (b: BenchMode, label: string) => (
    <button
      type="button"
      role="radio"
      aria-checked={bench === b}
      onClick={() => onChange(b)}
      className={`min-h-10 flex-1 rounded-md px-2 text-[14px] font-semibold leading-tight sm:text-[15px] transition-colors ${bench === b ? "bg-[#ebe7db] text-[#151a18]" : "text-[#c9c5b9]"}`}
    >
      {label}
    </button>
  );
  return (
    <div role="radiogroup" aria-label="How you are building" className="mt-3 flex gap-1 rounded-lg border border-[#3a443f] bg-[#1b211e] p-1">
      {opt("parts", "I have the parts")}
      {opt("virtual", "No hardware: virtual bench")}
    </div>
  );
}

/** What a gate expects, in words for the meter face ("a beep", "209 Ω to 231 Ω"). */
function wantWords(gate: Gate): string {
  const e = gateExpectation(gate, [], context.library, { parts: [] });
  if (e === null) return "a reading IGOR could not work out";
  const r = e.reading;
  if (r === "Beeps") return "a beep";
  if (r === "Silent, no beep") return "no beep";
  return r.charAt(0).toLowerCase() + r.slice(1);
}

function MeterBadge({ read, pass, explore }: { read: MeterFace; pass: boolean; explore: boolean }) {
  const d = read;
  const tone = explore ? "#9ba39c" : pass ? "#7fcf6a" : "#e5604d";
  return (
    <div className="flex shrink-0 flex-col items-center gap-0.5" aria-hidden>
      <div className="rounded-md border-2 bg-[#a9c79a] px-2 py-0.5 text-right text-2xl font-bold tabular-nums text-[#1d2a18]"
        style={{ fontFamily: "var(--font-plex-mono), ui-monospace, monospace", minWidth: "4.4rem", borderColor: tone }}>
        {d.text}
      </div>
      <span className="text-xs font-bold uppercase tracking-wide" style={{ color: tone }}>
        {explore ? "exploring" : pass ? "pass" : "wrong"}
      </span>
    </div>
  );
}

function VirtualGatePanel({ gate, read, pass, probesMoved, nextProbe, mode, trueIdx, onResetProbes }: {
  gate: Gate; read: MeterFace | null; pass: boolean; probesMoved: boolean; nextProbe: "red" | "black";
  mode: GateMode; trueIdx: number; onResetProbes: () => void;
}) {
  const d = read;
  const want = wantWords(gate);
  const verdictOk = pass && !probesMoved;
  let body: ReactNode = null;
  if (mode.kind === "diagnose") {
    const f = gate.faults[mode.fault];
    const found = mode.fault === trueIdx;
    body = (
      <div className={`mt-4 rounded-lg border-2 p-4 ${found ? "border-[#7fcf6a] bg-[#16221a]" : "border-[#f2b33d] bg-[#221f14]"}`}>
        <p className={`text-sm font-semibold ${found ? "text-[#9fe08c]" : "text-[#f2b33d]"}`}>
          Likely cause {mode.fault + 1} of {gate.faults.length}, marked on the drawing{found ? ": this is it" : ""}
        </p>
        <p className="mt-2 text-lg leading-snug text-[#ebe7db]">{faultText(f, context.library)}</p>
        {!found && <p className="mt-2 text-[15px] text-[#a9b1aa]">On this virtual bench, that one checks out.</p>}
        {found && f.shouldBe !== undefined && (
          <p className="mt-2 text-[15px] text-[#c9e8bf]">Fix it moves it to {holeShortLabel(f.shouldBe)}, the hole marked “should be”.</p>
        )}
      </div>
    );
  } else if (mode.kind === "fixed") {
    body = (
      <div className="mt-4 rounded-lg border-2 border-[#7fcf6a] bg-[#16221a] p-4">
        <p className="text-lg leading-snug text-[#ebe7db]">
          Fixed{mode.cause.shouldBe !== undefined ? `: it is back in ${holeShortLabel(mode.cause.shouldBe)}` : ""}. USB was never plugged in, so nothing was harmed. Re-test to confirm.
        </p>
      </div>
    );
  } else if (mode.kind === "stuck") {
    body = (
      <div className="mt-4 rounded-lg border border-[#3a443f] p-4">
        <p className="text-lg leading-snug text-[#ebe7db]">
          IGOR has no more likely causes for this check. Compare every wire and leg with the drawing, one step at a time, using Back.
        </p>
      </div>
    );
  }
  return (
    <section className="rounded-xl border border-[#2a322e] bg-[#1b211e] p-4 sm:p-5" aria-live="polite">
      <p className="text-sm font-semibold text-[#f2b33d]">Virtual bench. USB unplugged.</p>
      <h2 className="mt-1 hidden text-[22px] font-semibold leading-snug text-[#ebe7db] lg:block">{gate.title}</h2>
      <div className="mt-3 flex items-stretch gap-3 rounded-xl border border-[#3a443f] bg-[#262d29] p-3">
        <MeterIcon mode={gate.mode} />
        <div className="flex-1">
          <div className="flex items-center justify-between rounded-md bg-[#a9c79a] px-3 py-1.5 text-[#1d2a18]"
            style={{ fontFamily: "var(--font-plex-mono), ui-monospace, monospace" }}>
            <span className="text-sm font-bold">{gate.mode === "continuity" ? "·)))" : gate.mode === "diode" ? "▶|" : "Ω"}</span>
            <span className="text-4xl font-bold tabular-nums" data-testid="meter-reading">{d?.text ?? "--"}</span>
          </div>
          <p className="mt-1.5 text-sm text-[#c9c5b9]">
            {d?.beep === true ? "Beep! " : ""}IGOR expects {want}
            {gate.hold !== undefined ? ", button held down" : ""}.
          </p>
        </div>
      </div>
      {probesMoved ? (
        <p className="mt-3 rounded-lg bg-[#151a18] px-3 py-2 text-[15px] font-semibold text-[#c9c5b9]">
          Exploring: probes moved off the check.{" "}
          <button type="button" onClick={onResetProbes} className="underline underline-offset-2">Put them back</button>
        </p>
      ) : (
        <p className={`mt-3 rounded-lg px-3 py-2 text-[17px] font-bold ${verdictOk ? "bg-[#16221a] text-[#9fe08c]" : "bg-[#2a1714] text-[#ffb4a6]"}`}>
          {verdictOk ? "Pass: the reading matches." : "Wrong reading. Something is wired differently."}
        </p>
      )}
      <ul className="mt-3 space-y-2 text-base leading-snug text-[#d9d5c9]">
        <li className="flex gap-3"><span className="mt-1 h-4 w-4 shrink-0 rounded-full border-2 border-white bg-[#e0372a]" aria-hidden />{gate.redText}</li>
        <li className="flex gap-3"><span className="mt-1 h-4 w-4 shrink-0 rounded-full border-2 border-white bg-[#151515]" aria-hidden />{gate.blackText}</li>
      </ul>
      <p className="mt-2 text-sm text-[#9ba39c]">Tap any hole on the drawing to move the {nextProbe} probe there.</p>
      {body}
      <p className="mt-3 text-[15px] leading-relaxed text-[#a9b1aa]">{gate.why}</p>
    </section>
  );
}

function InjectPanel({ canInject, faultActive, notice, onInject }: { canInject: boolean; faultActive: boolean; notice: string | null; onInject: () => void }) {
  return (
    <section className="rounded-xl border border-dashed border-[#3a443f] p-4">
      {faultActive ? (
        <p className="text-[15px] leading-snug text-[#d9d5c9]">{notice ?? "A fault is hidden in your build. The meter checks ahead will find it."}</p>
      ) : (
        <>
          <button type="button" onClick={onInject} disabled={!canInject}
            className="min-h-12 w-full rounded-lg border-2 border-[#e5604d] text-base font-bold text-[#ffd9d2] disabled:opacity-40">
            Inject a fault
          </button>
          <p className="mt-2 text-sm text-[#9ba39c]">Make one realistic wiring mistake, then let the meter checks find it.</p>
        </>
      )}
    </section>
  );
}

function guideDevkitOrThrow(screens: readonly Screen[]) {
  for (const s of screens) {
    if (s.item.type === "step" && s.item.action.kind === "devkit") return s.item.action.devkit;
  }
  throw new Error("This guide places no DevKit.");
}

function nextLabel(screens: readonly Screen[], index: number): string {
  const next = screens[index + 1];
  if (next === undefined) return "Next";
  if (next.item.type === "gate") return "Next: meter check";
  if (next.item.type === "step" && next.item.action.kind === "alive") return "Run it";
  if (next.item.type === "step" && next.item.action.kind === "plug-usb") return "Next: power";
  return "Next";
}

function UsbMarker() {
  return (
    <p className="flex items-center gap-2.5 rounded-lg border border-[#3a443f] bg-[#1b211e] px-3 py-2 text-[15px] leading-snug text-[#d9d5c9]">
      <svg viewBox="0 0 32 32" className="h-6 w-6 shrink-0" aria-hidden>
        <rect x="9" y="4" width="14" height="12" rx="2" fill="none" stroke="#9ba39c" strokeWidth="2" />
        <path d="M13 16v6h6v-6M16 22v6" stroke="#9ba39c" strokeWidth="2" fill="none" />
        <path d="M5 27L27 5" stroke="#f2b33d" strokeWidth="2.6" strokeLinecap="round" />
      </svg>
      <span>USB stays unplugged until the meter checks pass.</span>
    </p>
  );
}

function HoleList({ holes }: { holes: string[] }) {
  if (holes.length === 0) return null;
  return (
    <ul className="mt-4 space-y-1.5">
      {holes.map((h, i) => (
        <li key={h} className="flex items-baseline gap-3 text-[15px] text-[#c9c5b9]">
          <span className="w-12 shrink-0 rounded bg-[#f2b33d] px-1.5 py-0.5 text-center font-bold text-[#1a1405]"
            style={{ fontFamily: "var(--font-plex-mono), ui-monospace, monospace" }}>
            {holes.length === 2 ? (i === 0 ? "from" : "to") : i + 1}
          </span>
          <span>{capitalise(holeWords(h))}</span>
        </li>
      ))}
    </ul>
  );
}

function capitalise(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

function StepPanel({ step, alive }: { step: Step; alive?: { ledOn: boolean; pressed: boolean; onPress: (d: boolean) => void } }) {
  const isAlive = step.action.kind === "alive";
  const isPlug = step.action.kind === "plug-usb";
  const showHoles = step.action.kind === "wire" || step.action.kind === "part";
  const check = step.action.kind === "check" ? step.action.phase : null;
  return (
    <section className="rounded-xl border border-[#2a322e] bg-[#1b211e] p-4 sm:p-5">
      {isAlive && <p className="hidden text-4xl font-bold tracking-tight text-[#f2b33d] lg:block">It&apos;s alive!</p>}
      {check !== null && (
        <p className="mb-2 inline-flex items-center gap-2 rounded-full border border-[#f2b33d] px-3 py-1 text-[15px] font-bold text-[#f2b33d]">
          {check === "part-alone" ? "Check on the part alone" : check === "powered" ? "Check with USB plugged in" : "Board self-test"}
        </p>
      )}
      {isPlug && (
        <p className="mb-2 inline-flex items-center gap-2 rounded-full bg-[#f2b33d] px-3 py-1 text-[15px] font-bold text-[#1a1405]">
          Power goes on now
        </p>
      )}
      <p className={`${isAlive ? "mt-2 text-xl" : "hidden text-[22px] lg:block"} font-semibold leading-snug text-[#ebe7db]`}>
        {isAlive ? step.text.replace(/^It's alive!\s*/, "") : step.text}
      </p>
      {step.hint !== undefined && <p className="text-base lg:mt-2 leading-relaxed text-[#a9b1aa]">{step.hint}</p>}
      {showHoles && <HoleList holes={step.callouts} />}
      {isAlive && alive !== undefined && (
        <>
          <button
            type="button"
            className={`mt-5 min-h-16 w-full select-none rounded-lg border-2 text-lg font-bold transition-colors ${alive.pressed ? "border-[#f2b33d] bg-[#f2b33d] text-[#1a1405]" : "border-[#f2b33d] text-[#f2b33d]"}`}
            style={{ touchAction: "none" }}
            onPointerDown={(e) => { e.preventDefault(); alive.onPress(true); }}
            onPointerUp={() => alive.onPress(false)}
            onPointerLeave={() => alive.onPress(false)}
            onPointerCancel={() => alive.onPress(false)}
            onKeyDown={(e) => { if (e.key === " " || e.key === "Enter") { e.preventDefault(); alive.onPress(true); } }}
            onKeyUp={() => alive.onPress(false)}
            aria-pressed={alive.pressed}
          >
            {alive.pressed ? "Holding: LED stays lit" : "Hold the button"}
          </button>
          <p className="mt-4 text-[15px] text-[#9ba39c]">Yes, master. It blinks. On your bench, the LED does this once the blink sketch is running.</p>
        </>
      )}
    </section>
  );
}

function MeterIcon({ mode }: { mode: Gate["mode"] }) {
  return (
    <svg viewBox="0 0 48 48" className="h-12 w-12 shrink-0" aria-hidden>
      <rect x="6" y="3" width="36" height="42" rx="6" fill="#262d29" stroke="#4a554f" strokeWidth="1.5" />
      <rect x="11" y="8" width="26" height="12" rx="2" fill="#a9c79a" />
      <circle cx="24" cy="32" r="8" fill="#1b211e" stroke="#f2b33d" strokeWidth="2" />
      {mode === "continuity" ? (
        <path d="M20.5 32h2l2-3v6l-2-3M27 29.5c1.2 1.4 1.2 3.6 0 5" stroke="#f2b33d" strokeWidth="1.6" fill="none" strokeLinecap="round" />
      ) : mode === "diode" ? (
        <path d="M19 32h4M23 28.5v7l5-3.5zM28 28.5v7M28 32h3" stroke="#f2b33d" strokeWidth="1.5" fill="none" strokeLinejoin="round" />
      ) : (
        <text x="24" y="36" textAnchor="middle" fontSize="11" fontWeight="700" fill="#f2b33d">Ω</text>
      )}
      <text x="24" y="17.5" textAnchor="middle" fontSize="8" fontWeight="700" fill="#22301e"
        style={{ fontFamily: "var(--font-plex-mono), monospace" }}>{mode === "continuity" ? "·))" : mode === "diode" ? "▶|" : "Ω"}</text>
    </svg>
  );
}

function ToleranceBand({ min, max, nominal, tolerancePct }: { min: number; max: number; nominal: number; tolerancePct: number }) {
  // A scale from 20 % under to 20 % over nominal, with the accepted band shaded.
  const lo = nominal * 0.8;
  const hi = nominal * 1.2;
  const pos = (v: number) => `${((v - lo) / (hi - lo)) * 100}%`;
  return (
    <div className="mt-3" aria-label={`Accepted band ${min} to ${max} ohm`}>
      <div className="relative h-3 rounded-full bg-[#2a322e]">
        <div className="absolute inset-y-0 rounded-full bg-[#f2b33d]" style={{ left: pos(min), width: `calc(${pos(max)} - ${pos(min)})` }} />
        <div className="absolute -top-1 h-5 w-0.5 bg-[#ebe7db]" style={{ left: pos(nominal) }} />
      </div>
      <div className="relative mt-1 h-5 text-sm tabular-nums text-[#9ba39c]">
        <span className="absolute -translate-x-1/2" style={{ left: pos(min) }}>{min}</span>
        <span className="absolute -translate-x-1/2 text-[#ebe7db]" style={{ left: pos(nominal) }}>{nominal}</span>
        <span className="absolute -translate-x-1/2" style={{ left: pos(max) }}>{max}</span>
      </div>
      <p className="sr-only">Tolerance {tolerancePct} percent.</p>
    </div>
  );
}

function GatePanel({ gate, mode, onOk, onNotSeen, onNextCause, onRetest }: {
  gate: Gate; mode: GateMode; onOk: () => void; onNotSeen: () => void; onNextCause: () => void; onRetest: () => void;
}) {
  const expect = useMemo(() => gateExpectation(gate, [], context.library, { parts: [] }), [gate]);
  let body: ReactNode;
  if (mode.kind === "ask") {
    body = (
      <div className="mt-5 grid grid-cols-1 gap-3 sm:grid-cols-2">
        <button type="button" onClick={onOk} className="min-h-16 rounded-lg bg-[#f2b33d] text-lg font-bold text-[#1a1405]">
          Reading OK
        </button>
        <button type="button" onClick={onNotSeen} className="min-h-16 rounded-lg border-2 border-[#ebe7db]/70 text-lg font-bold text-[#ebe7db]">
          Not what I see
        </button>
      </div>
    );
  } else if (mode.kind === "diagnose") {
    const f = gate.faults[mode.fault];
    body = (
      <div className="mt-5 rounded-lg border-2 border-[#f2b33d] bg-[#221f14] p-4">
        <p className="text-sm font-semibold text-[#f2b33d]">
          Likely cause {mode.fault + 1} of {gate.faults.length}, marked on the drawing
        </p>
        <p className="mt-2 text-[15px] text-[#c9c5b9]">If you see: <span className="font-semibold text-[#ebe7db]">{f.reading}</span></p>
        <p className="mt-2 text-lg leading-snug text-[#ebe7db]">{faultText(f, context.library)}</p>
        <p className="mt-2 text-[15px] text-[#a9b1aa]">USB is still unplugged, so it is safe to move parts.</p>
        <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
          <button type="button" onClick={onRetest} className="min-h-14 rounded-lg bg-[#f2b33d] text-lg font-bold text-[#1a1405]">
            Fixed it, re-test
          </button>
          <button type="button" onClick={onNextCause} className="min-h-14 rounded-lg border-2 border-[#ebe7db]/70 text-base font-bold text-[#ebe7db]">
            {mode.fault + 1 < gate.faults.length ? "Not this, next cause" : "None of these"}
          </button>
        </div>
      </div>
    );
  } else {
    body = (
      <div className="mt-5 rounded-lg border border-[#3a443f] p-4">
        <p className="text-lg leading-snug text-[#ebe7db]">
          IGOR has no more likely causes for this check. Compare every wire and leg with the drawing, one step at a time, using Back.
        </p>
        <button type="button" onClick={onRetest} className="mt-4 min-h-14 w-full rounded-lg bg-[#f2b33d] text-lg font-bold text-[#1a1405]">
          Re-test
        </button>
      </div>
    );
  }
  return (
    <section className="rounded-xl border border-[#2a322e] bg-[#1b211e] p-4 sm:p-5" aria-live="polite">
      <p className="text-sm font-semibold text-[#f2b33d]">Power off. Meter on the bench.</p>
      <h2 className="mt-1 hidden text-[22px] lg:block font-semibold leading-snug text-[#ebe7db]">{gate.title}</h2>
      <div className="mt-4 flex items-center gap-3">
        <MeterIcon mode={gate.mode} />
        <div>
          <p className="text-sm text-[#9ba39c]">Set the meter to</p>
          <p className="text-lg font-semibold text-[#ebe7db]">{expect?.setting ?? gate.mode}</p>
        </div>
      </div>
      <ul className="mt-4 space-y-2 text-base leading-snug text-[#d9d5c9]">
        <li className="flex gap-3"><span className="mt-1 h-4 w-4 shrink-0 rounded-full border-2 border-white bg-[#e0372a]" aria-hidden />{gate.redText}</li>
        <li className="flex gap-3"><span className="mt-1 h-4 w-4 shrink-0 rounded-full border-2 border-white bg-[#151515]" aria-hidden />{gate.blackText}</li>
      </ul>
      <div className="mt-4 rounded-lg bg-[#151a18] p-3">
        <p className="text-sm text-[#9ba39c]">You should see</p>
        {expect === null ? (
          <p className="text-lg text-[#e5604d]">IGOR&apos;s rule check gave no reading for this gate. Do not go on.</p>
        ) : (
          <>
            <p className="text-3xl font-bold tabular-nums text-[#ebe7db]">{expect.reading}</p>
            {expect.band !== null && <ToleranceBand {...expect.band} />}
            <p className="mt-1 text-sm leading-snug text-[#9ba39c]">{expect.basis}</p>
          </>
        )}
      </div>
      <p className="mt-3 text-[15px] leading-relaxed text-[#a9b1aa]">{gate.why}</p>
      {body}
    </section>
  );
}
