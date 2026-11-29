"use client";

import { useMemo, useState } from "react";
import type { IGORPlan, Library } from "../../src/parts";
import { BreadboardView } from "../../src/render/breadboard/breadboard-view";
import { placeDevkit } from "../../src/render/breadboard/devkit";
import { boundsOf, cameraFrame, holeXY, PITCH, sceneBox } from "../../src/render/breadboard/geometry";
import type { Box, Point } from "../../src/render/breadboard/geometry";
import { flattenGuide, sceneAt } from "../../src/render/breadboard/scene";
import { gridOf } from "../../src/planner";
import type { BuildGuide } from "../../src/render/guide";
import type { PictureMark } from "../../src/render/check-picture";

const FRAME = { w: 390, h: 280 };

/** The fixed build on the breadboard drawing, with what IGOR added or changed outlined; each outline is tappable. */
export function FixedPicture({
  guide,
  plan,
  library,
  marks,
  selected,
  onSelect,
}: {
  guide: BuildGuide;
  plan: IGORPlan;
  library: Library;
  marks: PictureMark[];
  selected: string | null;
  onSelect: (id: string) => void;
}) {
  const [whole, setWhole] = useState(false);
  const profile = library.boardProfiles.get(plan.board)?.board;
  const model = useMemo(() => {
    if (profile === undefined) return null;
    const screens = flattenGuide(guide);
    const scene = { ...sceneAt(screens, Math.max(0, screens.length - 1)), usbPlugged: false, alive: false, current: null };
    const grid = gridOf(profile);
    const legsOf = (ref: string): Point[] => scene.parts.find((p) => p.ref === ref)?.legs.map((l) => holeXY(l.hole)) ?? [];
    const boxes = marks.flatMap((m) =>
      m.refs.flatMap((ref) => {
        const pts = legsOf(ref);
        return pts.length === 0 ? [] : [{ mark: m.id, kind: m.kind, box: boundsOf(pts, 1.6 * PITCH, sceneBox(grid)) }];
      }),
    );
    // Frame what was marked (or every part when nothing was), with the board pins those parts are wired to.
    const refs = boxes.length > 0 ? new Set(marks.flatMap((m) => m.refs)) : new Set(scene.parts.map((p) => p.ref));
    const pts: Point[] = [];
    const nets = new Set<string>();
    for (const p of scene.parts) {
      if (!refs.has(p.ref)) continue;
      for (const l of p.legs) {
        pts.push(holeXY(l.hole));
        nets.add(l.net);
      }
    }
    if (scene.devkit !== null) for (const pin of placeDevkit(profile, scene.devkit)) if (nets.has(pin.label)) pts.push(holeXY(pin.hole));
    const focus = pts.length > 0 ? boundsOf(pts, 3 * PITCH, sceneBox(grid)) : sceneBox(grid);
    const close: Box = cameraFrame(grid, focus, FRAME.w / FRAME.h, 24 * PITCH, 14 * PITCH);
    return { scene, boxes, close, all: sceneBox(grid) };
  }, [guide, marks, profile]);
  if (model === null || profile === undefined) return null;
  const camera = whole ? cameraFrame(gridOf(profile), model.all, FRAME.w / FRAME.h, 1, 1) : model.close;

  const extra = (
    <g>
      {model.boxes.map((b, i) => {
        const on = b.mark === selected;
        return (
          <g
            key={i}
            role="button"
            tabIndex={0}
            aria-label={marks.find((m) => m.id === b.mark)?.chip}
            style={{ cursor: "pointer" }}
            onClick={() => onSelect(b.mark)}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") onSelect(b.mark);
            }}
          >
            <rect
              x={b.box.x}
              y={b.box.y}
              width={b.box.w}
              height={b.box.h}
              rx={PITCH * 0.8}
              fill="#f2b33d"
              fillOpacity={on ? 0.3 : 0.14}
              stroke="#f2b33d"
              strokeWidth={on ? 3 : 2}
              strokeDasharray={b.kind === "changed" ? "6 4" : undefined}
              className={on ? undefined : "bb-glow"}
            />
          </g>
        );
      })}
    </g>
  );

  return (
    <figure className="m-0">
      <div className="relative overflow-hidden rounded-xl border border-[#2a322e] bg-[#151a18]" style={{ aspectRatio: `${FRAME.w} / ${FRAME.h}` }}>
        <BreadboardView
          guide={guide}
          profile={profile}
          library={library}
          scene={model.scene}
          callouts={[]}
          camera={camera}
          frame={FRAME}
          title="The fixed build on a breadboard. Outlined parts are what IGOR added or changed."
          extra={extra}
        />
        <button
          type="button"
          onClick={() => setWhole((w) => !w)}
          className="absolute right-2 bottom-2 rounded-full bg-[#151a18]/90 px-3 py-1.5 text-[13px] font-semibold text-[#c9c5b9]"
        >
          {whole ? "Zoom in" : "Whole board"}
        </button>
      </div>
    </figure>
  );
}
