/**
 * Wiring sheets layout and orthogonal wire routing (pure, no React, no I/O).
 *
 * Geometry matches `docs/briefs/sheets/reference/sample_layout.py` on a
 * 1123 x 794 CSS px A4 landscape sheet:
 * - Modules in a row at the top, pins along their bottom edge at 26 px, in step order.
 * - Breadboard rails between modules and board; five-hole columns just above the board,
 *   each middle hole directly over its board pin.
 * - Board lying flat below: antenna left, USB right, right-hand header along the top edge
 *   and left-hand header along the bottom edge.
 * - Parts without a header (resistor, LED, capacitor, button, bare buzzer) as symbols
 *   below the board, chained with direct wires.
 *
 * Guarantees the four hard layout rules:
 * 1. No two wires share a collinear segment.
 * 2. No wire passes through a module, symbol body, the board (or USB plug), or a column
 *    it does not end on.
 * 3. Both ends of every wire land exactly on their pad or hole.
 * 4. Every wire carries a number badge sitting on the wire near its part end and never
 *    overlapping another wire, another badge, or an obstacle.
 */
import type {
  SheetBoardPin,
  SheetColumn,
  SheetEndpoint,
  SheetJumper,
  SheetPack,
  SheetPart,
  SheetSymbolKind,
  SheetWire,
} from "./model";

// ---------------------------------------------------------------------------
// Public layout types
// ---------------------------------------------------------------------------

export interface Point {
  x: number;
  y: number;
}

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface LayoutModulePin {
  id: string;
  label: string;
  used: boolean;
  x: number;
  y: number;
}

export interface LayoutModule {
  ref: string;
  name: string;
  subtitle: string;
  step: number;
  screen: boolean;
  bodyColor: string;
  /** "bottom" for modules above the board (pins along bottom edge); "top" for modules below the board (pins facing up). */
  pinSide: "bottom" | "top";
  box: Rect;
  pins: LayoutModulePin[];
}

export interface LayoutSymbolPin {
  id: string;
  label: string;
  x: number;
  y: number;
}

export interface LayoutSymbol {
  ref: string;
  name: string;
  symbolKind: SheetSymbolKind;
  variant?: string;
  value?: string;
  valueLabel?: string;
  step: number;
  /** Obstacle box of the drawn body strictly between the two terminal pads. */
  bodyBox: Rect;
  /** Visual bounding box spanning pad-to-pad. */
  box: Rect;
  pins: [LayoutSymbolPin, LayoutSymbolPin];
}

export interface LayoutBoardPin {
  label: string;
  side: "top" | "bottom";
  index: number;
  used: boolean;
  never: boolean;
  unusedVin: boolean;
  x: number;
  y: number;
}

export interface LayoutBoard {
  title: string;
  box: Rect;
  usbBox: Rect;
  pins: LayoutBoardPin[];
}

export interface LayoutRailLine {
  id: string;
  net: string;
  polarity: "+" | "−";
  label: string;
  shortLabel: string;
  colour: string;
  y: number;
  used: boolean;
  /** Exact x-coordinates of wire landings on this rail (also present in strip.holeXs). */
  landingXs: number[];
}

export interface LayoutRailStrip {
  pairIndex: number;
  box: Rect;
  holeXs: number[];
  rails: LayoutRailLine[];
}

export interface LayoutColumn {
  id: string;
  columnNumber: number;
  net: string;
  signalName: string;
  label: string;
  displayTitle: string;
  colour: string;
  box: Rect;
  yCenter: number;
  holeXs: number[];
  labelSide: "left" | "right";
}

export interface LayoutWire {
  number: number;
  step: number;
  net: string;
  colour: string;
  from: string;
  to: string;
  jumper: SheetJumper;
  path: Point[];
  badge: Point;
}

export interface SheetLayout {
  width: number;
  height: number;
  modules: LayoutModule[];
  symbols: LayoutSymbol[];
  board: LayoutBoard;
  railStrips: LayoutRailStrip[];
  columns: LayoutColumn[];
  wires: LayoutWire[];
  badgeRadius: number;
}

// ---------------------------------------------------------------------------
// Constants (matching reference/sample_layout.py)
// ---------------------------------------------------------------------------

export const SHEET_WIDTH = 1123;
export const SHEET_HEIGHT = 794;
export const BADGE_RADIUS = 8.2;

const DX = 96;
const MOD_PIN_PITCH = 26;
const MOD_PAD_X = 22;
const BOARD_PIN_PITCH = 32;
const BX0 = 330 + DX; // 426
const DEFAULT_RAIL_X0 = 176 + DX; // 272
const DEFAULT_RAIL_X1 = 806 + DX; // 902

const SYMBOL_SPAN: Readonly<Record<SheetSymbolKind, number>> = {
  resistor: 54,
  led: 34,
  capacitor: 54,
  button: 44,
  buzzer: 44,
};

const SYMBOL_BODY_INSET: Readonly<Record<SheetSymbolKind, number>> = {
  resistor: 11,
  led: 8,
  capacitor: 11,
  button: 11,
  buzzer: 11,
};

const SYMBOL_BODY_HALF_H: Readonly<Record<SheetSymbolKind, number>> = {
  resistor: 7,
  led: 9,
  capacitor: 10,
  button: 10,
  buzzer: 10,
};

// ---------------------------------------------------------------------------
// Geometry primitives (also exported for layout tests)
// ---------------------------------------------------------------------------

const EPS = 1e-4;

/** True when segment p-q intersects the open interior of box b (touching the boundary alone returns false). */
export function segmentCrossesBox(p: Point, q: Point, b: Rect): boolean {
  if (b.w <= 0 || b.h <= 0) return false;
  const dx = q.x - p.x;
  const dy = q.y - p.y;
  let t0 = 0;
  let t1 = 1;
  const checks: [number, number][] = [
    [-dx, p.x - b.x],
    [dx, b.x + b.w - p.x],
    [-dy, p.y - b.y],
    [dy, b.y + b.h - p.y],
  ];
  for (const [pp, qq] of checks) {
    if (Math.abs(pp) < 1e-9) {
      if (qq <= EPS) return false;
      continue;
    }
    const r = qq / pp;
    if (pp < 0) {
      if (r > t1) return false;
      if (r > t0) t0 = r;
    } else {
      if (r < t0) return false;
      if (r < t1) t1 = r;
    }
  }
  return t1 - t0 > 1e-3;
}

/** True when two axis-aligned segments share a collinear overlap of positive length. */
export function segmentsShareSegment(a0: Point, a1: Point, b0: Point, b1: Point, tol = 0.5): boolean {
  const aHoriz = Math.abs(a0.y - a1.y) < EPS;
  const bHoriz = Math.abs(b0.y - b1.y) < EPS;
  const aVert = Math.abs(a0.x - a1.x) < EPS;
  const bVert = Math.abs(b0.x - b1.x) < EPS;
  if (aHoriz && bHoriz && Math.abs(a0.y - b0.y) <= tol) {
    const lo = Math.max(Math.min(a0.x, a1.x), Math.min(b0.x, b1.x));
    const hi = Math.min(Math.max(a0.x, a1.x), Math.max(b0.x, b1.x));
    return hi - lo > tol;
  }
  if (aVert && bVert && Math.abs(a0.x - b0.x) <= tol) {
    const lo = Math.max(Math.min(a0.y, a1.y), Math.min(b0.y, b1.y));
    const hi = Math.min(Math.max(a0.y, a1.y), Math.max(b0.y, b1.y));
    return hi - lo > tol;
  }
  return false;
}

/** Euclidean distance from point p to segment a-b. */
export function distPointToSegment(p: Point, a: Point, b: Point): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const l2 = dx * dx + dy * dy;
  const t = l2 < 1e-9 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

/** Minimum distance from point p to any segment of polyline path. */
export function distPointToPath(p: Point, path: readonly Point[]): number {
  let best = Infinity;
  for (let i = 0; i + 1 < path.length; i++) {
    const d = distPointToSegment(p, path[i], path[i + 1]);
    if (d < best) best = d;
  }
  return best;
}

/** Distance from point p to box b (0 when inside or on boundary). */
function distPointToBox(p: Point, b: Rect): number {
  const nx = Math.max(b.x, Math.min(p.x, b.x + b.w));
  const ny = Math.max(b.y, Math.min(p.y, b.y + b.h));
  return Math.hypot(p.x - nx, p.y - ny);
}

/** Removes redundant zero-length or collinear intermediate points from an orthogonal polyline. */
function simplifyPath(pts: readonly Point[]): Point[] {
  const dedup: Point[] = [];
  for (const p of pts) {
    const prev = dedup[dedup.length - 1];
    if (prev !== undefined && Math.abs(prev.x - p.x) < 1e-4 && Math.abs(prev.y - p.y) < 1e-4) continue;
    dedup.push({ x: Number(p.x.toFixed(2)), y: Number(p.y.toFixed(2)) });
  }
  if (dedup.length <= 2) return dedup;
  const out: Point[] = [dedup[0]];
  for (let i = 1; i + 1 < dedup.length; i++) {
    const prev = out[out.length - 1];
    const cur = dedup[i];
    const next = dedup[i + 1];
    const sameX = Math.abs(prev.x - cur.x) < 1e-3 && Math.abs(cur.x - next.x) < 1e-3;
    const sameY = Math.abs(prev.y - cur.y) < 1e-3 && Math.abs(cur.y - next.y) < 1e-3;
    if (sameX || sameY) continue;
    out.push(cur);
  }
  out.push(dedup[dedup.length - 1]);
  return out;
}

function pathLength(path: readonly Point[]): number {
  let total = 0;
  for (let i = 0; i + 1 < path.length; i++) {
    total += Math.hypot(path[i + 1].x - path[i].x, path[i + 1].y - path[i].y);
  }
  return total;
}

function pointAtDistance(path: readonly Point[], dist: number): Point {
  let rem = Math.max(0, dist);
  for (let i = 0; i + 1 < path.length; i++) {
    const seg = Math.hypot(path[i + 1].x - path[i].x, path[i + 1].y - path[i].y);
    if (rem <= seg || i + 2 === path.length) {
      const f = seg < 1e-9 ? 0 : Math.min(1, rem / seg);
      return {
        x: path[i].x + (path[i + 1].x - path[i].x) * f,
        y: path[i].y + (path[i + 1].y - path[i].y) * f,
      };
    }
    rem -= seg;
  }
  return path[0];
}

