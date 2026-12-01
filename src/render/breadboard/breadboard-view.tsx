/**
 * SVG drawing of two breadboards, the DevKit, parts and wires for one screen of
 * a guided build. Drawn from the board profile, the part cards and the guide.
 * No electrical values in here: resistor value and tolerance come from the plan
 * and card, pin labels from the board profile.
 */
import { useId } from "react";
import type { CSSProperties, ReactNode } from "react";
import type { IGORBoardProfile, IGORPartCard, Library } from "../../parts";
import { parseValue } from "../../parts";
import type { BuildGuide, PartPlacement, Suspect, WirePlacement } from "../guide";
import { resistorSpec } from "../guide-view";
import { heldJoins } from "../../lab";
import { placeDevkit } from "./devkit";
import type { PlacedPin } from "./devkit";
import { gridOf, isRailHole, parseHoleId } from "../../planner";
import type { BreadboardGrid } from "../../planner";
import {
  COLUMN_NUMBER_X,
  PITCH,
  ROWS,
  boardBox,
  boardOriginX,
  columnY,
  holeShortLabel,
  holeXY,
  nearestHole,
  railX,
  rowX,
  sceneBox,
} from "./geometry";
import type { BreadboardId, Box, Point } from "./geometry";
import { BAND_HEX, resistorBands } from "./resistor-bands";
import { fitLabelInBox } from "../fit-label";
import { FamilyBody, PinTags, bodyCorners, familyOf, frameOnBoard, variantOf } from "./part-drawings";
import { exitPoint, labelSpot, nearestOnPath, routeWire } from "./routing";
import type { Lanes } from "./routing";
import { suspectPointsIn, wirePath } from "./scene";
import type { SceneState } from "./scene";

export const INK = {
  bench: "#151a18",
  board: "#e9e3d3",
  boardEdge: "#cfc6b0",
  channel: "#d8d0bb",
  hole: "#4b4740",
  holeUsed: "#2a2824",
  print: "#8b8576",
  printStrong: "#5d584c",
  railRed: "#cf4a3a",
  railBlue: "#3769bf",
  accent: "#f2b33d",
  accentInk: "#1a1405",
  pcb: "#1e2c47",
  silk: "#eef0e8",
  pinGold: "#d4ad55",
  label: "#141917",
};

const WIRE_HEX: Record<Exclude<WirePlacement["colour"], "signal">, string> = {
  red: "#d6402e",
  orange: "#ec8722",
  black: "#262422",
};
/** Fixed palette for signal wires, in order of use. */
export const SIGNAL_HEX = ["#9a5fe0", "#2f84de", "#2c9f5a", "#d9b92c", "#df5a9c"];

const LED_HEX: Record<string, string> = {
  red: "#e3392b",
  yellow: "#f1b21f",
  green: "#53c24a",
  "blue-white": "#cfe2ff",
};

export interface Overlay {
  probes?: { red: string | null; black: string | null };
  suspect?: Suspect;
  shouldBe?: string;
  /** Extra hole labels to show (for example the probe holes). */
  callouts?: string[];
}

export interface AliveState {
  ledOn: boolean;
  pressed: boolean;
  onPress?: (down: boolean) => void;
}

export interface BreadboardViewProps {
  guide: BuildGuide;
  profile: IGORBoardProfile;
  library: Library;
  scene: SceneState;
  /** Holes to label for this screen. */
  callouts: string[];
  overlay?: Overlay;
  alive?: AliveState;
  /** Region of the scene to show. */
  camera: Box;
  /** Pixel-independent size of the SVG frame; the camera is scaled into it. */
  frame: { w: number; h: number };
  /** Small whole-board view: no labels, camera shown as a rectangle. */
  overview?: { camera: Box };
  title?: string;
  /** Virtual Bench: called with the hole nearest a tap on the drawing. */
  onHoleTap?: (hole: string) => void;
  /**
   * A stage page: what this stage adds, drawn full strength with each wire's number on it
   * (its position in `wires`, from 1); everything placed earlier is drawn faint.
   */
  emphasis?: { wires: string[]; parts: string[]; board?: boolean };
  /** Regions of the scene the page shows (its crops): wire numbers go inside one of them. */
  numberZones?: Box[];
  /** Workbench: extra marks drawn on top, in drawing units (ghosts, highlights). */
  extra?: ReactNode;
}

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------

function roundedPath(points: Point[], radius: number): string {
  if (points.length === 2) {
    const [a, b] = points;
    // A gentle arc, like a jumper lifted off the board.
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len = Math.hypot(dx, dy) || 1;
    const bow = Math.min(6, len * 0.12);
    const mx = (a.x + b.x) / 2 - (dy / len) * bow;
    const my = (a.y + b.y) / 2 + (dx / len) * bow * -1;
    return `M${a.x},${a.y} Q${mx},${my} ${b.x},${b.y}`;
  }
  let d = `M${points[0].x},${points[0].y}`;
  for (let i = 1; i < points.length - 1; i++) {
    const p = points[i];
    const prev = points[i - 1];
    const next = points[i + 1];
    const d1 = Math.hypot(p.x - prev.x, p.y - prev.y) || 1;
    const d2 = Math.hypot(next.x - p.x, next.y - p.y) || 1;
    const r1 = Math.min(radius, d1 / 2);
    const r2 = Math.min(radius, d2 / 2);
    const s = { x: p.x - ((p.x - prev.x) / d1) * r1, y: p.y - ((p.y - prev.y) / d1) * r1 };
    const e = { x: p.x + ((next.x - p.x) / d2) * r2, y: p.y + ((next.y - p.y) / d2) * r2 };
    d += ` L${s.x},${s.y} Q${p.x},${p.y} ${e.x},${e.y}`;
  }
  const last = points[points.length - 1];
  return `${d} L${last.x},${last.y}`;
}

/** Colours the planner names (`SIGNAL_PALETTE` and the fixed supply colours), drawn as wire insulation. */
const NAMED_HEX: Record<string, string> = {
  red: "#d6402e",
  orange: "#ec8722",
  black: "#262422",
  green: "#2c9f5a",
  white: "#e8e6df",
  purple: "#9a5fe0",
  grey: "#8e9497",
  brown: "#8a5a35",
  pink: "#df5a9c",
  blue: "#2f84de",
  yellow: "#d9b92c",
};

function wireHex(w: WirePlacement): string {
  if (w.named !== undefined && NAMED_HEX[w.named] !== undefined) return NAMED_HEX[w.named];
  if (w.colour === "signal") return SIGNAL_HEX[(w.signalIndex ?? 0) % SIGNAL_HEX.length];
  return WIRE_HEX[w.colour];
}

function centroid(points: Point[]): Point {
  if (points.length === 0) return { x: 0, y: 0 };
  const s = points.reduce((a, p) => ({ x: a.x + p.x, y: a.y + p.y }), { x: 0, y: 0 });
  return { x: s.x / points.length, y: s.y / points.length };
}

// ---------------------------------------------------------------------------
// Breadboards
// ---------------------------------------------------------------------------

