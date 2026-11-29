/**
 * Scene model for the step player. Pure: turns a BuildGuide and a screen index
 * into what to draw (placed, current, absent) and where the camera looks.
 */
import type { IGORBoardProfile } from "../../parts";
import { gateMembers } from "../guide";
import type {
  BuildGuide,
  DevkitPlacement,
  Gate,
  GuideItem,
  PartPlacement,
  ProbeAt,
  Step,
  Suspect,
  WirePlacement,
} from "../guide";
import { placeDevkit, pinNet } from "./devkit";
import type { PlacedPin } from "./devkit";
import { gridOf, parseHoleId, stripOfId } from "../../planner";
import type { BreadboardGrid } from "../../planner";
import {
  boundsOf,
  CHANNEL_X,
  holeXY,
  PITCH,
  sceneBox,
  boardOriginX,
} from "./geometry";
import type { Box, Point } from "./geometry";

export interface Screen {
  index: number;
  item: GuideItem;
  stageIndex: number;
  stageCount: number;
  stageName: string;
  /** True while USB is out (from an unplug step to the next plug-in step): the "USB stays unplugged" marker. */
  usbUnplugged: boolean;
}

export function flattenGuide(guide: BuildGuide): Screen[] {
  const screens: Screen[] = [];
  let unplugged = true;
  guide.stages.forEach((stage, stageIndex) => {
    for (const item of stage.items) {
      if (item.banner !== undefined) unplugged = item.banner.usb === "unplugged";
      if (item.type === "step" && item.action.kind === "plug-usb") unplugged = false;
      if (item.type === "step" && item.action.kind === "unplug") unplugged = true;
      screens.push({
        index: screens.length,
        item,
        stageIndex,
        stageCount: guide.stages.length,
        stageName: stage.name,
        usbUnplugged: unplugged,
      });
    }
  });
  return screens;
}

export interface SceneState {
  boards: boolean;
  devkit: DevkitPlacement | null;
  parts: PartPlacement[];
  wires: WirePlacement[];
  usbPlugged: boolean;
  alive: boolean;
  /** What this screen adds, drawn bold. */
  current: { kind: "boards" } | { kind: "devkit" } | { kind: "part"; ref: string } | { kind: "wire"; id: string } | { kind: "usb" } | null;
}

/** Everything placed up to and including `screenIndex`. */
export function sceneAt(screens: readonly Screen[], screenIndex: number): SceneState {
  const s: SceneState = {
    boards: false,
    devkit: null,
    parts: [],
    wires: [],
    usbPlugged: false,
    alive: false,
    current: null,
  };
  for (const screen of screens.slice(0, screenIndex + 1)) {
    const isCurrent = screen.index === screenIndex;
    const banner = screen.item.banner;
    if (banner !== undefined) {
      s.usbPlugged = banner.usb === "plugged";
      if (isCurrent && s.usbPlugged) s.current = { kind: "usb" };
    }
    if (screen.item.type !== "step") continue;
    const a = screen.item.action;
    switch (a.kind) {
      case "boards":
        s.boards = true;
        if (isCurrent) s.current = { kind: "boards" };
        break;
      case "devkit":
        s.boards = true;
        s.devkit = a.devkit;
        if (isCurrent) s.current = { kind: "devkit" };
        break;
      case "part":
        s.parts.push(a.part);
        if (isCurrent) s.current = { kind: "part", ref: a.part.ref };
        break;
      case "wire":
        s.wires.push(a.wire);
        if (isCurrent) s.current = { kind: "wire", id: a.wire.id };
        break;
      case "plug-usb":
        s.usbPlugged = true;
        if (isCurrent) s.current = { kind: "usb" };
        break;
      case "alive":
        s.usbPlugged = true;
        s.alive = true;
        break;
      case "unplug":
        s.usbPlugged = false;
        break;
      case "note":
      case "check":
        break;
    }
  }
  return s;
}

/** Every step action in the guide, in order. */
export function allSteps(guide: BuildGuide): Step[] {
  return guide.stages.flatMap((st) => st.items.filter((i): i is Step => i.type === "step"));
}

/** Every gate read on the bench, members of a shared screen one by one. */
export function allGates(guide: BuildGuide): Gate[] {
  return guide.stages.flatMap((st) => st.items.filter((i): i is Gate => i.type === "gate")).flatMap(gateMembers);
}

export function guideDevkit(guide: BuildGuide): DevkitPlacement | null {
  for (const s of allSteps(guide)) if (s.action.kind === "devkit") return s.action.devkit;
  return null;
}

export function guideParts(guide: BuildGuide): PartPlacement[] {
  return allSteps(guide).flatMap((s) => (s.action.kind === "part" ? [s.action.part] : []));
}

export function guideWires(guide: BuildGuide): WirePlacement[] {
  return allSteps(guide).flatMap((s) => (s.action.kind === "wire" ? [s.action.wire] : []));
}

/** Hole a probe touches. */
export function probeHole(
  probe: ProbeAt,
  pins: readonly PlacedPin[],
  parts: readonly PartPlacement[] = [],
): string | null {
  if ("hole" in probe) return parseHoleId(probe.hole) === null ? null : probe.hole;
  if ("leg" in probe) {
    const part = parts.find((p) => p.ref === probe.leg.ref);
    return part?.legs.find((l) => l.pin === probe.leg.pin)?.hole ?? null;
  }
  return pins.find((p) => p.id === probe.pin)?.hole ?? null;
}

