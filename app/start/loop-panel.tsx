"use client";
/**
 * The home page's "what IGOR does" panel: four frames on a loop (about ten
 * seconds), beside the box on a laptop and under it on a phone.
 *
 *  1. You say what you want        the typed sentence
 *  2. IGOR checks the AI's plan    the wrong wire struck out, and the fix
 *  3. You get wiring sheets        a real sheet page, drawn by the sheet renderer
 *  4. And a program                lines of the plan text for a coding AI
 *
 * Every frame stays in the page as real text, in order, so a screen reader
 * reads the four steps as a list; only what is on show changes. Hovering or
 * keyboard focus pauses the loop. With `prefers-reduced-motion` nothing moves:
 * the four frames sit side by side as a 2 x 2 grid (the layout is CSS, so it
 * is right before the page's script runs). The frame area has a fixed height,
 * so the page never jumps.
 *
 * With a `video` (the server passes one when `public/demo-loop.mp4` exists) a
 * muted, looping, inline video with a poster takes the place of the frames.
 */
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import type { CSSProperties, ReactNode } from "react";
import type { HomeDemo } from "./home-demo";
import "./loop-panel.css";

/** How long one frame stays: four frames make the ten-second loop. */
export const LOOP_FRAME_MS = 2500;

export interface LoopVideo {
  src: string;
  poster: string;
}

export interface LoopPanelProps {
  demo: HomeDemo;
  /** Frame 3: the sheet page as an `<svg>`, drawn by the app's sheet renderer. */
  sheet: ReactNode;
  /** When set, this video replaces the four frames. */
  video?: LoopVideo | null;
  frameMs?: number;
}

export const LOOP_FRAMES = [
  { id: "say", tab: "Say", title: "You say what you want" },
  { id: "check", tab: "Check", title: "IGOR checks the AI's plan" },
  { id: "sheets", tab: "Sheets", title: "You get wiring sheets" },
  { id: "program", tab: "Program", title: "And a program" },
] as const;

type FrameId = (typeof LOOP_FRAMES)[number]["id"];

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

const mono: CSSProperties = { fontFamily: "var(--font-plex-mono), ui-monospace, monospace" };
const smallCaps = "text-[11px] font-bold tracking-[0.08em] uppercase";

/** The sentence, typed letter by letter in CSS while its frame is on show. A screen reader gets the whole sentence. */
function Typed({ text, typing }: { text: string; typing: boolean }) {
  return (
    <>
      <span className="sr-only">{text}</span>
      <span aria-hidden className="loop-typed" data-typing={typing}>
        {Array.from(text).map((ch, i) => (
          <span key={i} className="loop-char" style={{ "--i": i } as CSSProperties}>
            {ch}
          </span>
        ))}
      </span>
    </>
  );
}