function Board({ grid, board, usedHoles, detail }: { grid: BreadboardGrid; board: BreadboardId; usedHoles: Set<string>; detail: boolean }) {
  const box = boardBox(grid, board);
  const ox = boardOriginX(board);
  const holes: ReactNode[] = [];
  const hs = 3.3;
  const last = grid.columns;
  for (let column = 1; column <= last; column++) {
    for (const r of ROWS) {
      const id = `${board}.${r}${column}`;
      const x = rowX(board, r);
      const y = columnY(column);
      holes.push(
        <rect key={id} x={x - hs / 2} y={y - hs / 2} width={hs} height={hs} rx={0.6}
          fill={usedHoles.has(id) ? INK.holeUsed : INK.hole} />,
      );
    }
  }
  for (const { name: r } of grid.rails) {
    for (const column of grid.railHoleColumns) {
      const id = `${board}.${r}${column}`;
      holes.push(
        <rect key={id} x={railX(board, r) - hs / 2} y={columnY(column) - hs / 2} width={hs} height={hs} rx={0.6}
          fill={usedHoles.has(id) ? INK.holeUsed : INK.hole} />,
      );
    }
  }
  const top = columnY(1) - 1.6 * PITCH;
  const bottom = columnY(last) + 1.6 * PITCH;
  const railLine = (x: number, colour: string) => (
    <line x1={ox + x * PITCH} x2={ox + x * PITCH} y1={columnY(2)} y2={columnY(last - 1)} stroke={colour} strokeWidth={1.1} />
  );
  return (
    <g>
      <rect x={box.x + 0.6} y={box.y + 0.6} width={box.w - 1.2} height={box.h - 1.2} rx={4}
        fill={INK.board} stroke={INK.boardEdge} strokeWidth={1.2} />
      {/* centre channel */}
      <rect x={ox + 10 * PITCH - 3} y={columnY(1) - 6} width={PITCH + 6} height={columnY(last) - columnY(1) + 12}
        rx={2} fill={INK.channel} />
      {railLine(1.35, INK.railBlue)}
      {railLine(3.65, INK.railRed)}
      {railLine(17.35, INK.railRed)}
      {railLine(19.65, INK.railBlue)}
      {holes}
      {detail && (
        <g className="bb-print">
          {ROWS.map((r) => (
            <g key={r}>
              <text x={rowX(board, r)} y={top + 2} className="bb-col">{r}</text>
              <text x={rowX(board, r)} y={bottom + 1} className="bb-col">{r}</text>
            </g>
          ))}
          {Array.from({ length: last }, (_, i) => i + 1).map((column) =>
            COLUMN_NUMBER_X.map((nx) => (
              <text key={`${column}-${nx}`} x={ox + nx * PITCH + (nx < 10 ? 3.6 : -3.6)} y={columnY(column) + 1.25}
                className={column % 5 === 0 || column === 1 ? "bb-row bb-row5" : "bb-row"}>{column}</text>
            )),
          )}
          {grid.rails.map(({ name: r }) => (
            <g key={r}>
              <text x={railX(board, r)} y={top + 2.2} className="bb-rail"
                fill={r.endsWith("+") ? INK.railRed : INK.railBlue}>{r.endsWith("+") ? "+" : "−"}</text>
              <text x={railX(board, r)} y={bottom + 1.2} className="bb-rail"
                fill={r.endsWith("+") ? INK.railRed : INK.railBlue}>{r.endsWith("+") ? "+" : "−"}</text>
            </g>
          ))}
        </g>
      )}
    </g>
  );
}

// ---------------------------------------------------------------------------
// DevKit
// ---------------------------------------------------------------------------

function devkitBox(pins: PlacedPin[], profile: IGORBoardProfile): Box {
  const pts = pins.map((p) => holeXY(p.hole));
  const xs = pts.map((p) => p.x);
  const ys = pts.map((p) => p.y);
  const mm = (PITCH / profile.physical.pitch_mm);
  const span = Math.max(...xs) - Math.min(...xs);
  const pinSpan = Math.max(...ys) - Math.min(...ys);
  // Body size from the profile; without one, hug the pins.
  const body = profile.physical.body_mm;
  const w = body != null ? body.w * mm : span + 1.2 * PITCH;
  const l = body != null ? body.l * mm : pinSpan + 6 * PITCH;
  const extra = l - pinSpan;
  const x = Math.min(...xs) - (w - span) / 2;
  // Antenna end gets most of the overhang; the USB end about a quarter.
  const y = Math.min(...ys) - extra * 0.72;
  return { x, y, w, h: l };
}

export function devkitBounds(guide: BuildGuide, profile: IGORBoardProfile, scene: SceneState): Box | null {
  if (scene.devkit === null) return null;
  return devkitBox(placeDevkit(profile, scene.devkit), profile);
}

function Devkit({ pins, profile, current, usbPlugged, detail, pulse }: {
  pins: PlacedPin[]; profile: IGORBoardProfile; current: boolean; usbPlugged: boolean; detail: boolean; pulse: boolean;
}) {
  const b = devkitBox(pins, profile);
  const cx = b.x + b.w / 2;
  const modW = b.w * 0.56;
  const modTop = b.y + 3;
  const antennaH = b.h * 0.12;
  const canH = b.h * 0.36;
  const usbW = 8 * (PITCH / profile.physical.pitch_mm);
  const usbY = b.y + b.h - 9;
  const left = pins.filter((p) => p.header === pins[0].header);
  return (
    <g className={pulse ? "bb-pulse" : undefined}>
      {current && (
        <rect x={b.x - 4} y={b.y - 4} width={b.w + 8} height={b.h + 8} rx={7}
          fill="none" stroke={INK.accent} strokeWidth={2.4} className="bb-glow" />
      )}
      <rect x={b.x} y={b.y} width={b.w} height={b.h} rx={3.5} fill={INK.pcb}
        stroke={current ? INK.accent : "#0e1626"} strokeWidth={current ? 1.6 : 1} />
      {/* header plastic */}
      {[...new Set(pins.map((p) => p.header))].map((h) => {
        const hp = pins.filter((p) => p.header === h).map((p) => holeXY(p.hole));
        const x = hp[0].x;
        return <rect key={h} x={x - 3.6} y={Math.min(...hp.map((p) => p.y)) - 4.6} width={7.2}
          height={Math.max(...hp.map((p) => p.y)) - Math.min(...hp.map((p) => p.y)) + 9.2} rx={1} fill="#15171b" />;
      })}
      {/* ESP-WROOM-32 module: antenna strip and metal can */}
      <rect x={cx - modW / 2} y={modTop} width={modW} height={antennaH + canH} rx={1.5} fill="#24252a" />
      <path
        d={`M${cx - modW / 2 + 5},${modTop + antennaH * 0.75} ${Array.from({ length: 6 }, (_, i) => {
          const x0 = cx - modW / 2 + 5 + i * ((modW - 10) / 6);
          const x1 = x0 + (modW - 10) / 12;
          return `L${x0},${modTop + 3} L${x1},${modTop + 3} L${x1},${modTop + antennaH * 0.75} L${x1 + (modW - 10) / 12},${modTop + antennaH * 0.75}`;
        }).join(" ")}`}
        fill="none" stroke={INK.pinGold} strokeWidth={0.9} />
      <rect x={cx - modW / 2 + 2} y={modTop + antennaH + 1} width={modW - 4} height={canH - 3} rx={1}
        fill="#b9bdc3" stroke="#8c9097" strokeWidth={0.6} />
      {detail && (
        <>
          <text x={cx} y={modTop + antennaH + canH / 2 - 1} className="dk-mod">ESP32</text>
          <text x={cx} y={modTop + antennaH + canH / 2 + 5} className="dk-mod-small">WROOM-32</text>
          <text x={cx} y={modTop - 1 + antennaH / 2 + 1} className="dk-end">antenna</text>
        </>
      )}
      {/* EN and BOOT buttons either side of the USB socket, power LED beside it */}
      {[-1, 1].map((side) => (
        <g key={side}>
          <rect x={cx + side * (usbW / 2 + 9) - 5} y={usbY + 1} width={10} height={8} rx={1} fill="#c8c8c2" />
          <circle cx={cx + side * (usbW / 2 + 9)} cy={usbY + 5} r={2.2} fill="#3b3b3b" />
        </g>
      ))}
      <circle cx={cx + usbW / 2 + 2.5} cy={usbY - 5} r={1.8} fill={usbPlugged ? "#ff4a3a" : "#5a2a26"} />
      {usbPlugged && <circle cx={cx + usbW / 2 + 2.5} cy={usbY - 5} r={4.5} fill="#ff4a3a" opacity={0.35} />}
      {/* micro-USB socket */}
      <rect x={cx - usbW / 2} y={usbY} width={usbW} height={13} rx={1.5} fill="#c9ccd1" stroke="#7d828a" strokeWidth={0.7} />
      <rect x={cx - usbW / 2 + 4} y={usbY + 3.5} width={usbW - 8} height={4} rx={1} fill="#4a4e55" />
      {detail && <text x={cx} y={usbY + 21} className="dk-end">USB</text>}
      {/* pins */}
      {pins.map((p) => {
        const { x, y } = holeXY(p.hole);
        const isLeft = left.includes(p);
        return (
          <g key={p.id}>
            <rect x={x - 2.2} y={y - 2.2} width={4.4} height={4.4} rx={0.5} fill={INK.pinGold} />
            {detail && (
              <text x={isLeft ? x + 5.2 : x - 5.2} y={y + 1.8} className="dk-pin"
                textAnchor={isLeft ? "start" : "end"}>{p.label}</text>
            )}
          </g>
        );
      })}
    </g>
  );
}

