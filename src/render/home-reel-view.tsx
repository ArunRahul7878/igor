"use client";
/**
 * The home page miniature: the real breadboard drawing playing a few screens
 * of the Blink + button build on a loop. Frames come from `buildReel`. With
 * `prefers-reduced-motion` it does not play by itself: it rests on the meter
 * check and the dots step through by hand.
 */
import { useEffect, useState, useSyncExternalStore } from "react";
import type { IGORBoardProfile, Library } from "../parts";
import { BreadboardView } from "./breadboard/breadboard-view";
import type { BuildGuide } from "./guide";
import { REEL_PHASES } from "./home-reel";
import type { Reel } from "./home-reel";

export interface HomeReelProps {
  guide: BuildGuide;
  profile: IGORBoardProfile;
  library: Library;
  reel: Reel;
  frame: { w: number; h: number };
  /** The row of dots that steps through the frames by hand; the reel plays by itself without it. */
  dots?: boolean;
}

const REDUCED = "(prefers-reduced-motion: reduce)";

function subscribeReduced(on: () => void): () => void {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return () => {};
  const mq = window.matchMedia(REDUCED);
  mq.addEventListener?.("change", on);
  return () => mq.removeEventListener?.("change", on);
}

function useReducedMotion(): boolean {
  return useSyncExternalStore(
    subscribeReduced,
    () => typeof window.matchMedia === "function" && window.matchMedia(REDUCED).matches,
    () => false,
  );
}

export function HomeReel({ guide, profile, library, reel, frame, dots = true }: HomeReelProps) {
  const reduced = useReducedMotion();
  const [index, setIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  const [blinkOn, setBlinkOn] = useState(true);
  const frames = reel.frames;
  const restAt = Math.max(0, frames.findIndex((f) => f.kind === "gate"));
  const playing = !reduced && !paused && frames.length > 1;
  const shown = reduced && !paused ? restAt : index;
  const f = frames[Math.min(shown, frames.length - 1)];

  useEffect(() => {
    if (!playing || f === undefined) return;
    const t = setTimeout(() => setIndex((i) => (i + 1) % frames.length), f.ms);
    return () => clearTimeout(t);
  }, [playing, f, frames.length]);

  const alive = f?.kind === "alive";
  useEffect(() => {
    if (!alive || reduced) return;
    const t = setInterval(() => setBlinkOn((v) => !v), reel.blinkMs);
    return () => clearInterval(t);
  }, [alive, reduced, reel.blinkMs]);

  if (f === undefined) return null;
  const tagTone =
    f.tag === "Added by IGOR" ? "bg-[#f2b33d] text-[#1a1405]" : f.kind === "gate" && f.meter?.pass !== true ? "bg-[#e5604d] text-[#1a0a07]" : "bg-[#7fcf6a] text-[#0f1a0b]";

  return (
    <figure className="m-0" aria-roledescription="animation" aria-label="IGOR guiding the Blink + button build">
      <ol className="mb-2 grid grid-cols-4 gap-1" aria-label="What you are watching">
        {REEL_PHASES.map((p, i) => {
          const on = p.phase === f.phase;
          const done = REEL_PHASES.findIndex((q) => q.phase === f.phase) > i;
          return (
            <li
              key={p.phase}
              aria-current={on ? "step" : undefined}
              className={`rounded-md px-1 py-1.5 text-center text-[12.5px] leading-tight font-bold transition-colors sm:text-sm ${
                on ? "bg-[#f2b33d] text-[#1a1405]" : done ? "bg-[#2b2412] text-[#f2b33d]" : "bg-[#1b211e] text-[#6f7872]"
              }`}
            >
              {i + 1}. {p.label}
            </li>
          );
        })}
      </ol>
      <div className="relative overflow-hidden rounded-xl border border-[#2a322e] bg-[#151a18]">
        <div style={{ aspectRatio: `${frame.w} / ${frame.h}` }}>
          <BreadboardView
            guide={guide}
            profile={profile}
            library={library}
            scene={f.scene}
            callouts={[]}
            overlay={f.kind === "gate" ? { probes: f.probes } : undefined}
            alive={alive ? { ledOn: reduced || blinkOn, pressed: false } : undefined}
            camera={reel.camera}
            frame={frame}
            title={`Breadboard drawing: ${f.caption}`}
          />
        </div>
        {f.meter !== undefined && (
          <div className="absolute top-2 right-2 flex flex-col items-center gap-0.5" aria-hidden>
            <div
              className="rounded-md border-2 bg-[#a9c79a] px-2 py-0.5 text-right text-xl font-bold tabular-nums text-[#1d2a18]"
              style={{ fontFamily: "var(--font-plex-mono), ui-monospace, monospace", borderColor: f.meter.pass ? "#7fcf6a" : "#e5604d" }}
            >
              {f.meter.text}
            </div>
          </div>
        )}
        {!f.scene.usbPlugged && (
          <p className="absolute bottom-2 left-2 rounded-full bg-[#151a18]/90 px-2.5 py-0.5 text-[12px] font-semibold text-[#c9c5b9]">
            USB unplugged
          </p>
        )}
        {f.scene.usbPlugged && (
          <p className="absolute bottom-2 left-2 rounded-full bg-[#f2b33d] px-2.5 py-0.5 text-[12px] font-bold text-[#1a1405]">
            Power on
          </p>
        )}
      </div>
      <figcaption className="mt-2 flex min-h-[3.25rem] items-start gap-2" aria-live={playing ? "off" : "polite"}>
        {f.tag !== null && (
          <span className={`mt-0.5 shrink-0 rounded-full px-2 py-0.5 text-[12px] font-bold ${tagTone}`}>{f.tag}</span>
        )}
        <span className="text-[16px] font-semibold leading-snug text-[#ebe7db]">{f.caption}</span>
      </figcaption>
      {(dots || reduced) && <div className="mt-1 flex items-center gap-1.5" role="group" aria-label="Animation frames">
        {frames.map((fr, i) => (
          <button
            key={fr.id}
            type="button"
            aria-label={`Show: ${fr.caption}`}
            aria-current={i === shown}
            onClick={() => {
              setPaused(true);
              setIndex(i);
            }}
            className="flex h-6 items-center px-0.5"
          >
            <span className={`block h-1.5 rounded-full transition-all ${i === shown ? "w-6 bg-[#f2b33d]" : "w-3 bg-[#3a443f]"}`} />
          </button>
        ))}
        {paused && !reduced && (
          <button type="button" onClick={() => setPaused(false)} className="ml-1 text-[13px] text-[#9ba39c] underline underline-offset-2">
            Play
          </button>
        )}
      </div>}
    </figure>
  );
}
