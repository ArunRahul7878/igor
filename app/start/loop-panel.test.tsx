// @vitest-environment jsdom
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { baseContext } from "../check/library";
import { BUILT_IN_POSTER, findDemoVideo } from "./demo-video";
import { buildHomeDemo } from "./home-demo";
import { LOOP_FRAME_MS, LOOP_FRAMES, LoopPanel } from "./loop-panel";

const built = buildHomeDemo(baseContext);
if (built === null) throw new Error("the home demo example is no longer a plan IGOR fixes");
const { demo, sheet } = built;

const frame = (id: string): HTMLElement => {
  const el = document.querySelector<HTMLElement>(`[data-frame="${id}"]`);
  if (el === null) throw new Error(`no frame ${id}`);
  return el;
};
const shown = (): string[] =>
  LOOP_FRAMES.map((f) => f.id).filter((id) => frame(id).getAttribute("data-active") === "true");
const tick = (ms: number) => act(() => void vi.advanceTimersByTime(ms));

function setReducedMotion(on: boolean): void {
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    writable: true,
    value: (query: string) => ({
      matches: on && query.includes("prefers-reduced-motion"),
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    }),
  });
}

beforeEach(() => {
  vi.useFakeTimers();
  setReducedMotion(false);
  // jsdom has no media playback.
  vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => {});
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  Reflect.deleteProperty(window, "matchMedia");
});