function UsbCable({ pins, profile, current }: { pins: PlacedPin[]; profile: IGORBoardProfile; current: boolean }) {
  const b = devkitBox(pins, profile);
  const cx = b.x + b.w / 2;
  const y = b.y + b.h + 3;
  return (
    <g className={current ? "bb-pulse" : undefined}>
      <path d={`M${cx},${y + 10} C${cx},${y + 40} ${cx + 30},${y + 50} ${cx + 30},${y + 90}`}
        stroke="#2b2b2e" strokeWidth={7} fill="none" strokeLinecap="round" />
      <rect x={cx - 9} y={y - 2} width={18} height={16} rx={3} fill="#3a3a3e"
        stroke={current ? INK.accent : "#1d1d20"} strokeWidth={current ? 1.6 : 1} />
    </g>
  );
}

// ---------------------------------------------------------------------------
// Parts
// ---------------------------------------------------------------------------

function Leg({ from, to }: { from: Point; to: Point }) {
  return (
    <g>
      <line x1={from.x} y1={from.y} x2={to.x} y2={to.y} stroke="#9ea2a6" strokeWidth={1.3} strokeLinecap="round" />
      <rect x={from.x - 1.5} y={from.y - 1.5} width={3} height={3} fill="#c3c7cb" rx={0.4} />
    </g>
  );
}

function Resistor({ part, guide, library, current }: { part: PartPlacement; guide: BuildGuide; library: Library; current: boolean }) {
  const [a, b] = part.legs.map((l) => holeXY(l.hole));
  const spec = resistorSpec(part.ref, library, guide.plan, parseValue);
  const bands = spec === null ? null : resistorBands(spec.ohms, spec.tolerancePct);
  const card = library.partCards.get(part.part)?.card;
  const mm = PITCH / 2.54;
  const len = (card?.physical.body_mm?.l ?? 6.3) * mm;
  const wid = (card?.physical.body_mm?.w ?? 2.4) * mm;
  const angle = (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI;
  const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  const dist = Math.hypot(b.x - a.x, b.y - a.y);
  const bodyLen = Math.min(len, dist - 4);
  const end1 = { x: mid.x - ((b.x - a.x) / dist) * (bodyLen / 2), y: mid.y - ((b.y - a.y) / dist) * (bodyLen / 2) };
  const end2 = { x: mid.x + ((b.x - a.x) / dist) * (bodyLen / 2), y: mid.y + ((b.y - a.y) / dist) * (bodyLen / 2) };
  const n = bands?.length ?? 0;
  return (
    <g>
      <Leg from={a} to={end1} />
      <Leg from={b} to={end2} />
      <g transform={`translate(${mid.x},${mid.y}) rotate(${angle})`}>
        {current && <rect x={-bodyLen / 2 - 3} y={-wid / 2 - 3} width={bodyLen + 6} height={wid + 6} rx={wid / 2 + 3}
          fill="none" stroke={INK.accent} strokeWidth={1.6} className="bb-glow" />}
        <rect x={-bodyLen / 2} y={-wid / 2} width={bodyLen} height={wid} rx={wid / 2.2} fill="#dcc398"
          stroke="#a88f63" strokeWidth={0.6} />
        {bands?.map((c, i) => {
          // Digits and multiplier grouped at one end, tolerance band apart at the other.
          const isTol = i === n - 1;
          const step = bodyLen / (n + 2.2);
          const x = isTol ? bodyLen / 2 - step * 1.1 : -bodyLen / 2 + step * (1 + i);
          return <rect key={i} x={x - step * 0.32} y={-wid / 2} width={step * 0.64} height={wid} fill={BAND_HEX[c]} />;
        })}
      </g>
    </g>
  );
}

function Led({ part, guide, library, current, on, blurId }: { part: PartPlacement; guide: BuildGuide; library: Library; current: boolean; on: boolean; blurId: string }) {
  const anodeLeg = part.legs.find((l) => l.pin === "A") ?? part.legs[0];
  const cathodeLeg = part.legs.find((l) => l.pin === "K") ?? part.legs[1];
  const a = holeXY(anodeLeg.hole);
  const k = holeXY(cathodeLeg.hole);
  const entry = guide.plan.parts.find((p) => p.ref === part.ref);
  const card = library.partCards.get(part.part)?.card;
  const variant = entry?.variant ?? card?.variants?.find((v) => v.default)?.id ?? "red";
  const hex = LED_HEX[variant] ?? LED_HEX.red;
  const mid = { x: (a.x + k.x) / 2, y: (a.y + k.y) / 2 };
  const r = 8.4;
  const angle = (Math.atan2(k.y - a.y, k.x - a.x) * 180) / Math.PI;
  return (
    <g>
      {on && <circle cx={mid.x} cy={mid.y} r={26} fill={hex} opacity={0.55} filter={`url(#${blurId})`} />}
      <Leg from={a} to={{ x: mid.x + (a.x - mid.x) * 0.5, y: mid.y + (a.y - mid.y) * 0.5 }} />
      <Leg from={k} to={{ x: mid.x + (k.x - mid.x) * 0.5, y: mid.y + (k.y - mid.y) * 0.5 }} />
      <g transform={`translate(${mid.x},${mid.y}) rotate(${angle - 90})`}>
        {current && <circle r={r + 3.2} fill="none" stroke={INK.accent} strokeWidth={1.6} className="bb-glow" />}
        {/* rim with a flat on the cathode side (local +y is toward the cathode) */}
        <path d={`M${-r},0 A${r},${r} 0 1 1 ${r},0 L${r * 0.8},${r * 0.6} L${-r * 0.8},${r * 0.6} Z`}
          transform="rotate(180)" fill={on ? hex : shade(hex)} stroke="#00000055" strokeWidth={0.8} />
        <circle r={r * 0.62} cy={-0.6} fill={on ? "#fff4ec" : hex} opacity={on ? 0.85 : 0.55} />
      </g>
      <text x={a.x + (a.x - mid.x) * 0.2 + 6.5} y={a.y + 1.8} className="part-mark">+</text>
    </g>
  );
}

/** Whether the bench draws this part with its generic, card-only drawing. */
function isGeneric(part: PartPlacement, library: Library): boolean {
  const card = library.partCards.get(part.part)?.card;
  const k = card?.interface as { passive_kind?: string; load_kind?: string } | undefined;
  if (k?.passive_kind === "resistor" || k?.load_kind === "led") return false;
  if (familyOf(card) !== null) return false;
  return !(card !== undefined && heldJoins(card).length > 0 && part.legs.length === 4);
}

/** A part with a dedicated drawing (part-drawings.tsx): its body, or its pin labels. */
function FamilyPart({ part, guide, library, current, detail, layer }: {
  part: PartPlacement; guide: BuildGuide; library: Library; current: boolean; detail: boolean; layer: "body" | "labels";
}) {
  const card = library.partCards.get(part.part)?.card;
  const family = familyOf(card);
  if (card === undefined || family === null || part.legs.length === 0) return null;
  const entry = guide.plan.parts.find((p) => p.ref === part.ref);
  const f = frameOnBoard(part, card, family, variantOf(card, entry?.variant), current, detail);
  if (layer === "labels") return <PinTags f={f} />;
  return <FamilyBody family={family} f={f} card={card} name={card.identity.short_name ?? part.name ?? part.ref} />;
}

/** A tag with dark ground and light text, readable over wires and holes. */
function Tag({ x, y, text, anchor, size = 4.6 }: { x: number; y: number; text: string; anchor: "start" | "end" | "middle"; size?: number }) {
  const w = text.length * size * 0.62 + 3;
  const h = size + 2.6;
  const left = anchor === "start" ? x - 1.5 : anchor === "end" ? x - w + 1.5 : x - w / 2;
  return (
    <g>
      <rect x={left} y={y - h / 2} width={w} height={h} rx={1.6} fill="#13263b" opacity={0.92} />
      <text x={left + w / 2} y={y + size * 0.36} className="gp-pin" textAnchor="middle" style={{ fontSize: size }}>{text}</text>
    </g>
  );
}

/**
 * A part with no drawing of its own, drawn only from its card: a labelled
 * rectangle the size of the card's body (`physical.body_mm`, or just around its
 * pins when the card gives none) with every pin in its hole, labelled exactly
 * as the card prints it, and the part's name. The body is translucent and sits
 * under the wires; the pin labels and the name are drawn after the wires
 * (`layer="labels"`), in the free centre channel beside the pins where they can.
 * A part on flying leads or off the board gets no body (the card puts it off the
 * breadboard): each lead end is drawn in its hole with its printed label.
 */
function GenericPart({ part, library, name, current, layer }: { part: PartPlacement; library: Library; name: string; current: boolean; layer: "body" | "labels" }) {
  const card = library.partCards.get(part.part)?.card;
  const label = (pin: string) => card?.pins.find((p) => p.id === pin)?.label ?? pin;
  const pts = part.legs.map((l) => holeXY(l.hole));
  if (pts.length === 0) return null;
  const xs = pts.map((p) => p.x);
  const ys = pts.map((p) => p.y);
  const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys);
  const seen = new Set<string>();
  const tags = part.legs.flatMap((l, i) => {
    if (seen.has(l.pin)) return [];
    seen.add(l.pin);
    const h = parseHoleId(l.hole);
    return [{ p: pts[i], text: label(l.pin), half: h !== null && !isRailHole(h) ? h.half : "t" }];
  });
  if (part.kind === "lead-terminal") {
    if (layer === "body") {
      return (
        <g>
          {pts.map((p, i) => (
            <circle key={i} cx={p.x} cy={p.y} r={2.6} fill="#3b3f44" stroke={current ? INK.accent : "#1c1d20"} strokeWidth={current ? 1.4 : 0.8} />
          ))}
        </g>
      );
    }
    // Labels toward the centre channel, the part's name above its first lead.
    return (
      <g>
        {tags.map((t, i) => (
          <Tag key={i} x={t.half === "t" ? t.p.x + 4 : t.p.x - 4} y={t.p.y} text={t.text} anchor={t.half === "t" ? "start" : "end"} />
        ))}
        <Tag x={tags[0].half === "t" ? x0 + 3 : x1 - 3} y={y0 - 6.5} text={`${name} leads`} anchor={tags[0].half === "t" ? "start" : "end"} size={3.8} />
      </g>
    );
  }
  const { box, vertical, outward } = genericBox(part, card, pts);
  if (layer === "body") {
    return (
      <g>
        {current && <rect x={box.x - 3} y={box.y - 3} width={box.w + 6} height={box.h + 6} rx={4} fill="none" stroke={INK.accent} strokeWidth={1.6} className="bb-glow" />}
        <rect x={box.x} y={box.y} width={box.w} height={box.h} rx={2.5} fill="#1f3b5c" fillOpacity={0.22} stroke="#1f3b5c" strokeOpacity={0.8} strokeWidth={0.9} />
        {pts.map((p, i) => (
          <rect key={i} x={p.x - 1.7} y={p.y - 1.7} width={3.4} height={3.4} rx={0.5} fill={INK.pinGold} stroke="#6b5520" strokeWidth={0.5} />
        ))}
      </g>
    );
  }
  // Pin labels on the side of the pins that faces the centre channel (wires come in from the other side).
  const inward = -outward;
  const nameX = vertical ? box.x + (outward > 0 ? box.w - 3.5 : 3.5) : box.x + box.w / 2;
  const nameY = vertical ? box.y + box.h / 2 : box.y + (outward > 0 ? box.h - 3.5 : 3.5);
  const maxSpan = Math.max(18, (vertical ? box.h : box.w) - 4);
  const fittedGeneric = fitLabelInBox(name, maxSpan, 12, {
    maxFontSize: 4.4,
    minFontSize: 2.4,
    bold: true,
    allowWrap: true,
    lineHeightRatio: 1.15,
  });
  const tagW = fittedGeneric.maxLineWidth + 3;
  const tagH = fittedGeneric.lines.length * fittedGeneric.lineHeight + 2.4;
  return (
    <g>
      {tags.map((t, i) =>
        vertical ? (
          <Tag key={i} x={t.p.x + inward * 3.6} y={t.p.y} text={t.text} anchor={inward > 0 ? "start" : "end"} />
        ) : (
          <Tag key={i} x={t.p.x} y={t.p.y + inward * 6} text={t.text} anchor="middle" />
        ),
      )}
      <g transform={vertical ? `rotate(-90 ${nameX} ${nameY})` : undefined}>
        <rect x={nameX - tagW / 2} y={nameY - tagH / 2} width={tagW} height={tagH} rx={1.6} fill="#13263b" opacity={0.92} />
        <text
          x={nameX}
          y={nameY - (fittedGeneric.lines.length * fittedGeneric.lineHeight) / 2 + fittedGeneric.fontSize * 0.85}
          className="gp-pin"
          textAnchor="middle"
          style={{ fontSize: fittedGeneric.fontSize }}
        >
          {fittedGeneric.lines.map((ln, idx) => (
            <tspan key={idx} x={nameX} dy={idx === 0 ? 0 : fittedGeneric.lineHeight}>
              {idx < fittedGeneric.lines.length - 1 ? `${ln} ` : ln}
            </tspan>
          ))}
        </text>
      </g>
    </g>
  );
}