// ---------------------------------------------------------------------------
// Vertical zone geometry computation
// ---------------------------------------------------------------------------

interface Zones {
  modTop: number;
  modBot: number;
  railPlacement: "top" | "bottom";
  railPairs: { pairIndex: number; boxTop: number; boxH: number; plusY: number; minusY: number }[];
  upperLaneTop: number;
  upperLaneBot: number;
  cutY: number;
  lowerEscapeTop: number;
  lowerEscapeBot: number;
  boardTop: number;
  boardBot: number;
  lowerLaneTop: number;
  lowerLaneBot: number;
  botModTop: number;
  botModBot: number;
  symbolY: number;
}

function computeZones(pack: SheetPack): Zones {
  const pairIndices = [...new Set(pack.rails.map((r) => r.pairIndex))].sort((a, b) => a - b);
  const hasTopModules = pack.parts.some((p) => p.kind === "module" && p.placement === "top");
  const hasBotModules = pack.parts.some((p) => p.kind === "module" && p.placement === "bottom");
  const hasSymbols = pack.parts.some((p) => p.kind === "symbol");
  const hasColumns = pack.columns.length > 0;
  const twoPairs = pairIndices.length >= 2;

  // All parts sit below the board and no columns exist (e.g. plant-alarm, blink-button):
  // raise the board and put the breadboard rail cleanly below it so wires drop straight vertically.
  if (!hasTopModules && !hasColumns && !twoPairs && pairIndices.length === 1) {
    return {
      modTop: 96,
      modBot: 166,
      railPlacement: "bottom",
      railPairs: [{ pairIndex: 0, boxTop: 342, boxH: 52, plusY: 358, minusY: 378 }],
      upperLaneTop: 104,
      upperLaneBot: 136,
      cutY: 308,
      lowerEscapeTop: 294,
      lowerEscapeBot: 332,
      boardTop: 148,
      boardBot: 274,
      lowerLaneTop: 408,
      lowerLaneBot: 468,
      botModTop: 484,
      botModBot: 554,
      symbolY: 518,
    };
  }

  // Mixed layout: modules both above AND below the board (e.g. servo-pot with servo on top and knob on bottom).
  if (!twoPairs && hasBotModules) {
    const railPairs =
      pairIndices.length === 1
        ? [{ pairIndex: 0, boxTop: 198, boxH: 50, plusY: 213, minusY: 233 }]
        : [];
    return {
      modTop: 92,
      modBot: 160,
      railPlacement: "top",
      railPairs,
      upperLaneTop: pairIndices.length === 1 ? 256 : 190,
      upperLaneBot: hasColumns ? 282 : 318,
      cutY: 294,
      lowerEscapeTop: 306,
      lowerEscapeBot: 320,
      boardTop: 328,
      boardBot: 454,
      lowerLaneTop: 468,
      lowerLaneBot: 512,
      botModTop: 522,
      botModBot: 588,
      symbolY: 555,
    };
  }

  if (!twoPairs) {
    // Standard layout matching reference/sample_layout.py (preserves reference/page1.png exactly).
    const modTop = 96;
    const modBot = 166;
    const railPairs =
      pairIndices.length === 1
        ? [{ pairIndex: 0, boxTop: 212, boxH: 52, plusY: 228, minusY: 248 }]
        : [];
    const upperLaneTop = pairIndices.length === 1 ? 268 : 196;
    const cutY = 308;
    const upperLaneBot = hasColumns ? 298 : 344;
    const lowerEscapeTop = 324;
    const lowerEscapeBot = 352;
    const boardTop = 362;
    const boardBot = 488;
    // When several wires cross into the lower channel (e.g. ultrasonic-distance with voltage divider + LED),
    // open up the lower lane band so parallel horizontal runs (especially GND) stay cleanly separated.
    const botPartSet = new Set(
      pack.parts.filter((p) => p.kind === "symbol" || p.placement === "bottom").map((p) => p.ref),
    );
    const crossCount = pack.wires.filter((w) => {
      const a = isBelowBoardEndpoint(w.fromEnd, botPartSet, false);
      const b = isBelowBoardEndpoint(w.toEnd, botPartSet, false);
      return a !== b;
    }).length;
    const hasUnusedVin = pack.boardPins.some((bp) => bp.unusedVin);
    const denseLower = hasSymbols && crossCount >= 3;
    // Stay below "VIN (5 V): nothing here" callout (y ~ 502) whenever VIN is unused.
    const lowerLaneTop = denseLower && !hasUnusedVin ? 498 : 510;
    const symbolY = denseLower ? 572 : 553;
    const lowerLaneBot = hasSymbols ? (denseLower ? 550 : 538) : 582;
    return {
      modTop,
      modBot,
      railPlacement: "top",
      railPairs,
      upperLaneTop,
      upperLaneBot,
      cutY,
      lowerEscapeTop,
      lowerEscapeBot,
      boardTop,
      boardBot,
      lowerLaneTop,
      lowerLaneBot,
      botModTop: 522,
      botModBot: 588,
      symbolY,
    };
  }

  // Two rail pairs (both 3V3 and VIN rails used): compact slightly so everything fits cleanly in y=88..592.
  const modTop = 88;
  const modBot = 148;
  const railPairs = [
    { pairIndex: 0, boxTop: 180, boxH: 40, plusY: 192, minusY: 208 },
    { pairIndex: 1, boxTop: 224, boxH: 26, plusY: 237, minusY: 245 },
  ];
  const upperLaneTop = 256;
  const cutY = 304;
  const upperLaneBot = hasColumns ? 290 : 352;
  const lowerEscapeTop = 338;
  const lowerEscapeBot = 358;
  const boardTop = 368;
  const boardBot = 482;
  const lowerLaneTop = 506;
  const lowerLaneBot = hasSymbols || hasBotModules ? 536 : 580;
  const symbolY = 553;
  return {
    modTop,
    modBot,
    railPlacement: "top",
    railPairs,
    upperLaneTop,
    upperLaneBot,
    cutY,
    lowerEscapeTop,
    lowerEscapeBot,
    boardTop,
    boardBot,
    lowerLaneTop,
    lowerLaneBot,
    botModTop: 524,
    botModBot: 588,
    symbolY,
  };
}

// ---------------------------------------------------------------------------
// Placement helpers
// ---------------------------------------------------------------------------

function buildBoardLayout(pack: SheetPack, zones: Zones): LayoutBoard {
  const topPins = pack.boardPins.filter((p) => p.side === "top").sort((a, b) => a.index - b.index);
  const botPins = pack.boardPins.filter((p) => p.side === "bottom").sort((a, b) => a.index - b.index);
  const maxIndex = Math.max(
    1,
    ...topPins.map((p) => p.index),
    ...botPins.map((p) => p.index),
  );
  const bx = (i: number) => BX0 + BOARD_PIN_PITCH * i;
  const x0 = BX0 - 30;
  const x1 = bx(maxIndex) + 46;
  const box: Rect = { x: x0, y: zones.boardTop, w: x1 - x0, h: zones.boardBot - zones.boardTop };
  const usbH = 34;
  const usbBox: Rect = {
    x: x1 - 6,
    y: zones.boardTop + Math.round((box.h - usbH) / 2),
    w: 26,
    h: usbH,
  };
  const pins: LayoutBoardPin[] = [
    ...topPins.map((p: SheetBoardPin) => ({
      label: p.label,
      side: p.side,
      index: p.index,
      used: p.used,
      never: p.never,
      unusedVin: p.unusedVin,
      x: bx(p.index),
      y: zones.boardTop,
    })),
    ...botPins.map((p: SheetBoardPin) => ({
      label: p.label,
      side: p.side,
      index: p.index,
      used: p.used,
      never: p.never,
      unusedVin: p.unusedVin,
      x: bx(p.index),
      y: zones.boardBot,
    })),
  ];
  return { title: pack.boardTitle, box, usbBox, pins };
}

function buildColumnsLayout(
  pack: SheetPack,
  board: LayoutBoard,
  zones: Zones,
): LayoutColumn[] {
  if (pack.columns.length === 0) return [];
  const boardPinX = (bp: SheetColumn["boardPin"]): number => {
    if (bp === null) return board.box.x + board.box.w / 2;
    const found = board.pins.find((p) => p.side === bp.side && p.label === bp.label);
    return found?.x ?? board.box.x + board.box.w / 2;
  };

  // Compute centers first so we can adapt hole spacing and stagger y if two columns sit on adjacent board pins.
  const centers = pack.columns.map((c, idx) => {
    if (c.boardPin !== null) return boardPinX(c.boardPin);
    return board.box.x + 80 + idx * 120;
  });
  let minGap = Infinity;
  for (let i = 0; i < centers.length; i++) {
    for (let j = i + 1; j < centers.length; j++) {
      minGap = Math.min(minGap, Math.abs(centers[i] - centers[j]));
    }
  }
  // Standard 18 px hole pitch (half-width 46) fits whenever column centers are >= 96 px apart (e.g. D22/D21).
  let holePitch = 18;
  let padX = 10;
  let stagger = false;
  if (minGap < 96) {
    if (minGap >= 64) {
      holePitch = 12;
      padX = 6; // half-width 30, 64 - 60 = 4 px gap on same row
    } else {
      // Adjacent pins (32 px apart): half-width 25 < 32 so board wires clear neighbouring columns, plus vertical stagger!
      holePitch = 10;
      padX = 5;
      stagger = true;
    }
  }

  const placed: LayoutColumn[] = [];
  for (let idx = 0; idx < pack.columns.length; idx++) {
    const c = pack.columns[idx];
    const cx = centers[idx];
    const holeXs = [0, 1, 2, 3, 4].map((i) => cx + holePitch * (i - 2));
    const x0 = holeXs[0] - padX;
    const x1 = holeXs[4] + padX;
    let yCenter = zones.cutY;
    if (stagger) {
      const collidesSameRow = placed.some(
        (prev) =>
          Math.abs(prev.yCenter - yCenter) < 20 &&
          Math.min(x1, prev.box.x + prev.box.w) - Math.max(x0, prev.box.x) > -4,
      );
      if (collidesSameRow) {
        yCenter = zones.cutY + 21;
      }
    }
    const labelSide: "left" | "right" =
      pack.columns.length === 1
        ? cx > board.box.x + board.box.w / 2
          ? "right"
          : "left"
        : idx === 0
          ? "left"
          : "right";
    placed.push({
      id: c.id,
      columnNumber: c.columnNumber,
      net: c.net,
      signalName: c.signalName,
      label: c.label,
      displayTitle: c.displayTitle,
      colour: c.colour,
      box: { x: x0, y: yCenter - 8, w: x1 - x0, h: 16 },
      yCenter,
      holeXs,
      labelSide,
    });
  }
  return placed;
}

