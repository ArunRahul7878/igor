"use client";

/**
 * The Workbench (brief workbench): one screen, the board is the interface.
 * Tap a part or wire in the tray, tap where it goes, and IGOR reacts to the
 * circuit that now exists. Tap anything to learn what it is. A meter that reads
 * the bench as built. "Ready to power?" runs the planner's meter checks on it.
 *
 * No electrical logic here: every sentence, reading and verdict comes from
 * `src/render/workbench` (planner, lab and rules underneath).
 */
import Link from "next/link";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import { WAITED_MS } from "../../src/lab";
import type { MeterMode, RunState } from "../../src/lab";
import type { BuildGuide, PartPlacement, WirePlacement } from "../../src/render/guide";
import { BreadboardView, devkitBounds } from "../../src/render/breadboard/breadboard-view";
import { holeNames } from "../../src/render/workbench/words";
import { MIN_HOLE_PX, pitchPx, tapFrame } from "../../src/render/workbench/frame";
import { boardBox, boundsOf, cameraFrame, holeShortLabel, holeXY, PITCH, sceneBox } from "../../src/render/breadboard/geometry";
import type { Box, Point } from "../../src/render/breadboard/geometry";
import type { SceneState } from "../../src/render/breadboard/scene";
import {
  buttonRefs,
  controlsOf,
  maxHoldMs,
  decodeState,
  initialReadings,
  emptyState,
  encodeState,
  footprintAt,
  hitTest,
  holesOf,
  inspectHole,
  inspectItem,
  connectionLines,
  inspectPin,
  isComplete,
  isWirePlaced,
  itemOf,
  itemWords,
  meterRead,
  occupant,
  placementProblem,
  plannedAll,
  powerCheck,
  reactionOf,
  meterText,
  unknownWhy,
  reduce,
  remaining,
  ruleViews,
  runBench,
  stripHoles,
  tapHole,
  turnedRound,
  wrongItems,
} from "../../src/render/workbench";
import type { Control, RuleView } from "../../src/render/workbench";
import { OutputMarks, useBeat, useTone } from "./outputs";
import type { Action, BenchReading, BenchSpec, BenchState, CheckRow, Hit, Inspection, Item, Placed, Reaction } from "../../src/render/workbench";
import { useLibraryContext } from "../check/library";


const WIRE_SWATCH: Record<string, string> = {
  red: "#d6402e", orange: "#ec8722", black: "#262422", green: "#2c9f5a", white: "#e8e6df", purple: "#9a5fe0",
  grey: "#8e9497", brown: "#8a5a35", pink: "#df5a9c", blue: "#2f84de", yellow: "#d9b92c",
};

type Tool = "build" | "meter";
interface MeterState {
  mode: MeterMode;
  red: string | null;
  black: string | null;
}
type Focus = { kind: "item"; id: string } | { kind: "pin"; id: string } | { kind: "hole"; hole: string } | null;

function initialState(spec: BenchSpec, params: URLSearchParams | null): BenchState {
  return decodeState(spec, params?.get("s")) ?? emptyState();
}

function focusOf(param: string | null): Focus {
  if (param === null) return null;
  if (param.startsWith("pin:")) return { kind: "pin", id: param.slice(4) };
  if (param.startsWith("hole:")) return { kind: "hole", hole: param.slice(5) };
  if (param.startsWith("part:") || param.startsWith("wire:")) return { kind: "item", id: param };
  return null;
}