/**
 * The board's free lanes (between hole lines: two rows, a rail and row a, the centre channel) and
 * the holes in use, from the board model: where a long wire may be laid flat.
 */
function lanesOf(grid: BreadboardGrid, usedHoles: readonly string[]): Lanes {
  const xs: number[] = [];
  for (const b of grid.breadboards) {
    const lines = [...ROWS.map((r) => rowX(b, r)), ...grid.rails.map((r) => railX(b, r.name))].sort((p, q) => p - q);
    for (let i = 0; i + 1 < lines.length; i++) if (lines[i + 1] - lines[i] >= 0.8 * PITCH) xs.push((lines[i] + lines[i + 1]) / 2);
  }
  return { xs, blocked: usedHoles.map(holeXY), along: 10 * PITCH, across: 3 * PITCH, reach: 0.4 * PITCH };
}

/** The body rectangle of a part drawn from its card alone (`GenericPart`). */
function genericBox(part: PartPlacement, card: IGORPartCard | undefined, pts: Point[]): { box: Box; vertical: boolean; outward: number } {
  const mm = PITCH / 2.54;
  const xs = pts.map((p) => p.x);
  const ys = pts.map((p) => p.y);
  const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
  // Along the pin line (columns run down the screen) the body is its length; across, its width.
  const body = card?.physical.body_mm ?? null;
  const vertical = y1 - y0 >= x1 - x0;
  const spanAlong = (vertical ? y1 - y0 : x1 - x0) + PITCH;
  const along = Math.max(spanAlong, (body?.l ?? 0) * mm);
  const across = Math.max((vertical ? x1 - x0 : y1 - y0) + PITCH, (body?.w ?? 0) * mm, PITCH * 1.6);
  const cx = (x0 + x1) / 2;
  const cy = (y0 + y1) / 2;
  // The body hangs away from the centre gap: toward row a on the top half, toward row j on the bottom half.
  const first = parseHoleId(part.legs[0].hole);
  const half = first !== null && !isRailHole(first) ? first.half : "t";
  const outward = half === "b" ? 1 : -1;
  const crossPins = vertical ? x1 - x0 : y1 - y0;
  const shift = crossPins > 0 ? 0 : outward * (across / 2 - PITCH * 0.7);
  const box = vertical
    ? { x: cx + shift - across / 2, y: cy - along / 2, w: across, h: along }
    : { x: cx - along / 2, y: cy + shift - across / 2, w: along, h: across };
  return { box, vertical, outward };
}