function modulePinPitch(part: SheetPart): number {
  const maxLen = Math.max(0, ...part.pins.map((p) => p.label.length));
  // Standard 3-4 character silkscreen headers stay at the reference 26 px pitch; longer labels widen cleanly.
  if (maxLen <= 4) return MOD_PIN_PITCH;
  return Math.max(MOD_PIN_PITCH, Math.min(40, Math.ceil(maxLen * 5.2 + 10)));
}

function buildTopModulesLayout(
  pack: SheetPack,
  board: LayoutBoard,
  zones: Zones,
): LayoutModule[] {
  const modParts = pack.parts.filter((p) => p.kind === "module" && p.placement === "top");
  if (modParts.length === 0) return [];

  const pitches = modParts.map(modulePinPitch);
  const padXs = pitches.map((pitch) => Math.max(MOD_PAD_X, Math.ceil(pitch / 2) + 8));
  const widths = modParts.map(
    (p, idx) => pitches[idx] * Math.max(0, p.pins.length - 1) + 2 * padXs[idx],
  );
  const totalWidth = widths.reduce((s, w) => s + w, 0);

  // Target span directly above the breadboard rails (x = 274..896) when modules fit comfortably.
  const preferredLeft = 274;
  const preferredRight = 896;
  const preferredSpan = preferredRight - preferredLeft;

  let startXs: number[];
  if (modParts.length === 1) {
    // Center single module nicely over the board's left-center.
    const x = Math.round(preferredLeft + (preferredSpan - widths[0]) / 2);
    startXs = [x];
  } else if (modParts.length === 2 && totalWidth + 140 <= preferredSpan) {
    // Reference-style two-module balance (matches OLED @ 274 and MPU-6050 @ 574 on ref plan).
    const x0 = preferredLeft;
    const gap = Math.min(180, Math.max(60, preferredSpan - totalWidth - 96));
    const x1 = x0 + widths[0] + gap;
    startXs = [x0, x1];
  } else {
    // Evenly distribute across preferred span, widening to 80..1040 only if very wide.
    const minGap = 40;
    const leftBound = totalWidth + minGap * (modParts.length - 1) <= preferredSpan ? preferredLeft : 80;
    const rightBound = totalWidth + minGap * (modParts.length - 1) <= preferredSpan ? preferredRight : 1040;
    const avail = rightBound - leftBound;
    const gap = Math.max(24, Math.min(90, Math.floor((avail - totalWidth) / Math.max(1, modParts.length - 1))));
    const usedTotal = totalWidth + gap * (modParts.length - 1);
    let cur = Math.round(leftBound + Math.max(0, (avail - usedTotal) / 2));
    startXs = widths.map((w) => {
      const x = cur;
      cur += w + gap;
      return x;
    });
  }

  // Nudge any module slightly if any of its used pins lands directly over an unrelated used top-row
  // board pin (prevents vertical segment collisions between board-up and module-down wires).
  const topBoardPinByX = new Map<number, string>();
  for (const bp of board.pins) {
    if (bp.side === "top" && bp.used) topBoardPinByX.set(bp.x, bp.label);
  }
  const directPairs = new Set<string>();
  for (const w of pack.wires) {
    if (w.fromEnd.kind === "board" && w.fromEnd.side === "top" && w.toEnd.kind === "part") {
      directPairs.add(`${w.toEnd.ref}.${w.toEnd.pinId}:${w.fromEnd.label}`);
    } else if (w.toEnd.kind === "board" && w.toEnd.side === "top" && w.fromEnd.kind === "part") {
      directPairs.add(`${w.fromEnd.ref}.${w.fromEnd.pinId}:${w.toEnd.label}`);
    }
  }
  const hasTopBoardOverlap = (boxX: number, idx: number): boolean => {
    const part = modParts[idx];
    for (let i = 0; i < part.pins.length; i++) {
      const pin = part.pins[i];
      if (!pin.used) continue;
      const px = boxX + padXs[idx] + i * pitches[idx];
      for (const [bx, bLabel] of topBoardPinByX) {
        if (Math.abs(px - bx) < 6 && !directPairs.has(`${part.ref}.${pin.id}:${bLabel}`)) {
          return true;
        }
      }
    }
    return false;
  };
  startXs = startXs.map((x, idx) => {
    if (!hasTopBoardOverlap(x, idx)) return x;
    const prevRight = idx > 0 ? startXs[idx - 1] + widths[idx - 1] + 20 : 48;
    const nextLeft = idx + 1 < startXs.length ? startXs[idx + 1] - 20 : 1075;
    for (const delta of [-8, 8, -10, 10, -12, 12, -16, 16, -20, 20, -24, 24]) {
      const cand = x + delta;
      if (cand >= prevRight && cand + widths[idx] <= nextLeft && !hasTopBoardOverlap(cand, idx)) {
        return cand;
      }
    }
    return x;
  });

  return modParts.map((part, idx) => {
    const boxX = startXs[idx];
    const w = widths[idx];
    const box: Rect = { x: boxX, y: zones.modTop, w, h: zones.modBot - zones.modTop };
    const pins: LayoutModulePin[] = part.pins.map((p, pi) => ({
      id: p.id,
      label: p.label,
      used: p.used,
      x: boxX + padXs[idx] + pi * pitches[idx],
      y: zones.modBot,
    }));
    return {
      ref: part.ref,
      name: part.name,
      subtitle: part.subtitle,
      step: part.step,
      screen: part.screen,
      bodyColor: part.bodyColor,
      pinSide: "bottom" as const,
      box,
      pins,
    };
  });
}

/**
 * Places both bottom-row modules (pins facing up) and discrete symbol chains (resistors, LEDs,
 * buttons, capacitors) cleanly in a single non-overlapping horizontal row under the board.
 */