export default function Workbench({ spec, screen, storageKey, params, runner = runBench }: { spec: BenchSpec; screen: BuildGuide; storageKey: string; params: URLSearchParams | null; /** The lab's powered run; a test can hand in another. */ runner?: typeof runBench }) {
  const context = useLibraryContext();
  const profile = spec.profile;
  const [state, setState] = useState<BenchState>(() => initialState(spec, params));
  const [tool, setTool] = useState<Tool>(() => (params?.get("meter") ? "meter" : "build"));
  const [selected, setSelected] = useState<string | null>(() => params?.get("sel") ?? null);
  const [pendingEnd, setPendingEnd] = useState<string | null>(null);
  const [focus, setFocus] = useState<Focus>(() => focusOf(params?.get("inspect") ?? null));
  const [reaction, setReaction] = useState<Reaction | null>(() => {
    const r = params?.get("react");
    if (r === null || r === undefined) return null;
    const st = initialState(spec, params);
    const at = st.placed[r];
    return at === undefined ? null : reactionOf(spec, r, at);
  });
  const [note, setNote] = useState<string | null>(null);
  const [flash, setFlash] = useState<string[]>([]);
  const [fixFor, setFixFor] = useState<Reaction | null>(null);
  const [meter, setMeter] = useState<MeterState>(() => {
    const m = params?.get("meter")?.split(",") ?? [];
    return { mode: (m[2] as MeterMode | undefined) ?? "continuity", red: m[0] ?? null, black: m[1] ?? null };
  });
  const [sheet, setSheet] = useState<boolean>(() => params?.get("power") === "1");
  const [pointRow, setPointRow] = useState<string | null>(null);
  const [answers, setAnswers] = useState<Record<string, boolean>>({});
  const [powered, setPowered] = useState<boolean>(() => params?.get("alive") === "1");
  const [held, setHeld] = useState<ReadonlySet<string>>(new Set());
  const [whole, setWhole] = useState<boolean>(() => params?.get("whole") === "1");
  // Blind framing (the meter, and "Let me try"): the first tap only zooms to the tapped spot, the next picks the hole.
  const [zoomTap, setZoomTap] = useState<{ p: Point; key: string } | null>(null);
  const loaded = useRef(false);

  // Restore from localStorage when the URL carries no state.
  useEffect(() => {
    if (loaded.current) return;
    loaded.current = true;
    if (params?.get("s")) return;
    try {
      const saved = window.localStorage.getItem(storageKey);
      const st = decodeState(spec, saved);
      // localStorage exists only in the browser, so the saved bench is read after the first render.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      if (st !== null) setState(st);
    } catch {
      // storage off: start empty
    }
  }, [params, spec, storageKey]);

  // Save to localStorage and keep the URL shareable.
  useEffect(() => {
    if (!loaded.current) return;
    const code = encodeState(state);
    try {
      window.localStorage.setItem(storageKey, code);
    } catch {
      // storage off: the URL still carries the bench
    }
    try {
      const url = new URL(window.location.href);
      if (Object.keys(state.placed).length === 0 && state.done.length === 0 && state.hints && state.mode === "virtual") url.searchParams.delete("s");
      else url.searchParams.set("s", code);
      window.history.replaceState(window.history.state, "", url.toString());
    } catch {
      // no history API: nothing to keep
    }
  }, [state, storageKey]);

  const dispatch = useCallback((a: Action) => setState((s) => reduce(spec, s, a)), [spec]);
  const real = state.mode === "real";

  // ---- board size ---------------------------------------------------------
  const boardRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 390, h: 430 });
  useLayoutEffect(() => {
    const el = boardRef.current;
    if (el === null) return;
    const read = () => {
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) setSize({ w: Math.round(r.width), h: Math.round(r.height) });
    };
    read();
    const t = window.setTimeout(read, 60);
    window.addEventListener("resize", read);
    const ro = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(read);
    ro?.observe(el);
    return () => {
      window.clearTimeout(t);
      window.removeEventListener("resize", read);
      ro?.disconnect();
    };
  }, []);

  // ---- derived -------------------------------------------------------------
  const drawnPlaced: Readonly<Record<string, Placed>> = useMemo(() => {
    if (!real) return state.placed;
    const all = plannedAll(spec);
    return Object.fromEntries(Object.entries(all).filter(([id]) => state.done.includes(id) || (focus?.kind === "item" && focus.id === id)));
  }, [real, spec, state.placed, state.done, focus]);
  const hitPlaced = useMemo(() => (real ? plannedAll(spec) : state.placed), [real, spec, state.placed]);
  const runPlaced = real ? plannedAll(spec) : state.placed;
  const left = remaining(spec, state);
  const complete = useMemo(() => (real ? left.length === 0 : isComplete(spec, state)), [real, left.length, spec, state]);
  const wrong = useMemo(() => (real ? [] : wrongItems(spec, state)), [real, spec, state]);
  const check = useMemo(() => (sheet || powered ? powerCheck(spec, state, answers) : null), [sheet, powered, spec, state, answers]);
  // Inputs you can move once it is powered: one control per reading the plan's rules read, from the part cards.
  const controls = useMemo(() => controlsOf(spec), [spec]);
  const [readings, setReadings] = useState<ReadonlyMap<string, number>>(() => initialReadings(controlsOf(spec)));
  const [muted, setMuted] = useState(false);
  // A rule that waits before it acts (`for_ms`) is run on screen: the clock starts again whenever an input changes, and "Skip" ends the wait.
  const maxHold = useMemo(() => maxHoldMs(spec), [spec]);
  const inputs = useMemo(() => ({ readings, held, powered }), [readings, held, powered]);
  const [wait, setWait] = useState<{ inputs: unknown; ms: number }>({ inputs: null, ms: 0 });
  const waitedMs = wait.inputs === inputs ? wait.ms : 0;
  const setWaitedMs = (ms: number) => setWait({ inputs, ms });
  useEffect(() => {
    if (!powered || maxHold === 0 || waitedMs >= maxHold) return;
    const t = window.setInterval(() => setWait((w) => ({ inputs, ms: Math.min(maxHold, (w.inputs === inputs ? w.ms : 0) + 250) })), 250);
    return () => window.clearInterval(t);
  }, [powered, maxHold, inputs, waitedMs >= maxHold]);
  const timedReadings = useMemo(() => (maxHold > 0 ? new Map(readings).set(WAITED_MS, waitedMs) : readings), [readings, maxHold, waitedMs]);
  const run = useMemo(() => (powered ? runner(spec, runPlaced, held, timedReadings) : null), [powered, spec, runPlaced, held, timedReadings, runner]);
  const sounder = run === null ? undefined : [...run.buzzers.values()].find((b) => b.sounding);
  const beat = useBeat(sounder?.pattern ?? null);
  const tone = useTone(sounder !== undefined && beat, muted);
  const buttons = useMemo(() => buttonRefs(spec), [spec]);
  const reading: BenchReading | null = useMemo(() => {
    if (tool !== "meter" || meter.red === null || meter.black === null) return null;
    if (meter.mode === "dc-voltage" && !powered) return null;
    return meterRead(spec, runPlaced, meter.red, meter.black, meter.mode, { powered, held });
  }, [tool, meter, spec, runPlaced, powered, held]);
  const inspection: Inspection | null = useMemo(() => {
    if (focus === null) return null;
    if (focus.kind === "item") return inspectItem(spec, hitPlaced, focus.id);
    if (focus.kind === "pin") return inspectPin(spec, focus.id);
    return inspectHole(spec, hitPlaced, focus.hole);
  }, [focus, spec, hitPlaced]);
  const selItem = selected === null ? undefined : itemOf(spec, selected);

  // ---- scene ---------------------------------------------------------------
  const scene: SceneState = useMemo(() => sceneOf(spec, screen, drawnPlaced, powered), [spec, screen, drawnPlaced, powered]);
  const screenGuide: BuildGuide = useMemo(() => {
    const led = spec.plan.parts.find((p) => (context.library.partCards.get(p.part)?.card.interface as { load_kind?: string } | undefined)?.load_kind === "led");
    return buttons.length > 0 ? { ...screen, alive: { buttonRef: buttons[0], ledRef: led?.ref ?? "", whilePressed: "on" } } : screen;
  }, [screen, buttons, spec, context.library.partCards]);

  // ---- camera --------------------------------------------------------------
  const aspect = size.w / Math.max(1, size.h);
  const hasPending = pendingEnd !== null;
  const reactionId = reaction?.id ?? null;
  const workStage = left.length > 0 ? left[0].stageIndex : -1;
  const blind = tool === "meter" || (!real && selItem !== undefined && !state.hints && fixFor === null);
  const blindKey = `${tool}|${selected}|${state.hints}|${fixFor === null}`;
  const zoomPoint = blind && zoomTap !== null && zoomTap.key === blindKey ? zoomTap.p : null;
  // The whole build: everything in the plan (the board as drawn, every part and wire, the rails they use), a small margin, centred.
  const wholeBox: Box = useMemo(() => {
    const dk = devkitBounds(screenGuide, profile, scene);
    const b = boundsOf([...spec.boardPins.map((p) => p.hole), ...spec.items.flatMap((i) => holesOf(plannedAll(spec)[i.id])), ...Object.values(state.placed).flatMap(holesOf)].map(holeXY), 1.5 * PITCH, sceneBox(spec.grid));
    let x0 = dk === null ? b.x : Math.min(b.x, dk.x - PITCH), y0 = dk === null ? b.y : Math.min(b.y, dk.y - PITCH);
    let x1 = dk === null ? b.x + b.w : Math.max(b.x + b.w, dk.x + dk.w + PITCH);
    const y1 = dk === null ? b.y + b.h : Math.max(b.y + b.h, dk.y + dk.h + PITCH);
    // Every breadboard the build touches is shown whole across, so no board looks cut in half.
    for (const id of spec.grid.breadboards) {
      const bb = boardBox(spec.grid, id);
      if (bb.x < x1 && bb.x + bb.w > x0) { x0 = Math.min(x0, bb.x); x1 = Math.max(x1, bb.x + bb.w); }
    }
    if (y0 > y1) y0 = y1;
    return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
  }, [spec, state.placed, screenGuide, profile, scene]);
  const wholeFrame: Box = useMemo(() => {
    let w = wholeBox.w;
    let h = wholeBox.h;
    if (w / h > aspect) h = w / aspect;
    else w = h * aspect;
    let x = wholeBox.x + wholeBox.w / 2 - w / 2;
    let y = wholeBox.y + wholeBox.h / 2 - h / 2;
    // Centred, unless that would show bare background where the drawing has more board to show: then it slides back onto the drawing.
    const sb = sceneBox(spec.grid);
    const rx0 = Math.min(sb.x, wholeBox.x), ry0 = Math.min(sb.y, wholeBox.y);
    const rx1 = Math.max(sb.x + sb.w, wholeBox.x + wholeBox.w), ry1 = Math.max(sb.y + sb.h, wholeBox.y + wholeBox.h);
    if (w <= rx1 - rx0) x = Math.min(Math.max(x, rx0), rx1 - w);
    if (h <= ry1 - ry0) y = Math.min(Math.max(y, ry0), ry1 - h);
    return { x, y, w, h };
  }, [wholeBox, aspect, spec.grid]);
  const camera: Box = useMemo(() => {
    const grid = spec.grid;
    const pts = (holes: readonly string[]) => holes.map(holeXY);
    const buildBox = () => wholeBox;
    let focusBox: Box;
    // Phone framing: where the next tap is wanted, and whether this view is for tapping at all.
    let prefer: { x: number; y: number } | null = null;
    let tapping = false;
    const stageBox = (stageIndex: number, extra: string[] = []) => {
      const items = spec.items.filter((i) => i.stageIndex === stageIndex);
      const holes = [...items.flatMap((i) => holesOf(plannedAll(spec)[i.id])), ...items.flatMap((i) => (state.placed[i.id] ? holesOf(state.placed[i.id]) : [])), ...extra];
      return boundsOf(pts(holes), 3 * PITCH, sceneBox(grid));
    };
    if (whole) focusBox = buildBox();
    else if (sheet && pointRow !== null && check !== null) {
      const row = check.rows.find((r) => r.gateId === pointRow);
      const around = row === undefined || row.holes.length === 0 ? null : boundsOf(pts(row.holes), 4 * PITCH, sceneBox(grid));
      // A check along a whole rail spans the board: show the whole build, not two tiny breadboards.
      focusBox = around === null || around.h > wholeBox.h * 1.1 || around.w > wholeBox.w * 1.1 ? buildBox() : around;
    } else if (blind) {
      // Whole board until the first tap; then a 32 px view of the tapped spot (nothing about the answer is shown).
      focusBox = buildBox();
      if (zoomPoint !== null) {
        tapping = true;
        prefer = zoomPoint;
        focusBox = { x: zoomPoint.x, y: zoomPoint.y, w: 0, h: 0 };
      }
    } else if (powered) focusBox = buildBox();
    else if (selItem !== undefined) {
      tapping = !real;
      const own = state.placed[selItem.id] ? holesOf(state.placed[selItem.id]) : [];
      const extra = [...own, ...(pendingEnd ? [pendingEnd] : [])];
      focusBox = state.hints || fixFor !== null
        ? boundsOf(pts([...holesOf(plannedAll(spec)[selItem.id]), ...extra]), 5 * PITCH, sceneBox(grid))
        : stageBox(selItem.stageIndex, extra);
      // The window is centred where the next tap goes (a wire's first end, then its second), with or without ghosts:
      // "Let me try" hides the holes, not the neighbourhood, because a hand-sized hole needs a close view.
      if (selItem.kind === "wire") prefer = holeXY(pendingEnd === null ? selItem.from : selItem.to);
      else focusBox = boundsOf(pts(holesOf(plannedAll(spec)[selItem.id])), 1.5 * PITCH, sceneBox(grid));
    } else if (reaction !== null && reaction.tone !== "ok") {
      const at = state.placed[reaction.id];
      focusBox = boundsOf(pts([...(at ? holesOf(at) : []), ...reaction.fixHoles]), 4 * PITCH, sceneBox(grid));
    } else focusBox = buildBox();
    const natural = focusBox === wholeBox ? wholeFrame : cameraFrame(grid, focusBox, aspect, 18 * PITCH, 16 * PITCH);
    return tapping && !whole && !sheet ? tapFrame(grid, natural, focusBox, prefer, size) : natural;
    // The camera follows what the person is doing, not every reading.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [whole, sheet, pointRow, powered, selected, hasPending, pendingEnd, fixFor, reactionId, workStage, aspect, state.hints, spec, tool, meter.red, meter.black, size.w, real, blind, zoomPoint?.x, zoomPoint?.y, wholeBox, wholeFrame]);

  // ---- actions -------------------------------------------------------------
  const clearTransient = () => {
    setNote(null);
    setFlash([]);
  };

  const place = (id: string, at: Placed) => {
    const problem = placementProblem(spec, state, id, at);
    if (problem !== null) {
      setNote(problem);
      return false;
    }
    dispatch({ type: "place", id, at });
    const r = reactionOf(spec, id, at);
    setReaction(r);
    setFixFor(null);
    setSelected(null);
    setPendingEnd(null);
    setFocus(null);
    setNote(null);
    setFlash(r.tone === "ok" ? [] : r.fixHoles.flatMap((h) => stripHoles(spec, h)));
    return true;
  };

  const placeAll = () => {
    if (powered) {
      setNote("Unplug USB before you change anything on the breadboards.");
      return;
    }
    dispatch({ type: "place-all" });
    setSelected(null);
    setPendingEnd(null);
    setReaction(null);
    setFixFor(null);
    setFocus(null);
    setNote(null);
    setFlash([]);
    setWhole(true);
  };

  const select = (id: string | null) => {
    clearTransient();
    setReaction(null);
    setFixFor(null);
    setPendingEnd(null);
    setTool("build");
    setWhole(false);
    if (id === null || id === selected) {
      setSelected(null);
      return;
    }
    if (powered) {
      setNote("Unplug USB before you change anything on the breadboards.");
      return;
    }
    setSelected(id);
    setFocus(null);
  };

  const onTap = (p: Point) => {
    setWhole(false);
    if (blind && zoomPoint === null && pitchPx(camera, size.w) < MIN_HOLE_PX) {
      // The first tap only zooms to the spot when the holes are too small to hit; a view already 32 px a hole picks at once.
      setZoomTap({ p, key: blindKey });
      return;
    }
    if (blind) setZoomTap(null);
    if (tool === "meter") {
      const hole = tapHole(spec, p);
      if (hole === null) return;
      setMeter((m) => (m.red === null || m.black !== null ? { ...m, red: hole, black: null } : { ...m, black: hole }));
      return;
    }
    if (selItem !== undefined && !real) {
      const hole = tapHole(spec, p);
      if (hole === null) return;
      if (selItem.kind === "part") {
        const fp = footprintAt(spec, selItem, hole);
        if (!fp.ok) {
          setNote(fp.reason);
          return;
        }
        place(selItem.id, { legs: fp.legs });
      } else if (pendingEnd === null) {
        const o = occupant(spec, Object.fromEntries(Object.entries(state.placed).filter(([k]) => k !== selItem.id)), hole);
        if (o !== null) {
          setNote(o.kind === "pin" ? `That hole holds the board's ${o.label} pin. Use a hole beside it in the same strip.` : `That hole is taken by ${describeItem(spec, o.id)}.`);
          return;
        }
        setNote(null);
        setPendingEnd(hole);
      } else if (hole === pendingEnd) setPendingEnd(null);
      else place(selItem.id, { from: pendingEnd, to: hole });
      return;
    }
    const hit: Hit | null = hitTest(spec, hitPlaced, p);
    clearTransient();
    setReaction(null);
    setFixFor(null);
    if (hit === null) {
      setFocus(null);
      return;
    }
    if (hit.kind === "item") setFocus({ kind: "item", id: hit.id });
    else if (hit.kind === "pin") setFocus({ kind: "pin", id: hit.id });
    else {
      setFocus({ kind: "hole", hole: hit.hole });
      setFlash(stripHoles(spec, hit.hole));
    }
  };

  const moveIt = (r: Reaction) => {
    setSelected(r.id);
    setFixFor(r);
    setReaction(null);
    setFocus(null);
    setPendingEnd(null);
    setFlash(r.fixHoles.flatMap((h) => stripHoles(spec, h)));
  };

  const turn = (id: string) => {
    const at = state.placed[id];
    if (at === undefined || isWirePlaced(at)) return;
    const legs = turnedRound(spec, at.legs);
    if (legs === null) {
      setNote("It cannot turn round there: a leg would miss the holes.");
      return;
    }
    place(id, { legs });
  };

  const tapSvg = (e: React.MouseEvent<HTMLDivElement>) => {
    const svg = e.currentTarget.querySelector("svg");
    if (svg === null) return;
    const r = svg.getBoundingClientRect();
    const s = Math.min(r.width / size.w, r.height / size.h);
    const fx = (e.clientX - r.left - (r.width - size.w * s) / 2) / s;
    const fy = (e.clientY - r.top - (r.height - size.h * s) / 2) / s;
    const scale = size.w / camera.w;
    onTap({ x: camera.x + fx / scale, y: camera.y + fy / scale });
  };

  // ---- extra marks on the drawing -----------------------------------------
  const ghostHoles: { hole: string; label: string; strong: boolean }[] = [];
  if (selItem !== undefined && !real && (state.hints || fixFor !== null)) {
    if (selItem.kind === "part") selItem.legs.forEach((l, i) => ghostHoles.push({ hole: l.hole, label: pinLabel(spec, selItem.ref, l.pin), strong: i === 0 }));
    else [selItem.from, selItem.to].forEach((h, i) => ghostHoles.push({ hole: h, label: i === 0 ? "end 1" : "end 2", strong: pendingEnd === null || i === 1 }));
  }
  if (real && state.hints && !powered) {
    for (const i of left) for (const h of holesOf(plannedAll(spec)[i.id])) ghostHoles.push({ hole: h, label: "", strong: focus?.kind === "item" && focus.id === i.id });
  }
  const focusHoles = focus?.kind === "item" ? holesOf(hitPlaced[focus.id] ?? plannedAll(spec)[focus.id]) : focus?.kind === "pin" ? [spec.boardPins.find((p) => p.id === focus.id)?.hole ?? ""].filter(Boolean) : [];
  const extra = (
    <Marks
      ghosts={ghostHoles}
      pending={pendingEnd}
      flash={flash}
      wrong={wrong.flatMap((r) => (state.placed[r.id] ? holesOf(state.placed[r.id]).map((h) => ({ hole: h, tone: r.tone })) : []))}
      focus={focusHoles}
      done={real ? state.done.flatMap((id) => holesOf(plannedAll(spec)[id]).slice(0, 1)) : []}
    />
  );
  const marks = (
    <>
      {extra}
      {powered && run !== null && <OutputMarks parts={scene.parts} guide={screenGuide} library={context.library} run={run} beat={beat} />}
    </>
  );
  const probes =
    tool === "meter"
      ? { red: meter.red, black: meter.black }
      : sheet && pointRow !== null
        ? (() => {
            const row = check?.rows.find((r) => r.gateId === pointRow);
            return { red: row?.holes[0] ?? null, black: row?.holes[1] ?? null };
          })()
        : undefined;

  const ledOn = run !== null && [...run.leds.values()].some((l) => l.lit);

  // ---- panel ---------------------------------------------------------------
  let panel: ReactNode;
  if (powered && run !== null) {
    panel = (
      <AlivePanel
        spec={spec}
        run={run}
        buttons={buttons}
        held={held}
        setHeld={setHeld}
        controls={controls}
        readings={readings}
        setReading={(key, v) => setReadings((m) => new Map(m).set(key, v))}
        muted={muted}
        setMuted={setMuted}
        armed={tone.armed}
        onReal={() => { dispatch({ type: "mode", mode: "real" }); setSelected(null); setReaction(null); setFocus(null); setSheet(false); setPowered(false); }}
        waitedMs={waitedMs}
        onSkip={() => setWaitedMs(maxHold)}
        allPass={check === null ? null : !check.rows.some((r) => r.pass === false)}
      />
    );
  } else if (tool === "meter") {
    panel = <MeterPanel meter={meter} setMeter={setMeter} reading={reading} powered={powered} real={real} spec={spec} placed={runPlaced} />;
  } else if (selItem !== undefined && !real) {
    const step = stepText(spec, selItem);
    const holeNamesOf = ghostHoles.filter((g) => g.strong || selItem.kind === "part").map((g) => holeShortLabel(g.hole));
    // A rail hole is "the − rail", a breadboard hole is "hole e19".
    const holeSay = (h: string) => (/rail$/.test(h) ? `the ${h}` : `hole ${h}`);
    const long =
      selItem.kind === "part"
        ? `Tap the hole for ${spec.words.pinWhat(selItem.ref, selItem.legs[0].pin)}. The rest of ${spec.words.part(selItem.ref)} follows.`
        : pendingEnd === null
          ? `Tap where one end of ${itemWords(spec, selItem)} goes.`
          : `Now tap where the other end goes.`;
    // One line of instruction (with the hole names when the ghosts are on); the longer sentence is behind a tap.
    const target = state.hints || fixFor !== null;
    const short =
      blind ? (zoomPoint === null && pitchPx(camera, size.w) < MIN_HOLE_PX ? "Tap near where it goes to zoom in." : "Now tap the hole.") :
      selItem.kind === "part"
        ? target && holeNamesOf.length > 0 ? `Tap ${holeSay(holeNamesOf[0])}${holeNamesOf.length > 1 ? ` (then it covers ${holeNamesOf.slice(1).map(holeSay).join(", ")})` : ""}.` : "Tap the hole for its first leg."
        : target && holeNamesOf.length > 0 ? `Tap ${holeSay(holeNamesOf[0])}${pendingEnd === null ? " for one end" : " for the other end"}.` : pendingEnd === null ? "Tap a hole for one end." : "Now tap a hole for the other end.";
    const more = [long, fixFor !== null ? "The green strip is where it should go." : null, state.hints && fixFor === null ? step : null].filter((x): x is string => x !== null);
    panel = (
      <section className="rounded-xl border-2 border-[#2a322e] bg-[#1b211e] px-3 py-2" aria-live="polite" data-testid="place-card">
        <div className="flex items-start gap-2">
          <div className="min-w-0 flex-1">
            <p className="text-[12px] font-bold uppercase tracking-wide text-[#9ba39c]">{fixFor !== null ? "Move" : "Place"} {itemWords(spec, selItem)}</p>
            <p className="text-[16px] font-semibold leading-snug text-[#ebe7db]">{short}</p>
          </div>
          <Btn onClick={() => select(null)}>Cancel</Btn>
        </div>
        {!target && (
          <ul className="mt-1 space-y-0.5" data-testid="connects">
            {connectionLines(spec, selItem.id).map((c) => <li key={c} className="text-[14px] leading-snug text-[#d9d5c9]">{c}</li>)}
          </ul>
        )}
        {note !== null && <p className="mt-1 text-[14px] font-semibold text-[#f6d48a]" role="status">{note}</p>}
        <details className="mt-1">
          <summary className="cursor-pointer text-[13px] font-semibold text-[#9ba39c]">More</summary>
          {more.map((m) => <p key={m} className="mt-1 text-[14px] leading-snug text-[#a9b1aa]">{m}</p>)}
        </details>
      </section>
    );
  } else if (reaction !== null) {
    const r = reaction;
    const at = state.placed[r.id];
    const item = itemOf(spec, r.id);
    panel = (
      <Panel tone={r.tone === "ok" ? "ok" : r.tone === "damaging" ? "bad" : "warn"} title={r.tone === "ok" ? "IGOR: good" : r.tone === "damaging" ? "IGOR: that would harm a part" : "IGOR: that will not work"}>
        <p className="text-[16px] font-semibold leading-snug text-[#ebe7db]" data-testid="reaction">{r.sentence}</p>
        {r.consequence !== null && <p className="mt-1 text-[14px] leading-snug text-[#d9d5c9]">{r.consequence}</p>}
        {complete && <p className="mt-1 text-[14px] font-semibold text-[#9fe08c]">Everything is in, and it matches the plan. Tap “Ready to power?”.</p>}
        {note !== null && <p className="mt-1 text-[14px] font-semibold text-[#f6d48a]">{note}</p>}
        <Buttons>
          {r.tone !== "ok" && <Btn primary onClick={() => moveIt(r)}>Move it</Btn>}
          {item?.kind === "part" && at !== undefined && <Btn onClick={() => turn(r.id)}>Turn round</Btn>}
          <Btn onClick={() => { dispatch({ type: "undo" }); setReaction(null); setFlash([]); }}>Undo</Btn>
          {r.tone === "ok" && <Btn onClick={() => { setReaction(null); setFlash([]); }}>OK</Btn>}
        </Buttons>
      </Panel>
    );
  } else if (inspection !== null) {
    panel = (
      <InspectPanel
        spec={spec}
        ins={inspection}
        real={real}
        done={focus?.kind === "item" && state.done.includes(focus.id)}
        onClose={() => { setFocus(null); setFlash([]); }}
        onMove={(id) => select(id)}
        onRemove={(id) => { dispatch({ type: "remove", id }); setFocus(null); }}
        onTurn={(id) => turn(id)}
        onPlace={(id) => select(id)}
        onMark={(id, d) => { dispatch({ type: "mark", id, done: d }); setFocus(null); }}
      />
    );
  } else {
    panel = (
      <Panel tone="neutral" title={complete ? (real ? "Everything is in" : "Everything is in, and it matches the plan") : real ? "Build it with your parts" : "Build it yourself"}>
        <p className="text-[16px] leading-snug text-[#ebe7db]">
          {complete
            ? "Tap “Ready to power?” to run the meter checks."
            : real
              ? "Build on your own breadboard in any order. Tap a part or wire below to see where it goes, then mark it done."
              : left.length === spec.items.length
                ? "Tap a part or wire below, then tap where it goes on the board. Any order. Tap anything on the board to see what it is."
                : `${left.length} to go. Tap the next one below, any order.`}
        </p>
        {!complete && !real && wrong.length > 0 && (
          <p className="mt-1 text-[14px] font-semibold text-[#ffb4a6]">{wrong.length === 1 ? "One thing is" : `${wrong.length} things are`} not where the plan puts it (red rings). Tap it to see why.</p>
        )}
        {note !== null && <p className="mt-1 text-[14px] font-semibold text-[#f6d48a]">{note}</p>}
      </Panel>
    );
  }

  const title = spec.plan.title;
  return (
    <main className="flex h-[100dvh] w-full flex-col overflow-hidden bg-[#151a18] text-[#ebe7db] lg:mx-auto lg:max-w-6xl lg:flex-row lg:gap-4 lg:p-4">
      <div className="flex min-h-0 flex-[1.35] flex-col lg:flex-[1.6]">
        <header className="flex h-12 shrink-0 items-center gap-2 px-3">
          <Link href="/" className="text-[17px] font-bold tracking-tight text-[#ebe7db]">IGOR</Link>
          <span className="text-[#5c665f]" aria-hidden>/</span>
          <h1 className="min-w-0 flex-1 truncate text-[15px] font-semibold text-[#ebe7db]">{title}</h1>
          <Segmented
            value={state.mode}
            options={[{ v: "virtual", label: "On screen" }, { v: "real", label: "Real parts" }]}
            onChange={(v) => { dispatch({ type: "mode", mode: v as BenchState["mode"] }); setSelected(null); setReaction(null); setFocus(null); setSheet(false); setPowered(false); }}
          />
        </header>
        <div className="relative min-h-[50dvh] flex-1 touch-manipulation select-none overflow-hidden lg:min-h-0 lg:rounded-xl" onClick={tapSvg} data-testid="board" data-camera={`${camera.x},${camera.y},${camera.w},${camera.h}`}>
          <div ref={boardRef} className="absolute inset-0">
          <BreadboardView
            guide={screenGuide}
            profile={profile}
            library={context.library}
            scene={scene}
            callouts={ghostHoles.filter((g) => g.strong && g.label !== "").map((g) => g.hole).slice(0, 2)}
            overlay={probes === undefined ? undefined : { probes }}
            alive={powered ? { ledOn, pressed: buttons.some((b) => held.has(b)), onPress: (down) => setHeld(down && buttons[0] ? new Set([buttons[0]]) : new Set()) } : undefined}
            camera={camera}
            frame={size}
            title={`Workbench for ${title}`}
            extra={marks}
          />
          </div>
          <div className="pointer-events-none absolute left-2 top-2 flex gap-1.5">
            {powered && <Badge tone="ok">USB in (simulated)</Badge>}
          </div>
        </div>
      </div>
      <div className="flex min-h-0 shrink-0 flex-col lg:w-[26rem] lg:shrink-0 lg:justify-start lg:pt-12">
        <div key={sheet ? "sheet" : "panel"} className={`${sheet ? "max-h-[30dvh]" : powered ? "max-h-[34dvh]" : "max-h-[24dvh]"} overflow-y-auto px-3 pt-2 lg:max-h-none`}>{sheet && check !== null ? (
          <PowerSheet
            check={check}
            real={real}
            pointRow={pointRow}
            setPointRow={setPointRow}
            answers={answers}
            setAnswer={(id, v) => setAnswers((a) => ({ ...a, [id]: v }))}
            onClose={() => { setSheet(false); setPointRow(null); }}
            onPower={() => { setPowered(true); setTool("build"); setSelected(null); setReaction(null); setFocus(null); setPointRow(null); setSheet(false); }}
            onShow={(id) => { setSheet(false); setPointRow(null); setFocus({ kind: "item", id }); }}
            onMove={(r) => { setSheet(false); setPointRow(null); moveIt(r); }}
            spec={spec}
          />
        ) : panel}</div>
        {!powered && !sheet && <Tray spec={spec} items={left} selected={selected} real={real} focusId={focus?.kind === "item" ? focus.id : null} onPlaceAll={!real ? placeAll : undefined} onPick={(id) => {
          if (real) { clearTransient(); setReaction(null); setFocus({ kind: "item", id }); setSelected(null); }
          else select(id);
        }} />}
        <nav className="flex shrink-0 items-center gap-2 border-t border-[#2a322e] px-3 py-2" aria-label="Bench tools">
          <ToolBtn label="Undo" onClick={() => { dispatch({ type: "undo" }); setReaction(null); setFlash([]); setFocus(null); }} disabled={state.past.length === 0 || powered} />
          <ToolBtn label="Meter" active={tool === "meter"} onClick={() => { setTool((t) => (t === "meter" ? "build" : "meter")); setSelected(null); setReaction(null); setFocus(null); setFlash([]); setSheet(false); }} />
          <label className="flex min-h-11 cursor-pointer items-center gap-1.5 rounded-lg border border-[#3a443f] px-2.5 text-[13px] font-semibold text-[#ebe7db]">
            <input type="checkbox" className="h-4 w-4 accent-[#f2b33d]" checked={state.hints} onChange={(e) => dispatch({ type: "hints", on: e.target.checked })} aria-label="Show me where" />
            {state.hints ? "Show me where" : "Let me try"}
          </label>
          <div className="flex-1" />
          {powered ? (
            <button type="button" className="min-h-11 rounded-lg border border-[#3a443f] px-3 text-[15px] font-bold" onClick={() => { setPowered(false); setHeld(new Set()); if (meter.mode === "dc-voltage") setMeter({ ...meter, mode: "continuity" }); }}>Unplug</button>
          ) : (
            <button
              type="button"
              className={`min-h-11 rounded-lg px-3 text-[15px] font-bold ${complete ? "bg-[#f2b33d] text-[#1a1405]" : "border border-[#f2b33d] text-[#f2b33d]"}`}
              onClick={() => { setSheet((s) => !s); setTool("build"); setSelected(null); setReaction(null); setFocus(null); setPointRow(null); }}
            >
              Ready to power?
            </button>
          )}
        </nav>
        <div className="flex shrink-0 items-center justify-between px-3 pb-[max(0.25rem,env(safe-area-inset-bottom))] text-[12px] text-[#6f7872]">
          <button type="button" className="min-h-9 underline underline-offset-2" onClick={() => { if (window.confirm("Clear the bench?")) { dispatch({ type: "reset" }); setReaction(null); setFocus(null); setFlash([]); setPowered(false); setAnswers({}); } }}>Reset the bench</button>
          {camera.w < wholeFrame.w * 0.98 && (
            <button type="button" className="min-h-9 rounded-md border border-[#3a443f] px-3 text-[13px] font-semibold text-[#ebe7db]" onClick={() => { setZoomTap(null); setWhole(true); }}>Whole board</button>
          )}
          <Link href={`/build/${spec.id}`} className="flex min-h-9 items-center underline underline-offset-2">Step-by-step guide</Link>
        </div>
      </div>
    </main>
  );
}

// ---------------------------------------------------------------------------
// Pieces
// ---------------------------------------------------------------------------

function describeItem(spec: BenchSpec, id: string): string {
  const it = itemOf(spec, id);
  return it === undefined ? "something" : itemWords(spec, it);
}

function pinLabel(spec: BenchSpec, ref: string, pin: string): string {
  return spec.words.pinLabel(ref, pin);
}

/** The planner's own step text for an item ("Push the LED into ..."). */
function stepText(spec: BenchSpec, item: Item): string | null {
  for (const s of spec.guide.stages) {
    for (const x of s.steps) {
      if (item.kind === "part" && x.kind === "place-part" && x.ref === item.ref) return holeNames(x.text);
      if (item.kind === "wire" && x.kind === "place-wire" && x.wire_id === item.wire) return holeNames(x.text);
    }
  }
  return null;
}

function sceneOf(spec: BenchSpec, screen: BuildGuide, placed: Readonly<Record<string, Placed>>, powered: boolean): SceneState {
  const plannedParts = new Map<string, PartPlacement>();
  const plannedWires = new Map<string, WirePlacement>();
  let devkit: SceneState["devkit"] = null;
  for (const st of screen.stages) {
    for (const it of st.items) {
      if (it.type !== "step") continue;
      if (it.action.kind === "part") plannedParts.set(it.action.part.ref, it.action.part);
      if (it.action.kind === "wire") plannedWires.set(it.action.wire.id, it.action.wire);
      if (it.action.kind === "devkit") devkit = it.action.devkit;
    }
  }
  const parts: PartPlacement[] = [];
  const wires: WirePlacement[] = [];
  for (const item of spec.items) {
    const at = placed[item.id];
    if (at === undefined) continue;
    if (item.kind === "part" && !isWirePlaced(at)) {
      const p = plannedParts.get(item.ref);
      if (p !== undefined) parts.push({ ...p, legs: p.legs.map((l, i) => ({ ...l, hole: at.legs[i]?.hole ?? l.hole })) });
    } else if (item.kind === "wire" && isWirePlaced(at)) {
      const w = plannedWires.get(item.wire);
      if (w !== undefined) wires.push({ ...w, from: at.from, to: at.to });
    }
  }
  return { boards: true, devkit, parts, wires, usbPlugged: powered, alive: powered, current: null };
}

function Marks({ ghosts, pending, flash, wrong, focus, done }: {
  ghosts: { hole: string; label: string; strong: boolean }[];
  pending: string | null;
  flash: string[];
  wrong: { hole: string; tone: Reaction["tone"] }[];
  focus: string[];
  done: string[];
}) {
  const r = 0.48 * PITCH;
  return (
    <g pointerEvents="none">
      {flash.map((h) => {
        const p = holeXY(h);
        return <rect key={`f-${h}`} x={p.x - 0.5 * PITCH} y={p.y - 0.5 * PITCH} width={PITCH} height={PITCH} rx={2} fill="#7fcf6a" fillOpacity={0.38} stroke="#7fcf6a" strokeWidth={0.8} />;
      })}
      {ghosts.map((g, i) => {
        const p = holeXY(g.hole);
        return (
          <g key={`g-${g.hole}-${i}`}>
            <circle cx={p.x} cy={p.y} r={r * (g.strong ? 1.25 : 1)} fill="#f2b33d" fillOpacity={g.strong ? 0.35 : 0.18} stroke="#f2b33d" strokeWidth={g.strong ? 1.4 : 0.9} strokeDasharray={g.strong ? undefined : "1.6 1.2"} className={g.strong ? "bb-glow" : undefined} />
            {g.label !== "" && <text x={p.x + r * 1.6} y={p.y + 1.6} style={{ font: "700 4.4px var(--font-plex-sans), system-ui, sans-serif", fill: "#f2b33d", paintOrder: "stroke", stroke: "#151a18", strokeWidth: 1.4 }}>{g.label}</text>}
          </g>
        );
      })}
      {pending !== null && (() => {
        const p = holeXY(pending);
        return <circle cx={p.x} cy={p.y} r={r * 1.3} fill="#f2b33d" stroke="#1a1405" strokeWidth={0.8} />;
      })()}
      {wrong.map((w, i) => {
        const p = holeXY(w.hole);
        return <circle key={`w-${w.hole}-${i}`} cx={p.x} cy={p.y} r={r * 1.35} fill="none" stroke={w.tone === "damaging" ? "#e5604d" : "#f6d48a"} strokeWidth={1.5} />;
      })}
      {focus.map((h, i) => {
        const p = holeXY(h);
        return <circle key={`fo-${h}-${i}`} cx={p.x} cy={p.y} r={r * 1.55} fill="none" stroke="#ebe7db" strokeWidth={1.2} strokeDasharray="2 1.4" />;
      })}
      {done.map((h, i) => {
        const p = holeXY(h);
        return (
          <g key={`d-${h}-${i}`}>
            <circle cx={p.x - 5} cy={p.y - 5} r={3.2} fill="#7fcf6a" />
            <path d={`M${p.x - 6.6},${p.y - 5} l1.2,1.3 l2.2,-2.6`} stroke="#10200c" strokeWidth={0.9} fill="none" />
          </g>
        );
      })}
    </g>
  );
}

function Panel({ tone, title, children }: { tone: "neutral" | "ok" | "warn" | "bad"; title: string; children: ReactNode }) {
  const border = tone === "ok" ? "border-[#7fcf6a]" : tone === "warn" ? "border-[#f6d48a]" : tone === "bad" ? "border-[#e5604d]" : "border-[#2a322e]";
  const head = tone === "ok" ? "text-[#9fe08c]" : tone === "warn" ? "text-[#f6d48a]" : tone === "bad" ? "text-[#ffb4a6]" : "text-[#9ba39c]";
  return (
    <section className={`rounded-xl border-2 ${border} bg-[#1b211e] px-3 py-2`} aria-live="polite">
      <p className={`text-[12px] font-bold uppercase tracking-wide ${head}`}>{title}</p>
      <div className="mt-0.5">{children}</div>
    </section>
  );
}

function Buttons({ children }: { children: ReactNode }) {
  return <div className="mt-1.5 flex flex-wrap gap-2">{children}</div>;
}

function Btn({ children, onClick, primary = false, disabled = false }: { children: ReactNode; onClick: () => void; primary?: boolean; disabled?: boolean }) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className={`min-h-11 rounded-lg px-3.5 text-[15px] font-bold disabled:opacity-40 ${primary ? "bg-[#f2b33d] text-[#1a1405]" : "border border-[#3a443f] text-[#ebe7db]"}`}
    >
      {children}
    </button>
  );
}

