"use client";
/**
 * The finished board, drawn from the planner's guide: every part and wire in place, all at once.
 * The drawing is the same `BreadboardView` the guided build uses.
 */
import { useMemo } from "react";
import type { IGORBoardProfile, Library } from "../../src/parts";
import { gridOf } from "../../src/planner";
import { BreadboardView } from "../../src/render/breadboard/breadboard-view";
import { boundsOf, cameraFrame, holeXY, PITCH, sceneBox } from "../../src/render/breadboard/geometry";
import { placeDevkit } from "../../src/render/breadboard/devkit";
import { flattenGuide, sceneAt } from "../../src/render/breadboard/scene";
import type { BuildGuide } from "../../src/render/guide";

const FRAME = { w: 360, h: 360 };

export default function BoardPicture({ guide, profile, library, title }: { guide: BuildGuide; profile: IGORBoardProfile; library: Library; title: string }) {
  const view = useMemo(() => {
    const screens = flattenGuide(guide);
    const scene = sceneAt(screens, screens.length - 1);
    const pts = [
      ...scene.parts.flatMap((p) => p.legs.map((l) => holeXY(l.hole))),
      ...scene.wires.flatMap((w) => [holeXY(w.from), holeXY(w.to)]),
      ...(scene.devkit === null ? [] : placeDevkit(profile, scene.devkit).map((p) => holeXY(p.hole))),
    ];
    const grid = gridOf(profile);
    const focus = boundsOf(pts, 3 * PITCH, sceneBox(grid));
    const camera = cameraFrame(grid, focus, FRAME.w / FRAME.h, 20 * PITCH, 20 * PITCH);
    return { scene: { ...scene, usbPlugged: false, alive: false, current: null }, camera };
  }, [guide, profile]);
  return (
    <div className="overflow-hidden rounded-xl border border-[#2a322e] bg-[#151a18]" style={{ aspectRatio: `${FRAME.w} / ${FRAME.h}` }}>
      <BreadboardView guide={guide} profile={profile} library={library} scene={view.scene} callouts={[]} camera={view.camera} frame={FRAME} title={title} />
    </div>
  );
}