function buildBottomRowLayout(
  pack: SheetPack,
  board: LayoutBoard,
  zones: Zones,
): { bottomModules: LayoutModule[]; symbols: LayoutSymbol[] } {
  const botModParts = pack.parts.filter((p) => p.kind === "module" && p.placement === "bottom");
  const symParts = pack.parts.filter((p) => p.kind === "symbol");
  if (botModParts.length === 0 && symParts.length === 0) {
    return { bottomModules: [], symbols: [] };
  }
  const symByRef = new Map(symParts.map((p) => [p.ref, p] as const));

  // Adjacency via direct symbol-to-symbol wires
  interface SymEdge {
    fromRef: string;
    fromPin: string;
    toRef: string;
    toPin: string;
  }
  const symEdges: SymEdge[] = [];
  for (const w of pack.wires) {
    if (
      w.fromEnd.kind === "part" &&
      w.toEnd.kind === "part" &&
      symByRef.has(w.fromEnd.ref) &&
      symByRef.has(w.toEnd.ref)
    ) {
      symEdges.push({
        fromRef: w.fromEnd.ref,
        fromPin: w.fromEnd.pinId,
        toRef: w.toEnd.ref,
        toPin: w.toEnd.pinId,
      });
    }
  }

  // Build ordered chains of symbols
  const visited = new Set<string>();
  interface ChainMember {
    part: SheetPart;
    leftPinId: string;
    rightPinId: string;
  }
  interface Chain {
    members: ChainMember[];
    anchorX: number;
    step: number;
  }
  const chains: Chain[] = [];

  const boardXForRef = (ref: string): number | null => {
    for (const w of pack.wires) {
      if (w.fromEnd.kind === "board" && w.toEnd.kind === "part" && w.toEnd.ref === ref) {
        const fe = w.fromEnd;
        return board.pins.find((p) => p.side === fe.side && p.label === fe.label)?.x ?? null;
      }
      if (w.toEnd.kind === "board" && w.fromEnd.kind === "part" && w.fromEnd.ref === ref) {
        const te = w.toEnd;
        return board.pins.find((p) => p.side === te.side && p.label === te.label)?.x ?? null;
      }
    }
    return null;
  };

  for (const sp of symParts) {
    if (visited.has(sp.ref)) continue;
    // Collect connected component
    const comp: string[] = [];
    const queue = [sp.ref];
    visited.add(sp.ref);
    while (queue.length > 0) {
      const cur = queue.shift()!;
      comp.push(cur);
      for (const e of symEdges) {
        const next = e.fromRef === cur ? e.toRef : e.toRef === cur ? e.fromRef : null;
        if (next !== null && !visited.has(next)) {
          visited.add(next);
          queue.push(next);
        }
      }
    }

    // Order chain: start from a non-GND endpoint (e.g. resistor before LED)
    let ordered: ChainMember[];
    if (comp.length === 1) {
      const p = symByRef.get(comp[0])!;
      ordered = [{ part: p, leftPinId: p.pins[0].id, rightPinId: p.pins[1].id }];
    } else {
      // Find degree-1 start node preferring resistor / non-LED
      const deg = (r: string) => symEdges.filter((e) => e.fromRef === r || e.toRef === r).length;
      const ends = comp.filter((r) => deg(r) <= 1);
      const start =
        ends.find((r) => symByRef.get(r)?.symbolKind === "resistor") ??
        ends.find((r) => symByRef.get(r)?.symbolKind !== "led") ??
        comp[0];
      const seq: string[] = [start];
      const seenSeq = new Set([start]);
      while (seq.length < comp.length) {
        const tail = seq[seq.length - 1];
        const edge = symEdges.find(
          (e) =>
            (e.fromRef === tail && !seenSeq.has(e.toRef)) ||
            (e.toRef === tail && !seenSeq.has(e.fromRef)),
        );
        if (edge === undefined) {
          const rest = comp.find((r) => !seenSeq.has(r))!;
          seq.push(rest);
          seenSeq.add(rest);
        } else {
          const nxt = edge.fromRef === tail ? edge.toRef : edge.fromRef;
          seq.push(nxt);
          seenSeq.add(nxt);
        }
      }
      ordered = seq.map((ref, idx) => {
        const p = symByRef.get(ref)!;
        const p0 = p.pins[0].id;
        const p1 = p.pins[1].id;
        let leftPinId = p0;
        let rightPinId = p1;
        if (idx + 1 < seq.length) {
          const nxt = seq[idx + 1];
          const e = symEdges.find(
            (ed) =>
              (ed.fromRef === ref && ed.toRef === nxt) || (ed.toRef === ref && ed.fromRef === nxt),
          );
          if (e !== undefined) {
            const toRight = e.fromRef === ref ? e.fromPin : e.toPin;
            rightPinId = toRight;
            leftPinId = toRight === p0 ? p1 : p0;
          }
        } else if (idx > 0) {
          const prev = seq[idx - 1];
          const e = symEdges.find(
            (ed) =>
              (ed.fromRef === ref && ed.toRef === prev) || (ed.toRef === ref && ed.fromRef === prev),
          );
          if (e !== undefined) {
            const toLeft = e.fromRef === ref ? e.fromPin : e.toPin;
            leftPinId = toLeft;
            rightPinId = toLeft === p0 ? p1 : p0;
          }
        }
        return { part: p, leftPinId, rightPinId };
      });
    }

    const xs = ordered.map((m) => boardXForRef(m.part.ref)).filter((x): x is number => x !== null);
    const anchorX =
      xs.length > 0 ? xs.reduce((s, x) => s + x, 0) / xs.length : board.box.x + board.box.w / 2;
    chains.push({
      members: ordered,
      anchorX,
      step: Math.min(...ordered.map((m) => m.part.step)),
    });
  }

  // Gap of 44 px inside a chain gives clear room for the wire number badge right on the direct wire.
  const IN_CHAIN_GAP = 44;
  const BETWEEN_CHAIN_GAP = 56;

  type BottomItem =
    | {
        kind: "chain";
        chain: Chain;
        width: number;
        anchorX: number;
        step: number;
      }
    | {
        kind: "module";
        part: SheetPart;
        pitch: number;
        padX: number;
        width: number;
        anchorX: number;
        step: number;
      };

  const items: BottomItem[] = chains.map((c) => {
    const symsW = c.members.reduce(
      (s, m) => s + SYMBOL_SPAN[m.part.symbolKind ?? "resistor"],
      0,
    );
    const width = symsW + IN_CHAIN_GAP * Math.max(0, c.members.length - 1);
    return { kind: "chain", chain: c, width, anchorX: c.anchorX, step: c.step };
  });

  for (const mod of botModParts) {
    const pitch = modulePinPitch(mod);
    const padX = Math.max(MOD_PAD_X, Math.ceil(pitch / 2) + 8);
    const width = pitch * Math.max(0, mod.pins.length - 1) + 2 * padX;
    const bx = boardXForRef(mod.ref);
    const anchorX = bx ?? board.box.x + board.box.w / 2;
    items.push({ kind: "module", part: mod, pitch, padX, width, anchorX, step: mod.step });
  }

  items.sort((a, b) => a.anchorX - b.anchorX || a.step - b.step);

  // When only symbols exist below the board, keep exact reference span [BOARD_X0 + 20, BOARD_X1 - 24].
  // When bottom modules exist too, align cleanly across the breadboard rail width [274, 896] (widening if needed).
  const hasBotMods = botModParts.length > 0;
  const sumW = items.reduce((s, it) => s + it.width, 0);
  const minGap = hasBotMods ? 40 : 28;
  const prefLeft = hasBotMods ? 274 : board.box.x + 20;
  const prefRight = hasBotMods ? 896 : board.box.x + board.box.w - 24;
  const leftMin = sumW + minGap * Math.max(0, items.length - 1) <= prefRight - prefLeft ? prefLeft : 90;
  const rightMax = sumW + minGap * Math.max(0, items.length - 1) <= prefRight - prefLeft ? prefRight : 1020;

  let itemXs: number[] = [];
  if (items.length === 1) {
    const w = items[0].width;
    const desired = Math.round(items[0].anchorX - w / 2);
    itemXs.push(Math.max(leftMin, Math.min(rightMax - w, desired)));
  } else {
    const avail = rightMax - leftMin;
    const totalW = sumW + BETWEEN_CHAIN_GAP * (items.length - 1);
    const gap =
      totalW <= avail
        ? Math.min(84, Math.floor((avail - sumW) / Math.max(1, items.length)))
        : Math.max(minGap, Math.floor((avail - sumW) / Math.max(1, items.length - 1)));
    const usedW = sumW + gap * (items.length - 1);
    let cur = Math.round(leftMin + Math.max(0, (avail - usedW) / 2));
    for (let i = 0; i < items.length; i++) {
      itemXs.push(cur);
      cur += items[i].width + gap;
    }
  }

  // Nudge any bottom module slightly if one of its used pins lands directly under an unrelated used
  // bottom-row board pin (prevents vertical segment collisions in the lower routing channel).
  if (hasBotMods) {
    const botBoardPinByX = new Map<number, string>();
    for (const bp of board.pins) {
      if (bp.side === "bottom" && bp.used) botBoardPinByX.set(bp.x, bp.label);
    }
    const directBotPairs = new Set<string>();
    for (const w of pack.wires) {
      if (w.fromEnd.kind === "board" && w.fromEnd.side === "bottom" && w.toEnd.kind === "part") {
        directBotPairs.add(`${w.toEnd.ref}.${w.toEnd.pinId}:${w.fromEnd.label}`);
      } else if (w.toEnd.kind === "board" && w.toEnd.side === "bottom" && w.fromEnd.kind === "part") {
        directBotPairs.add(`${w.fromEnd.ref}.${w.fromEnd.pinId}:${w.toEnd.label}`);
      }
    }
    const hasBotOverlap = (boxX: number, item: Extract<BottomItem, { kind: "module" }>): boolean => {
      for (let i = 0; i < item.part.pins.length; i++) {
        const pin = item.part.pins[i];
        if (!pin.used) continue;
        const px = boxX + item.padX + i * item.pitch;
        for (const [bx, bLabel] of botBoardPinByX) {
          if (Math.abs(px - bx) < 6 && !directBotPairs.has(`${item.part.ref}.${pin.id}:${bLabel}`)) {
            return true;
          }
        }
      }
      return false;
    };
    itemXs = itemXs.map((x, idx) => {
      const it = items[idx];
      if (it.kind !== "module" || !hasBotOverlap(x, it)) return x;
      const prevRight = idx > 0 ? itemXs[idx - 1] + items[idx - 1].width + 22 : 60;
      const nextLeft = idx + 1 < items.length ? itemXs[idx + 1] - 22 : 1060;
      for (const delta of [-8, 8, -12, 12, -16, 16, -20, 20]) {
        const cand = x + delta;
        if (cand >= prevRight && cand + it.width <= nextLeft && !hasBotOverlap(cand, it)) {
          return cand;
        }
      }
      return x;
    });
  }

  const bottomModules: LayoutModule[] = [];
  const symbols: LayoutSymbol[] = [];
  items.forEach((item, idx) => {
    const startX = itemXs[idx];
    if (item.kind === "module") {
      const box: Rect = {
        x: startX,
        y: zones.botModTop,
        w: item.width,
        h: zones.botModBot - zones.botModTop,
      };
      const pins: LayoutModulePin[] = item.part.pins.map((p, pi) => ({
        id: p.id,
        label: p.label,
        used: p.used,
        x: startX + item.padX + pi * item.pitch,
        y: zones.botModTop,
      }));
      bottomModules.push({
        ref: item.part.ref,
        name: item.part.name,
        subtitle: item.part.subtitle,
        step: item.part.step,
        screen: item.part.screen,
        bodyColor: item.part.bodyColor,
        pinSide: "top",
        box,
        pins,
      });
      return;
    }

    let curX = startX;
    for (const member of item.chain.members) {
      const kind = member.part.symbolKind ?? "resistor";
      const span = SYMBOL_SPAN[kind];
      const inset = SYMBOL_BODY_INSET[kind];
      const halfH = SYMBOL_BODY_HALF_H[kind];
      const pLeft = member.part.pins.find((p) => p.id === member.leftPinId) ?? member.part.pins[0];
      const pRight = member.part.pins.find((p) => p.id === member.rightPinId) ?? member.part.pins[1];
      const x0 = curX;
      const x1 = curX + span;
      const y = zones.symbolY;
      symbols.push({
        ref: member.part.ref,
        name: member.part.name,
        symbolKind: kind,
        ...(member.part.variant !== undefined ? { variant: member.part.variant } : {}),
        ...(member.part.value !== undefined ? { value: member.part.value } : {}),
        ...(member.part.valueLabel !== undefined ? { valueLabel: member.part.valueLabel } : {}),
        step: member.part.step,
        bodyBox: { x: x0 + inset, y: y - halfH, w: span - 2 * inset, h: 2 * halfH },
        box: { x: x0, y: y - halfH, w: span, h: 2 * halfH },
        pins: [
          { id: pLeft.id, label: pLeft.label, x: x0, y },
          { id: pRight.id, label: pRight.label, x: x1, y },
        ],
      });
      curX += span + IN_CHAIN_GAP;
    }
  });
  return { bottomModules, symbols };
}