/**
 * The rectangle a part's body fills on the drawing, for routing wires round it
 * (null for flying leads, which have no body on the board).
 */
export function bodyBox(part: PartPlacement, guide: BuildGuide, library: Library): Box | null {
  const pts = part.legs.map((l) => holeXY(l.hole));
  if (pts.length === 0 || part.kind === "lead-terminal") return null;
  const card = library.partCards.get(part.part)?.card;
  const k = card?.interface as { passive_kind?: string; load_kind?: string } | undefined;
  const around = (ps: Point[], pad: number): Box => {
    const xs = ps.map((p) => p.x);
    const ys = ps.map((p) => p.y);
    return { x: Math.min(...xs) - pad, y: Math.min(...ys) - pad, w: Math.max(...xs) - Math.min(...xs) + 2 * pad, h: Math.max(...ys) - Math.min(...ys) + 2 * pad };
  };
  if (k?.passive_kind === "resistor" || k?.load_kind === "led") {
    const [a, b] = pts;
    if (b === undefined) return around([a], 3);
    const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    if (k.load_kind === "led") return around([mid], 8.4);
    const mm = PITCH / 2.54;
    const half = Math.min(((card?.physical.body_mm?.l ?? 6.3) * mm) / 2, Math.hypot(b.x - a.x, b.y - a.y) / 2 - 2);
    const wid = ((card?.physical.body_mm?.w ?? 2.4) * mm) / 2 + 0.6;
    const d = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    const u = { x: (b.x - a.x) / d, y: (b.y - a.y) / d };
    const e1 = { x: mid.x - u.x * half, y: mid.y - u.y * half };
    const e2 = { x: mid.x + u.x * half, y: mid.y + u.y * half };
    return around([e1, e2], wid);
  }
  const family = familyOf(card);
  if (card !== undefined && family !== null) {
    const entry = guide.plan.parts.find((p) => p.ref === part.ref);
    return around(bodyCorners(family, frameOnBoard(part, card, family, variantOf(card, entry?.variant), false, true), card), 0);
  }
  if (card !== undefined && heldJoins(card).length > 0 && pts.length === 4) return around([centroid(pts)], 3 * (PITCH / 2.54));
  return genericBox(part, card, pts).box;
}

function shade(hex: string): string {
  const n = parseInt(hex.slice(1), 16);
  const f = 0.62;
  const r = Math.round(((n >> 16) & 255) * f);
  const g = Math.round(((n >> 8) & 255) * f);
  const b = Math.round((n & 255) * f);
  return `rgb(${r},${g},${b})`;
}

function Button({ part, current, alive }: { part: PartPlacement; current: boolean; alive?: AliveState }) {
  const pts = part.legs.map((l) => holeXY(l.hole));
  const c = centroid(pts);
  const size = 6 * (PITCH / 2.54);
  const pressed = alive?.pressed ?? false;
  const interactive = alive?.onPress !== undefined;
  return (
    <g>
      {pts.map((p, i) => (
        <Leg key={i} from={p} to={{ x: c.x + (p.x - c.x) * 0.55, y: c.y + (p.y - c.y) * 0.55 }} />
      ))}
      {current && <rect x={c.x - size / 2 - 3.5} y={c.y - size / 2 - 3.5} width={size + 7} height={size + 7} rx={4}
        fill="none" stroke={INK.accent} strokeWidth={1.6} className="bb-glow" />}
      <rect x={c.x - size / 2} y={c.y - size / 2} width={size} height={size} rx={1.8} fill="#2d2f33" stroke="#17181a" strokeWidth={0.8} />
      <circle cx={c.x} cy={c.y} r={size * 0.3} fill={pressed ? "#5b5e64" : "#43464c"} stroke="#1c1d20" strokeWidth={0.8} />
      {interactive && (
        <circle
          cx={c.x} cy={c.y} r={size * 0.95} fill={INK.accent} fillOpacity={pressed ? 0.25 : 0.12}
          stroke={INK.accent} strokeWidth={1.2} strokeDasharray="3 2.4"
          role="button" aria-label="Hold the button" aria-pressed={pressed} tabIndex={0}
          style={{ cursor: "pointer", touchAction: "none" }}
          onPointerDown={(e) => { e.preventDefault(); alive?.onPress?.(true); }}
          onPointerUp={() => alive?.onPress?.(false)}
          onPointerLeave={() => alive?.onPress?.(false)}
          onPointerCancel={() => alive?.onPress?.(false)}
          onKeyDown={(e) => { if (e.key === " " || e.key === "Enter") { e.preventDefault(); alive?.onPress?.(true); } }}
          onKeyUp={() => alive?.onPress?.(false)}
        />
      )}
    </g>
  );
}

// ---------------------------------------------------------------------------
// Wires
// ---------------------------------------------------------------------------

/** A wire's number on a stage page, on a disc on its own run where the background is clear. */
function WireNumber({ wire, n, at: m, path }: { wire: WirePlacement; n: number; at: Point; path: Point[] }) {
  // Beside a short wire, a leader from the number to the wire.
  const on = nearestOnPath(path, m);
  const off = Math.hypot(on.x - m.x, on.y - m.y) > 3;
  return (
    <g>
      {off && <line x1={m.x} y1={m.y} x2={on.x} y2={on.y} stroke="#141917" strokeWidth={2.4} strokeLinecap="round" />}
      {off && <line x1={m.x} y1={m.y} x2={on.x} y2={on.y} stroke={wireHex(wire)} strokeWidth={1.2} strokeLinecap="round" />}
      <circle cx={m.x} cy={m.y} r={7.6} fill={INK.bench} opacity={0.85} />
      <circle cx={m.x} cy={m.y} r={5.4} fill={wireHex(wire)} stroke="#ffffff" strokeWidth={1.3} />
      <text x={m.x} y={m.y + 2.6} textAnchor="middle" style={{ font: "800 7.4px var(--font-plex-sans), system-ui, sans-serif", fill: wire.colour === "black" || wire.named === "purple" || wire.named === "brown" || wire.named === "green" || wire.named === "blue" ? "#ffffff" : "#141917" }}>{n}</text>
    </g>
  );
}

function Wire({ wire, current, dim, path }: { wire: WirePlacement; current: boolean; dim?: boolean; path?: Point[] }) {
  const pts = path ?? wirePath(wire);
  const d = roundedPath(pts, 7);
  const hex = wireHex(wire);
  const a = pts[0];
  const b = pts[pts.length - 1];
  return (
    <g opacity={dim ? 0.5 : 1}>
      {current && <path d={d} stroke={INK.accent} strokeWidth={9} fill="none" strokeLinecap="round" opacity={0.55} className="bb-glow" />}
      <path d={d} stroke="#00000040" strokeWidth={5.6} fill="none" strokeLinecap="round" transform="translate(0.8,1.2)" />
      {/* A thin dark outline, so a white or yellow wire reads on the cream board and a black one on the bench. */}
      <path d={d} stroke="#1b1916" strokeOpacity={0.9} strokeWidth={(current ? 4.6 : 3.8) + 1.5} fill="none" strokeLinecap="round" />
      <path d={d} stroke={hex} strokeWidth={current ? 4.6 : 3.8} fill="none" strokeLinecap="round" />
      <path d={d} stroke="#ffffff" strokeOpacity={wire.colour === "black" ? 0.22 : 0.28} strokeWidth={0.9} fill="none" strokeLinecap="round" />
      {[a, b].map((p, i) => (
        <g key={i}>
          <circle cx={p.x} cy={p.y} r={2.5} fill={hex} stroke="#00000066" strokeWidth={0.6} />
          <circle cx={p.x} cy={p.y} r={0.9} fill="#d9dde0" />
        </g>
      ))}
    </g>
  );
}

/** The board header pin whose strip holds `hole` (a wire end in the same five holes as the pin), or null. */
export function boardPinAt(hole: string, pins: readonly PlacedPin[]): PlacedPin | null {
  const h = parseHoleId(hole);
  if (h === null || isRailHole(h)) return null;
  for (const p of pins) {
    const q = parseHoleId(p.hole);
    if (q !== null && !isRailHole(q) && q.breadboard === h.breadboard && q.column === h.column && q.half === h.half) return p;
  }
  return null;
}