function ToolBtn({ label, onClick, active = false, disabled = false }: { label: string; onClick: () => void; active?: boolean; disabled?: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-pressed={active}
      className={`min-h-11 rounded-lg px-3 text-[14px] font-bold disabled:opacity-35 ${active ? "bg-[#f2b33d] text-[#1a1405]" : "border border-[#3a443f] text-[#ebe7db]"}`}
    >
      {label}
    </button>
  );
}

function Badge({ children, tone }: { children: ReactNode; tone: "accent" | "ok" | "muted" }) {
  const c = tone === "accent" ? "bg-[#f2b33d] text-[#1a1405]" : tone === "ok" ? "bg-[#7fcf6a] text-[#10200c]" : "bg-[#262d29] text-[#c9c5b9]";
  return <span className={`rounded-md px-2 py-1 text-[12px] font-bold ${c}`}>{children}</span>;
}

function Segmented({ value, options, onChange }: { value: string; options: { v: string; label: string }[]; onChange: (v: string) => void }) {
  return (
    <div className="flex shrink-0 rounded-lg border border-[#3a443f] p-0.5" role="group" aria-label="Bench mode">
      {options.map((o) => (
        <button key={o.v} type="button" aria-pressed={value === o.v} onClick={() => onChange(o.v)}
          className={`min-h-9 rounded-md px-2.5 text-[13px] font-bold ${value === o.v ? "bg-[#ebe7db] text-[#151a18]" : "text-[#c9c5b9]"}`}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

function Tray({ spec, items, selected, real, focusId, onPick, onPlaceAll }: { spec: BenchSpec; items: Item[]; selected: string | null; real: boolean; focusId: string | null; onPick: (id: string) => void; onPlaceAll?: () => void }) {
  const listRef = useRef<HTMLUListElement>(null);
  const [scrollState, setScrollState] = useState({ left: false, right: false, measured: false });

  const syncScroll = useCallback(() => {
    const el = listRef.current;
    if (el === null) return;
    const maxScroll = el.scrollWidth - el.clientWidth;
    setScrollState({
      left: el.scrollLeft > 2,
      right: maxScroll > 2 && el.scrollLeft < maxScroll - 2,
      measured: el.clientWidth > 0,
    });
  }, []);

  useEffect(() => {
    const el = listRef.current;
    if (el === null) return;
    syncScroll();
    const ro = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(syncScroll);
    ro?.observe(el);
    window.addEventListener("resize", syncScroll);
    return () => {
      ro?.disconnect();
      window.removeEventListener("resize", syncScroll);
    };
  }, [syncScroll, items.length]);

  const scrollByStep = (dir: -1 | 1) => {
    const el = listRef.current;
    if (el === null) return;
    const step = Math.max(180, Math.round(el.clientWidth * 0.7));
    if (typeof el.scrollBy === "function") {
      el.scrollBy({ left: dir * step, behavior: "smooth" });
    } else {
      el.scrollLeft += dir * step;
    }
    syncScroll();
  };

  const handleWheel = (e: React.WheelEvent<HTMLUListElement>) => {
    const el = listRef.current;
    if (el === null || el.scrollWidth <= el.clientWidth) return;
    if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
      el.scrollLeft += e.deltaY;
      syncScroll();
    }
  };

  if (items.length === 0) return null;

  const showRightFade = scrollState.measured ? scrollState.right : items.length > 3;
  const showLeftFade = scrollState.left;

  return (
    <div className="shrink-0 px-3 pt-2" aria-label={`${real ? "Still to build" : "Parts and wires to place"}: ${items.length}`}>
      <div className="mb-1.5 flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <span className="text-[12px] font-bold uppercase tracking-wide text-[#9ba39c]">
            {items.length} left
          </span>
          {onPlaceAll !== undefined && (
            <button
              type="button"
              onClick={onPlaceAll}
              className="min-h-9 cursor-pointer rounded-lg border border-[#f2b33d]/70 bg-[#252014] px-2.5 text-[13px] font-bold text-[#f6d48a] hover:bg-[#332b19]"
            >
              Place everything for me
            </button>
          )}
        </div>
        {items.length > 1 && (
          <div className="flex shrink-0 items-center gap-1" role="group" aria-label="Scroll parts tray">
            <button
              type="button"
              aria-label="Scroll tray left"
              disabled={!scrollState.left}
              onClick={() => scrollByStep(-1)}
              className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-md border border-[#3a443f] bg-[#1b211e] text-[15px] font-bold text-[#ebe7db] hover:border-[#5c6b63] disabled:cursor-default disabled:opacity-35"
            >
              ‹
            </button>
            <button
              type="button"
              aria-label="Scroll tray right"
              disabled={scrollState.measured && !scrollState.right}
              onClick={() => scrollByStep(1)}
              className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-md border border-[#3a443f] bg-[#1b211e] text-[15px] font-bold text-[#ebe7db] hover:border-[#5c6b63] disabled:cursor-default disabled:opacity-35"
            >
              ›
            </button>
          </div>
        )}
      </div>
      <div className="relative">
        <ul
          ref={listRef}
          onScroll={syncScroll}
          onWheel={handleWheel}
          data-testid="bench-tray-list"
          className="bench-tray-scroll flex gap-2 overflow-x-auto pb-2"
        >
          {items.map((i) => {
            const on = selected === i.id || focusId === i.id;
            return (
              <li key={i.id} className="shrink-0">
                <button
                  type="button"
                  onClick={() => onPick(i.id)}
                  data-item={i.id}
                  aria-pressed={on}
                  aria-label={`${i.kind === "part" ? "Part" : "Wire"}: ${itemWords(spec, i).replace(/^the /, "")}`}
                  className={`flex min-h-12 items-center gap-2 rounded-lg border-2 px-2.5 text-left ${on ? "border-[#f2b33d] bg-[#2b2412]" : "border-[#2a322e] bg-[#1b211e]"}`}
                >
                  <Swatch item={i} />
                  <span className="text-[14px] font-semibold leading-tight text-[#ebe7db]">{chipText(spec, i)}</span>
                </button>
              </li>
            );
          })}
        </ul>
        {showLeftFade && (
          <div
            aria-hidden
            data-testid="tray-fade-left"
            className="pointer-events-none absolute inset-y-0 left-0 w-7 bg-gradient-to-r from-[#151a18] to-transparent"
          />
        )}
        {showRightFade && (
          <div
            aria-hidden
            data-testid="tray-fade-right"
            className="pointer-events-none absolute inset-y-0 right-0 w-9 bg-gradient-to-l from-[#151a18] to-transparent"
          />
        )}
      </div>
    </div>
  );
}

function chipText(spec: BenchSpec, i: Item): string {
  if (i.kind === "part") {
    const v = spec.plan.parts.find((p) => p.ref === i.ref)?.value;
    const n = i.name.charAt(0).toUpperCase() + i.name.slice(1);
    return v === undefined ? n : `${n} ${v}`;
  }
  return `${i.colour.charAt(0).toUpperCase() + i.colour.slice(1)} wire`;
}

function Swatch({ item }: { item: Item }) {
  if (item.kind === "wire") {
    return (
      <svg viewBox="0 0 24 24" className="h-6 w-6 shrink-0" aria-hidden>
        <path d="M3 18 Q12 2 21 18" stroke={WIRE_SWATCH[item.colour] ?? "#9a5fe0"} strokeWidth={3.4} fill="none" strokeLinecap="round" />
        <circle cx={3} cy={18} r={2} fill="#c9c5b9" /><circle cx={21} cy={18} r={2} fill="#c9c5b9" />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 24 24" className="h-6 w-6 shrink-0" aria-hidden>
      <rect x={5} y={5} width={14} height={14} rx={3} fill="#3a443f" stroke="#c9c5b9" strokeWidth={1.4} />
      {Array.from({ length: Math.min(4, item.legs.length) }, (_, k) => <rect key={k} x={6 + k * 3.5} y={19} width={1.4} height={4} fill="#c9c5b9" />)}
    </svg>
  );
}

function MeterPanel({ meter, setMeter, reading, powered, real, spec, placed }: {
  meter: MeterState; setMeter: (m: MeterState) => void; reading: BenchReading | null; powered: boolean; real: boolean; spec: BenchSpec; placed: Readonly<Record<string, Placed>>;
}) {
  const modes: { m: MeterMode; label: string }[] = [
    { m: "continuity", label: "Beep" },
    { m: "resistance", label: "Ω" },
    { m: "diode", label: "Diode" },
    ...(powered ? [{ m: "dc-voltage" as MeterMode, label: "Volts" }] : []),
  ];
  const where = (h: string | null) => (h === null ? "–" : whatAt(spec, placed, h));
  return (
    <Panel tone="neutral" title={real ? "Meter: what your meter should show (simulated)" : "Meter (simulated)"}>
      <div className="flex flex-wrap gap-1.5" role="group" aria-label="Meter mode">
        {modes.map((x) => (
          <button key={x.m} type="button" aria-pressed={meter.mode === x.m} onClick={() => setMeter({ ...meter, mode: x.m })}
            className={`min-h-10 rounded-lg px-3 text-[14px] font-bold ${meter.mode === x.m ? "bg-[#ebe7db] text-[#151a18]" : "border border-[#3a443f] text-[#ebe7db]"}`}>
            {x.label}
          </button>
        ))}
      </div>
      <div className="mt-2 flex items-center gap-3">
        <div className="min-w-[7.5rem] rounded-lg bg-[#0d100f] px-3 py-2 text-right font-mono text-[22px] font-bold text-[#9fe08c]" data-testid="meter-reading">
          {reading === null ? "– – –" : meterText(reading)}
        </div>
        <div className="min-w-0 flex-1 text-[13px] leading-snug text-[#c9c5b9]">
          <p><span className="font-bold text-[#e5604d]">Red</span> {where(meter.red)}</p>
          <p><span className="font-bold text-[#c9c5b9]">Black</span> {where(meter.black)}</p>
        </div>
      </div>
      <p className="mt-1 text-[13px] text-[#9ba39c]">
        {meter.red === null
          ? "Red probe: tap near a hole to zoom in, then tap the hole."
          : meter.black === null
            ? "Black probe: tap near a hole to zoom in, then tap the hole."
            : reading?.basis === "unknown"
              ? `IGOR cannot simulate this reading yet: ${unknownWhy(spec, reading.missing)}.`
              : "Simulated on the circuit as it is built now. Tap again to move the probes."}
      </p>
      {reading?.basis === "assumed-healthy" && <p className="mt-0.5 text-[12.5px] font-semibold text-[#f6d48a]" data-testid="meter-basis">Assumed: part not measured yet.</p>}
    </Panel>
  );
}

function whatAt(spec: BenchSpec, placed: Readonly<Record<string, Placed>>, hole: string): string {
  const pin = spec.boardPins.find((p) => p.hole === hole);
  if (pin !== undefined) return `pin ${pin.label}`;
  const ins = inspectHole(spec, placed, hole);
  return `${holeShortLabel(hole)}${ins.kind === "hole" && !/Nothing is in/.test(ins.holds) ? ` (${ins.holds.replace(/^.*In it: /, "").replace(/\.$/, "")})` : ""}`;
}

function InspectPanel({ spec, ins, real, done, onClose, onMove, onRemove, onTurn, onPlace, onMark }: {
  spec: BenchSpec; ins: Inspection; real: boolean; done: boolean;
  onClose: () => void; onMove: (id: string) => void; onRemove: (id: string) => void; onTurn: (id: string) => void; onPlace: (id: string) => void; onMark: (id: string, d: boolean) => void;
}) {
  if (ins.kind === "part" || ins.kind === "wire") {
    const r = ins.reaction;
    const item = itemOf(spec, ins.id);
    return (
      <Panel tone={!real && r !== null && r.tone !== "ok" ? (r.tone === "damaging" ? "bad" : "warn") : "neutral"} title={ins.kind === "part" ? "Part" : "Wire"}>
        <p className="text-[17px] font-bold text-[#ebe7db]" data-testid="inspect-title">{ins.title}</p>
        <Buttons>
          {real ? (
            <Btn primary={!done} onClick={() => onMark(ins.id, !done)}>{done ? "Not done yet" : "Done, it is in"}</Btn>
          ) : ins.placed ? (
            <>
              <Btn onClick={() => onMove(ins.id)}>Move</Btn>
              {item?.kind === "part" && <Btn onClick={() => onTurn(ins.id)}>Turn round</Btn>}
              <Btn onClick={() => onRemove(ins.id)}>Remove</Btn>
            </>
          ) : (
            <Btn primary onClick={() => onPlace(ins.id)}>Place it</Btn>
          )}
          <Btn onClick={onClose}>Close</Btn>
        </Buttons>
        {ins.kind === "part" ? (
          <>
            <p className="text-[14px] leading-snug text-[#d9d5c9]">{ins.summary}</p>
            <ul className="mt-1 space-y-0.5 text-[13.5px] leading-snug text-[#c9c5b9]">
              {ins.pins.map((p) => (
                <li key={p.label}><span className="font-mono font-bold text-[#f2b33d]">{p.label}</span>{p.hole !== null ? ` in ${/^[LR][+-]|[LR][+-]\d+$/.test(p.hole) ? holeShortLabel(p.hole) : `hole ${holeShortLabel(p.hole)}`}` : ""} → {p.goesTo}</li>
              ))}
            </ul>
          </>
        ) : (
          <>
            <p className="text-[13.5px] leading-snug text-[#c9c5b9]">From {ins.from}.</p>
            <p className="text-[13.5px] leading-snug text-[#c9c5b9]">To {ins.to}.</p>
            <p className="mt-0.5 text-[14px] leading-snug text-[#d9d5c9]">{ins.why}</p>
            {ins.fix !== null && <p className="text-[14px] leading-snug text-[#f6d48a]">{ins.fix}</p>}
          </>
        )}
        {!real && r !== null && r.tone !== "ok" && (
          <p className="mt-1 text-[14px] font-semibold leading-snug text-[#ffb4a6]">{r.sentence} {r.consequence}</p>
        )}
        {!real && !ins.placed && stepHint(spec, ins.id)}
      </Panel>
    );
  }
  return (
    <Panel tone="neutral" title={ins.kind === "pin" ? "ESP32 pin" : "Breadboard hole"}>
      <p className="text-[17px] font-bold text-[#ebe7db]" data-testid="inspect-title">{ins.title}</p>
      {ins.kind === "pin" ? (
        <>
          <p className="text-[14px] leading-snug text-[#d9d5c9]">{ins.klass}</p>
          <p className="mt-0.5 text-[14px] font-semibold leading-snug text-[#ebe7db]">{ins.use}</p>
        </>
      ) : (
        <p className="text-[14px] leading-snug text-[#d9d5c9]">{ins.holds}</p>
      )}
      <Buttons><Btn onClick={onClose}>Close</Btn></Buttons>
    </Panel>
  );
}

function stepHint(spec: BenchSpec, id: string): ReactNode {
  const item = itemOf(spec, id);
  const t = item === undefined ? null : stepText(spec, item);
  return t === null ? null : <p className="mt-1 text-[13.5px] leading-snug text-[#a9b1aa]">{t}</p>;
}

function PowerSheet({ check, real, pointRow, setPointRow, answers, setAnswer, onClose, onPower, onShow, onMove, spec }: {
  check: ReturnType<typeof powerCheck>; real: boolean; pointRow: string | null; setPointRow: (id: string | null) => void;
  answers: Record<string, boolean>; setAnswer: (id: string, v: boolean) => void; onClose: () => void; onPower: () => void; onShow: (id: string) => void; onMove: (r: Reaction) => void; spec: BenchSpec;
}) {
  const passes = check.passing.length;
  const fails = check.wrongReads;
  const line = (r: CheckRow) => (
    <CheckLine key={r.gateId} row={r} real={real} open={pointRow === r.gateId} onOpen={() => setPointRow(pointRow === r.gateId ? null : r.gateId)} answer={answers[r.gateId]} setAnswer={(v) => setAnswer(r.gateId, v)} spec={spec} />
  );
  const missingNames = check.missing.map((id) => {
    const item = spec.items.find((i) => i.id === id);
    return item === undefined ? id : item.kind === "part" ? spec.words.part(item.ref) : spec.words.wire(item.wire).text;
  });
  const blocks = !real && (check.damage !== null || fails.length > 0 || check.missing.length > 0);
  return (
    <section className={`rounded-xl border-2 ${check.canPower ? "border-[#7fcf6a]" : fails.length > 0 || check.damage !== null ? "border-[#e5604d]" : "border-[#f6d48a]"} bg-[#1b211e] px-3 py-2.5`} aria-label="Ready to power?" data-testid="power-sheet">
      <p className="text-[12px] font-bold uppercase tracking-wide text-[#9ba39c]">Ready to power? · {passes}/{check.rows.length} checks pass{!real && check.cannotSimulate.length > 0 ? `, ${check.cannotSimulate.length} cannot be simulated yet` : ""}</p>
      <p className="mt-0.5 text-[16px] font-semibold leading-snug text-[#ebe7db]" data-testid="power-summary">{check.summary}</p>
      <Buttons>
        <Btn primary disabled={!check.canPower} onClick={onPower}>Plug in USB</Btn>
        <Btn onClick={onClose}>Close</Btn>
      </Buttons>
      {check.wrong.length > 0 && (
        <ul className="mt-1.5 space-y-1" data-testid="power-wrong">
          {check.wrong.map((w) => (
            <li key={w.id} className={`rounded-lg border px-2.5 py-1.5 text-[13.5px] leading-snug ${w.tone === "damaging" ? "border-[#e5604d] text-[#ffd9d2]" : "border-[#f6d48a] text-[#f6d48a]"}`}>
              <p>{w.sentence} {w.consequence ?? ""}</p>
              <div className="mt-1 flex gap-2">
                <Btn primary onClick={() => onMove(w)}>Move it</Btn>
                <Btn onClick={() => onShow(w.id)}>Show me</Btn>
              </div>
            </li>
          ))}
        </ul>
      )}
      {real ? (
        <ul className="mt-1.5 divide-y divide-[#2a322e]">{check.rows.map(line)}</ul>
      ) : (
        <div className="mt-1.5 space-y-2">
          {blocks && (
            <div data-testid="group-wrong">
              <p className="text-[13px] font-bold text-[#e5604d]">Wrong or missing: this blocks power</p>
              {check.damage !== null && <p className="text-[13.5px] leading-snug text-[#ffd9d2]">Once powered, {check.damage}.</p>}
              {check.missing.length > 0 && <p className="text-[13.5px] leading-snug text-[#f6d48a]">Still to place ({check.missing.length}): {missingNames.join(", ")}.</p>}
              {fails.length > 0 && <ul className="divide-y divide-[#2a322e]">{fails.map(line)}</ul>}
            </div>
          )}
          <div data-testid="group-pass">
            <p className="text-[13px] font-bold text-[#7fcf6a]">Checks that pass ({passes})</p>
            {passes === 0 ? <p className="text-[13px] text-[#9ba39c]">None yet.</p> : <ul className="divide-y divide-[#2a322e]">{check.passing.map(line)}</ul>}
          </div>
          {check.cannotSimulate.length > 0 && (
            <div data-testid="group-cannot">
              <p className="text-[13px] font-bold text-[#9ba39c]">{check.cannotSimulate.length} {check.cannotSimulate.length === 1 ? "check" : "checks"} IGOR cannot simulate yet</p>
              <p className="text-[13px] leading-snug text-[#9ba39c]">IGOR has no electrical model of some of these parts yet, so it cannot say what the meter would read. They are not counted as passed and do not block power.</p>
              <details>
                <summary className="min-h-9 cursor-pointer py-1 text-[13px] font-semibold text-[#ebe7db] underline underline-offset-2">Show the list</summary>
                <ul className="divide-y divide-[#2a322e]">{check.cannotSimulate.map(line)}</ul>
              </details>
            </div>
          )}
        </div>
      )}
    </section>
  );
}

function CheckLine({ row, real, open, onOpen, answer, setAnswer, spec }: { row: CheckRow; real: boolean; open: boolean; onOpen: () => void; answer: boolean | undefined; setAnswer: (v: boolean) => void; spec: BenchSpec }) {
  const cannot = !real && row.basis === "unknown";
  const mark = row.pass === true ? "✓" : row.pass === false ? "✗" : cannot ? "–" : "?";
  const colour = row.pass === true ? "text-[#7fcf6a]" : row.pass === false ? "text-[#e5604d]" : "text-[#6f7872]";
  const causes = row.gate.fault_signature.slice(0, 3);
  return (
    <li className="py-1.5">
      <button type="button" onClick={onOpen} className="flex w-full items-start gap-2 text-left" aria-expanded={open}>
        <span className={`w-4 shrink-0 text-[16px] font-bold ${colour}`} aria-label={row.pass === true ? "passes" : row.pass === false ? "fails" : "not checked"}>{mark}</span>
        <span className={`min-w-0 flex-1 text-[14px] leading-snug ${cannot ? "text-[#7d857f]" : "text-[#ebe7db]"}`}>
          <span className="block">{row.title}</span>
          {((!real && (row.reading !== "" || row.basis === "assumed-healthy")) || cannot) && (
            <span className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5">
              {!real && row.reading !== "" && <span className="font-mono text-[12.5px] text-[#9ba39c]">{row.reading}</span>}
              {!real && row.basis === "assumed-healthy" && <span className="rounded bg-[#2b2412] px-1 text-[11.5px] font-semibold text-[#f6d48a]">assumed: part not measured yet</span>}
              {cannot && <span className="text-[12px] italic text-[#7d857f]">IGOR cannot simulate this check yet</span>}
            </span>
          )}
        </span>
      </button>
      {open && (
        <div className="ml-6 mt-1 space-y-1 text-[13px] leading-snug text-[#c9c5b9]">
          <p className="font-semibold text-[#ebe7db]">Probes are shown on the board; {row.expect}.</p>
          {real && (
            <div className="flex gap-2">
              <Btn primary={answer === undefined} onClick={() => setAnswer(true)}>Pass</Btn>
              <Btn onClick={() => setAnswer(false)}>Not what I see</Btn>
            </div>
          )}
          <p>{row.why}</p>
          {((real && answer === false) || (!real && row.pass === false)) && causes.length > 0 && (
            <div className="rounded-lg border border-[#3a443f] p-2">
              <p className="font-bold text-[#f6d48a]">Most likely, in order:</p>
              <ol className="list-decimal pl-4">
                {causes.map((c) => <li key={c.id}>{c.sentence} {c.fix}</li>)}
              </ol>
            </div>
          )}
          {((real && answer === false) || (!real && row.pass === false)) && causes.length === 0 && row.gate.if_fail.length > 0 && (
            <p>{row.gate.if_fail[0].likely} {row.gate.if_fail[0].fix}</p>
          )}
          {!real && row.missing !== "" && <p className="text-[#9ba39c]">{row.basis === "unknown" ? "IGOR cannot simulate this check yet: " : "Assumed healthy, because "}{row.missing.charAt(0).toLowerCase() + row.missing.slice(1)}</p>}
          {spec.id === "" && null}
        </div>
      )}
    </li>
  );
}

/** One plain line for why the lab could not simulate the build, from its typed reason. */
function cannotLine(spec: BenchSpec, c: RunState["cannot"]): string {
  if (c === null) return "One of its parts has no electrical model yet.";
  switch (c.code) {
    case "missing-value": return c.ref === null ? `IGOR is missing ${c.fact}.` : `IGOR is missing ${c.fact} for ${spec.words.part(c.ref)}.`;
    case "no-ground": return "The board's GND pin is not on the bench, so there is nothing to measure from.";
    case "supply-shorted": return "A supply is joined straight to ground, so there is no steady state to work out.";
    case "no-convergence": return "The LEDs and diodes in it never settle to a steady state.";
    default: return "IGOR cannot rebuild this guide on its bench.";
  }
}

function AlivePanel({ spec, run, buttons, held, setHeld, allPass, controls, readings, setReading, muted, setMuted, armed, onReal, waitedMs, onSkip }: {
  onReal: () => void; waitedMs: number; onSkip: () => void;
  spec: BenchSpec; run: ReturnType<typeof runBench>; buttons: string[]; held: ReadonlySet<string>; setHeld: (s: ReadonlySet<string>) => void; allPass: boolean | null;
  controls: Control[]; readings: ReadonlyMap<string, number>; setReading: (key: string, v: number) => void; muted: boolean; setMuted: (m: boolean) => void; armed: boolean;
}) {
  // A run the lab could not solve is never "alive", and the solver's own words are not shown.
  if (!run.solved) {
    return (
      <Panel tone="warn" title="Powered, but not simulated">
        <p className="text-[16px] font-semibold leading-snug text-[#f6d48a]" data-testid="cannot-simulate-build">IGOR cannot simulate this build yet.</p>
        <p className="mt-0.5 text-[14px] leading-snug text-[#d9d5c9]" data-testid="cannot-why">{cannotLine(spec, run.cannot)} The wiring checks still hold; to see it work, build it with real parts.</p>
        <Buttons>
          <Btn primary onClick={onReal}>Switch to Real parts</Btn>
        </Buttons>
      </Panel>
    );
  }
  const lines: string[] = [];
  for (const [ref, l] of run.leds) lines.push(`${cap(spec.words.part(ref).replace(/^the /, ""))}: ${l.lit ? `lit (${Number(l.current_ma.toPrecision(2))} mA)` : "off"}`);
  for (const [ref, b] of run.buzzers) lines.push(`${cap(spec.words.part(ref).replace(/^the /, ""))}: ${b.sounding ? "sounding" : "quiet"}`);
  for (const [ref, sv] of run.servos) lines.push(`${cap(spec.words.part(ref).replace(/^the /, ""))}: ${sv.angle_deg === null ? "no angle commanded" : `at ${Number(sv.angle_deg.toFixed(0))} degrees`}`);
  const summary = (spec.plan.behavior as { summary?: string } | undefined)?.summary ?? "";
  const views: RuleView[] = ruleViews(spec, run.rules);
  const anySound = [...run.buzzers.values()].length > 0;
  const harmed = run.harms.length > 0;
  const holdBtn = (b: string) => (
    <button
      key={b}
      type="button"
      className={`min-h-11 select-none rounded-lg border-2 px-3 text-[14px] font-bold ${held.has(b) ? "border-[#f2b33d] bg-[#f2b33d] text-[#1a1405]" : "border-[#f2b33d] text-[#f2b33d]"}`}
      onPointerDown={(e) => { e.preventDefault(); setHeld(new Set([b])); }}
      onPointerUp={() => setHeld(new Set())}
      onPointerLeave={() => setHeld(new Set())}
      onPointerCancel={() => setHeld(new Set())}
      onKeyDown={(e) => { if (e.key === " " || e.key === "Enter") { e.preventDefault(); setHeld(new Set([b])); } }}
      onKeyUp={() => setHeld(new Set())}
      aria-pressed={held.has(b)}
    >
      {held.has(b) ? `Holding ${spec.words.part(b).replace(/^the /, "")}` : `Hold ${spec.words.part(b).replace(/^the /, "")}`}
    </button>
  );
  return (
    <Panel tone={allPass === false || harmed ? "warn" : "ok"} title={harmed ? "Powered, but a part would be harmed (simulated)" : allPass === false ? "Powered, but a check failed (simulated)" : "It's alive! (simulated)"}>
      {!harmed && allPass !== false && (
        <p className="mb-1 text-[13px] leading-snug text-[#c9c5b9]" data-testid="alive-program-note">
          This shows the wiring working. The full program comes from your coding AI: use Copy for AI on the sheets.
        </p>
      )}
      {run.harms.map((h) => <p key={h.ref} className="mb-1 text-[15px] font-semibold leading-snug text-[#f6a58a]" data-testid="lab-harm">{h.words}</p>)}
      {controls.length > 0 && (
        <ul className="space-y-1" data-testid="controls">
          {controls.map((c) => <ControlRow key={c.key} c={c} value={readings.get(c.key) ?? c.initial} run={run} onChange={(v) => setReading(c.key, v)} />)}
        </ul>
      )}
      {(buttons.length > 0 || anySound) && (
        <div className="mt-1.5 flex flex-wrap gap-2">
          {buttons.map(holdBtn)}
          {anySound && (
            <button type="button" className="min-h-11 rounded-lg border border-[#3a443f] px-3 text-[14px] font-bold text-[#ebe7db]" aria-pressed={muted} onClick={() => setMuted(!muted)} data-testid="mute">
              {muted ? "Sound off" : armed ? "Sound on" : "Sound on after a tap"}
            </button>
          )}
        </div>
      )}
      <ul className="mt-1.5 flex flex-wrap gap-x-4 text-[14px] font-semibold text-[#9fe08c]" data-testid="run-state">{lines.map((l) => <li key={l}>{l}</li>)}</ul>
      {views.filter((v) => v.waiting).slice(0, 1).map((v) => (
        <p key={v.index} className="mt-1 flex items-center justify-between gap-2 rounded-lg bg-[#0f1311] px-2.5 py-1 text-[14px] font-semibold text-[#f6d48a]" data-testid={`waiting-${v.index}`}>
          <span>The plan waits: {Math.max(1, Math.ceil((v.holdMs - waitedMs) / 1000))} s left of {Math.round(v.holdMs / 1000)} s</span>
          <button type="button" className="min-h-9 rounded-md border border-[#f2b33d] px-3 text-[13px] font-bold text-[#f2b33d]" onClick={onSkip} data-testid="skip-wait">Skip</button>
        </p>
      ))}
      {views.length === 0 ? <p className="mt-1 text-[14px] leading-snug text-[#ebe7db]">{summary}</p> : (
        <ul className="mt-1 space-y-1 border-t border-[#2a322e] pt-1" data-testid="rules">
          {views.map((v) => (
            <li key={v.index} className="text-[13px] leading-snug text-[#d9d5c9]" data-testid={`rule-${v.index}`} data-active={v.active ?? "none"}>
              <span>When {v.condition}</span>
              {v.live !== null && <span className="ml-1 inline-block whitespace-nowrap rounded bg-[#0f1311] px-1 text-[12px] font-bold text-[#f6d48a]" data-testid={`live-${v.index}`}>now {v.live}</span>}
              <span className="block pl-2">
                <span data-half="then" className={v.active === "then" ? "rounded bg-[#2d4a26] px-1 font-bold text-[#c8f2b8]" : "text-[#9ba39c]"}>then {v.then}</span>
                {v.otherwise !== null && <>
                  {", "}
                  <span data-half="otherwise" className={v.active === "otherwise" ? "rounded bg-[#2d4a26] px-1 font-bold text-[#c8f2b8]" : "text-[#9ba39c]"}>otherwise {v.otherwise}</span>
                </>}
              </span>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

/** One input: a toggle for boolean sensors, a slider across the card's range, or the disabled line when the lab has nothing honest to drive. */
function ControlRow({ c, value, run, onChange }: { c: Control; value: number; run: ReturnType<typeof runBench>; onChange: (v: number) => void }) {
  if (c.unit === "bool") {
    const active = value >= 0.5;
    return (
      <li className="rounded-lg border border-[#3a443f] px-2.5 py-1.5" data-testid={`control-${c.key}`}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-[14px] font-semibold text-[#ebe7db]">{c.label}</span>
          <button
            type="button"
            aria-pressed={active}
            aria-label={c.label}
            onClick={() => onChange(active ? 0 : 1)}
            className={`min-h-10 rounded-lg border-2 px-3 text-[14px] font-bold ${
              active ? "border-[#f2b33d] bg-[#f2b33d] text-[#1a1405]" : "border-[#f2b33d] text-[#f2b33d]"
            }`}
            data-testid={`toggle-${c.key}`}
          >
            {active ? cap(c.ends?.[1] ?? "active") : cap(c.ends?.[0] ?? "off")}
          </button>
        </div>
      </li>
    );
  }
  const unit = c.unitText === "" ? "" : c.unitText === "%" || c.unitText === "°C" ? c.unitText : ` ${c.unitText}`;
  const volts = run.soil.get(c.ref);
  return (
    <li className={`rounded-lg border px-2.5 py-1.5 ${c.simulated ? "border-[#3a443f]" : "border-[#2a322e] opacity-70"}`} data-testid={`control-${c.key}`}>
      <label className="flex flex-wrap items-baseline justify-between gap-x-2 text-[14px] font-semibold text-[#ebe7db]">
        <span>{c.label}</span>
        {c.simulated && <span className="font-mono text-[14px] text-[#f6d48a]" data-testid={`value-${c.key}`}>{Number(value.toFixed(c.step >= 1 ? 0 : 1))}{unit}</span>}
        <input
          type="range"
          aria-label={`${c.label} (${c.unitText})`}
          className="mt-1 block h-9 w-full touch-pan-y accent-[#f2b33d] disabled:opacity-40"
         
          min={c.min}
          max={c.max}
          step={c.step}
          value={value}
          disabled={!c.simulated}
          onChange={(e) => onChange(Number(e.target.value))}
        />
      </label>
      {c.simulated ? (
        <p className="flex justify-between text-[12px] text-[#9ba39c]">
          <span>{c.ends === null ? `${c.min}${unit}` : c.ends[0]}</span>
          {volts?.driven === true && <span className="font-semibold text-[#9fe08c]" data-testid={`volts-${c.ref}`}>gives {Number(volts.aout_v.toFixed(2))} V</span>}
          <span>{c.ends === null ? `${c.max}${unit}` : c.ends[1]}</span>
        </p>
      ) : (
        <p className="text-[13px] text-[#f6d48a]" data-testid={`cannot-${c.key}`}>{c.why}</p>
      )}
    </li>
  );
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