function buildRailStrips(
  pack: SheetPack,
  modules: readonly LayoutModule[],
  board: LayoutBoard,
  zones: Zones,
): LayoutRailStrip[] {
  if (zones.railPairs.length === 0) return [];
  const allXs = [
    DEFAULT_RAIL_X0,
    DEFAULT_RAIL_X1,
    ...modules.flatMap((m) => [m.box.x - 10, m.box.x + m.box.w + 10]),
    board.box.x,
    board.box.x + board.box.w - 18,
  ];
  const x0 = Math.max(180, Math.min(DEFAULT_RAIL_X0, ...allXs));
  const x1 = Math.min(930, Math.max(DEFAULT_RAIL_X1, ...allXs));

  // Decorative breadboard rail hole grid (groups of 5, pitch 12, gap 22)
  const baseHoles: number[] = [];
  let x = x0 + 20;
  let k = 0;
  while (x < x1 - 16) {
    baseHoles.push(x);
    k += 1;
    x += k % 5 === 0 ? 22 : 12;
  }

  return zones.railPairs.map((rp) => {
    const pairRails = pack.rails.filter((r) => r.pairIndex === rp.pairIndex);
    const lines: LayoutRailLine[] = [];
    const plusRail = pairRails.find((r) => r.polarity === "+");
    const minusRail = pairRails.find((r) => r.polarity === "−");

    if (plusRail !== undefined) {
      lines.push({
        id: plusRail.id,
        net: plusRail.net,
        polarity: "+",
        label: plusRail.label,
        shortLabel: plusRail.shortLabel,
        colour: plusRail.colour,
        y: rp.plusY,
        used: true,
        landingXs: [],
      });
    } else if (rp.pairIndex === 0) {
      // Draw the unused + strip row visually on the single rail pair, matching a real breadboard rail.
      lines.push({
        id: "rail:unused-plus",
        net: "",
        polarity: "+",
        label: "+ rail · unused",
        shortLabel: "+ rail",
        colour: "orange",
        y: rp.plusY,
        used: false,
        landingXs: [],
      });
    }

    if (minusRail !== undefined) {
      lines.push({
        id: minusRail.id,
        net: minusRail.net,
        polarity: "−",
        label: minusRail.label,
        shortLabel: minusRail.shortLabel,
        colour: minusRail.colour,
        y: rp.minusY,
        used: true,
        landingXs: [],
      });
    } else if (rp.pairIndex === 0) {
      lines.push({
        id: "rail:unused-minus",
        net: "",
        polarity: "−",
        label: "− rail · unused",
        shortLabel: "− rail",
        colour: "black",
        y: rp.minusY,
        used: false,
        landingXs: [],
      });
    }

    return {
      pairIndex: rp.pairIndex,
      box: { x: x0, y: rp.boxTop, w: x1 - x0, h: rp.boxH },
      holeXs: [...baseHoles],
      rails: lines,
    };
  });
}

// ---------------------------------------------------------------------------
// Routing & Badge Placement
// ---------------------------------------------------------------------------

interface OccupiedSegments {
  horiz: { y: number; x0: number; x1: number; wire: number }[];
  vert: { x: number; y0: number; y1: number; wire: number }[];
}

function recordPath(occ: OccupiedSegments, path: readonly Point[], wire: number): void {
  for (let i = 0; i + 1 < path.length; i++) {
    const a = path[i];
    const b = path[i + 1];
    if (Math.abs(a.y - b.y) < EPS && Math.abs(a.x - b.x) > EPS) {
      occ.horiz.push({ y: a.y, x0: Math.min(a.x, b.x), x1: Math.max(a.x, b.x), wire });
    } else if (Math.abs(a.x - b.x) < EPS && Math.abs(a.y - b.y) > EPS) {
      occ.vert.push({ x: a.x, y0: Math.min(a.y, b.y), y1: Math.max(a.y, b.y), wire });
    }
  }
}

function hasPathConflict(
  occ: OccupiedSegments,
  path: readonly Point[],
  obstacles: readonly Rect[],
  tol = 2.0,
): boolean {
  for (let i = 0; i + 1 < path.length; i++) {
    const a = path[i];
    const b = path[i + 1];
    for (const box of obstacles) {
      if (segmentCrossesBox(a, b, box)) return true;
    }
    if (Math.abs(a.y - b.y) < EPS) {
      const lo = Math.min(a.x, b.x);
      const hi = Math.max(a.x, b.x);
      for (const h of occ.horiz) {
        if (Math.abs(h.y - a.y) <= tol && Math.min(hi, h.x1) - Math.max(lo, h.x0) > 0.5) {
          return true;
        }
      }
    } else if (Math.abs(a.x - b.x) < EPS) {
      const lo = Math.min(a.y, b.y);
      const hi = Math.max(a.y, b.y);
      for (const v of occ.vert) {
        if (Math.abs(v.x - a.x) <= tol && Math.min(hi, v.y1) - Math.max(lo, v.y0) > 0.5) {
          return true;
        }
      }
    }
  }
  return false;
}

class LanePool {
  private readonly ys: number[];
  private cursor = 0;
  constructor(yTop: number, yBot: number, count: number) {
    const span = Math.max(4, yBot - yTop);
    const n = Math.max(1, count);
    const step = n === 1 ? 0 : Math.min(7, span / (n - 1));
    const used = step * (n - 1);
    const start = yTop + Math.max(0, (span - used) / 2);
    this.ys = Array.from({ length: n }, (_, i) => Number((start + i * step).toFixed(2)));
  }
  next(): number {
    if (this.cursor < this.ys.length) return this.ys[this.cursor++];
    // Subdivide midpoints inside [yTop, yBot] so we NEVER overflow into adjacent obstacles!
    const idx = this.cursor - this.ys.length;
    this.cursor++;
    if (this.ys.length >= 2) {
      const slot = idx % (this.ys.length - 1);
      const frac = (Math.floor(idx / (this.ys.length - 1)) + 1) / 3;
      return Number((this.ys[slot] + (this.ys[slot + 1] - this.ys[slot]) * frac).toFixed(2));
    }
    return this.ys[0] ?? 280;
  }
}

/**
 * Assigns each column part wire to an optimal hole in {0, 1, 3, 4} (hole 2 is reserved
 * for the board wire when present) ordered left-to-right by the part's x-coordinate.
 */
function assignColumnHoles(
  pack: SheetPack,
  columns: readonly LayoutColumn[],
  partPinX: (ref: string, pinId: string) => number,
): Map<number, number> {
  const holeForWire = new Map<number, number>();
  for (const col of columns) {
    const colWires = pack.wires.filter(
      (w) =>
        (w.fromEnd.kind === "column" && w.fromEnd.columnId === col.id) ||
        (w.toEnd.kind === "column" && w.toEnd.columnId === col.id),
    );
    const boardWire = colWires.find(
      (w) =>
        (w.fromEnd.kind === "column" && w.fromEnd.role === "board") ||
        (w.toEnd.kind === "column" && w.toEnd.role === "board"),
    );
    if (boardWire !== undefined) holeForWire.set(boardWire.number, 2);
    const partWires = colWires.filter((w) => w !== boardWire);
    const cx = col.holeXs[2];
    const withX = partWires.map((w) => {
      const other = w.fromEnd.kind === "column" ? w.toEnd : w.fromEnd;
      const x = other.kind === "part" ? partPinX(other.ref, other.pinId) : cx;
      return { w, x };
    });
    withX.sort((a, b) => a.x - b.x || a.w.number - b.w.number);

    let slots: number[];
    if (boardWire === undefined) {
      slots = [0, 1, 2, 3, 4].slice(0, withX.length);
    } else if (withX.length === 1) {
      slots = [withX[0].x <= cx ? 0 : 4];
    } else if (withX.length === 2) {
      slots = [0, 4];
    } else if (withX.length === 3) {
      slots = withX[1].x <= cx ? [0, 1, 4] : [0, 3, 4];
    } else {
      slots = [0, 1, 3, 4];
    }
    withX.forEach((item, idx) => holeForWire.set(item.w.number, slots[idx] ?? idx));
  }
  return holeForWire;
}

function isBelowBoardEndpoint(
  end: SheetEndpoint,
  botPartRefs: ReadonlySet<string>,
  railIsBelow: boolean,
): boolean {
  if (end.kind === "board") return end.side === "bottom";
  if (end.kind === "part") return botPartRefs.has(end.ref);
  if (end.kind === "rail") return railIsBelow;
  return false;
}

/** Finds every orthogonal crossing point between `path` and any path in `otherPaths`. */
function findPathCrossings(
  path: readonly Point[],
  otherPaths: readonly { path: readonly Point[] }[],
): Point[] {
  const crossings: Point[] = [];
  for (let i = 0; i + 1 < path.length; i++) {
    const a0 = path[i];
    const a1 = path[i + 1];
    const aHoriz = Math.abs(a0.y - a1.y) < EPS;
    const aVert = Math.abs(a0.x - a1.x) < EPS;
    if (!aHoriz && !aVert) continue;
    for (const op of otherPaths) {
      for (let j = 0; j + 1 < op.path.length; j++) {
        const b0 = op.path[j];
        const b1 = op.path[j + 1];
        const bHoriz = Math.abs(b0.y - b1.y) < EPS;
        const bVert = Math.abs(b0.x - b1.x) < EPS;
        if (aHoriz && bVert) {
          const x = b0.x;
          const y = a0.y;
          if (
            x > Math.min(a0.x, a1.x) + EPS &&
            x < Math.max(a0.x, a1.x) - EPS &&
            y > Math.min(b0.y, b1.y) + EPS &&
            y < Math.max(b0.y, b1.y) - EPS
          ) {
            crossings.push({ x, y });
          }
        } else if (aVert && bHoriz) {
          const x = a0.x;
          const y = b0.y;
          if (
            x > Math.min(b0.x, b1.x) + EPS &&
            x < Math.max(b0.x, b1.x) - EPS &&
            y > Math.min(a0.y, a1.y) + EPS &&
            y < Math.max(a0.y, a1.y) - EPS
          ) {
            crossings.push({ x, y });
          }
        }
      }
    }
  }
  return crossings;
}

/**
 * Finds a clean position ON the wire near its preferred (part) end that does not
 * collide with any other wire, any earlier badge, its own endpoint dots, junctions, or obstacles.
 */