/**
 * A stage-page wire's ends in words where the drawing alone does not say:
 * an end in a board pin's strip is tagged with the pin ("D26"), and an end
 * outside this crop gets a tag at the crop's edge saying where the wire goes.
 */
function WireEnds({ wire, path, pins, camera, numbers, zones }: { wire: WirePlacement; path: Point[]; pins: PlacedPin[]; camera: Box; numbers: Point[]; zones: Box[] }) {
  // A pin tag is drawn once on the page: in the first crop that shows the end well inside it.
  const well = (p: Point, z: Box) => p.x > z.x + 6 && p.x < z.x + z.w - 6 && p.y > z.y + 6 && p.y < z.y + z.h - 6;
  const sameBox = (z: Box) => z.x === camera.x && z.y === camera.y && z.w === camera.w && z.h === camera.h;
  const mine = (p: Point) => {
    const first = zones.find((z) => well(p, z));
    return first === undefined ? well(p, camera) : sameBox(first);
  };
  const tags: { p: Point; text: string; edge: boolean }[] = [];
  const ends = [wire.from, wire.to];
  const exit = exitPoint(path, camera, 2);
  ends.forEach((hole, i) => {
    const pin = boardPinAt(hole, pins);
    const where = pin !== null ? `${pin.label} pin` : holeShortLabel(hole);
    if (exit !== null && exit.outsideEnd === i) tags.push({ p: exit.at, text: `to ${where}`, edge: true });
    else if (pin !== null && mine(path[i === 0 ? 0 : path.length - 1])) tags.push({ p: path[i === 0 ? 0 : path.length - 1], text: where, edge: false });
  });
  return (
    <g>
      {tags.map((t, k) => {
        const size = 5.2;
        const w = t.text.length * size * 0.6 + 5;
        const h = size + 3.4;
        // Keep the tag inside the crop, beside the end it names.
        const x = Math.min(Math.max(t.p.x - w / 2, camera.x + 1), camera.x + camera.w - w - 1);
        // Above the end, or below it near the crop's top (the row letters sit there).
        const above = t.p.y - h - 3.5 >= camera.y + 11;
        let y = Math.min(Math.max(t.p.y + (t.edge || !above ? 3.5 : -h - 3.5), camera.y + 11), camera.y + camera.h - h - 1);
        // Off any wire number: step down (or up at the bottom) until clear.
        const hits = (yy: number) => numbers.some((n) => n.x > x - 8 && n.x < x + w + 8 && n.y > yy - 8 && n.y < yy + h + 8);
        for (let k = 0; k < 4 && hits(y); k++) y = y + h + 9 > camera.y + camera.h ? y - h - 9 : y + h + 9;
        return (
          <g key={k}>
            <rect x={x} y={y} width={w} height={h} rx={2} fill={t.edge ? wireHex(wire) : "#13263b"} stroke="#ffffff" strokeWidth={0.6} />
            <text x={x + w / 2} y={y + h / 2 + size * 0.36} textAnchor="middle"
              style={{ font: `700 ${size}px var(--font-plex-sans), system-ui, sans-serif`, fill: t.edge && !["black", "purple", "brown", "green", "blue", "red"].includes(wire.named ?? wire.colour) ? "#141917" : "#ffffff" }}>{t.text}</text>
          </g>
        );
      })}
    </g>
  );
}

// ---------------------------------------------------------------------------
// Labels, probes, highlights
// ---------------------------------------------------------------------------

function Callout({ hole, away, camera, tone = "accent", text, prefer }: {
  hole: string; away: Point; camera: Box; tone?: "accent" | "red" | "black" | "ghost"; text?: string; prefer?: "up" | "down" | "side";
}) {
  const p = holeXY(hole);
  let dx = p.x - away.x;
  let dy = p.y - away.y;
  const len = Math.hypot(dx, dy);
  if (len < 1) { dx = 0; dy = -1; } else { dx /= len; dy /= len; }
  // Labels sit above or below the hole, never on top of the row it names.
  if (prefer === "up" || prefer === "down") { dy = prefer === "up" ? -1 : 1; dx *= 0.35; }
  else if (Math.abs(dy) < 0.5) { dy = -1; dx *= 0.35; }
  const label = text ?? holeShortLabel(hole);
  const w = 4 + label.length * 3.65;
  let lx = p.x + dx * 9;
  let ly = p.y + Math.sign(dy) * 11;
  if (prefer === "side") {
    // Beside the hole, level with its row: to the right unless that leaves the view.
    const right = p.x + w + 10 < camera.x + camera.w;
    lx = p.x + (right ? 1 : -1) * (w / 2 + 8);
    ly = p.y;
  }
  // Keep the label inside the view.
  lx = Math.min(Math.max(lx, camera.x + w / 2 + 1.5), camera.x + camera.w - w / 2 - 1.5);
  ly = Math.min(Math.max(ly, camera.y + 16), camera.y + camera.h - 6);
  const fill = tone === "red" ? "#d8392b" : tone === "black" ? "#1b1b1b" : tone === "ghost" ? "#151a18" : INK.accent;
  const ink = tone === "accent" ? INK.accentInk : "#ffffff";
  const ring = tone === "ghost" ? INK.accent : fill;
  const ex = prefer === "side" ? lx + (lx > p.x ? -w / 2 : w / 2) : lx;
  const ey = prefer === "side" ? ly : ly + (ly > p.y ? -4.6 : 4.6);
  const ll = Math.hypot(ex - p.x, ey - p.y) || 1;
  return (
    <g className="bb-callout">
      <circle cx={p.x} cy={p.y} r={4.3} fill="none" stroke={ring} strokeWidth={1.4}
        strokeDasharray={tone === "ghost" ? "2 1.6" : undefined} />
      {ll > 5 && <line x1={p.x + ((ex - p.x) / ll) * 4.3} y1={p.y + ((ey - p.y) / ll) * 4.3} x2={ex} y2={ey} stroke={ring} strokeWidth={0.9} />}
      <rect x={lx - w / 2} y={ly - 4.6} width={w} height={9.2} rx={2.4} fill={fill}
        stroke={tone === "ghost" ? INK.accent : "#00000030"} strokeWidth={0.7} />
      <text x={lx} y={ly + 2.1} className="bb-callout-text" fill={tone === "ghost" ? INK.accent : ink}>{label}</text>
    </g>
  );
}

function Probe({ hole, colour }: { hole: string; colour: "red" | "black" }) {
  const p = holeXY(hole);
  const hex = colour === "red" ? "#e0372a" : "#151515";
  return (
    <g>
      <circle cx={p.x} cy={p.y} r={5.6} fill={hex} opacity={0.22} className="bb-glow" />
      <circle cx={p.x} cy={p.y} r={3.3} fill={hex} stroke="#ffffff" strokeWidth={1.1} />
    </g>
  );
}

function SuspectMark({ suspect, guide, pins, scene }: { suspect: Suspect; guide: BuildGuide; pins: PlacedPin[]; scene: SceneState }) {
  if (suspect.kind === "rail") {
    const h = parseHoleId(suspect.hole);
    if (h === null || !isRailHole(h)) return null;
    const x = railX(h.breadboard, h.rail);
    const y = columnY(h.index);
    return (
      <g className="bb-glow">
        <rect x={x - 6} y={y - 30} width={12} height={60} rx={4} fill="none" stroke={INK.accent} strokeWidth={1.8} strokeDasharray="4 3" />
        <line x1={x - 9} x2={x + 9} y1={y} y2={y} stroke={INK.accent} strokeWidth={2.2} />
      </g>
    );
  }
  const pts = suspectPointsIn(suspect, scene, guide, pins);
  if (pts.length === 0) return null;
  if (suspect.kind === "wire") {
    return <path d={roundedPath(pts, 7)} stroke={INK.accent} strokeWidth={10} fill="none" strokeLinecap="round"
      strokeDasharray="5 4" opacity={0.9} className="bb-glow" />;
  }
  const xs = pts.map((p) => p.x);
  const ys = pts.map((p) => p.y);
  const pad = 7;
  return (
    <rect x={Math.min(...xs) - pad} y={Math.min(...ys) - pad} width={Math.max(...xs) - Math.min(...xs) + 2 * pad}
      height={Math.max(...ys) - Math.min(...ys) + 2 * pad} rx={6} fill="none" stroke={INK.accent} strokeWidth={1.8}
      strokeDasharray="5 3.5" className="bb-glow" />
  );
}

