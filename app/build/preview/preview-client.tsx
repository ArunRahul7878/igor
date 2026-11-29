"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import type { ReactNode } from "react";
import { checkPlan } from "../../../src/rules";
import { BreadboardView, devkitBounds } from "../../../src/render/breadboard/breadboard-view";
import { placeDevkit } from "../../../src/render/breadboard/devkit";
import { boundsOf, cameraFrame, holeWords, holeXY, PITCH, sceneBox } from "../../../src/render/breadboard/geometry";
import { flattenGuide, focusBox, probeHole, sceneAt } from "../../../src/render/breadboard/scene";
import { BLINK_BUTTON_GUIDE } from "../../../src/render/fixtures/blink-button-guide";
import { faultText, gateExpectation } from "../../../src/render/guide-view";
import type { Gate, Step } from "../../../src/render/guide";
import { context } from "../../check/library";

const guide = BLINK_BUTTON_GUIDE;
const screens = flattenGuide(guide);
const profileEntry = context.library.boardProfiles.get(guide.plan.board);
const ruleGates = checkPlan(guide.plan, context).gates;

const FRAME = { w: 400, h: 500 };
const ASPECT = FRAME.w / FRAME.h;

type GateMode = { kind: "ask" } | { kind: "diagnose"; fault: number } | { kind: "stuck" };

function clampIndex(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.min(Math.max(0, Math.floor(n)), screens.length - 1);
}

export default function PreviewClient() {
  const params = useSearchParams();
  const startStep = clampIndex(Number(params.get("step") ?? "1") - 1);
  const startFault = params.get("fault");
  const [index, setIndex] = useState(startStep);
  const [gateMode, setGateMode] = useState<GateMode>(
    startFault === null ? { kind: "ask" } : { kind: "diagnose", fault: Math.max(0, Number(startFault) - 1) },
  );
  const [pressed, setPressed] = useState(false);
  const [blinkOn, setBlinkOn] = useState(true);

  const screen = screens[index];
  const item = screen.item;
  const isAlive = item.type === "step" && item.action.kind === "alive";

  useEffect(() => {
    if (!isAlive) return;
    const t = setInterval(() => setBlinkOn((v) => !v), guide.alive.blinkMs);
    return () => clearInterval(t);
  }, [isAlive]);

  const go = (to: number) => {
    setIndex(clampIndex(to));
    setGateMode({ kind: "ask" });
    setPressed(false);
  };

  if (profileEntry === undefined) {
    return <p className="p-6 text-lg">The board profile {guide.plan.board} is missing from the library.</p>;
  }
  const profile = profileEntry.board;
  const sceneState = sceneAt(screens, index);
  const pins = sceneState.devkit === null ? placeDevkit(profile, guideDevkitOrThrow()) : placeDevkit(profile, sceneState.devkit);
  const faultIndex = item.type === "gate" && gateMode.kind === "diagnose" ? gateMode.fault : null;
  const fault = item.type === "gate" && faultIndex !== null ? item.faults[faultIndex] : undefined;

  let focus = focusBox(guide, screen, pins, faultIndex);
  if (isAlive) {
    const legs = sceneState.parts.flatMap((p) => p.legs.map((l) => l.hole));
    focus = boundsOf(legs.map(holeXY), 4 * PITCH);
  } else if (item.type === "step" && item.action.kind === "devkit") {
    const b = devkitBounds(guide, profile, sceneState);
    focus = b === null ? focus : { x: b.x - 3 * PITCH, y: b.y - 2.5 * PITCH, w: b.w + 6 * PITCH, h: b.h + 6 * PITCH };
  }
  const camera = cameraFrame(focus, ASPECT, 16 * PITCH, 14 * PITCH);

  const probes =
    item.type === "gate"
      ? { red: probeHole(item.red, pins), black: probeHole(item.black, pins) }
      : undefined;

  const alive = isAlive
    ? { ledOn: pressed || blinkOn, pressed, onPress: setPressed }
    : undefined;

  const progress = (index + 1) / screens.length;

  return (
    <main className="mx-auto flex w-full max-w-6xl flex-1 flex-col px-3 pb-28 pt-3 sm:px-5 lg:pb-8">
      <header className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <Link href="/" className="text-lg font-bold tracking-tight text-[#ebe7db]">IGOR</Link>
        <span className="text-[#5c665f]" aria-hidden>/</span>
        <h1 className="text-lg font-semibold text-[#ebe7db]">{guide.title}</h1>
        <span className="rounded-full border border-[#f2b33d] px-2.5 py-0.5 text-sm font-semibold text-[#f2b33d]">
          Preview
        </span>
      </header>
      <p className="mt-1 text-sm leading-snug text-[#9ba39c]">{guide.trustNote}</p>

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

      <p className="mt-3 text-[19px] font-semibold leading-snug text-[#ebe7db] lg:hidden" aria-hidden>
        {item.type === "gate" ? `Meter check: ${item.title}` : isAlive ? "It's alive!" : item.text}
      </p>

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
                  ? { probes, suspect: fault?.suspect, shouldBe: fault?.shouldBe }
                  : undefined
              }
              alive={alive}
              camera={camera}
              frame={FRAME}
            />
          </div>
          <div className="pointer-events-none absolute bottom-2 right-2 w-[22%] min-w-16 max-w-28 overflow-hidden rounded-md border border-[#3a443f] shadow-lg shadow-black/40">
            <div style={{ aspectRatio: `${sceneBox().w} / ${sceneBox().h}` }}>
              <BreadboardView
                guide={guide}
                profile={profile}
                library={context.library}
                scene={{ ...sceneState, boards: true, current: null }}
                callouts={[]}
                camera={sceneBox()}
                frame={{ w: sceneBox().w, h: sceneBox().h }}
                overview={{ camera }}
                title="Whole layout, with the zoomed area marked"
              />
            </div>
          </div>
        </div>

        <div className="flex flex-col gap-4">
          {item.type === "step" ? (
            <StepPanel step={item} alive={alive} />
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
                {nextLabel(index)}
              </button>
            )}
            {item.type === "gate" && (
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

function guideDevkitOrThrow() {
  for (const s of screens) {
    if (s.item.type === "step" && s.item.action.kind === "devkit") return s.item.action.devkit;
  }
  throw new Error("This guide places no DevKit.");
}

function nextLabel(index: number): string {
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
  return (
    <section className="rounded-xl border border-[#2a322e] bg-[#1b211e] p-4 sm:p-5">
      {isAlive && <p className="hidden text-4xl font-bold tracking-tight text-[#f2b33d] lg:block">It&apos;s alive!</p>}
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
      ) : (
        <text x="24" y="36" textAnchor="middle" fontSize="11" fontWeight="700" fill="#f2b33d">Ω</text>
      )}
      <text x="24" y="17.5" textAnchor="middle" fontSize="8" fontWeight="700" fill="#22301e"
        style={{ fontFamily: "var(--font-plex-mono), monospace" }}>{mode === "continuity" ? "·))" : "220"}</text>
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
  const expect = useMemo(() => gateExpectation(gate, ruleGates, context.library, guide.plan), [gate]);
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