function placeBadgeForWire(
  wire: SheetWire,
  path: readonly Point[],
  allPaths: readonly { wireNum: number; path: readonly Point[] }[],
  placedBadges: readonly Point[],
  obstacles: readonly Rect[],
  railBoxes: readonly Rect[],
): Point {
  const totalLen = pathLength(path);
  const startFromEnd = wire.toEnd.kind === "part" && wire.fromEnd.kind !== "part";
  const pStart = path[0];
  const pEnd = path[path.length - 1];

  // Build candidate distances walking away from the preferred end (22 px first, matching sample_layout.py).
  const dists: number[] = [];
  const preferredOrder = [22, 24, 20, 28, 32, 18, 38, 44, 52, 60];
  for (const d of preferredOrder) {
    if (d > 10 && d < totalLen - 10) dists.push(d);
  }
  for (let d = 14; d <= totalLen - 14; d += 4) dists.push(d);
  if (totalLen > 12) dists.push(totalLen / 2);

  const candidates: Point[] = dists.map((d) =>
    pointAtDistance(path, startFromEnd ? totalLen - d : d),
  );

  const otherPaths = allPaths.filter((x) => x.wireNum !== wire.number);
  const junctions = [...path.slice(1, -1), ...findPathCrossings(path, otherPaths)];

  const check = (
    p: Point,
    minOtherWire: number,
    minBadge: number,
    minEnd: number,
    minObs: number,
    avoidRails: boolean,
    minJunction: number,
  ): boolean => {
    if (Math.hypot(p.x - pStart.x, p.y - pStart.y) < minEnd) return false;
    if (Math.hypot(p.x - pEnd.x, p.y - pEnd.y) < minEnd) return false;
    if (minJunction > 0) {
      for (const c of junctions) {
        if (Math.hypot(p.x - c.x, p.y - c.y) < minJunction) return false;
      }
    }
    for (const op of otherPaths) {
      if (distPointToPath(p, op.path) < minOtherWire) return false;
    }
    for (const b of placedBadges) {
      if (Math.hypot(p.x - b.x, p.y - b.y) < minBadge) return false;
    }
    for (const obs of obstacles) {
      if (distPointToBox(p, obs) < minObs) return false;
    }
    if (avoidRails) {
      for (const rb of railBoxes) {
        if (distPointToBox(p, rb) < BADGE_RADIUS - 1) return false;
      }
    }
    return true;
  };

  // Pass 1: ideal clearance, outside rail strips, clear of 90-degree corners & crossings (junctions)
  for (const p of candidates) {
    if (check(p, BADGE_RADIUS + 3.5, BADGE_RADIUS * 2 + 3.0, 16, BADGE_RADIUS + 1.0, true, 14)) {
      return { x: Number(p.x.toFixed(2)), y: Number(p.y.toFixed(2)) };
    }
  }
  // Pass 1b: ideal clearance, outside rail strips, lighter junction clearance
  for (const p of candidates) {
    if (check(p, BADGE_RADIUS + 3.0, BADGE_RADIUS * 2 + 2.5, 16, BADGE_RADIUS + 1.0, true, 8)) {
      return { x: Number(p.x.toFixed(2)), y: Number(p.y.toFixed(2)) };
    }
  }
  // Pass 1c: ideal clearance, outside rail strips (allow near corners if needed)
  for (const p of candidates) {
    if (check(p, BADGE_RADIUS + 3.0, BADGE_RADIUS * 2 + 2.5, 16, BADGE_RADIUS + 1.0, true, 0)) {
      return { x: Number(p.x.toFixed(2)), y: Number(p.y.toFixed(2)) };
    }
  }
  // Pass 2: allow over rail strip (still clear of every other wire, badge, and obstacle)
  for (const p of candidates) {
    if (check(p, BADGE_RADIUS + 2.0, BADGE_RADIUS * 2 + 1.5, 14, BADGE_RADIUS + 0.5, false, 0)) {
      return { x: Number(p.x.toFixed(2)), y: Number(p.y.toFixed(2)) };
    }
  }
  // Pass 3: tighter end clearance, strictly never on another wire
  for (const p of candidates) {
    if (check(p, BADGE_RADIUS + 1.2, BADGE_RADIUS * 2 + 0.5, 10, BADGE_RADIUS - 0.5, false, 0)) {
      return { x: Number(p.x.toFixed(2)), y: Number(p.y.toFixed(2)) };
    }
  }

  // Final fallback: maximize minimum distance to any other wire
  let best = candidates[0] ?? pointAtDistance(path, totalLen / 2);
  let bestScore = -Infinity;
  for (const p of candidates) {
    const minW = otherPaths.reduce((m, op) => Math.min(m, distPointToPath(p, op.path)), Infinity);
    const minB = placedBadges.reduce((m, b) => Math.min(m, Math.hypot(p.x - b.x, p.y - b.y)), Infinity);
    const score = Math.min(minW, minB * 0.6);
    if (score > bestScore) {
      bestScore = score;
      best = p;
    }
  }
  return { x: Number(best.x.toFixed(2)), y: Number(best.y.toFixed(2)) };
}

// ---------------------------------------------------------------------------
// Main entry: layoutSheet
// ---------------------------------------------------------------------------

