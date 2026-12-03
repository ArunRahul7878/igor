"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import { gridOf } from "../../src/planner";
import { BreadboardView, boardPinAt, bodyBox, devkitBounds } from "../../src/render/breadboard/breadboard-view";
import { placeDevkit } from "../../src/render/breadboard/devkit";
import { boundsOf, cameraFrame, drawingMatchesGrid, holeShortLabel, holeWords, holeXY, PITCH, sceneBox } from "../../src/render/breadboard/geometry";
import type { Box, Point } from "../../src/render/breadboard/geometry";
import { flattenGuide, focusBox, probeHole, sceneAt, suspectPointsIn } from "../../src/render/breadboard/scene";
import type { SceneState, Screen } from "../../src/render/breadboard/scene";
import { PartCloseup } from "../../src/render/breadboard/part-closeup";
import { bodyCorners, familyOf, frameOnBoard, variantOf } from "../../src/render/breadboard/part-drawings";
import { faultText, gateExpectation } from "../../src/render/guide-view";
import { gateMembers } from "../../src/render/guide";
import type { BuildGuide, FaultSignature, Gate, PartPlacement, Step, WirePlacement } from "../../src/render/guide";
import { checkKey, isRequired, stagePages, troubleshootFor } from "../../src/render/stage-pages";
import type { PageCheck } from "../../src/render/stage-pages";
import { applyPlannerFault, injectablePlannerFaults, plannerCauseIndex } from "../../src/render/planner-bench";
import { ASSUMED_NOTE, UNKNOWN_NOTE, labContextOf, labRead } from "../../src/render/lab-read";
import type { LabRead, MeterFace } from "../../src/render/lab-read";
import type { PlannedBuild } from "../../src/render/planner-guide";
import { gateProbeHoles, judgeCoach, meterDisplay, readGate } from "../../src/render/virtual-bench";
import type { BenchContext, CoachState } from "../../src/render/virtual-bench";
import type { Library } from "../../src/parts";
import { useLibraryContext } from "../check/library";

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
  const context = useLibraryContext();
  return useMemo(() => {
    const guide = build.guide;
    const screens = flattenGuide(guide);
    const scenes = screens.map((_, i) => sceneAt(screens, i));
    const profileEntry = context.library.boardProfiles.get(guide.plan.board);
    const benchCtx: BenchContext | null =
      profileEntry === undefined ? null : { guide, profile: profileEntry.board, library: context.library, ruleGates: [] };
    const judgeStart = Math.max(0, screens.findIndex((s) => s.item.id === guide.judgeDemo?.startAt));
    // The virtual bench's one reading source: the lab's reading API (src/render/lab-read.ts).
    const labCtx = profileEntry === undefined ? null : labContextOf(build.planner, guide.plan, context.library, profileEntry.board);
    return { guide, screens, scenes, profileEntry, benchCtx, judgeStart, labCtx };
  }, [build, context]);
}

/**
 * The guided build of one plan, from the planner. `params` is the page's query:
 * `step`, `bench=virtual`, `demo=judge` (the 30-second path), `fault`.
 */
export default function GuidedBuild({ build, params, preview = false }: { build: PlannedBuild; params: URLSearchParams; preview?: boolean }) {
  // A new query (for example the 30-second demo link) starts a fresh run.
  return <Views key={`${build.guide.id}?${params.toString()}`} build={build} params={params} preview={preview} />;
}

type View = { kind: "pages"; page: number } | { kind: "wires"; index: number | null; fault: number | null; member: number | null };

/**
 * One page per stage by default (stage-pages.ts); "Guide me wire by wire" opens
 * the stage's screens one at a time. A link to a step (`?step=`), the judge path
 * (`?demo=judge`) or `?view=wires` opens the screens directly.
 */
function Views({ build, params, preview }: { build: PlannedBuild; params: URLSearchParams; preview: boolean }) {
  const drill = params.get("demo") === "judge" || params.has("step") || params.get("view") === "wires";
  const [view, setView] = useState<View>(
    drill ? { kind: "wires", index: null, fault: null, member: null } : { kind: "pages", page: Math.max(0, Number(params.get("page") ?? "1") - 1 || 0) },
  );
  if (view.kind === "wires") {
    return (
      <Player key={`w${view.index ?? "q"}-${view.fault ?? ""}-${view.member ?? ""}`} build={build} params={params} preview={preview}
        startAt={view.index} startFaultAt={view.fault} startMember={view.member}
        onPages={(page) => setView({ kind: "pages", page })} />
    );
  }
  return (
    <StagePageView key={`p${view.page}`} build={build} page={view.page} preview={preview}
      onPage={(page) => setView({ kind: "pages", page })}
      onDrill={(index, fault, member) => setView({ kind: "wires", index, fault, member })} />
  );
}