function FrameBody({ id, demo, sheet, typing }: { id: FrameId; demo: HomeDemo; sheet: ReactNode; typing: boolean }) {
  if (id === "say") {
    return (
      <>
        <p
          data-testid="loop-sentence"
          className="min-h-[4.25rem] rounded-lg border border-[#2a3033] bg-[#0b0d0e] p-3 text-[15px] leading-snug text-[#ebe7db] motion-safe:lg:min-h-[5.5rem] motion-safe:lg:text-[17px]"
        >
          <Typed text={demo.sentence} typing={typing} />
        </p>
        <p className="text-[13px] leading-snug text-[#9ba39c] motion-safe:lg:text-[14px]">
          One sentence is enough. An AI writes the wiring plan.
        </p>
      </>
    );
  }
  if (id === "check") {
    return (
      <>
        <div className="rounded-lg border border-[#e5604d] bg-[#2a1714] px-3 py-2 motion-safe:lg:py-3" data-testid="loop-mistake">
          <p className={`${smallCaps} text-[#ff9d8f]`}>The AI&apos;s plan</p>
          <p className="mt-0.5 text-[13px] text-[#ffd9d2] motion-safe:lg:mt-1 motion-safe:lg:text-[14.5px]" style={mono}>
            <del className="decoration-[#e5604d] decoration-2">{demo.mistake.wire}</del>
          </p>
          <p className="mt-0.5 text-[13.5px] leading-snug font-semibold text-[#ffd9d2] motion-safe:lg:mt-1 motion-safe:lg:text-[15.5px]">
            {demo.mistake.title}.
          </p>
        </div>
        <div className="rounded-lg border border-[#f2b33d] bg-[#221f14] px-3 py-2 motion-safe:lg:py-3" data-testid="loop-fix">
          <p className={`${smallCaps} text-[#f2b33d]`}>IGOR&apos;s fix</p>
          <p className="mt-0.5 text-[13.5px] leading-snug text-[#f6e7c2] motion-safe:lg:mt-1 motion-safe:lg:text-[15.5px]">
            <ins className="no-underline">{demo.fix.what}</ins>
          </p>
        </div>
        {demo.mistake.why !== null && (
          <p className="text-[12.5px] leading-snug text-[#9ba39c] motion-safe:lg:text-[14px]">{demo.mistake.why}</p>
        )}
      </>
    );
  }
  if (id === "sheets") {
    const label = `Page ${demo.sheet.page} of ${demo.sheet.pages}: ${demo.sheet.stepTitle}`;
    return (
      <>
        <div
          role="img"
          aria-label={`Wiring sheet. ${label}`}
          data-testid="loop-sheet"
          className="loop-sheet flex min-h-0 flex-1 items-center justify-center"
        >
          {sheet}
        </div>
        <p className="text-[12.5px] leading-snug text-[#9ba39c] motion-safe:lg:text-[13.5px]">{label}. Print them or save a PDF.</p>
      </>
    );
  }
  return (
    <>
      <p className="text-[13px] leading-snug text-[#c9c5b9] motion-safe:lg:text-[15px]">a sketch and a plan your coding AI can read</p>
      <div
        data-testid="loop-plan-text"
        className="space-y-1.5 rounded-lg border border-[#2a3033] bg-[#0b0d0e] p-3 text-[12px] leading-snug text-[#d6d2c4] motion-safe:lg:space-y-2.5 motion-safe:lg:p-4 motion-safe:lg:text-[13.5px] motion-safe:lg:leading-normal"
        style={mono}
      >
        {demo.planText.map((line) => (
          <p key={line} className="pl-3 -indent-3">
            {line}
          </p>
        ))}
      </div>
    </>
  );
}

/** The same four steps as plain text, for the video's description. */
function stepSummary(id: FrameId, demo: HomeDemo): string {
  if (id === "say") return demo.sentence;
  if (id === "check") return `${demo.mistake.title}. ${demo.fix.what}`;
  if (id === "sheets") return `${demo.sheet.pages} printable pages.`;
  return "a sketch and a plan your coding AI can read";
}

function VideoPanel({ demo, video, reduced }: { demo: HomeDemo; video: LoopVideo; reduced: boolean }) {
  const ref = useRef<HTMLVideoElement | null>(null);

  // A hidden page keeps its video playing unless it is paused by hand.
  useLayoutEffect(() => {
    const el = ref.current;
    return () => {
      try {
        el?.pause();
      } catch {
        // nothing to pause
      }
    };
  }, []);

  // The video is started from here and not by an `autoplay` attribute in the page's HTML, so that
  // with `prefers-reduced-motion` it never moves, not even before this script has run.
  useEffect(() => {
    const el = ref.current;
    if (el === null) return;
    el.autoplay = !reduced;
    try {
      if (reduced) {
        el.pause();
        return;
      }
      // Browsers only start a video by themselves when it is muted.
      el.muted = true;
      const started: unknown = el.paused ? el.play() : null;
      if (started instanceof Promise) started.catch(() => {});
    } catch {
      // the poster stays
    }
  }, [reduced]);

  return (
    <section aria-label="What IGOR does" data-testid="loop-panel" data-mode="video">
      <video
        ref={ref}
        data-testid="loop-video"
        src={video.src}
        poster={video.poster}
        muted
        loop={!reduced}
        playsInline
        controls={reduced}
        preload="metadata"
        aria-label="What IGOR does, in ten seconds"
        aria-describedby="loop-video-steps"
        className="aspect-video w-full rounded-xl border border-[#2a322e] bg-[#151a18] object-contain"
      />
      <ol id="loop-video-steps" className="sr-only">
        {LOOP_FRAMES.map((f) => (
          <li key={f.id}>
            {f.title}: {stepSummary(f.id, demo)}
          </li>
        ))}
      </ol>
    </section>
  );
}