/** Points of a wire's path: direct, or down the centre channel. */
export function wirePath(w: WirePlacement): Point[] {
  const a = holeXY(w.from);
  const b = holeXY(w.to);
  if (w.via !== "channel") return [a, b];
  const ha = parseHoleId(w.from);
  const board = ha === null ? "A" : ha.breadboard;
  const cx = boardOriginX(board) + CHANNEL_X * PITCH;
  // Leave the channel a little before the far end's row, so the wire does not
  // run under a part that straddles the channel on that row.
  const dir = b.y >= a.y ? 1 : -1;
  return [a, { x: cx, y: a.y }, { x: cx, y: b.y - dir * 1.4 * PITCH }, b];
}

/** Points that matter for a suspect, for focus and highlight. */
export function suspectPoints(
  suspect: Suspect,
  guide: BuildGuide,
  pins: readonly PlacedPin[],
): Point[] {
  switch (suspect.kind) {
    case "wire": {
      const w = guideWires(guide).find((x) => x.id === suspect.id);
      return w === undefined ? [] : wirePath(w);
    }
    case "part": {
      const p = guideParts(guide).find((x) => x.ref === suspect.ref);
      return p === undefined ? [] : p.legs.map((l) => holeXY(l.hole));
    }
    case "rail":
      return [holeXY(suspect.hole)];
    case "pin": {
      const p = pins.find((x) => x.id === suspect.label);
      return p === undefined ? [] : [holeXY(p.hole)];
    }
  }
}

/**
 * Points of a suspect as actually drawn in `scene` (a wire or leg may be in the
 * wrong hole on the Virtual Bench); falls back to the guide's placement, which
 * shows where a missing wire should go.
 */
export function suspectPointsIn(
  suspect: Suspect,
  scene: SceneState,
  guide: BuildGuide,
  pins: readonly PlacedPin[],
): Point[] {
  if (suspect.kind === "wire") {
    const w = scene.wires.find((x) => x.id === suspect.id);
    if (w !== undefined) return wirePath(w);
  }
  if (suspect.kind === "part") {
    const p = scene.parts.find((x) => x.ref === suspect.ref);
    if (p !== undefined) return p.legs.map((l) => holeXY(l.hole));
  }
  return suspectPoints(suspect, guide, pins);
}

/** Box the camera should frame for a screen (and an optional fault being shown). */
export function focusBox(
  grid: BreadboardGrid,
  guide: BuildGuide,
  screen: Screen,
  pins: readonly PlacedPin[],
  faultIndex: number | null,
  member = 0,
): Box {
  const pad = 2.5 * PITCH;
  const item = screen.item.type === "gate" ? (gateMembers(screen.item)[member] ?? screen.item) : screen.item;
  if (item.type === "gate") {
    const pts: Point[] = [];
    for (const pr of [item.red, item.black]) {
      const h = probeHole(pr, pins, guideParts(guide));
      if (h !== null) pts.push(holeXY(h));
    }
    if (faultIndex !== null) {
      const f = item.faults[faultIndex];
      if (f !== undefined) {
        pts.push(...suspectPoints(f.suspect, guide, pins));
        if (f.shouldBe !== undefined) pts.push(holeXY(f.shouldBe));
      }
    }
    return boundsOf(pts, pad, sceneBox(grid));
  }
  const a = item.action;
  switch (a.kind) {
    case "boards":
    case "devkit":
    case "alive":
      return sceneBox(grid);
    case "plug-usb": {
      const pts = pins.map((p) => holeXY(p.hole));
      return boundsOf(pts, 4 * PITCH, sceneBox(grid));
    }
    case "part":
      return boundsOf([...a.part.legs.map((l) => holeXY(l.hole)), ...item.callouts.map(holeXY)], pad, sceneBox(grid));
    case "wire":
      return boundsOf(wirePath(a.wire), pad, sceneBox(grid));
    case "unplug":
    case "note":
    case "check":
      return item.callouts.length > 0 ? boundsOf(item.callouts.map(holeXY), 4 * PITCH, sceneBox(grid)) : sceneBox(grid);
  }
}

// ---------------------------------------------------------------------------
// Nets on the layout (for tests and for the "which strip" logic)
// ---------------------------------------------------------------------------

export interface StripUse {
  strip: string;
  /** What sits in this strip and the net each says it is on. */
  members: { what: string; net: string }[];
}

/** Every strip the guide touches and what sits in it. */
export function stripUses(guide: BuildGuide, profile: IGORBoardProfile): StripUse[] {
  const grid = gridOf(profile);
  const map = new Map<string, StripUse>();
  const add = (hole: string, what: string, net: string) => {
    const strip = stripOfId(grid, hole);
    let u = map.get(strip);
    if (u === undefined) {
      u = { strip, members: [] };
      map.set(strip, u);
    }
    u.members.push({ what, net });
  };
  const dk = guideDevkit(guide);
  if (dk !== null) {
    for (const p of placeDevkit(profile, dk)) add(p.hole, `board.${p.id}`, pinNet(profile, p.label));
  }
  for (const part of guideParts(guide)) {
    for (const leg of part.legs) add(leg.hole, `${part.ref}.${leg.pin}@${leg.hole}`, leg.net);
  }
  for (const w of guideWires(guide)) {
    add(w.from, `${w.id}.from`, w.net);
    add(w.to, `${w.id}.to`, w.net);
  }
  return [...map.values()].sort((a, b) => (a.strip < b.strip ? -1 : a.strip > b.strip ? 1 : 0));
}

/** Net of a hole per the layout, or null when nothing sits in its strip. */
export function netOfHole(guide: BuildGuide, profile: IGORBoardProfile, hole: string): string | null {
  const strip = stripOfId(gridOf(profile), hole);
  const u = stripUses(guide, profile).find((x) => x.strip === strip);
  return u === undefined || u.members.length === 0 ? null : u.members[0].net;
}