/** Row letters pinned to the top of a zoomed view, so the row is always readable. */
function StickyRows({ grid, camera }: { grid: BreadboardGrid; camera: Box }) {
  if (camera.y < columnY(1) - 1.2 * PITCH) return null;
  const y = camera.y + 5.5;
  const items: ReactNode[] = [];
  for (const board of grid.breadboards) {
    for (const c of ROWS) {
      const x = rowX(board, c);
      if (x < camera.x + 2 || x > camera.x + camera.w - 2) continue;
      items.push(<text key={`${board}${c}`} x={x} y={y + 1.7} className="bb-sticky">{c}</text>);
    }
  }
  if (items.length === 0) return null;
  return (
    <g>
      <rect x={camera.x} y={camera.y} width={camera.w} height={9} fill={INK.board} opacity={0.92} />
      <line x1={camera.x} x2={camera.x + camera.w} y1={camera.y + 9} y2={camera.y + 9} stroke={INK.boardEdge} strokeWidth={0.6} />
      {items}
    </g>
  );
}

// ---------------------------------------------------------------------------
// The view
// ---------------------------------------------------------------------------

const STYLE = `
.bb-col{font:600 4.6px var(--font-plex-mono),ui-monospace,monospace;fill:${INK.printStrong};text-anchor:middle}
.bb-row{font:500 3.1px var(--font-plex-mono),ui-monospace,monospace;fill:${INK.print};text-anchor:middle}
.bb-row5{font-weight:700;fill:${INK.printStrong}}
.bb-rail{font:700 6px var(--font-plex-sans),system-ui,sans-serif;text-anchor:middle}
.bb-sticky{font:700 5px var(--font-plex-mono),ui-monospace,monospace;fill:${INK.printStrong};text-anchor:middle}
.dk-pin{font:600 5.8px var(--font-plex-mono),ui-monospace,monospace;fill:${INK.silk}}
.dk-mod{font:700 6px var(--font-plex-sans),system-ui,sans-serif;fill:#3a3d42;text-anchor:middle}
.dk-mod-small{font:500 3.6px var(--font-plex-sans),system-ui,sans-serif;fill:#4a4e55;text-anchor:middle}
.dk-end{font:600 4px var(--font-plex-sans),system-ui,sans-serif;fill:${INK.silk};text-anchor:middle;opacity:.85}
.dk-tiny{font:600 3.2px var(--font-plex-sans),system-ui,sans-serif;fill:${INK.silk};text-anchor:middle}
.gp-pin{font:700 4.6px var(--font-plex-mono),ui-monospace,monospace;fill:#eef0e8}
.part-mark{font:800 7px var(--font-plex-sans),system-ui,sans-serif;fill:#b3261b;text-anchor:middle}
.bb-callout-text{font:700 6px var(--font-plex-mono),ui-monospace,monospace;text-anchor:middle}
.bb-cam{transition:transform 480ms cubic-bezier(.3,.7,.2,1)}
@keyframes bbPulse{0%,100%{opacity:1}50%{opacity:.45}}
.bb-glow{animation:bbPulse 1.6s ease-in-out infinite}
@media (prefers-reduced-motion: reduce){.bb-glow{animation:none}.bb-cam{transition:none}}
`;