export function LoopPanel({ demo, sheet, video = null, frameMs = LOOP_FRAME_MS }: LoopPanelProps) {
  const reduced = useReducedMotion();
  const [index, setIndex] = useState(0);
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  // A mouse or touch press also moves focus; only keyboard focus should hold the loop.
  const pressing = useRef(false);

  const still = reduced;
  const playing = video === null && !still && !hovered && !focused;

  useEffect(() => {
    if (!playing) return;
    const t = setTimeout(() => setIndex((i) => (i + 1) % LOOP_FRAMES.length), frameMs);
    return () => clearTimeout(t);
  }, [playing, index, frameMs]);

  if (video !== null) return <VideoPanel demo={demo} video={video} reduced={reduced} />;

  return (
    <section
      aria-label="What IGOR does"
      data-testid="loop-panel"
      data-mode="frames"
      data-motion={still ? "static" : "loop"}
      data-playing={playing}
      onPointerEnter={(e) => {
        // A finger has no hover: a tap must not leave the loop held.
        if (e.pointerType !== "touch") setHovered(true);
      }}
      onPointerLeave={() => {
        pressing.current = false;
        setHovered(false);
      }}
      onPointerDown={() => {
        pressing.current = true;
      }}
      onPointerUp={() => {
        pressing.current = false;
      }}
      onFocus={() => {
        if (!pressing.current) setFocused(true);
      }}
      onBlur={() => setFocused(false)}
    >
      {!still && (
        <div role="group" aria-label="Steps" className="mb-2 grid grid-cols-4 gap-1 motion-reduce:hidden">
          {LOOP_FRAMES.map((f, i) => {
            const on = i === index;
            return (
              <button
                key={f.id}
                type="button"
                aria-label={`Show step ${i + 1}: ${f.title}`}
                aria-current={on ? "step" : undefined}
                onClick={() => setIndex(i)}
                className={`cursor-pointer rounded-md px-1 py-1.5 text-center text-[12.5px] leading-tight font-bold transition-colors sm:text-sm ${
                  on
                    ? "bg-[#f2b33d] text-[#1a1405]"
                    : i < index
                      ? "bg-[#2b2412] text-[#f2b33d] hover:bg-[#3a3016]"
                      : "bg-[#1b211e] text-[#8b948d] hover:text-[#c9c5b9]"
                }`}
              >
                {i + 1}. {f.tab}
              </button>
            );
          })}
        </div>
      )}
      <ol
        data-testid="loop-frames"
        className="grid overflow-hidden rounded-xl border border-[#2a322e] bg-[#151a18] motion-safe:h-[21.5rem] motion-safe:lg:h-[23rem] motion-reduce:grid-cols-2 motion-reduce:gap-2 motion-reduce:overflow-visible motion-reduce:rounded-none motion-reduce:border-0 motion-reduce:bg-transparent"
      >
        {LOOP_FRAMES.map((f, i) => {
          const active = still || i === index;
          return (
            <li
              key={f.id}
              data-frame={f.id}
              data-active={active}
              className="col-start-1 row-start-1 flex min-h-0 min-w-0 flex-col gap-2.5 p-4 opacity-0 transition-opacity data-[active=false]:pointer-events-none motion-safe:lg:gap-3 motion-safe:lg:p-5 duration-500 data-[active=true]:opacity-100 motion-reduce:col-auto motion-reduce:row-auto motion-reduce:rounded-xl motion-reduce:border motion-reduce:border-[#2a322e] motion-reduce:bg-[#151a18] motion-reduce:p-3 motion-reduce:opacity-100 motion-reduce:transition-none"
            >
              <h2 className="flex items-baseline gap-2 text-[16px] leading-tight font-semibold text-[#ebe7db] motion-safe:lg:text-[18px]">
                <span className="text-[13px] font-bold text-[#f2b33d]" style={mono}>
                  {i + 1}
                </span>
                {f.title}
              </h2>
              <FrameBody id={f.id} demo={demo} sheet={sheet} typing={!still && i === index} />
            </li>
          );
        })}
      </ol>
    </section>
  );
}

/** Holds the panel's place (same height) while the server works the example out. */
export function LoopPanelFallback() {
  return (
    <div aria-hidden data-testid="loop-panel-fallback">
      <div className="mb-2 grid grid-cols-4 gap-1 motion-reduce:hidden">
        {LOOP_FRAMES.map((f, i) => (
          <span
            key={f.id}
            className="rounded-md bg-[#1b211e] px-1 py-1.5 text-center text-[12.5px] leading-tight font-bold text-[#8b948d] sm:text-sm"
          >
            {i + 1}. {f.tab}
          </span>
        ))}
      </div>
      <div className="h-[21.5rem] rounded-xl border border-[#2a322e] bg-[#151a18] lg:h-[23rem]" />
    </div>
  );
}