describe("home loop panel: four frames on a ten-second loop", () => {
  it("is four 2.5 s frames, shows one at a time and comes round again", () => {
    expect(LOOP_FRAME_MS).toBe(2500);
    expect(LOOP_FRAMES.map((f) => f.title)).toEqual([
      "You say what you want",
      "IGOR checks the AI's plan",
      "You get wiring sheets",
      "And a program",
    ]);

    render(<LoopPanel demo={demo} sheet={sheet} />);
    const panel = screen.getByTestId("loop-panel");
    expect(panel.getAttribute("data-mode")).toBe("frames");
    expect(panel.getAttribute("data-motion")).toBe("loop");

    expect(shown()).toEqual(["say"]);
    tick(LOOP_FRAME_MS - 1);
    expect(shown()).toEqual(["say"]);
    tick(1);
    expect(shown()).toEqual(["check"]);
    tick(LOOP_FRAME_MS);
    expect(shown()).toEqual(["sheets"]);
    tick(LOOP_FRAME_MS);
    expect(shown()).toEqual(["program"]);
    tick(LOOP_FRAME_MS);
    expect(shown()).toEqual(["say"]);
  });

  it("keeps all four frames in the page as real text, in order, whatever is on show", () => {
    render(<LoopPanel demo={demo} sheet={sheet} />);
    const items = within(screen.getByTestId("loop-frames")).getAllByRole("listitem");
    expect(items.map((li) => within(li).getByRole("heading", { level: 2 }).textContent)).toEqual([
      "1You say what you want",
      "2IGOR checks the AI's plan",
      "3You get wiring sheets",
      "4And a program",
    ]);

    // 1: the typed sentence, whole, for a screen reader.
    expect(within(frame("say")).getByText(demo.sentence)).toBeTruthy();
    // 2: the wire the AI got wrong is struck out, and the fix is the checker's own sentence.
    const struck = frame("check").querySelector("del");
    expect(struck?.textContent).toBe("U1.Echo → board.D19");
    expect(within(frame("check")).getByTestId("loop-mistake").textContent).toContain("A 5 V signal goes to a 3.3 V pin");
    expect(within(frame("check")).getByTestId("loop-fix").textContent).toContain(demo.fix.what);
    expect(demo.fix.what).toMatch(/two resistors/);
    // 3: a real sheet page from the app's SVG sheet renderer, named for a screen reader.
    const picture = within(frame("sheets")).getByRole("img", { name: /Wiring sheet\. Page 3 of 4: HC-SR04 \+ level divider/ });
    const svg = picture.querySelector("svg");
    expect(svg?.getAttribute("viewBox")).toBe("0 0 1123 794");
    expect(svg?.getAttribute("data-sheet")).toBe("step-2");
    expect(picture.querySelector("img")).toBeNull();
    // 4: lines of the plan text for a coding AI, with the caption.
    expect(within(frame("program")).getByText("a sketch and a plan your coding AI can read")).toBeTruthy();
    const lines = Array.from(within(frame("program")).getByTestId("loop-plan-text").querySelectorAll("p")).map((p) => p.textContent);
    expect(lines.length).toBeGreaterThanOrEqual(2);
    expect(lines.length).toBeLessThanOrEqual(3);
    expect(lines).toEqual(demo.planText);
  });

  it("the row of four labels shows the current frame and jumps to a frame on click", () => {
    render(<LoopPanel demo={demo} sheet={sheet} />);
    const steps = within(screen.getByRole("group", { name: "Steps" })).getAllByRole("button");
    expect(steps.map((b) => b.textContent)).toEqual(["1. Say", "2. Check", "3. Sheets", "4. Program"]);
    expect(steps.map((b) => b.getAttribute("aria-current"))).toEqual(["step", null, null, null]);

    fireEvent.click(screen.getByRole("button", { name: "Show step 3: You get wiring sheets" }));
    expect(shown()).toEqual(["sheets"]);
    expect(steps.map((b) => b.getAttribute("aria-current"))).toEqual([null, null, "step", null]);
    // The loop goes on from there.
    tick(LOOP_FRAME_MS);
    expect(shown()).toEqual(["program"]);
  });

  it("pauses while the pointer is over it and goes on when it leaves", () => {
    render(<LoopPanel demo={demo} sheet={sheet} />);
    const panel = screen.getByTestId("loop-panel");
    tick(1000);
    fireEvent.pointerEnter(panel);
    expect(panel.getAttribute("data-playing")).toBe("false");
    tick(LOOP_FRAME_MS * 3);
    expect(shown()).toEqual(["say"]);

    fireEvent.pointerLeave(panel);
    expect(panel.getAttribute("data-playing")).toBe("true");
    tick(LOOP_FRAME_MS);
    expect(shown()).toEqual(["check"]);
  });

  it("pauses while keyboard focus is inside it", () => {
    render(<LoopPanel demo={demo} sheet={sheet} />);
    const second = screen.getByRole("button", { name: /Show step 2/ });
    fireEvent.focus(second);
    tick(LOOP_FRAME_MS * 2);
    expect(shown()).toEqual(["say"]);
    fireEvent.blur(second);
    tick(LOOP_FRAME_MS);
    expect(shown()).toEqual(["check"]);
  });

  it("with prefers-reduced-motion: no animation, all four frames as a static grid", () => {
    setReducedMotion(true);
    render(<LoopPanel demo={demo} sheet={sheet} />);
    const panel = screen.getByTestId("loop-panel");
    expect(panel.getAttribute("data-motion")).toBe("static");
    expect(panel.getAttribute("data-playing")).toBe("false");
    expect(shown()).toEqual(["say", "check", "sheets", "program"]);
    // Nothing to step through, and nothing is typed out letter by letter.
    expect(screen.queryByRole("group", { name: "Steps" })).toBeNull();
    expect(document.querySelector('[data-typing="true"]')).toBeNull();
    // The 2 x 2 layout is CSS under the same media query, so it holds before any script runs.
    expect(screen.getByTestId("loop-frames").className).toContain("motion-reduce:grid-cols-2");

    tick(LOOP_FRAME_MS * 5);
    expect(shown()).toEqual(["say", "check", "sheets", "program"]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("does not change its frame area's size classes between frames (fixed height)", () => {
    render(<LoopPanel demo={demo} sheet={sheet} />);
    const frames = screen.getByTestId("loop-frames");
    const before = frames.className;
    expect(before).toContain("motion-safe:h-[21.5rem]");
    tick(LOOP_FRAME_MS);
    expect(frames.className).toBe(before);
    // Every frame sits in the same grid cell.
    for (const f of LOOP_FRAMES) expect(frame(f.id).className).toContain("col-start-1 row-start-1");
  });
});

describe("home loop panel: the video branch", () => {
  it("with a video: a muted, looping, inline, autoplaying video with a poster replaces the frames", () => {
    const play = vi.spyOn(HTMLMediaElement.prototype, "play").mockImplementation(() => Promise.resolve());
    render(<LoopPanel demo={demo} sheet={sheet} video={{ src: "/demo-loop.mp4", poster: "/demo-loop.jpg" }} />);

    expect(screen.getByTestId("loop-panel").getAttribute("data-mode")).toBe("video");
    const video = screen.getByTestId("loop-video") as HTMLVideoElement;
    expect(video.getAttribute("src")).toBe("/demo-loop.mp4");
    expect(video.getAttribute("poster")).toBe("/demo-loop.jpg");
    expect(video.muted).toBe(true);
    expect(video.loop).toBe(true);
    expect(video.autoplay).toBe(true);
    expect(video.playsInline).toBe(true);
    expect(video.controls).toBe(false);
    expect(play).toHaveBeenCalled();

    expect(screen.queryByTestId("loop-frames")).toBeNull();
    expect(screen.queryByRole("group", { name: "Steps" })).toBeNull();
    // The four steps stay readable as text for a screen reader.
    const described = document.getElementById(video.getAttribute("aria-describedby") ?? "");
    expect(described?.querySelectorAll("li").length).toBe(4);
    expect(described?.textContent).toContain(demo.fix.what);
  });

  it("with a video and prefers-reduced-motion: the video does not start by itself and has controls", () => {
    setReducedMotion(true);
    const play = vi.spyOn(HTMLMediaElement.prototype, "play").mockImplementation(() => Promise.resolve());
    render(<LoopPanel demo={demo} sheet={sheet} video={{ src: "/demo-loop.mp4", poster: BUILT_IN_POSTER }} />);
    const video = screen.getByTestId("loop-video") as HTMLVideoElement;
    expect(video.autoplay).toBe(false);
    expect(video.controls).toBe(true);
    expect(video.getAttribute("poster")).toBe(BUILT_IN_POSTER);
    expect(play).not.toHaveBeenCalled();
  });

  it("findDemoVideo: null without public/demo-loop.mp4, the video (and a poster) when the file is there", () => {
    const root = mkdtempSync(join(tmpdir(), "igor-demo-video-"));
    try {
      expect(findDemoVideo(root)).toBeNull();
      mkdirSync(join(root, "public"));
      expect(findDemoVideo(root)).toBeNull();
      writeFileSync(join(root, "public", "demo-loop.mp4"), "");
      expect(findDemoVideo(root)).toEqual({ src: "/demo-loop.mp4", poster: BUILT_IN_POSTER });
      expect(BUILT_IN_POSTER.startsWith("data:image/svg+xml,")).toBe(true);
      writeFileSync(join(root, "public", "demo-loop.jpg"), "");
      expect(findDemoVideo(root)).toEqual({ src: "/demo-loop.mp4", poster: "/demo-loop.jpg" });
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("the repo ships the recorded loop and no still: the home page plays it with the built-in poster", () => {
    expect(existsSync(join(process.cwd(), "public", "demo-loop.mp4"))).toBe(true);
    expect(findDemoVideo()).toEqual({ src: "/demo-loop.mp4", poster: BUILT_IN_POSTER });
  });
});