export function BreadboardView(props: BreadboardViewProps) {
  const { guide, profile, library, scene, callouts, overlay, alive, camera, frame, overview, title, onHoleTap, emphasis, extra, numberZones } = props;
  const faintPart = (ref: string) => emphasis !== undefined && !emphasis.parts.includes(ref);
  const detail = overview === undefined;
  const uid = useId().replace(/:/g, "");
  const clipId = `bb-frame-${uid}`;
  const blurId = `bb-blur-${uid}`;
  const fadeId = `bb-fade-${uid}`;
  const fadeBlurId = `bb-fadeblur-${uid}`;
  const grid = gridOf(profile);
  const pins = scene.devkit === null ? [] : placeDevkit(profile, scene.devkit);
  const used = new Set<string>([
    ...pins.map((p) => p.hole),
    ...scene.parts.flatMap((p) => p.legs.map((l) => l.hole)),
    ...scene.wires.flatMap((w) => [w.from, w.to]),
  ]);
  const cur = scene.current;
  const scale = frame.w / camera.w;
  const camStyle: CSSProperties = {
    transform: `scale(${scale}) translate(${-camera.x}px, ${-camera.y}px)`,
    transformOrigin: "0 0",
  };

  // Points of what this screen adds; labels point away from them.
  const focusPts: Point[] = [];
  if (cur?.kind === "part") {
    const p = scene.parts.find((x) => x.ref === cur.ref);
    if (p !== undefined) focusPts.push(...p.legs.map((l) => holeXY(l.hole)));
  } else if (cur?.kind === "wire") {
    const w = scene.wires.find((x) => x.id === cur.id);
    if (w !== undefined) focusPts.push(...wirePath(w));
  }
  const allCallouts = [...callouts, ...(overlay?.callouts ?? [])];
  const away = centroid(focusPts.length > 0 ? focusPts : allCallouts.map(holeXY));

  const devkitB = pins.length > 0 ? devkitBox(pins, profile) : null;

  const partBody = (p: PartPlacement) => {
    const isCur = cur?.kind === "part" && cur.ref === p.ref;
    const kind = library.partCards.get(p.part)?.card.interface;
    const k = kind as { passive_kind?: string; load_kind?: string; type?: string } | undefined;
    if (k?.passive_kind === "resistor") return <Resistor part={p} guide={guide} library={library} current={isCur} />;
    if (k?.load_kind === "led") return <Led part={p} guide={guide} library={library} current={isCur} on={alive?.ledOn ?? false} blurId={blurId} />;
    const card = library.partCards.get(p.part)?.card;
    if (familyOf(card) !== null) return <FamilyPart part={p} guide={guide} library={library} current={isCur} detail={detail} layer="body" />;
    if (card !== undefined && heldJoins(card).length > 0 && p.legs.length === 4) {
      return <Button part={p} current={isCur} alive={p.ref === guide.alive?.buttonRef ? alive : undefined} />;
    }
    return <GenericPart part={p} library={library} current={isCur} name={p.name ?? card?.identity.name.split(/,| \(/)[0] ?? p.ref} layer="body" />;
  };
  const wireNo = new Map((emphasis?.wires ?? []).map((id, i) => [id, i + 1]));
  const cutByCamera = (p: PartPlacement): boolean => {
    const b = bodyBox(p, guide, library);
    return b !== null && (b.x < camera.x || b.y < camera.y || b.x + b.w > camera.x + camera.w || b.y + b.h > camera.y + camera.h);
  };
  // Wires go round the bodies they would cross; numbers sit where the background is clear.
  const bodies = scene.parts.map((p) => bodyBox(p, guide, library)).filter((b): b is Box => b !== null);
  const lanes = lanesOf(grid, [...used]);
  const paths = new Map<string, Point[]>();
  for (const w of scene.wires) {
    const base = wirePath(w);
    paths.set(w.id, base.length === 2 ? routeWire(base[0], base[1], bodies, 0.55 * PITCH, [...paths.values()], lanes) : base);
  }
  const numberAt = new Map<string, Point>();
  if (detail) {
    for (const w of scene.wires.filter((x) => wireNo.has(x.id))) {
      const others = scene.wires.filter((x) => x.id !== w.id).map((x) => paths.get(x.id) ?? []);
      // Pin tags sit beside a body: keep numbers a hole's width further off.
      const roomy = bodies.map((b) => ({ x: b.x - PITCH, y: b.y - 0.4 * PITCH, w: b.w + 2 * PITCH, h: b.h + 0.8 * PITCH }));
      numberAt.set(w.id, labelSpot(paths.get(w.id) ?? wirePath(w), 7, roomy, [...numberAt.values()], others, numberZones ?? [camera]));
    }
  }

  const content = (
    <>
      {(scene.boards || overview !== undefined) && grid.breadboards.map((b) => (
        <g key={b} className={cur?.kind === "boards" ? "bb-glow-soft" : undefined}>
          <Board grid={grid} board={b} usedHoles={used} detail={detail} />
        </g>
      ))}
      {cur?.kind === "boards" && grid.breadboards.map((b) => {
        const box = boardBox(grid, b);
        return <rect key={b} x={box.x + 2} y={box.y + 2} width={box.w - 4} height={box.h - 4} rx={4}
          fill="none" stroke={INK.accent} strokeWidth={2.4} className="bb-glow" />;
      })}
      {/* A part this crop cuts fades out toward the crop's edge, so it never looks cut; parts placed earlier are faint. */}
      {scene.parts.map((p) => (
        <g key={p.ref} opacity={faintPart(p.ref) ? 0.4 : 1} mask={emphasis !== undefined && cutByCamera(p) ? `url(#${fadeId})` : undefined}>{partBody(p)}</g>
      ))}
      {pins.length > 0 && (
        <g mask={emphasis !== undefined && emphasis.board !== true ? `url(#${fadeId})` : undefined}>
          <Devkit pins={pins} profile={profile} current={cur?.kind === "devkit"} usbPlugged={scene.usbPlugged} detail={detail} pulse={false} />
        </g>
      )}
      {scene.usbPlugged && pins.length > 0 && <UsbCable pins={pins} profile={profile} current={cur?.kind === "usb"} />}
      {scene.wires.map((w) => (
        <Wire key={w.id} wire={w} path={paths.get(w.id)} current={cur?.kind === "wire" && cur.id === w.id}
          dim={(overlay?.suspect !== undefined && !(overlay.suspect.kind === "wire" && overlay.suspect.id === w.id)) || (emphasis !== undefined && !wireNo.has(w.id))} />
      ))}
      {detail && scene.wires.filter((w) => wireNo.has(w.id)).map((w) => (
        <WireEnds key={`e-${w.id}`} wire={w} path={paths.get(w.id) ?? wirePath(w)} pins={pins} camera={camera} numbers={[...numberAt.values()]} zones={numberZones ?? [camera]} />
      ))}
      {detail && scene.wires.filter((w) => wireNo.has(w.id)).map((w) => <WireNumber key={`n-${w.id}`} wire={w} n={wireNo.get(w.id) ?? 0} at={numberAt.get(w.id) ?? wirePath(w)[0]} path={paths.get(w.id) ?? wirePath(w)} />)}
      {detail && scene.parts.filter((p) => familyOf(library.partCards.get(p.part)?.card) !== null).map((p) => (
        <FamilyPart key={`${p.ref}-labels`} part={p} guide={guide} library={library} current={false} detail={detail} layer="labels" />
      ))}
      {detail && scene.parts.filter((p) => isGeneric(p, library)).map((p) => (
        <GenericPart key={`${p.ref}-labels`} part={p} library={library} current={false}
          name={p.name ?? library.partCards.get(p.part)?.card.identity.name.split(/,| \(/)[0] ?? p.ref} layer="labels" />
      ))}
      {detail && overlay?.suspect !== undefined && <SuspectMark suspect={overlay.suspect} guide={guide} pins={pins} scene={scene} />}
      {detail && overlay?.probes?.red != null && <Probe hole={overlay.probes.red} colour="red" />}
      {detail && overlay?.probes?.black != null && <Probe hole={overlay.probes.black} colour="black" />}
      {detail && callouts.map((h) => <Callout key={`c-${h}`} hole={h} away={away} camera={camera} />)}
      {detail && overlay?.suspect === undefined && overlay?.probes?.red != null && <Callout hole={overlay.probes.red} away={away} camera={camera} prefer="up" tone="red" text={`red ${probeLabel(overlay.probes.red, pins)}`} />}
      {detail && overlay?.suspect === undefined && overlay?.probes?.black != null && <Callout hole={overlay.probes.black} away={away} camera={camera} prefer="down" tone="black" text={`black ${probeLabel(overlay.probes.black, pins)}`} />}
      {detail && overlay?.shouldBe !== undefined && (
        <Callout hole={overlay.shouldBe} away={holeXY(overlay.shouldBe)} camera={camera} prefer="side" tone="ghost"
          text={`should be ${holeShortLabel(overlay.shouldBe)}`} />
      )}
      {detail && cur?.kind === "devkit" && devkitB !== null && (
        <>
          <OrientationTag x={devkitB.x + devkitB.w / 2} y={devkitB.y - 9} text="Antenna end, toward row 1" />
          <OrientationTag x={devkitB.x + devkitB.w / 2} y={devkitB.y + devkitB.h + 28} text="USB end, toward you" />
        </>
      )}
      {detail && camera.w < sceneBox(grid).w * 0.8 && <StickyRows grid={grid} camera={camera} />}
      {overview !== undefined && (
        <rect x={overview.camera.x} y={overview.camera.y} width={overview.camera.w} height={overview.camera.h}
          fill={INK.accent} fillOpacity={0.12} stroke={INK.accent} strokeWidth={5} rx={4} />
      )}
    </>
  );

  return (
    <svg
      viewBox={`0 0 ${frame.w} ${frame.h}`}
      width="100%"
      height="100%"
      preserveAspectRatio="xMidYMid meet"
      role="img"
      aria-label={title ?? `Breadboard drawing for ${guide.title}`}
      style={{ display: "block", cursor: onHoleTap !== undefined ? "crosshair" : undefined }}
      onClick={
        onHoleTap === undefined
          ? undefined
          : (e) => {
              const r = e.currentTarget.getBoundingClientRect();
              const s = Math.min(r.width / frame.w, r.height / frame.h);
              const fx = (e.clientX - r.left - (r.width - frame.w * s) / 2) / s;
              const fy = (e.clientY - r.top - (r.height - frame.h * s) / 2) / s;
              const hole = nearestHole(grid, { x: camera.x + fx / scale, y: camera.y + fy / scale });
              if (hole !== null) onHoleTap(hole);
            }
      }
    >
      <style>{STYLE}</style>
      <defs>
        <filter id={blurId} x="-50%" y="-50%" width="200%" height="200%">
          <feGaussianBlur stdDeviation="6" />
        </filter>
      </defs>
      <rect x={0} y={0} width={frame.w} height={frame.h} fill={INK.bench} />
      <clipPath id={clipId}><rect x={0} y={0} width={frame.w} height={frame.h} /></clipPath>
      <g clipPath={`url(#${clipId})`}><g className="bb-cam" style={camStyle}>
        {emphasis !== undefined && (
          <defs>
            <filter id={fadeBlurId} x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation={0.7 * PITCH} /></filter>
            <mask id={fadeId} maskUnits="userSpaceOnUse" x={camera.x - PITCH} y={camera.y - PITCH} width={camera.w + 2 * PITCH} height={camera.h + 2 * PITCH}>
              <rect x={camera.x + 1.2 * PITCH} y={camera.y + 1.2 * PITCH} width={Math.max(0, camera.w - 2.4 * PITCH)} height={Math.max(0, camera.h - 2.4 * PITCH)} fill="#ffffff" filter={`url(#${fadeBlurId})`} />
            </mask>
          </defs>
        )}
        {content}{extra}</g></g>
          </svg>
  );
}

function probeLabel(hole: string, pins: PlacedPin[]): string {
  const pin = pins.find((p) => p.hole === hole);
  return pin !== undefined ? `${pin.label} pin` : holeShortLabel(hole);
}

function OrientationTag({ x, y, text }: { x: number; y: number; text: string }) {
  const w = 6 + text.length * 3.1;
  return (
    <g>
      <rect x={x - w / 2} y={y - 5} width={w} height={10} rx={5} fill={INK.accent} />
      <text x={x} y={y + 2} style={{ font: "700 5.4px var(--font-plex-sans), system-ui, sans-serif", fill: INK.accentInk, textAnchor: "middle" }}>{text}</text>
    </g>
  );
}