function Player({ build, params, preview, startAt = null, startFaultAt = null, startMember = null, onPages }: {
  build: PlannedBuild; params: URLSearchParams; preview: boolean;
  startAt?: number | null; startFaultAt?: number | null; startMember?: number | null; onPages?: (page: number) => void;
}) {
  const context = useLibraryContext();
  const { guide, screens, scenes, profileEntry, benchCtx, judgeStart, labCtx } = useBuild(build);
  const judge = startAt === null && params.get("demo") === "judge" && guide.judgeDemo !== undefined;
  const startStep = startAt !== null ? clampIndex(startAt, screens.length) : judge ? judgeStart : clampIndex(Number(params.get("step") ?? "1") - 1, screens.length);
  const startFault = startFaultAt !== null ? String(startFaultAt) : startAt !== null ? null : params.get("fault");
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
  /** The gate of a shared gate screen being read (null: the first that reads wrong, else the first). */
  const [memberSel, setMemberSel] = useState<number | null>(startMember);
  /** Members answered "Reading OK" with real parts. */
  const [passed, setPassed] = useState<ReadonlySet<number>>(new Set());
  /** Answers to the rows of a check screen, and a part whose labels differ. */
  const [answers, setAnswers] = useState<Readonly<Record<string, "yes" | "no">>>({});
  const [labelsDiffer, setLabelsDiffer] = useState(false);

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
    setMemberSel(null);
    setPassed(new Set());
    setAnswers({});
    setLabelsDiffer(false);
    resetProbes();
  };
  const switchBench = (b: BenchMode) => {
    setBench(b);
    setFaultId(null);
    setGateMode({ kind: "ask" });
    setNotice(null);
    setMemberSel(null);
    setPassed(new Set());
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

  // A gate screen reads one gate at a time: its members, each with its own reading and answer.
  const members = item.type === "gate" ? gateMembers(item) : [];
  const readOf = (g: Gate): LabRead | null => (labCtx === null ? null : labRead(labCtx, g.plannerGate ?? g.id, fault));
  const memberReads = virtual ? members.map(readOf) : [];
  const firstWrong = memberReads.findIndex((r) => r?.verdict === "fail");
  const member = Math.min(memberSel ?? (firstWrong >= 0 ? firstWrong : 0), Math.max(0, members.length - 1));
  const gate: Gate | null = members[member] ?? null;

  const faultIndex = gate !== null && gateMode.kind === "diagnose" ? gateMode.fault : null;
  const cause = gate !== null && faultIndex !== null ? gate.faults[faultIndex] : undefined;

  // Virtual meter on a gate screen: the planner's reading at the check's probes; the lab's when exploring.
  let vread: MeterFace | null = null;
  let suggested: Probes | null = null;
  let gatePass = false;
  let gateNote = "";
  let trueIdx = -1;
  if (virtual && gate !== null) {
    const s = gateProbeHoles(gate, sceneState, pins);
    suggested = s.red !== null && s.black !== null ? { red: s.red, black: s.black } : null;
    const planned = memberReads[member] ?? null;
    // Not wrong: passed, or a check the lab cannot simulate (it does not block, and is not called a pass).
    gatePass = planned?.ok === true;
    gateNote = planned?.note ?? "";
    vread = planned?.face ?? null;
    if (probes !== null && suggested !== null && (probes.red !== suggested.red || probes.black !== suggested.black)) {
      const lab = readGate(gate, sceneState, benchCtx, probes);
      vread = lab === null ? null : { text: meterDisplay(lab.reading).text, beep: meterDisplay(lab.reading).beep };
    }
    trueIdx = planned?.verdict === "fail" ? plannerCauseIndex(gate, faultId) : -1;
  }
  const probesMoved = probes !== null && suggested !== null && (probes.red !== suggested.red || probes.black !== suggested.black);
  const allPass = virtual ? memberReads.every((r) => r?.ok === true) : members.every((_, i) => passed.has(i));

  // A check on the part alone, or the label callout of a part screen: the part drawn large on its own.
  const checkAction = item.type === "step" && item.action.kind === "check" ? item.action : null;
  const checks = checkAction?.checks ?? [];
  const aloneRef = checkAction !== null && checkAction.phase === "part-alone" && checkAction.ref != null ? checkAction.ref : null;
  const labelRef = item.type === "step" && item.action.kind === "part" && item.labels !== undefined ? item.action.part.ref : null;
  const activeCheck = checks.find((c) => answers[c.gate] !== "yes") ?? checks[0];

  let focus = focusBox(grid, guide, screen, pins, faultIndex, member);
  if (isAlive) {
    const legs = sceneState.parts.flatMap((p) => p.legs.map((l) => l.hole));
    focus = boundsOf(legs.map(holeXY), 4 * PITCH, sceneBox(grid));
  } else if (item.type === "step" && item.action.kind === "devkit") {
    const b = devkitBounds(guide, profile, sceneState);
    focus = b === null ? focus : { x: b.x - 3 * PITCH, y: b.y - 2.5 * PITCH, w: b.w + 6 * PITCH, h: b.h + 6 * PITCH };
  } else if (item.type === "step" && item.action.kind === "part") {
    focus = boundsOf(partPoints(item.action.part, guide, sceneState, context.library), 2 * PITCH, sceneBox(grid));
  } else if (checkAction !== null) {
    // A check with power or a self-test: the legs and pins it probes, else the part it tests.
    const pts: Point[] = [];
    for (const c of checks) {
      for (const leg of [c.redLeg, c.blackLeg]) {
        const h = leg === undefined ? null : probeHole({ leg }, pins, sceneState.parts);
        if (h !== null) pts.push(holeXY(h));
      }
    }
    if (item.type === "step") pts.push(...item.callouts.map(holeXY));
    const part = sceneState.parts.find((p) => p.ref === checkAction.ref);
    if (pts.length === 0 && part !== undefined) pts.push(...partPoints(part, guide, sceneState, context.library));
    focus = boundsOf(pts, 3 * PITCH, focus);
  } else if (item.type === "step" && item.action.kind === "unplug") {
    focus = boundsOf(pins.map((p) => holeXY(p.hole)), 3 * PITCH, sceneBox(grid));
  } else if (virtual && gate !== null) {
    const pts: Point[] = [];
    const at = probes ?? suggested;
    if (at !== null) pts.push(holeXY(at.red), holeXY(at.black));
    if (gate.hold !== undefined) {
      const held = sceneState.parts.find((p) => p.ref === gate.hold);
      if (held !== undefined) pts.push(...held.legs.map((l) => holeXY(l.hole)));
    }
    const shown = gateMode.kind === "fixed" ? gateMode.cause : cause;
    if (shown !== undefined) {
      pts.push(...suspectPointsIn(shown.suspect, sceneState, guide, pins));
      if (shown.shouldBe !== undefined) pts.push(holeXY(shown.shouldBe));
    }
    focus = boundsOf(pts, 2.5 * PITCH, sceneBox(grid));
  }
  if (labelRef !== null) {
    // Room at the top for the label callout, which covers the upper left of the drawing.
    focus = { x: focus.x, y: focus.y - focus.h * 0.5, w: focus.w, h: focus.h * 1.5 };
  }
  const camera = cameraFrame(grid, focus, ASPECT, 14 * PITCH, 17.5 * PITCH);

  const checkProbes = (() => {
    if (activeCheck === undefined) return undefined;
    const red = activeCheck.redLeg === undefined ? null : probeHole({ leg: activeCheck.redLeg }, pins, sceneState.parts);
    const black = activeCheck.blackLeg === undefined ? null : probeHole({ leg: activeCheck.blackLeg }, pins, sceneState.parts);
    return red === null && black === null ? undefined : { red, black };
  })();
  const overlayProbes =
    gate !== null
      ? virtual
        ? (probes ?? suggested ?? { red: null, black: null })
        : { red: probeHole(gate.red, pins, sceneState.parts), black: probeHole(gate.black, pins, sceneState.parts) }
      : checkProbes;

  const alive = isAlive
    ? { ledOn: ledLit, pressed, onPress: setPressed }
    : gate !== null && gate.hold !== undefined
      ? { ledOn: false, pressed: true }
      : undefined;

  const onHoleTap =
    virtual && gate !== null && suggested !== null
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

  const nextUnpassed = (from: number): number => {
    for (let k = 1; k <= members.length; k++) {
      const i = (from + k) % members.length;
      if (virtual ? memberReads[i]?.ok !== true : !passed.has(i)) return i;
    }
    return -1;
  };
  const pickMember = (i: number) => {
    setMemberSel(i);
    setGateMode({ kind: "ask" });
    resetProbes();
  };

  // Primary action in the bottom bar on a virtual gate.
  let virtualAction: { label: string; onClick: () => void; tone: "go" | "warn" } | null = null;
  if (virtual && gate !== null) {
    if (gateMode.kind === "ask") {
      if (probesMoved) virtualAction = { label: "Put the probes back", onClick: resetProbes, tone: "warn" };
      else if (gatePass && allPass) virtualAction = { label: nextLabel(screens, index), onClick: () => go(index + 1), tone: "go" };
      else if (gatePass) virtualAction = { label: "Next check", onClick: () => pickMember(Math.max(0, nextUnpassed(member))), tone: "go" };
      else virtualAction = { label: "Not what I expected", onClick: () => { resetProbes(); setGateMode({ kind: "diagnose", fault: 0 }); }, tone: "warn" };
    } else if (gateMode.kind === "diagnose") {
      const c = gate.faults[gateMode.fault];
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
        const more = gateMode.fault + 1 < gate.faults.length;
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
  const okMember = () => {
    const next = new Set(passed);
    next.add(member);
    setPassed(next);
    setGateMode({ kind: "ask" });
    const left = members.findIndex((_, i) => !next.has(i));
    if (left < 0) go(index + 1);
    else setMemberSel(left);
  };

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
        isPlug: item.action.kind === "plug-usb" || item.banner?.usb === "plugged",
      };
    } else {
      cs = {
        screen: "gate",
        mode: gateMode.kind,
        pass: gatePass && !probesMoved,
        trueCause: gateMode.kind === "diagnose" && gateMode.fault === trueIdx,
        expect: gate === null ? "" : wantWords(gate, context.library),
      };
    }
    coach = judgeCoach(cs);
  }

  const progress = (index + 1) / screens.length;
  const shownCause = gateMode.kind === "fixed" ? undefined : cause;
  const checksOpen = checks.length > 1 && checks.some((c) => answers[c.gate] !== "yes");
  const sentence = gate !== null ? `Meter check: ${item.type === "gate" ? item.title : ""}` : isAlive ? "It's alive!" : item.text;

  const drawing = (
    <BreadboardView
      guide={guide}
      profile={profile}
      library={context.library}
      scene={sceneState}
      callouts={item.type === "step" && item.action.kind !== "check" ? item.callouts : []}
      overlay={
        gate !== null || checkProbes !== undefined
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
  );

  return (
    <main className={`mx-auto flex w-full max-w-6xl flex-1 flex-col px-3 pt-2 sm:px-5 lg:pb-8 ${coach !== null ? "pb-52" : "pb-28"}`}>
      <header className="flex items-center gap-x-2.5">
        <Link href="/" className="text-lg font-bold tracking-tight text-[#ebe7db]">IGOR</Link>
        <span className="text-[#5c665f]" aria-hidden>/</span>
        <h1 className="truncate text-lg font-semibold text-[#ebe7db]">{guide.title}</h1>
        {preview && (
          <span className="rounded-full border border-[#f2b33d] px-2.5 py-0.5 text-sm font-semibold text-[#f2b33d]">
            Preview
          </span>
        )}
        {!judge && (
          <Link href="/build/preview?demo=judge"
            className="ml-auto shrink-0 rounded-full bg-[#f2b33d] px-3 py-1 text-sm font-bold text-[#1a1405]">
            30-second demo
          </Link>
        )}
        {!preview && <Link href={`/bench/${guide.id}`} className="shrink-0 rounded-full border border-[#f2b33d] px-3 py-1 text-sm font-bold text-[#f2b33d]">Workbench</Link>}
      </header>

      <section aria-label="Progress" className="mt-2">
        <p className="flex items-baseline justify-between gap-3 text-[15px]">
          <span className="font-semibold text-[#ebe7db]">
            Stage {screen.stageIndex + 1} of {screen.stageCount}: {screen.stageName}
          </span>
          <span className="shrink-0 tabular-nums text-[#9ba39c]">
            {onPages !== undefined ? (
              <button type="button" onClick={() => onPages(screen.stageIndex)} className="font-semibold text-[#f2b33d] underline underline-offset-2">
                Whole stage
              </button>
            ) : (
              <>{index + 1} / {screens.length}</>
            )}
          </span>
        </p>
        <div className="mt-1.5 flex gap-1" aria-hidden>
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

      <div className="mt-2 grid flex-1 content-start gap-3 lg:grid-cols-[auto_minmax(360px,1fr)] lg:items-start lg:gap-4">
        <div className="relative overflow-hidden rounded-xl border border-[#2a322e] bg-[#151a18] lg:sticky lg:top-3 lg:w-[min(56vw,calc((100svh-150px)*0.8))]">
          <div className="aspect-[4/5] w-full">
            {aloneRef !== null ? (
              <PartCloseup library={context.library} plan={guide.plan} ref_={aloneRef}
                probes={{ red: activeCheck?.redLeg?.pin, black: activeCheck?.blackLeg?.pin }}
                title="The part on its own, off the breadboard, with the probes on its legs" />
            ) : (
              drawing
            )}
          </div>
          {item.banner !== undefined && <UsbBanner banner={item.banner} />}
          {aloneRef !== null && (
            <p className="absolute left-2 top-2 rounded-md bg-[#151a18]/90 px-2 py-1 text-[13px] font-semibold text-[#f6d48a]">
              On its own, not in the breadboard
            </p>
          )}
          {labelRef !== null && (
            <div className="absolute left-2 top-2 w-[56%] overflow-hidden rounded-lg border-2 border-[#f2b33d] shadow-lg shadow-black/50"
              aria-label="Labels printed on the part">
              <div className="aspect-[24/17]">
                <PartCloseup library={context.library} plan={guide.plan} ref_={labelRef} title="The part with its labels as printed" />
              </div>
              <p className="bg-[#f2b33d] px-1.5 py-0.5 text-center text-[12px] font-bold text-[#1a1405]">Labels as printed</p>
            </div>
          )}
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
                overview={{ camera: aloneRef !== null ? sceneBox(grid) : camera }}
                title="Whole layout, with the zoomed area marked"
              />
            </div>
          </div>
        </div>

        <div className="flex flex-col gap-3">
          <div className="flex items-center gap-3">
            <p className="flex-1 text-[19px] font-semibold leading-snug text-[#ebe7db] lg:text-[22px]">{sentence}</p>
            {vread !== null && virtual && gate !== null && (
              <MeterBadge read={vread} pass={gatePass && !probesMoved} explore={probesMoved} />
            )}
          </div>
          {coach !== null && (
            <p role="status"
              className="fixed inset-x-0 bottom-[84px] z-10 mx-3 rounded-lg border border-[#f2b33d] bg-[#2b2412] px-3 py-2.5 text-[15px] font-semibold leading-snug text-[#f6d48a] shadow-lg shadow-black/50 lg:static lg:mx-0 lg:text-base">
              {coach}
            </p>
          )}
          {members.length > 1 && (
            <MemberList members={members} active={member} onPick={pickMember}
              status={members.map((_, i) => (virtual ? (memberReads[i]?.verdict === "pass" ? "pass" : memberReads[i]?.verdict === "fail" ? "wrong" : "open") : passed.has(i) ? "pass" : "open"))} />
          )}
          {item.type === "step" ? (
            <StepPanel step={item} alive={isAlive && guide.alive !== null ? { ledOn: ledLit, pressed, onPress: setPressed } : undefined}
              answers={answers} onAnswer={(g, a) => setAnswers({ ...answers, [g]: a })}
              labelsDiffer={labelsDiffer} onLabelsDiffer={() => setLabelsDiffer(true)} />
          ) : gate === null ? null : virtual ? (
            <VirtualGatePanel
              gate={gate}
              read={vread}
              pass={gatePass}
              note={gateNote}
              probesMoved={probesMoved}
              nextProbe={nextProbe}
              mode={gateMode}
              trueIdx={trueIdx}
              onResetProbes={resetProbes}
            />
          ) : (
            <GatePanel
              gate={gate}
              mode={gateMode}
              onNextCause={() =>
                setGateMode((m) =>
                  m.kind === "diagnose" && m.fault + 1 < gate.faults.length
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
          <BenchToggle bench={bench} onChange={switchBench} />
          {!judge && <p className="text-sm leading-snug text-[#9ba39c]">{guide.trustNote}</p>}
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
                disabled={checksOpen || labelsDiffer}
                className="min-h-14 flex-[2] rounded-lg bg-[#f2b33d] text-lg font-bold text-[#1a1405] disabled:opacity-40 lg:flex-1"
              >
                {checksOpen ? "Answer each check" : nextLabel(screens, index)}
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
            {item.type === "gate" && !virtual && gateMode.kind === "ask" && (
              <>
                <button type="button" onClick={() => setGateMode({ kind: "diagnose", fault: 0 })}
                  className="min-h-14 flex-1 rounded-lg border-2 border-[#ebe7db]/60 px-1 text-[15px] font-bold leading-tight text-[#ebe7db] lg:flex-none lg:px-5">
                  Not what I see
                </button>
                <button type="button" onClick={okMember}
                  className="min-h-14 flex-[1.4] rounded-lg bg-[#f2b33d] text-lg font-bold text-[#1a1405] lg:flex-1">
                  Reading OK
                </button>
              </>
            )}
            {item.type === "gate" && !virtual && gateMode.kind !== "ask" && (
              <p className="flex min-h-14 flex-[2] items-center justify-center rounded-lg border border-dashed border-[#3a443f] px-3 text-center text-[15px] text-[#9ba39c] lg:flex-1">
                Follow the cause above, then re-test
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

/** Points a part's drawing fills: its legs, the holes under its body, and its drawn body. */
function partPoints(part: PartPlacement, guide: BuildGuide, scene: SceneState, library: Library): Point[] {
  void scene;
  const pts = [...part.legs.map((l) => holeXY(l.hole)), ...(part.covers ?? []).map(holeXY)];
  const card = library.partCards.get(part.part)?.card;
  const family = familyOf(card);
  if (card !== undefined && family !== null && part.legs.length > 0) {
    const entry = guide.plan.parts.find((p) => p.ref === part.ref);
    pts.push(...bodyCorners(family, frameOnBoard(part, card, family, variantOf(card, entry?.variant), false, false), card));
  }
  // The body as drawn (the same box wires are routed round).
  const b = bodyBox(part, guide, library);
  if (b !== null) pts.push({ x: b.x, y: b.y }, { x: b.x + b.w, y: b.y + b.h });
  return pts;
}

function UsbBanner({ banner }: { banner: { usb: "unplugged" | "plugged"; text: string } }) {
  const plugged = banner.usb === "plugged";
  return (
    <p className={`absolute right-2 top-2 flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[13px] font-bold shadow-lg shadow-black/40 ${plugged ? "bg-[#f2b33d] text-[#1a1405]" : "border border-[#f2b33d] bg-[#151a18]/95 text-[#f6d48a]"}`}
      role="note">
      <svg viewBox="0 0 32 32" className="h-4 w-4" aria-hidden>
        <rect x="9" y="4" width="14" height="12" rx="2" fill="none" stroke="currentColor" strokeWidth="2.4" />
        <path d="M13 16v6h6v-6M16 22v6" stroke="currentColor" strokeWidth="2.4" fill="none" />
        {!plugged && <path d="M5 27L27 5" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" />}
      </svg>
      {banner.text}
    </p>
  );
}

function MemberList({ members, active, status, onPick }: {
  members: Gate[]; active: number; status: ("pass" | "wrong" | "open")[]; onPick: (i: number) => void;
}) {
  return (
    <ol className="flex flex-col gap-1.5" aria-label="Checks on this screen, each with its own reading">
      {members.map((m, i) => (
        <li key={m.id}>
          <button type="button" onClick={() => onPick(i)} aria-current={i === active}
            className={`flex w-full items-center gap-2.5 rounded-lg border px-2.5 py-1.5 text-left text-[15px] leading-snug ${i === active ? "border-[#f2b33d] bg-[#221f14] text-[#ebe7db]" : "border-[#2a322e] text-[#c9c5b9]"}`}>
            <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-[#2a322e] text-[13px] font-bold tabular-nums">{i + 1}</span>
            <span className="flex-1">{lowerFirst(m.title)}</span>
            <span className={`shrink-0 text-[12px] font-bold uppercase ${status[i] === "pass" ? "text-[#9fe08c]" : status[i] === "wrong" ? "text-[#ffb4a6]" : "text-[#9ba39c]"}`}>
              {status[i] === "pass" ? "pass" : status[i] === "wrong" ? "wrong" : "to do"}
            </span>
          </button>
        </li>
      ))}
    </ol>
  );
}

function lowerFirst(s: string): string {
  return /^[A-Z][a-z]/.test(s) ? s.charAt(0).toLowerCase() + s.slice(1) : s;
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
function wantWords(gate: Gate, library: Library): string {
  const e = gateExpectation(gate, [], library, { parts: [] });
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

function VirtualGatePanel({ gate, read, pass, note, probesMoved, nextProbe, mode, trueIdx, onResetProbes }: {
  gate: Gate; read: MeterFace | null; pass: boolean; note: string; probesMoved: boolean; nextProbe: "red" | "black";
  mode: GateMode; trueIdx: number; onResetProbes: () => void;
}) {
  const context = useLibraryContext();
  const d = read;
  const want = wantWords(gate, context.library);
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
      ) : note === UNKNOWN_NOTE ? (
        <p className="mt-3 rounded-lg bg-[#151a18] px-3 py-2 text-[17px] font-bold text-[#c9c5b9]">
          IGOR cannot simulate this check yet. It does not hold you up; on real parts, read it with your meter.
        </p>
      ) : (
        <p className={`mt-3 rounded-lg px-3 py-2 text-[17px] font-bold ${verdictOk ? "bg-[#16221a] text-[#9fe08c]" : "bg-[#2a1714] text-[#ffb4a6]"}`}>
          {verdictOk ? "Pass: the reading matches." : "Wrong reading. Something is wired differently."}
          {verdictOk && note === ASSUMED_NOTE && <span className="block text-[14px] font-semibold text-[#a9b1aa]">Pass, {ASSUMED_NOTE}.</span>}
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
  if (next.item.type === "step" && next.item.action.kind === "check" && next.item.action.phase === "part-alone") return "Next: meter check";
  if (next.item.type === "step" && next.item.action.kind === "alive") return "Run it";
  if (next.item.type === "step" && (next.item.action.kind === "plug-usb" || next.item.banner?.usb === "plugged")) return "Next: power";
  return "Next";
}

function HoleList({ holes, wire }: { holes: string[]; wire: boolean }) {
  if (holes.length === 0) return null;
  return (
    <ul className="mt-4 space-y-1.5">
      {holes.map((h, i) => (
        <li key={h} className="flex items-baseline gap-3 text-[15px] text-[#c9c5b9]">
          <span className="w-12 shrink-0 rounded bg-[#f2b33d] px-1.5 py-0.5 text-center font-bold text-[#1a1405]"
            style={{ fontFamily: "var(--font-plex-mono), ui-monospace, monospace" }}>
            {wire ? (i === 0 ? "from" : "to") : i + 1}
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

function StepPanel({ step, alive, answers, onAnswer, labelsDiffer, onLabelsDiffer }: {
  step: Step;
  alive?: { ledOn: boolean; pressed: boolean; onPress: (d: boolean) => void };
  answers: Readonly<Record<string, "yes" | "no">>;
  onAnswer: (gate: string, a: "yes" | "no") => void;
  labelsDiffer: boolean;
  onLabelsDiffer: () => void;
}) {
  const isAlive = step.action.kind === "alive";
  const showHoles = step.action.kind === "wire" || step.action.kind === "part";
  const check = step.action.kind === "check" ? step.action : null;
  const lines = check?.checks ?? [];
  return (
    <section className="rounded-xl border border-[#2a322e] bg-[#1b211e] p-3.5 sm:p-5">
      {isAlive && <p className="hidden text-4xl font-bold tracking-tight text-[#f2b33d] lg:block">It&apos;s alive!</p>}
      {isAlive && <p className="mt-2 text-xl font-semibold leading-snug text-[#ebe7db]">{step.text.replace(/^It's alive!\s*/, "")}</p>}
      {check !== null && (
        <p className="mb-2 inline-flex items-center gap-2 rounded-full border border-[#f2b33d] px-3 py-1 text-[14px] font-bold text-[#f2b33d]">
          {check.phase === "part-alone" ? "On the part alone, before it goes in" : check.phase === "powered" ? "With USB plugged in" : "Board self-test, USB plugged in"}
        </p>
      )}
      {lines.length > 0 && (
        <ol className="flex flex-col gap-2">
          {lines.map((c, i) => (
            <li key={c.gate} className="rounded-lg border border-[#2a322e] bg-[#151a18] p-2.5">
              {lines.length > 1 && <p className="text-[13px] font-bold text-[#9ba39c]">Check {i + 1}: {c.title}</p>}
              {c.setting !== null ? (
                <p className="text-[15px] leading-snug text-[#d9d5c9]">
                  Meter on <b className="text-[#ebe7db]">{c.setting}</b>; red on {c.red}, black on {c.black}. Expect: <b className="text-[#ebe7db]">{c.expect}</b>.
                </p>
              ) : (
                <p className="text-[15px] leading-snug text-[#d9d5c9]">{c.expect}</p>
              )}
              {lines.length > 1 && (
                <div className="mt-2 flex gap-2">
                  <button type="button" onClick={() => onAnswer(c.gate, "yes")} aria-pressed={answers[c.gate] === "yes"}
                    className={`min-h-10 flex-1 rounded-md text-[15px] font-bold ${answers[c.gate] === "yes" ? "bg-[#7fcf6a] text-[#10200b]" : "border border-[#3a443f] text-[#ebe7db]"}`}>
                    {answers[c.gate] === "yes" ? "Pass" : "Reading OK"}
                  </button>
                  <button type="button" onClick={() => onAnswer(c.gate, "no")} aria-pressed={answers[c.gate] === "no"}
                    className={`min-h-10 flex-1 rounded-md text-[15px] font-bold ${answers[c.gate] === "no" ? "bg-[#e5604d] text-white" : "border border-[#3a443f] text-[#ebe7db]"}`}>
                    Not what I see
                  </button>
                </div>
              )}
              {answers[c.gate] === "no" && (
                <p className="mt-2 text-[15px] font-semibold text-[#ffb4a6]">Stop here: unplug USB and find the cause before you go on.</p>
              )}
            </li>
          ))}
        </ol>
      )}
      {step.labels !== undefined && (
        <div className="mb-1 flex flex-wrap items-center gap-2 text-[15px] text-[#d9d5c9]">
          <span>{step.labels.text}</span>
          {!labelsDiffer ? (
            <button type="button" onClick={onLabelsDiffer} className="rounded-md border border-[#3a443f] px-2 py-1 text-[14px] font-semibold text-[#ebe7db]">
              They differ
            </button>
          ) : (
            <span className="font-semibold text-[#ffb4a6]">Stop: do not wire this part. Check you have the right one, or paste your part&apos;s labels into the plan.</span>
          )}
        </div>
      )}
      {showHoles && <HoleList holes={step.callouts} wire={step.action.kind === "wire"} />}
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
      {step.hint !== undefined && !isAlive && (
        <details className="mt-2 text-[14px] text-[#9ba39c]">
          <summary className="cursor-pointer">In words</summary>
          <p className="mt-1 leading-relaxed">{step.hint}</p>
        </details>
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

function GatePanel({ gate, mode, onNextCause, onRetest }: {
  gate: Gate; mode: GateMode; onNextCause: () => void; onRetest: () => void;
}) {
  const context = useLibraryContext();
  const expect = useMemo(() => gateExpectation(gate, [], context.library, { parts: [] }), [gate, context]);
  let body: ReactNode;
  if (mode.kind === "ask") {
    // "Reading OK" and "Not what I see" are in the bar at the bottom of the screen.
    body = null;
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

// ---------------------------------------------------------------------------
// Stage pages: one page per stage, the default view
// ---------------------------------------------------------------------------

type Answer = "pass" | "fail";

function StagePageView({ build, page: pageIndex, preview, onPage, onDrill }: {
  build: PlannedBuild; page: number; preview: boolean;
  onPage: (page: number) => void;
  onDrill: (screen: number, fault: number | null, member: number | null) => void;
}) {
  const context = useLibraryContext();
  const { guide, screens, scenes, profileEntry, labCtx } = useBuild(build);
  const pages = useMemo(() => stagePages(guide), [guide]);
  const page = pages[Math.min(Math.max(0, pageIndex), pages.length - 1)];
  const [answers, setAnswers] = useState<Readonly<Record<string, Answer>>>({});
  const [active, setActive] = useState<string | null>(null);
  const [bench, setBench] = useState<BenchMode>("parts");
  const [pressed, setPressed] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  // The virtual bench reads checks through the lab's reading API (src/render/lab-read.ts).
  const labReads = useMemo(() => {
    const m = new Map<string, LabRead>();
    if (bench !== "virtual" || labCtx === null || page === undefined) return m;
    for (const c of [...page.before, ...page.powered]) {
      if (c.kind === "labels") continue;
      const id = c.kind === "meter" ? (c.gate.plannerGate ?? c.gate.id) : c.line.gate;
      m.set(id, labRead(labCtx, id));
    }
    return m;
  }, [bench, labCtx, page]);
  // Once the full drawing has scrolled up past 40% of the screen, a compact copy sticks to the top.
  const drawRef = useRef<HTMLDivElement>(null);
  const [compact, setCompact] = useState(false);
  useEffect(() => {
    const el = drawRef.current;
    if (el === null || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver(([e]) => setCompact(!e.isIntersecting && e.boundingClientRect.top < 0), { rootMargin: "-40% 0px 0px 0px", threshold: 0 });
    io.observe(el);
    return () => io.disconnect();
  }, [pageIndex]);
  if (profileEntry === undefined || page === undefined) return <p className="p-6 text-lg">This build has no pages.</p>;
  const profile = profileEntry.board;
  const grid = gridOf(profile);
  const virtual = bench === "virtual";
  const screenOf = (id: string) => screens.findIndex((x) => x.item.id === id);
  const lastScreen = Math.max(...page.screens.map(screenOf));
  const firstScreen = Math.min(...page.screens.map(screenOf));
  const scene = scenes[lastScreen];
  const pins = scene.devkit === null ? placeDevkit(profile, guideDevkitOrThrow(screens)) : placeDevkit(profile, scene.devkit);
  const isAlive = page.alive !== null && page.wires.length === 0 && page.parts.length === 0;

  const all = [...page.before, ...page.powered];
  /** The virtual bench's reading of a check (lab reading API), or null on real parts. A label check has nothing to read. */
  const vread = (c: PageCheck): { verdict: "pass" | "fail" | "unknown"; assumed: boolean } | null => {
    if (!virtual || labCtx === null) return null;
    if (c.kind === "labels") return { verdict: "unknown", assumed: false };
    const id = c.kind === "meter" ? (c.gate.plannerGate ?? c.gate.id) : c.line.gate;
    const r = labReads.get(id);
    if (r === undefined) return { verdict: "unknown", assumed: false };
    return { verdict: r.verdict, assumed: r.assumed };
  };
  const answerOf = (c: PageCheck): Answer | undefined => {
    const v = vread(c);
    if (v !== null && v.verdict !== "unknown") return v.verdict;
    return answers[checkKey(c)];
  };
  // Done: passed, or on the virtual bench a check the lab cannot simulate (it does not block and is never shown as passed).
  const settled = (c: PageCheck): boolean => answerOf(c) === "pass" || vread(c)?.verdict === "unknown";
  // The planner's essential-checks rule: only the required checks are asked for; the rest wait in a fold.
  const required = all.filter(isRequired);
  const beforeDone = page.before.filter(isRequired).every(settled);
  const allDone = required.every(settled);
  const failedPowered = page.powered.filter((c) => isRequired(c) && answerOf(c) === "fail");
  const activeCheck = all.find((c) => checkKey(c) === active) ?? null;

  // What the drawing must show: this stage's parts and wires (or the board), and the probes of the check in hand.
  const pts: Point[] = [];
  for (const { part } of page.parts) pts.push(...partPoints(part, guide, scene, context.library));
  for (const { wire } of page.wires) pts.push(holeXY(wire.from), holeXY(wire.to));
  if (page.boardStep !== null) {
    const b = devkitBounds(guide, profile, scene);
    if (b !== null) pts.push({ x: b.x - PITCH, y: b.y - PITCH }, { x: b.x + b.w + PITCH, y: b.y + b.h + 3 * PITCH });
  }
  let probes: { red: string | null; black: string | null } | undefined;
  let aloneRef: string | null = null;
  let labelRef: string | null = null;
  if (activeCheck !== null) {
    if (activeCheck.kind === "meter") {
      probes = { red: probeHole(activeCheck.gate.red, pins, scene.parts), black: probeHole(activeCheck.gate.black, pins, scene.parts) };
    } else if (activeCheck.kind === "check") {
      if (activeCheck.phase === "part-alone") aloneRef = activeCheck.ref;
      const leg = (l: { ref: string; pin: string } | undefined) => (l === undefined ? null : probeHole({ leg: l }, pins, scene.parts));
      probes = { red: leg(activeCheck.line.redLeg), black: leg(activeCheck.line.blackLeg) };
    } else labelRef = activeCheck.refs[0];
  }
  if (probes !== undefined) for (const h of [probes.red, probes.black]) if (h !== null) pts.push(holeXY(h));
  if (pts.length === 0) pts.push(...scene.parts.flatMap((p) => p.legs.map((l) => holeXY(l.hole))));
  // Crops are cut only between whole things: each part's body (and the board, on its page), each
  // wire end and probe point is a unit no crop edge may slice. Side by side when the stage spans both
  // breadboards (each crop readable on a phone), one above the other when tall: never a view to pan.
  const units: Box[] = [];
  const unitOf = (ps: Point[]) => boundsOf(ps, 0, sceneBox(grid));
  for (const { part } of page.parts) units.push(unitOf(partPoints(part, guide, scene, context.library)));
  // A wire of up to a breadboard's width stays whole in one crop; a longer one may be cut, its far end named at the edge.
  for (const { wire } of page.wires) {
    const ends = [holeXY(wire.from), holeXY(wire.to)];
    if (Math.hypot(ends[0].x - ends[1].x, ends[0].y - ends[1].y) <= 21 * PITCH) units.push(unitOf(ends));
    else for (const e of ends) units.push(unitOf([e]));
  }
  if (page.boardStep !== null) {
    const b = devkitBounds(guide, profile, scene);
    if (b !== null) units.push({ x: b.x - PITCH, y: b.y - PITCH, w: b.w + 2 * PITCH, h: b.h + 4 * PITCH });
  }
  if (probes !== undefined) for (const h of [probes.red, probes.black]) if (h !== null) units.push(unitOf([holeXY(h)]));
  if (units.length === 0) units.push(unitOf(pts));
  const regionOf = (us: Box[]) =>
    fitRegion(boundsOf(us.flatMap((u) => [{ x: u.x, y: u.y }, { x: u.x + u.w, y: u.y + u.h }]), 1.2 * PITCH, sceneBox(grid)), 10.5 * PITCH, 8 * PITCH);
  // A tight crop (the stage's own parts and wire ends, little else) so its parts are drawn large.
  const whole = regionOf(units);
  const across = whole.w > 24 * PITCH ? cutBetween(units, "x", 2 * PITCH) : [units];
  const crops: Box[] = across.flatMap((us) => {
    const region = regionOf(us);
    if (region.h <= 2.3 * region.w) return [region];
    const down = cutBetween(us, "y", 0.5 * PITCH, true);
    return down.length > 1 ? down.map((g) => ({ ...regionOf(g), x: region.x, w: region.w })) : [region];
  });

  // A wire end in a board pin's strip: the pin's name beside the hole in the table.
  const pinNote = (hole: string) => {
    const pin = boardPinAt(hole, pins);
    return pin === null ? null : <span className="ml-1 font-sans text-[13px] font-semibold text-[#9fc7ff]">({pin.label})</span>;
  };
  const emphasis = { wires: page.wires.map((w) => w.wire.id), parts: page.parts.map((p) => p.part.ref), board: page.boardStep !== null };
  const drawing = (box: Box, i: number) => (
    <div key={i} className="relative w-full overflow-hidden rounded-xl border border-[#2a322e] bg-[#151a18]" style={{ aspectRatio: `${box.w} / ${box.h}` }}>
      <BreadboardView guide={guide} profile={profile} library={context.library}
        scene={{ ...scene, current: null, alive: isAlive }} callouts={[]}
        overlay={probes !== undefined ? { probes } : undefined}
        alive={isAlive ? { ledOn: pressed, pressed, onPress: setPressed } : undefined}
        camera={box} frame={{ w: box.w, h: box.h }} emphasis={isAlive ? undefined : emphasis} numberZones={crops}
        title={`Stage ${page.index + 1}: ${page.name}, everything this stage adds`} />
      {i === 0 && aloneRef !== null && (
        <div className="absolute left-2 top-2 w-[56%] overflow-hidden rounded-lg border-2 border-[#f2b33d] shadow-lg shadow-black/50">
          <div className="aspect-[24/17]">
            <PartCloseup library={context.library} plan={guide.plan} ref_={aloneRef}
              probes={activeCheck?.kind === "check" ? { red: activeCheck.line.redLeg?.pin, black: activeCheck.line.blackLeg?.pin } : undefined} />
          </div>
          <p className="bg-[#f2b33d] px-1.5 py-0.5 text-center text-[12px] font-bold text-[#1a1405]">On its own, not in the board</p>
        </div>
      )}
      {i === 0 && labelRef !== null && activeCheck?.kind === "labels" && (
        <div className="absolute inset-x-2 top-2 flex gap-1.5">
          {activeCheck.refs.map((ref, k) => (
            <div key={ref} className="min-w-0 flex-1 overflow-hidden rounded-lg border-2 border-[#f2b33d] shadow-lg shadow-black/50">
              <div className="aspect-[24/17]"><PartCloseup library={context.library} plan={guide.plan} ref_={ref} /></div>
              <p className="truncate bg-[#f2b33d] px-1.5 py-0.5 text-center text-[12px] font-bold text-[#1a1405]">{activeCheck.names[k]}, as printed</p>
            </div>
          ))}
        </div>
      )}
    </div>
  );

  const onPart = page.before.filter((c) => isRequired(c) && (c.kind === "labels" || (c.kind === "check" && c.phase === "part-alone")));
  const wiring = page.before.filter((c) => isRequired(c) && !onPart.includes(c));
  const poweredReq = page.powered.filter(isRequired);
  const more = all.filter((c) => !isRequired(c));
  // A failed check with power opens the planner's troubleshooting checks for it, most likely first.
  const suspects = failedPowered.flatMap((c) => troubleshootFor(pages, c));
  const nParts = page.parts.length;
  const nWires = page.wires.length;
  // The headline names the kinds of check, so it adds up with the sections below.
  const nLabels = required.filter((c) => c.kind === "labels").length;
  const nMeter = required.filter((c) => c.kind !== "labels" && !page.powered.includes(c)).length;
  const nPowered = poweredReq.length;
  const count = (n: number, one: string, many: string) => (n === 0 ? [] : [n === 1 ? `1 ${one}` : `${n} ${many}`]);
  const kinds = [...count(nLabels, "label check", "label checks"), ...count(nMeter, "meter check", "meter checks"), ...count(nPowered, "check with USB in", "checks with USB in")];
  const checksWords = kinds.length <= 1 ? kinds.join("") : `${kinds.slice(0, -1).join(", ")} and ${kinds[kinds.length - 1]}`;
  const sentence = isAlive
    ? "It's alive!"
    : page.boardStep !== null && nWires === 0
      ? page.boardStep.text
      : `${page.boardStep !== null ? "Put the board in, then " : nParts > 0 ? `Push in the ${listOf(page.parts.map((p) => p.part.name ?? p.part.ref))}, then ` : ""}${nWires > 0 ? `${nWires === 1 ? "one wire" : `${nWires} wires`} as numbered` : ""}${kinds.length > 0 ? `, then ${checksWords}` : ""}.`.replace(/^P/, "P").replace(/^(.)/, (m) => m.toUpperCase());

  const row = (c: PageCheck, locked: boolean) => {
    const key = checkKey(c);
    const ans = answerOf(c);
    const v = vread(c);
    const title =
      c.kind === "meter" ? c.gate.title : c.kind === "check" ? c.line.title : `labels on the ${listOf(c.names)} match the drawing`;
    const expect =
      c.kind === "meter"
        ? `${c.gate.hold !== undefined ? "Hold the button. " : ""}Meter on ${c.gate.mode === "continuity" ? "beep" : c.gate.mode === "resistance" ? "ohms (Ω)" : "diode"}: expect ${wantWords(c.gate, context.library)}.`
        : c.kind === "check"
          ? c.line.setting !== null
            ? `Meter on ${c.line.setting}: ${c.line.expect.charAt(0).toLowerCase()}${c.line.expect.slice(1)}.`
            : c.line.expect
          : `Tap to see ${c.refs.length > 1 ? "them" : "it"} as printed. Read the labels on your ${c.refs.length > 1 ? "parts" : "part"}; stop if one differs.`;
    const meterScreen = c.kind === "meter" ? screenOf(c.screen) : -1;
    const member = c.kind === "meter" && screens[meterScreen]?.item.type === "gate" ? gateMembers(screens[meterScreen].item as Gate).findIndex((m) => m.id === c.gate.id) : -1;
    return (
      <li key={key} className={`flex scroll-mt-[calc(40vh+12px)] items-center gap-2 rounded-lg border px-2.5 py-1.5 lg:scroll-mt-3 ${active === key ? "border-[#f2b33d] bg-[#221f14]" : "border-[#2a322e] bg-[#151a18]"} ${locked ? "opacity-50" : ""}`}>
        <button type="button" className="min-w-0 flex-1 text-left" aria-expanded={active === key}
          onClick={(e) => {
            setActive(active === key ? null : key);
            // Keep the tapped check in full view below the sticky drawing (its scroll margin is the drawing's height).
            const li = e.currentTarget.closest("li");
            if (li !== null && typeof li.scrollIntoView === "function") requestAnimationFrame(() => li.scrollIntoView({ block: "nearest", behavior: "smooth" }));
          }}>
          <span className="block text-[15px] font-semibold leading-snug text-[#ebe7db]">
            {title}
            {c.kind === "meter" && c.beforeWire !== null && <span className="ml-1 text-[13px] font-bold text-[#f2b33d]">before wire {c.beforeWire}</span>}
          </span>
          <span className="block text-[13px] leading-snug text-[#a9b1aa]">{expect}</span>
        </button>
        {v !== null && (v.verdict !== "unknown" || c.kind !== "labels") ? (
          v.verdict === "unknown" ? (
            <span className="w-24 shrink-0 text-right text-[12px] font-semibold leading-tight text-[#9ba39c]">{UNKNOWN_NOTE}</span>
          ) : (
            <span className="flex w-24 shrink-0 flex-col items-end text-right">
              <span className={`text-[13px] font-bold uppercase ${v.verdict === "pass" ? "text-[#9fe08c]" : "text-[#ffb4a6]"}`}>{v.verdict === "pass" ? "pass" : "wrong"}</span>
              {v.verdict === "pass" && v.assumed && <span className="text-[11px] leading-tight text-[#a9b1aa]">{ASSUMED_NOTE}</span>}
            </span>
          )
        ) : v !== null ? (
          <span className="w-24 shrink-0 text-right text-[12px] font-semibold leading-tight text-[#9ba39c]">Nothing to read on the virtual bench</span>
        ) : (
          <div className="flex shrink-0 gap-1.5">
            <button type="button" disabled={locked} onClick={() => setAnswers({ ...answers, [key]: "pass" })} aria-pressed={ans === "pass"}
              aria-label={c.kind === "labels" ? "They match" : "Reading OK"}
              className={`h-11 w-11 rounded-md text-xl font-bold disabled:cursor-not-allowed ${ans === "pass" ? "bg-[#7fcf6a] text-[#10200b]" : "border border-[#3a443f] text-[#ebe7db]"}`}>
              ✓
            </button>
            <button type="button" disabled={locked} aria-label={c.kind === "labels" ? "They differ" : "Not what I see"}
              onClick={() => (meterScreen >= 0 ? onDrill(meterScreen, 1, member >= 0 ? member : null) : setAnswers({ ...answers, [key]: "fail" }))}
              className={`h-11 w-11 rounded-md text-xl font-bold disabled:cursor-not-allowed ${ans === "fail" ? "bg-[#e5604d] text-white" : "border border-[#3a443f] text-[#ebe7db]"}`}>
              ✗
            </button>
          </div>
        )}
      </li>
    );
  };
  const failNote = (c: PageCheck) => {
    if (answerOf(c) !== "fail") return null;
    const list = troubleshootFor(pages, c);
    if (c.kind === "check" && c.phase !== "part-alone" && list.length > 0) {
      return (
        <li key={`${checkKey(c)}-why`} className="rounded-lg border-2 border-[#e5604d] bg-[#2a1915] p-2.5">
          <p className="text-[15px] font-bold text-[#ffb4a6]">Unplug USB. Then try these, most likely first:</p>
          <ol className="mt-1.5 flex flex-col gap-1.5">
            {list.map(({ check, page: at }) => at === page.index
              ? row(check, false)
              : <li key={checkKey(check)} className="px-1 text-[14px] text-[#ebe7db]">On stage {at + 1}: {check.kind === "meter" ? check.gate.title : check.kind === "check" ? check.line.title : "labels"}</li>)}
          </ol>
        </li>
      );
    }
    return <p key={`${checkKey(c)}-stop`} className="px-1 text-[14px] font-semibold text-[#ffb4a6]">Stop here: unplug USB and find the cause before you go on.</p>;
  };
  const shownInFail = new Set(suspects.filter((x) => x.page === page.index).map((x) => checkKey(x.check)));

  return (
    <main className="mx-auto flex w-full max-w-6xl flex-1 flex-col px-3 pb-28 pt-2 sm:px-5 lg:pb-8">
      <header className="flex items-center gap-x-2.5">
        <Link href="/" className="text-lg font-bold tracking-tight text-[#ebe7db]">IGOR</Link>
        <span className="text-[#5c665f]" aria-hidden>/</span>
        <h1 className="truncate text-lg font-semibold text-[#ebe7db]">{guide.title}</h1>
        {preview && <span className="rounded-full border border-[#f2b33d] px-2.5 py-0.5 text-sm font-semibold text-[#f2b33d]">Preview</span>}
        <Link href="/build/preview?demo=judge" className="ml-auto shrink-0 rounded-full bg-[#f2b33d] px-3 py-1 text-sm font-bold text-[#1a1405]">30-second demo</Link>
        {!preview && <Link href={`/bench/${guide.id}`} className="shrink-0 rounded-full border border-[#f2b33d] px-3 py-1 text-sm font-bold text-[#f2b33d]">Workbench</Link>}
      </header>
      <section aria-label="Progress" className="mt-2">
        <p className="flex items-baseline justify-between gap-3 text-[15px]">
          <span className="font-semibold text-[#ebe7db]">Stage {page.index + 1} of {pages.length}: {page.name}</span>
          <span className="flex shrink-0 items-baseline gap-2">
            {page.unplugFirst && !isAlive && <span className="rounded-full bg-[#f2b33d] px-2 py-0.5 text-[12px] font-bold text-[#1a1405]">Unplug USB first</span>}
            <span className="tabular-nums text-[#9ba39c]">page {page.index + 1} / {pages.length}</span>
          </span>
        </p>
        <div className="mt-1.5 flex gap-1" aria-hidden>
          {pages.map((p) => <div key={p.stageId} className={`h-1.5 flex-1 rounded-full ${p.index <= page.index ? "bg-[#f2b33d]" : "bg-[#2a322e]"}`} />)}
        </div>
      </section>

      <div className="mt-2 grid flex-1 content-start gap-3 lg:grid-cols-[minmax(0,1fr)_minmax(360px,1fr)] lg:items-start lg:gap-5">
        <div ref={drawRef} className="flex flex-col gap-2 lg:sticky lg:top-3">{crops.map(drawing)}</div>
        {compact && !isAlive && (
          <div aria-hidden className="fixed inset-x-0 top-0 z-20 flex h-[40vh] justify-center gap-1.5 border-b border-[#2a322e] bg-[#151a18] px-2 py-1.5 shadow-lg shadow-black/60 lg:hidden">
            {crops.map((box, i) => (
              <div key={i} className="relative h-full overflow-hidden rounded-lg border border-[#2a322e]" style={{ aspectRatio: `${box.w} / ${box.h}`, maxWidth: `${100 / crops.length}%` }}>
                <BreadboardView guide={guide} profile={profile} library={context.library}
                  scene={{ ...scene, current: null, alive: false }} callouts={[]}
                  overlay={probes !== undefined ? { probes } : undefined}
                  camera={box} frame={{ w: box.w, h: box.h }} emphasis={emphasis} numberZones={crops}
                  title={`Stage ${page.index + 1}: ${page.name}, kept in view`} />
              </div>
            ))}
          </div>
        )}
        <div className="flex flex-col gap-3">
          <p className="text-[19px] font-semibold leading-snug text-[#ebe7db] lg:text-[22px]">{sentence}</p>
          {page.alive !== null && (isAlive || allDone) && (
            <section className="rounded-xl border-2 border-[#f2b33d] bg-[#221f14] p-3.5" aria-live="polite">
              {!isAlive && <p className="text-2xl font-bold text-[#f2b33d]">It&apos;s alive!</p>}
              <p className="text-lg leading-snug text-[#ebe7db]">{page.alive.text.replace(/^It's alive!\s*/, "")}</p>
            </section>
          )}
          {onPart.length > 0 && (
            <section aria-label="Checks on the part, before it goes in">
              <h2 className="mb-1.5 text-[15px] font-bold text-[#f2b33d]">First, on the part before it goes in</h2>
              <ol className="flex flex-col gap-1.5">{onPart.map((c) => [row(c, false), failNote(c)])}</ol>
            </section>
          )}
          {page.parts.length > 0 && (
            <ul className="flex flex-col gap-1.5">
              {page.parts.map(({ part, screen }) => {
                const st = screens[screenOf(screen)]?.item;
                return <li key={part.ref} className="rounded-lg border border-[#2a322e] bg-[#1b211e] px-3 py-2 text-[15px] leading-snug text-[#d9d5c9]">{st?.type === "step" ? st.text : part.name}</li>;
              })}
            </ul>
          )}
          {page.wires.length > 0 && (
            <table className="w-full border-separate border-spacing-y-1 text-[15px] text-[#d9d5c9]" aria-label="Wires of this stage">
              <thead>
                <tr className="text-left text-[13px] text-[#9ba39c]"><th className="w-9 font-semibold">#</th><th className="font-semibold">colour</th><th className="font-semibold">from</th><th className="font-semibold">to</th></tr>
              </thead>
              <tbody>
                {page.wires.map(({ wire }, i) => (
                  <tr key={wire.id} className="bg-[#1b211e]">
                    <td className="rounded-l-md py-1.5 pl-1.5"><span className="grid h-6 w-6 place-items-center rounded-full text-[13px] font-extrabold" style={{ background: wireSwatch(wire), color: darkInk(wire) ? "#ffffff" : "#141917" }}>{i + 1}</span></td>
                    <td>{wire.named ?? wire.colour}</td>
                    <td className="font-mono font-semibold text-[#ebe7db]">{holeCell(wire.from)}{pinNote(wire.from)}</td>
                    <td className="rounded-r-md font-mono font-semibold text-[#ebe7db]">{holeCell(wire.to)}{pinNote(wire.to)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {wiring.length > 0 && (
            <section aria-label="Checks before power">
              <h2 className="mb-1.5 text-[15px] font-bold text-[#f2b33d]">Then, USB still out, {wiring.length === 1 ? "one meter check" : `${wiring.length} meter checks`}</h2>
              <p className="mb-1.5 text-[13px] leading-snug text-[#a9b1aa]">These catch every wiring mistake that could damage a part. Tap one to see where the probes go.</p>
              <ol className="flex flex-col gap-1.5">{wiring.map((c) => [row(c, false), failNote(c)])}</ol>
            </section>
          )}
          {poweredReq.length > 0 && (
            <section aria-label="Checks with power">
              <h2 className="mb-1.5 flex items-center gap-2 text-[15px] font-bold text-[#f2b33d]">
                {beforeDone ? "Now plug in USB, then:" : "Plug in USB only when every check above passes"}
              </h2>
              <ol className="flex flex-col gap-1.5">{poweredReq.map((c) => [row(c, !beforeDone), failNote(c)])}</ol>
            </section>
          )}
          {more.filter((c) => !shownInFail.has(checkKey(c))).length > 0 && (
            <details open={moreOpen} onToggle={(e) => setMoreOpen((e.currentTarget as HTMLDetailsElement).open)}
              className="rounded-lg border border-[#2a322e] bg-[#151a18]">
              <summary className="min-h-11 cursor-pointer px-3 py-2.5 text-[15px] font-semibold text-[#ebe7db]">
                More checks if something is not working ({more.filter((c) => !shownInFail.has(checkKey(c))).length})
              </summary>
              <ol className="flex flex-col gap-1.5 px-2 pb-2">{more.filter((c) => !shownInFail.has(checkKey(c))).map((c) => [row(c, false), failNote(c)])}</ol>
            </details>
          )}
          {firstScreen >= 0 && !isAlive && (
            <button type="button" onClick={() => onDrill(firstScreen, null, null)}
              className="min-h-11 rounded-lg border border-[#3a443f] text-[15px] font-semibold text-[#ebe7db]">
              Guide me wire by wire
            </button>
          )}
          <BenchToggle bench={bench} onChange={setBench} />
          <p className="text-sm leading-snug text-[#9ba39c]">{guide.trustNote}</p>
          <nav aria-label="Pages"
            className="fixed inset-x-0 bottom-0 z-10 flex gap-3 border-t border-[#2a322e] bg-[#151a18]/95 px-3 py-3 backdrop-blur lg:static lg:border-0 lg:bg-transparent lg:p-0">
            <button type="button" onClick={() => onPage(page.index - 1)} disabled={page.index === 0}
              className="min-h-14 flex-1 rounded-lg border border-[#3a443f] text-lg font-semibold text-[#ebe7db] disabled:opacity-35 lg:flex-none lg:px-8">
              Back
            </button>
            {page.index < pages.length - 1 ? (
              <button type="button" onClick={() => onPage(page.index + 1)} disabled={!allDone}
                className="min-h-14 flex-[2] rounded-lg bg-[#f2b33d] text-lg font-bold text-[#1a1405] disabled:opacity-40 lg:flex-1">
                {allDone ? "Next stage" : (() => { const n = required.filter((c) => !settled(c)).length; return n === 1 ? "1 check to go" : `${n} checks to go`; })()}
              </button>
            ) : (
              <Link href="/" className="flex min-h-14 flex-[2] items-center justify-center rounded-lg bg-[#f2b33d] text-lg font-bold text-[#1a1405] lg:flex-1">Finish</Link>
            )}
          </nav>
        </div>
      </div>
    </main>
  );
}

/**
 * Units grouped where a gap of at least `gap` separates them along `axis` (no unit is split). With
 * `middle`, only the gap nearest the middle is used, giving at most two groups.
 */
function cutBetween(units: readonly Box[], axis: "x" | "y", gap: number, middle = false): Box[][] {
  const lo = (u: Box) => (axis === "x" ? u.x : u.y);
  const hi = (u: Box) => (axis === "x" ? u.x + u.w : u.y + u.h);
  const sorted = [...units].sort((a, b) => lo(a) - lo(b));
  const cuts: { at: number; i: number }[] = [];
  let reach = -Infinity;
  sorted.forEach((u, i) => {
    if (i > 0 && lo(u) - reach >= gap) cuts.push({ at: (lo(u) + reach) / 2, i });
    reach = Math.max(reach, hi(u));
  });
  if (cuts.length === 0) return [sorted];
  if (middle) {
    const mid = (lo(sorted[0]) + reach) / 2;
    const c = [...cuts].sort((a, b) => Math.abs(a.at - mid) - Math.abs(b.at - mid))[0];
    return [sorted.slice(0, c.i), sorted.slice(c.i)];
  }
  const out: Box[][] = [];
  let start = 0;
  for (const c of cuts) {
    out.push(sorted.slice(start, c.i));
    start = c.i;
  }
  out.push(sorted.slice(start));
  return out;
}

/** At least a breadboard's width of columns of rows across, so hole letters and numbers stay readable. */
function fitRegion(b: Box, minW = 15 * PITCH, minH = 9 * PITCH): Box {
  const w = Math.max(b.w, minW);
  const h = Math.max(b.h, minH);
  return { x: b.x - (w - b.w) / 2, y: b.y - (h - b.h) / 2, w, h };
}

function listOf(items: readonly string[]): string {
  if (items.length <= 1) return items.join("");
  return `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

const SWATCH: Record<string, string> = {
  red: "#d6402e", orange: "#ec8722", black: "#262422", green: "#2c9f5a", white: "#e8e6df", purple: "#9a5fe0",
  grey: "#8e9497", brown: "#8a5a35", pink: "#df5a9c", blue: "#2f84de", yellow: "#d9b92c",
};
function wireSwatch(w: WirePlacement): string {
  return SWATCH[w.named ?? w.colour] ?? "#9a5fe0";
}
function darkInk(w: WirePlacement): boolean {
  return ["black", "purple", "brown", "green", "blue", "red"].includes(w.named ?? w.colour);
}

/** A hole for the wire table: "a16", or "− rail 18" (the rail hole beside column 18). */
function holeCell(id: string): string {
  const m = /\.([LR][+-])(\d+)$/.exec(id);
  if (m !== null) return `${m[1].endsWith("+") ? "+" : "−"} rail ${m[2]}`;
  return holeShortLabel(id);
}