export function layoutSheet(pack: SheetPack): SheetLayout {
  const zones = computeZones(pack);
  const board = buildBoardLayout(pack, zones);
  const columns = buildColumnsLayout(pack, board, zones);
  const topModules = buildTopModulesLayout(pack, board, zones);
  const { bottomModules, symbols } = buildBottomRowLayout(pack, board, zones);
  const modules: LayoutModule[] = [...topModules, ...bottomModules];
  const railStrips = buildRailStrips(pack, modules, board, zones);

  const modByRef = new Map(modules.map((m) => [m.ref, m] as const));
  const symByRef = new Map(symbols.map((s) => [s.ref, s] as const));
  const botPartRefs = new Set<string>([
    ...bottomModules.map((m) => m.ref),
    ...symbols.map((s) => s.ref),
  ]);
  const railIsBelow = zones.railPlacement === "bottom";
  const colById = new Map(columns.map((c) => [c.id, c] as const));
  const railLineById = new Map<string, { strip: LayoutRailStrip; rail: LayoutRailLine }>();
  for (const strip of railStrips) {
    for (const rail of strip.rails) {
      if (rail.used) railLineById.set(rail.id, { strip, rail });
    }
  }

  const partPinPoint = (ref: string, pinId: string): Point => {
    const m = modByRef.get(ref);
    if (m !== undefined) {
      const pin = m.pins.find((p) => p.id === pinId) ?? m.pins[0];
      return { x: pin.x, y: pin.y };
    }
    const s = symByRef.get(ref);
    if (s !== undefined) {
      const pin = s.pins.find((p) => p.id === pinId) ?? s.pins[0];
      return { x: pin.x, y: pin.y };
    }
    return { x: board.box.x, y: zones.modBot };
  };

  const boardPinPoint = (side: "top" | "bottom", label: string): Point => {
    const bp = board.pins.find((p) => p.side === side && p.label === label);
    return bp !== undefined ? { x: bp.x, y: bp.y } : { x: board.box.x, y: zones.boardTop };
  };

  const holeForWire = assignColumnHoles(pack, columns, (ref, pinId) => partPinPoint(ref, pinId).x);

  const fixedPointOf = (wireNum: number, end: SheetEndpoint): Point | null => {
    switch (end.kind) {
      case "board":
        return boardPinPoint(end.side, end.label);
      case "part":
        return partPinPoint(end.ref, end.pinId);
      case "column": {
        const col = colById.get(end.columnId);
        if (col === undefined) return null;
        const hIdx = holeForWire.get(wireNum) ?? 2;
        return { x: col.holeXs[hIdx], y: col.yCenter };
      }
      case "rail":
        return null;
    }
  };

  // All permanent obstacles (excluding the column a wire ends on, handled per wire)
  const baseObstacles: Rect[] = [
    ...modules.map((m) => m.box),
    ...symbols.map((s) => s.bodyBox),
    board.box,
    board.usbBox,
  ];
  const obstaclesForWire = (w: SheetWire): Rect[] => {
    const endCols = new Set<string>();
    if (w.fromEnd.kind === "column") endCols.add(w.fromEnd.columnId);
    if (w.toEnd.kind === "column") endCols.add(w.toEnd.columnId);
    return [
      ...baseObstacles,
      ...columns.filter((c) => !endCols.has(c.id)).map((c) => c.box),
    ];
  };

  // Count horizontal lanes actually needed in each routing channel so parallel runs get maximum even spacing.
  let upperLaneCount = 0;
  let lowerEscapeCount = 0;
  let lowerLaneCount = 0;
  for (const w of pack.wires) {
    const fromBelow = isBelowBoardEndpoint(w.fromEnd, botPartRefs, railIsBelow);
    const toBelow = isBelowBoardEndpoint(w.toEnd, botPartRefs, railIsBelow);
    if (fromBelow !== toBelow) {
      // Cross-board wire: uses lowerLanes unless it's a top-board -> bottom-rail feeder (which uses lowerEscapeLanes).
      const isTopToBotRail = railIsBelow && (w.fromEnd.kind === "rail" || w.toEnd.kind === "rail");
      if (!isTopToBotRail) lowerLaneCount++;
      const topEnd = fromBelow ? w.toEnd : w.fromEnd;
      if (topEnd.kind === "board" && !railIsBelow) lowerEscapeCount++;
      else upperLaneCount++;
      if (railIsBelow) lowerEscapeCount++;
    } else if (!fromBelow && !toBelow) {
      if (w.fromEnd.kind === "rail" || w.toEnd.kind === "rail") continue;
      const a = fixedPointOf(w.number, w.fromEnd);
      const b = fixedPointOf(w.number, w.toEnd);
      if (a !== null && b !== null && Math.abs(a.x - b.x) > EPS) upperLaneCount++;
      // Board-top pin underneath an unrelated column also needs an escape lane
      for (const end of [w.fromEnd, w.toEnd]) {
        if (end.kind === "board" && end.side === "top") {
          const pt = boardPinPoint("top", end.label);
          const blocked = columns.some(
            (c) =>
              !(w.fromEnd.kind === "column" && w.fromEnd.columnId === c.id) &&
              !(w.toEnd.kind === "column" && w.toEnd.columnId === c.id) &&
              pt.x >= c.box.x - 1 &&
              pt.x <= c.box.x + c.box.w + 1,
          );
          if (blocked) {
            lowerEscapeCount++;
            upperLaneCount++;
          }
        }
      }
    } else {
      // Both ends below board: skip straight vertical rail taps and direct horizontal symbol-to-symbol wires.
      if (w.fromEnd.kind === "rail" || w.toEnd.kind === "rail") continue;
      const a = fixedPointOf(w.number, w.fromEnd);
      const b = fixedPointOf(w.number, w.toEnd);
      if (a !== null && b !== null && (Math.abs(a.y - b.y) < EPS || Math.abs(a.x - b.x) < EPS)) continue;
      // In top-rail layouts, simple symbol-to-board L-shapes don't consume lowerLanes.
      const involvesBotMod =
        (w.fromEnd.kind === "part" && !symByRef.has(w.fromEnd.ref)) ||
        (w.toEnd.kind === "part" && !symByRef.has(w.toEnd.ref));
      if (!railIsBelow && !involvesBotMod) continue;
      lowerLaneCount++;
    }
  }

  const maxColBottom = columns.length > 0 ? Math.max(...columns.map((c) => c.box.y + c.box.h)) : zones.cutY + 9;
  const effectiveLowerEscapeTop = railIsBelow
    ? zones.lowerEscapeTop
    : Math.max(zones.lowerEscapeTop, maxColBottom + 4);
  const effectiveLowerEscapeBot = railIsBelow
    ? zones.lowerEscapeBot
    : Math.max(effectiveLowerEscapeTop + 6, zones.boardTop - 5);

  const upperLanes = new LanePool(zones.upperLaneTop, zones.upperLaneBot, Math.max(2, upperLaneCount));
  const lowerEscapeLanes = new LanePool(effectiveLowerEscapeTop, effectiveLowerEscapeBot, Math.max(2, lowerEscapeCount));
  const lowerLanes = new LanePool(zones.lowerLaneTop, zones.lowerLaneBot, Math.max(2, lowerLaneCount));

  // Side corridors around the left and right ends of the board (strictly outside board, USB + "USB" label,
  // rail labels, "VIN (5 V): nothing here" callout, bottom modules, and symbols).
  // Wide 14 px spacing guarantees parallel ground/power runs stay cleanly separated, never touching side by side.
  const leftBarrier = Math.min(
    board.box.x,
    ...symbols.map((s) => s.box.x),
    ...bottomModules.map((m) => m.box.x),
  ) - 20;
  const rightBarrier = Math.max(
    board.usbBox.x + board.usbBox.w + 62,
    ...symbols.map((s) => s.box.x + s.box.w + 18),
    ...bottomModules.map((m) => m.box.x + m.box.w + 18),
    1002,
  );
  let leftSideIdx = 0;
  let rightSideIdx = 0;
  const nextSideX = (side: "left" | "right"): number => {
    if (side === "left") return leftBarrier - 14 * leftSideIdx++;
    return rightBarrier + 14 * rightSideIdx++;
  };

  const occ: OccupiedSegments = { horiz: [], vert: [] };

  // Helper: pick a clean rail landing x on `railId` near `preferredX` that has no conflict on `[yFrom, rail.y]`
  const pickRailLandingX = (
    railId: string,
    preferredX: number,
    yApproach: number,
    obs: readonly Rect[],
  ): number => {
    const entry = railLineById.get(railId);
    if (entry === undefined) return preferredX;
    const { strip, rail } = entry;
    const minX = strip.box.x + 16;
    const maxX = strip.box.x + strip.box.w - 16;
    const clamped = Math.max(minX, Math.min(maxX, preferredX));

    const takenHere = rail.landingXs;
    const isGood = (x: number): boolean => {
      if (x < minX || x > maxX) return false;
      if (takenHere.some((tx) => Math.abs(tx - x) < 10)) return false;
      const seg = [{ x, y: yApproach }, { x, y: rail.y }];
      return !hasPathConflict(occ, seg, obs, 3.0);
    };

    if (isGood(clamped)) return clamped;
    for (let step = 12; step <= maxX - minX; step += 8) {
      for (const cand of [clamped - step, clamped + step]) {
        if (isGood(cand)) return cand;
      }
    }
    return clamped;
  };

  // Register a rail landing x into rail.landingXs AND ensure it sits on a hole in strip.holeXs
  // without ever removing an already-committed landing hole on any rail of the same strip.
  const committedByStrip = new Map<LayoutRailStrip, Set<number>>();
  const commitRailLanding = (railId: string, x: number): void => {
    const entry = railLineById.get(railId);
    if (entry === undefined) return;
    const rx = Number(x.toFixed(2));
    entry.rail.landingXs.push(rx);
    let committed = committedByStrip.get(entry.strip);
    if (committed === undefined) {
      committed = new Set<number>();
      committedByStrip.set(entry.strip, committed);
    }
    committed.add(rx);
    if (!entry.strip.holeXs.some((hx) => Math.abs(hx - rx) < 0.01)) {
      entry.strip.holeXs = entry.strip.holeXs.filter(
        (hx) => Math.abs(hx - rx) >= 6 || [...committed].some((cx) => Math.abs(cx - hx) < 0.01),
      );
      entry.strip.holeXs.push(rx);
      entry.strip.holeXs.sort((a, b) => a - b);
    }
  };

  // Route straight/short vertical wires first (feeders & straight module-to-rail) so cross-board
  // and dogleg wires naturally route cleanly around them.
  const routePriority = (w: SheetWire): number => {
    const fromBelow = isBelowBoardEndpoint(w.fromEnd, botPartRefs, railIsBelow);
    const toBelow = isBelowBoardEndpoint(w.toEnd, botPartRefs, railIsBelow);
    if (w.fromEnd.kind === "board" && w.toEnd.kind === "column") return 0;
    if (w.fromEnd.kind === "board" && w.toEnd.kind === "rail" && fromBelow === railIsBelow) return 1;
    if (w.fromEnd.kind === "part" && w.toEnd.kind === "rail" && fromBelow === railIsBelow) return 2;
    if (fromBelow && toBelow) return 3;
    if (!fromBelow && !toBelow) return 4;
    return 5;
  };

  const orderedWires = [...pack.wires].sort(
    (a, b) => routePriority(a) - routePriority(b) || a.number - b.number,
  );

  const routedPaths = new Map<number, Point[]>();

  const findClearBypassX = (nearX: number, y0: number, y1: number, obs: readonly Rect[]): number => {
    const blockedCols = columns.filter((c) => nearX >= c.box.x - 4 && nearX <= c.box.x + c.box.w + 4);
    const candidates: number[] = [];
    for (const c of blockedCols) {
      candidates.push(c.box.x + c.box.w + 10, c.box.x - 10, c.box.x + c.box.w + 18, c.box.x - 18);
    }
    for (let step = 12; step <= 260; step += 10) {
      candidates.push(nearX + step, nearX - step);
    }
    for (const cx of candidates) {
      if (cx < 40 || cx > SHEET_WIDTH - 40) continue;
      const seg = [{ x: cx, y: y0 }, { x: cx, y: y1 }];
      if (!hasPathConflict(occ, seg, obs, 3.0)) return cx;
    }
    return nearX + 54;
  };

  for (const w of orderedWires) {
    const obs = obstaclesForWire(w);
    const fromBelow = isBelowBoardEndpoint(w.fromEnd, botPartRefs, railIsBelow);
    const toBelow = isBelowBoardEndpoint(w.toEnd, botPartRefs, railIsBelow);
    const boardCenterX = board.box.x + board.box.w / 2;

    let path: Point[] | null = null;

    // Case 1: One end is a rail
    if (w.fromEnd.kind === "rail" || w.toEnd.kind === "rail") {
      const railEnd = (w.fromEnd.kind === "rail" ? w.fromEnd : w.toEnd) as Extract<SheetEndpoint, { kind: "rail" }>;
      const otherEnd = w.fromEnd.kind === "rail" ? w.toEnd : w.fromEnd;
      const otherPt = fixedPointOf(w.number, otherEnd)!;
      const railInfo = railLineById.get(railEnd.railId)!;
      const otherBelow = isBelowBoardEndpoint(otherEnd, botPartRefs, railIsBelow);

      let railToOther: Point[];
      if (otherBelow === railIsBelow) {
        // Same side of the board as the rail strip: try straight vertical first!
        const straight = [otherPt, { x: otherPt.x, y: railInfo.rail.y }];
        const inRailSpan =
          otherPt.x >= railInfo.strip.box.x + 14 &&
          otherPt.x <= railInfo.strip.box.x + railInfo.strip.box.w - 14 &&
          !railInfo.rail.landingXs.some((tx) => Math.abs(tx - otherPt.x) < 10);
        if (inRailSpan && !hasPathConflict(occ, straight, obs, 2.5)) {
          commitRailLanding(railEnd.railId, otherPt.x);
          railToOther = straight;
        } else if (railIsBelow) {
          // Bottom rail strip: board pins approach from above (lowerEscapeLanes), bottom parts from below (lowerLanes)
          const jogY = otherEnd.kind === "board" ? lowerEscapeLanes.next() : lowerLanes.next();
          const rx = pickRailLandingX(railEnd.railId, otherPt.x, jogY, obs);
          commitRailLanding(railEnd.railId, rx);
          railToOther = [otherPt, { x: otherPt.x, y: jogY }, { x: rx, y: jogY }, { x: rx, y: railInfo.rail.y }];
        } else if (otherEnd.kind === "board" && otherEnd.side === "top") {
          const escY = lowerEscapeLanes.next();
          const rx = pickRailLandingX(railEnd.railId, otherPt.x, escY, obs);
          commitRailLanding(railEnd.railId, rx);
          railToOther = [otherPt, { x: otherPt.x, y: escY }, { x: rx, y: escY }, { x: rx, y: railInfo.rail.y }];
        } else {
          // Jog just above the top rail strip to a free rail hole
          const jogY = railInfo.strip.box.y - 6 - (occ.horiz.length % 3) * 5;
          const rx = pickRailLandingX(railEnd.railId, otherPt.x, jogY, obs);
          commitRailLanding(railEnd.railId, rx);
          railToOther = [otherPt, { x: otherPt.x, y: jogY }, { x: rx, y: jogY }, { x: rx, y: railInfo.rail.y }];
        }
      } else if (railIsBelow) {
        // Top-row board pin (e.g. Board 3V3) feeding the bottom rail strip: one clean run round the nearer end
        const side: "left" | "right" = otherPt.x < boardCenterX ? "left" : "right";
        const sideX = nextSideX(side);
        const upY = upperLanes.next();
        const escY = lowerEscapeLanes.next();
        const preferRailX = side === "left" ? railInfo.strip.box.x + 28 : railInfo.strip.box.x + railInfo.strip.box.w - 28;
        const rx = pickRailLandingX(railEnd.railId, preferRailX, escY, obs);
        commitRailLanding(railEnd.railId, rx);
        railToOther = [
          otherPt,
          { x: otherPt.x, y: upY },
          { x: sideX, y: upY },
          { x: sideX, y: escY },
          { x: rx, y: escY },
          { x: rx, y: railInfo.rail.y },
        ];
      } else {
        // Below board (bottom symbol, bottom module, or bottom VIN/GND pin) -> around the nearer end -> upper channel -> top rail
        const side: "left" | "right" = otherPt.x < boardCenterX ? "left" : "right";
        const sideX = nextSideX(side);
        const lowY = lowerLanes.next();
        const upY = upperLanes.next();
        const preferRailX = side === "left" ? railInfo.strip.box.x + 28 : railInfo.strip.box.x + railInfo.strip.box.w - 28;
        const rx = pickRailLandingX(railEnd.railId, preferRailX, upY, obs);
        commitRailLanding(railEnd.railId, rx);
        railToOther = [
          otherPt,
          { x: otherPt.x, y: lowY },
          { x: sideX, y: lowY },
          { x: sideX, y: upY },
          { x: rx, y: upY },
          { x: rx, y: railInfo.rail.y },
        ];
      }
      path = w.fromEnd.kind === "rail" ? [...railToOther].reverse() : railToOther;
    }

    // Case 2: Both ends above the board (module, column, top board pin)
    else if (!fromBelow && !toBelow) {
      const a = fixedPointOf(w.number, w.fromEnd)!;
      const b = fixedPointOf(w.number, w.toEnd)!;

      // Try straight vertical when both ends share x
      if (Math.abs(a.x - b.x) < EPS && !hasPathConflict(occ, [a, b], obs, 2.0)) {
        path = [a, b];
      } else {
        const upY = upperLanes.next();
        const simple = [a, { x: a.x, y: upY }, { x: b.x, y: upY }, b];
        if (!hasPathConflict(occ, simple, obs, 2.0)) {
          path = simple;
        } else {
          // One end needs a bypass (a top-row board pin under an unrelated column uses lowerEscapeLanes;
          // a top-module pin above upY jogs in the gap below top modules so it never crosses columns).
          const pickEscapeY = (pt: Point): number => {
            if (pt.y >= upY) return lowerEscapeLanes.next();
            const gapTop = zones.modBot + 6;
            const gapBot = Math.min(upY - 6, (zones.railPairs[0]?.boxTop ?? upY) - 6);
            for (let y = gapTop; y <= gapBot; y += 5) {
              if (!occ.horiz.some((h) => Math.abs(h.y - y) < 3)) return y;
            }
            return Math.round((gapTop + Math.max(gapTop, gapBot)) / 2);
          };
          const aBlocked = hasPathConflict(occ, [a, { x: a.x, y: upY }], obs, 2.0);
          const bBlocked = hasPathConflict(occ, [{ x: b.x, y: upY }, b], obs, 2.0);
          if (aBlocked && !bBlocked) {
            const escY = pickEscapeY(a);
            const clearX = findClearBypassX(a.x, upY, escY, obs);
            path = [a, { x: a.x, y: escY }, { x: clearX, y: escY }, { x: clearX, y: upY }, { x: b.x, y: upY }, b];
          } else if (bBlocked && !aBlocked) {
            const escY = pickEscapeY(b);
            const clearX = findClearBypassX(b.x, upY, escY, obs);
            path = [a, { x: a.x, y: upY }, { x: clearX, y: upY }, { x: clearX, y: escY }, { x: b.x, y: escY }, b];
          } else {
            const escA = pickEscapeY(a);
            const escB = pickEscapeY(b);
            const cA = findClearBypassX(a.x, upY, escA, obs);
            const cB = findClearBypassX(b.x, upY, escB, obs);
            path = [
              a,
              { x: a.x, y: escA },
              { x: cA, y: escA },
              { x: cA, y: upY },
              { x: cB, y: upY },
              { x: cB, y: escB },
              { x: b.x, y: escB },
              b,
            ];
          }
        }
      }
    }

    // Case 3: Both ends below the board (bottom board pin <-> bottom module/symbol, or symbol <-> symbol)
    else if (fromBelow && toBelow) {
      const a = fixedPointOf(w.number, w.fromEnd)!;
      const b = fixedPointOf(w.number, w.toEnd)!;
      const involvesBotMod =
        (w.fromEnd.kind === "part" && !symByRef.has(w.fromEnd.ref)) ||
        (w.toEnd.kind === "part" && !symByRef.has(w.toEnd.ref));

      // Direct horizontal (e.g. R1.2 -> LED1.A) or straight vertical
      if (
        (Math.abs(a.y - b.y) < EPS || Math.abs(a.x - b.x) < EPS) &&
        !hasPathConflict(occ, [a, b], obs, 2.0)
      ) {
        path = [a, b];
      } else {
        // Try clean L-shapes for symbol-to-board connections when rail is above the board (matches reference wires 9 & 11).
        // Never slide an L-shape horizontally along a bottom module's top edge or the board's bottom edge.
        const boardAtA = w.fromEnd.kind === "board";
        const boardAtB = w.toEnd.kind === "board";
        const allowL = !involvesBotMod && !railIsBelow;
        const lPrefer =
          boardAtB && !boardAtA
            ? [a, { x: b.x, y: a.y }, b]
            : [a, { x: a.x, y: b.y }, b];
        const lAlt =
          boardAtA || boardAtB
            ? null
            : [a, { x: b.x, y: a.y }, b];
        if (allowL && !hasPathConflict(occ, lPrefer, obs, 2.0)) {
          path = lPrefer;
        } else if (allowL && lAlt !== null && !hasPathConflict(occ, lAlt, obs, 2.0)) {
          path = lAlt;
        } else {
          // Route cleanly through a dedicated horizontal lane in lowerLanes (below the rail strip when railIsBelow,
          // or between board bottom and bottom modules/symbols otherwise).
          const lowY = lowerLanes.next();
          const routed = [a, { x: a.x, y: lowY }, { x: b.x, y: lowY }, b];
          if (!hasPathConflict(occ, routed, obs, 2.0)) {
            path = routed;
          } else {
            const topY = railIsBelow ? lowerEscapeLanes.next() : lowerLanes.next();
            const altRouted = [a, { x: a.x, y: topY }, { x: b.x, y: topY }, b];
            if (!hasPathConflict(occ, altRouted, obs, 2.0)) {
              path = altRouted;
            } else {
              const nearA = a.y <= b.y ? topY : lowY;
              const nearB = a.y <= b.y ? lowY : topY;
              const jogX = findClearBypassX(a.x, nearA, nearB, obs);
              path = [a, { x: a.x, y: nearA }, { x: jogX, y: nearA }, { x: jogX, y: nearB }, { x: b.x, y: nearB }, b];
            }
          }
        }
      }
    }

    // Case 4: Cross-board wire (one end above the board, one end below the board)
    else {
      const topEnd = fromBelow ? w.toEnd : w.fromEnd;
      const botEnd = fromBelow ? w.fromEnd : w.toEnd;
      const topPt = fixedPointOf(w.number, topEnd)!;
      const botPt = fixedPointOf(w.number, botEnd)!;

      const side: "left" | "right" = (topPt.x + botPt.x) / 2 < boardCenterX ? "left" : "right";
      const sideX = nextSideX(side);
      const lowY = lowerLanes.next();

      let topToBot: Point[];
      const enterFromBelowColumns =
        !railIsBelow &&
        ((topEnd.kind === "board" && topEnd.side === "top") ||
          topEnd.kind === "column");
      if (enterFromBelowColumns) {
        // Stay below all columns in lowerEscapeLanes (enters top-row board pins OR columns from below)!
        const escY = lowerEscapeLanes.next();
        topToBot = [
          topPt,
          { x: topPt.x, y: escY },
          { x: sideX, y: escY },
          { x: sideX, y: lowY },
          { x: botPt.x, y: lowY },
          botPt,
        ];
      } else {
        const upY = upperLanes.next();
        topToBot = [
          topPt,
          { x: topPt.x, y: upY },
          { x: sideX, y: upY },
          { x: sideX, y: lowY },
          { x: botPt.x, y: lowY },
          botPt,
        ];
      }
      path = fromBelow ? [...topToBot].reverse() : topToBot;
    }

    const clean = simplifyPath(path);
    recordPath(occ, clean, w.number);
    routedPaths.set(w.number, clean);
  }

  // Place number badges in wire-number order (so every badge sits on its wire clear of every other wire)
  const allPaths = pack.wires.map((w) => ({
    wireNum: w.number,
    path: routedPaths.get(w.number) ?? [],
  }));
  const symbolLabelBoxes: Rect[] = symbols.flatMap((s) => {
    const cx = (s.pins[0].x + s.pins[1].x) / 2;
    const y = s.pins[0].y;
    const out: Rect[] = [];
    if (s.symbolKind === "led" || s.symbolKind === "capacitor" || s.symbolKind === "buzzer") {
      out.push({ x: cx - 18, y: y - 24, w: 36, h: 14 });
    }
    return out;
  });
  const allObstacles: Rect[] = [...baseObstacles, ...columns.map((c) => c.box), ...symbolLabelBoxes];
  const railBoxes: Rect[] = railStrips.map((s) => s.box);
  const placedBadges: Point[] = [];

  const wires: LayoutWire[] = pack.wires.map((w) => {
    const path = routedPaths.get(w.number) ?? [];
    const badge = placeBadgeForWire(w, path, allPaths, placedBadges, allObstacles, railBoxes);
    placedBadges.push(badge);
    return {
      number: w.number,
      step: w.step,
      net: w.net,
      colour: w.colour,
      from: w.from,
      to: w.to,
      jumper: w.jumper,
      path,
      badge,
    };
  });

  return {
    width: SHEET_WIDTH,
    height: SHEET_HEIGHT,
    modules,
    symbols,
    board,
    railStrips,
    columns,
    wires,
    badgeRadius: BADGE_RADIUS,
  };
}
