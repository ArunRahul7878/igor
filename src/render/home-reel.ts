/**
 * The moving miniature on the home page: a few real screens of a guided build,
 * a meter check read by the Virtual Bench, then the LED lit by the button. Pure: picks
 * screens from the guide and reads the meter with `readGate`; the drawing is
 * the real `BreadboardView`. No electrical numbers here: the meter text comes
 * from the virtual meter on the guide's own layout, the pass from the rule
 * check's gate.
 */
import type { IGORBoardProfile, IGORPlan } from "../parts";
import { placeDevkit } from "./breadboard/devkit";
import { gridOf } from "../planner";
import { boundsOf, cameraFrame, holeXY, PITCH, sceneBox } from "./breadboard/geometry";
import type { Box, Point } from "./breadboard/geometry";
import { flattenGuide, probeHole, sceneAt } from "./breadboard/scene";
import type { SceneState } from "./breadboard/scene";
import type { FixtureGuide, Gate } from "./guide";
import { meterDisplay, readGate } from "./virtual-bench";
import type { BenchContext } from "./virtual-bench";

export type ReelPhase = "check" | "build" | "test" | "power";

/** The phases in order, with their words. */
export const REEL_PHASES: readonly { phase: ReelPhase; label: string }[] = [
  { phase: "check", label: "Check" },
  { phase: "build", label: "Build" },
  { phase: "test", label: "Meter test" },
  { phase: "power", label: "Power on" },
];

export interface ReelFrame {
  kind: "step" | "gate" | "alive";
  /** Which of the four phases the frame shows: IGOR checks, you build, the meter tests, power on. */
  phase: ReelPhase;
  /** Item id in the guide. */
  id: string;
  scene: SceneState;
  /** Short caption under the drawing. */
  caption: string;
  /** A small tag before the caption, for example `Added by IGOR`. */
  tag: string | null;
  callouts: string[];
  probes?: { red: string | null; black: string | null };
  /** The meter face on a gate frame. */
  meter?: { text: string; pass: boolean };
  /** How long the frame stays, in ms. */
  ms: number;
}

export interface Reel {
  frames: ReelFrame[];
  /** One camera for every frame, so the drawing does not jump. */
  camera: Box;
  blinkMs: number;
}

/** Item ids the reel shows, in order: the LED branch, its meter check, alive. */
export const REEL_ITEMS = ["r1", "led1", "w-led-gnd", "gate-r1", "alive"] as const;

const partName = (plan: IGORPlan, ref: string): string =>
  plan.parts.find((p) => p.ref === ref)?.name ?? ref;

/**
 * Builds the reel. `original` is the plan as the AI wrote it: a part in the
 * guide that it lacks is tagged "Added by IGOR".
 */
export function buildReel(
  guide: FixtureGuide,
  profile: IGORBoardProfile,
  bench: BenchContext,
  original: IGORPlan | null,
  aspect: number,
  items: readonly string[] = REEL_ITEMS,
): Reel {
  const screens = flattenGuide(guide);
  const originalRefs = new Set(original?.parts.map((p) => p.ref) ?? []);
  const frames: ReelFrame[] = [];
  const pts: Point[] = [];

  for (const id of items) {
    const screen = screens.find((s) => s.item.id === id);
    if (screen === undefined) continue;
    const scene = sceneAt(screens, screen.index);
    const item = screen.item;
    if (item.type === "gate") {
      const g: Gate = item;
      const pins = scene.devkit === null ? [] : placeDevkit(profile, scene.devkit);
      const probes = { red: probeHole(g.red, pins, scene.parts), black: probeHole(g.black, pins, scene.parts) };
      const read = readGate(g, scene, bench, probes);
      const meter = read === null ? undefined : { text: meterDisplay(read.reading).text, pass: read.pass };
      if (probes.red !== null) pts.push(holeXY(probes.red));
      if (probes.black !== null) pts.push(holeXY(probes.black));
      frames.push({
        kind: "gate",
        phase: "test",
        id,
        scene,
        caption: meter === undefined ? "Meter check, power off" : `Meter check, power off: ${meter.text}`,
        tag: meter?.pass === true ? "Pass" : meter === undefined ? null : "Wrong reading",
        callouts: [],
        probes,
        meter,
        ms: 2600,
      });
      continue;
    }
    const a = item.action;
    if (a.kind === "alive") {
      frames.push({ kind: "alive", phase: "power", id, scene, caption: "Power on. Hold the button and the LED lights.", tag: "It's alive", callouts: [], ms: 3200 });
      continue;
    }
    let caption = item.text;
    let tag: string | null = null;
    if (a.kind === "part") {
      pts.push(...a.part.legs.map((l) => holeXY(l.hole)));
      const name = partName(guide.plan, a.part.ref);
      caption = `Place the ${name}`;
      if (original !== null && !originalRefs.has(a.part.ref)) {
        tag = "Added by IGOR";
        caption = `The AI's plan had no ${name}. IGOR added it.`;
      }
    } else if (a.kind === "wire") {
      pts.push(holeXY(a.wire.from), holeXY(a.wire.to));
      caption = a.wire.net === "GND" ? "Add a wire to ground" : "Add a wire";
    }
    frames.push({ kind: "step", phase: tag === null ? "build" : "check", id, scene, caption, tag, callouts: item.callouts, ms: tag === null ? 1700 : 2400 });
  }

  // Take in the DevKit pins the shown parts and wires connect to, so the board itself is in view.
  const last = frames[frames.length - 1]?.scene;
  if (last?.devkit != null) {
    const nets = new Set<string>();
    for (const f of frames) {
      if (f.scene.current?.kind === "part") {
        const ref = f.scene.current.ref;
        f.scene.parts.find((p) => p.ref === ref)?.legs.forEach((l) => nets.add(l.net));
      }
      if (f.scene.current?.kind === "wire") {
        const id = f.scene.current.id;
        const w = f.scene.wires.find((x) => x.id === id);
        if (w !== undefined) nets.add(w.net);
      }
    }
    for (const pin of placeDevkit(profile, last.devkit)) if (nets.has(pin.label)) pts.push(holeXY(pin.hole));
  }
  const grid = gridOf(profile);
  const focus = pts.length > 0 ? boundsOf(pts, 3 * PITCH, sceneBox(grid)) : { x: 0, y: 0, w: 20 * PITCH, h: 20 * PITCH };
  return { frames, camera: cameraFrame(grid, focus, aspect, 26 * PITCH, 14 * PITCH), blinkMs: guide.alive.blinkMs };
}
