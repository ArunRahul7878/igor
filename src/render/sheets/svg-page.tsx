/**
 * Standalone 1123 x 794 A4 landscape SVG sheet renderers (pure React SVG, zero HTML/CSS dependencies).
 * Used by `scripts/sheets-export.ts` via `react-dom/server` to generate standalone `.svg` files
 * matching `docs/briefs/sheets/reference/sample_layout.py`.
 */
import React from "react";
import type { ReactElement } from "react";
import { SHEET_HEIGHT, SHEET_WIDTH } from "../../sheets/layout";
import type { SheetLayout } from "../../sheets/layout";
import type { SheetPack, SheetStep, SheetWire } from "../../sheets/model";
import { SheetDiagramLayers } from "./diagram";
import {
  SHEET_FONT_MONO,
  SHEET_FONT_SANS,
  SHEET_INK,
  SHEET_MUTED,
  SHEET_SUB,
  isLightWire,
  isWhiteWire,
  wireHex,
} from "./palette";

const BOX_Y = 602;
const BOX_H = 168;

const r1 = (n: number): number => Math.round(n * 10) / 10;

/** Rough proportional text width estimator (in px) for Inter / Helvetica sans-serif. */
export function estimateSansWidth(text: string, fontSize: number, bold = false): number {
  let units = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if ("ilI1.,:;|!'\"".includes(ch)) units += 0.28;
    else if ("fjrt()[]-– ".includes(ch)) units += 0.36;
    else if ("mwMW@#%&".includes(ch)) units += 0.82;
    else if (ch >= "A" && ch <= "Z") units += 0.66;
    else units += 0.54;
  }
  return units * fontSize * (bold ? 1.06 : 1.0);
}

/** Rough monospace text width estimator (in px) for IBM Plex Mono. */
export function estimateMonoWidth(text: string, fontSize: number): number {
  return text.length * fontSize * 0.61;
}

function clipSans(text: string, maxWidth: number, fontSize: number, bold = false): string {
  if (estimateSansWidth(text, fontSize, bold) <= maxWidth) return text;
  let cut = text.length;
  while (cut > 4 && estimateSansWidth(`${text.slice(0, cut).trimEnd()}…`, fontSize, bold) > maxWidth) {
    cut--;
  }
  return `${text.slice(0, cut).trimEnd()}…`;
}

const HEADER_LEFT_FONT_SIZE = 8.6;
const HEADER_LEFT_LETTER_SPACING = 1.3;

function estimateHeaderLeftWidth(text: string): number {
  return (
    estimateSansWidth(text, HEADER_LEFT_FONT_SIZE, true) * 1.12 +
    Math.max(0, text.length - 1) * (HEADER_LEFT_LETTER_SPACING + 0.05)
  );
}

/**
 * Formats the top-left header text for both on-screen sheets and standalone
 * SVG/PDF pages so both render the exact same string and never clip mid-word:
 * 1. Keep `IGOR · <TITLE> · WIRING SHEETS` if it fits beside the centre title.
 * 2. Otherwise drop ` · WIRING SHEETS` first.
 * 3. If the title alone is still too long, cut at a word boundary and add `…`.
 */
export function formatSheetHeaderLeft(
  packTitle: string,
  centerTitle: string,
  step?: number,
  totalSteps?: number,
): string {
  const pillW = step !== undefined && totalSteps !== undefined ? 64 : 0;
  const titleW = estimateSansWidth(centerTitle, 17, true);
  const centerTotalW = pillW > 0 ? pillW + 8 + titleW : titleW;
  const centerLeft = r1(SHEET_WIDTH / 2 - centerTotalW / 2);
  const maxLeftW = Math.max(140, centerLeft - 56);

  const upper = packTitle.trim().toUpperCase();
  const full = `IGOR · ${upper} · WIRING SHEETS`;
  if (estimateHeaderLeftWidth(full) <= maxLeftW) return full;

  const noSuffix = `IGOR · ${upper}`;
  if (estimateHeaderLeftWidth(noSuffix) <= maxLeftW) return noSuffix;

  const words = upper.split(/\s+/).filter(Boolean);
  let chosen = "";
  for (const word of words) {
    const candidate = chosen === "" ? word : `${chosen} ${word}`;
    const cleaned = candidate.replace(/[\s([\-–·,:;]+$/, "");
    if (cleaned === "") continue;
    if (estimateHeaderLeftWidth(`IGOR · ${cleaned}…`) <= maxLeftW) {
      chosen = candidate;
    } else {
      break;
    }
  }
  if (chosen !== "") {
    const cleaned = chosen.replace(/[\s([\-–·,:;]+$/, "");
    return `IGOR · ${cleaned}…`;
  }

  // Fallback only if the single first word alone exceeds maxLeftW.
  const prefix = "IGOR · ";
  let cut = upper.length;
  while (cut > 1 && estimateHeaderLeftWidth(`${prefix}${upper.slice(0, cut).trimEnd()}…`) > maxLeftW) {
    cut--;
  }
  return `${prefix}${upper.slice(0, cut).trimEnd()}…`;
}

/** Word-wraps a single string into lines fitting within `maxWidth` px. */
export function wrapSansLines(text: string, maxWidth: number, fontSize: number): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  if (words.length === 0) return [""];
  const lines: string[] = [];
  let cur = words[0];
  for (let i = 1; i < words.length; i++) {
    const next = `${cur} ${words[i]}`;
    if (estimateSansWidth(next, fontSize) <= maxWidth) {
      cur = next;
    } else {
      lines.push(cur);
      cur = words[i];
    }
  }
  lines.push(cur);
  return lines;
}

/** Wraps a monospace line cleanly at word boundaries (or character boundary) within `maxWidth`. */
export function wrapMonoLines(text: string, maxWidth: number, fontSize: number): string[] {
  const maxChars = Math.max(20, Math.floor(maxWidth / (fontSize * 0.61)));
  if (text.length <= maxChars) return [text];
  const indentMatch = text.match(/^(\s+)/);
  const contIndent = indentMatch ? `${indentMatch[1]}  ` : "  ";
  const out: string[] = [];
  let rem = text;
  let first = true;
  while (rem.length > maxChars) {
    const limit = first ? maxChars : maxChars - contIndent.length;
    let split = rem.lastIndexOf(" ", limit);
    if (split < Math.floor(limit * 0.45)) split = limit;
    out.push((first ? "" : contIndent) + rem.slice(0, split).trimEnd());
    rem = rem.slice(split).trimStart();
    first = false;
  }
  if (rem.length > 0) out.push((first ? "" : contIndent) + rem);
  return out;
}

/** Type sizes for the coding-AI block, largest first. The first one that leaves room for the NEVER box is used. */
const AI_BLOCK_SIZES: readonly { fontSize: number; pitch: number }[] = [
  { fontSize: 8.4, pitch: 14 },
  { fontSize: 7.6, pitch: 12.4 },
  { fontSize: 6.8, pitch: 11 },
  { fontSize: 6.2, pitch: 10 },
];
const AI_BLOCK_TOP = 96;
const AI_BLOCK_TEXT_WIDTH = 452;

function neverBoxNeed(neverRules: readonly string[]): number {
  const wrapped = neverRules.reduce((sum, item) => sum + wrapSansLines(item, 460, 9.6).length, 0);
  return Math.max(114, 34 + wrapped * 14.5 + neverRules.length * 1.5 + 10);
}

/**
 * Wraps the coding-AI text for the last page at the largest type size that still leaves the NEVER box
 * its full height. The text is never cut: a longer plan gets smaller type, not fewer lines.
 */
export function fitAiBlock(
  aiText: string,
  neverRules: readonly string[],
): { fontSize: number; pitch: number; lines: string[] } {
  const room = SHEET_HEIGHT - 24 - AI_BLOCK_TOP - 16 - neverBoxNeed(neverRules) - 58 - 16;
  const raw = aiText.split("\n");
  let last = { ...AI_BLOCK_SIZES[0], lines: raw };
  for (const size of AI_BLOCK_SIZES) {
    const lines = raw.flatMap((ln) => wrapMonoLines(ln, AI_BLOCK_TEXT_WIDTH, size.fontSize));
    last = { ...size, lines };
    if (lines.length * size.pitch <= room) break;
  }
  return last;
}

/** Where the wire table of a wire-list page starts, and how far apart its rows are. */
const WIRE_LIST_TOP = 104;
function wireListRowStep(wireCount: number): number {
  return wireCount > 18 ? 23 : 25.5;
}

export const LOAD_SKETCH_TITLE = "HOW TO LOAD THE SKETCH";
/** The "How to load the sketch" box: under the wire table, the table's width. */
const LOAD_SKETCH_BOX = { x: 32, w: 528, fontSize: 9.2, lineHeight: 12.2, pad: 12, titleH: 26 } as const;

/**
 * Places the "How to load the sketch" box at the foot of the first wire-list page, under the wire
 * table. `fits` is false when a line would be cut or the box would touch the table's last row.
 */
export function loadSketchBoxFit(
  lines: readonly string[],
  wiresOnPage: number,
): { y: number; h: number; textWidth: number; tableBottom: number; fit: BulletFit; fits: boolean } {
  const { w, fontSize, lineHeight, pad, titleH } = LOAD_SKETCH_BOX;
  const textWidth = w - 2 * pad - 12;
  const tableBottom = WIRE_LIST_TOP + 26 + Math.max(0, wiresOnPage - 1) * wireListRowStep(wiresOnPage) + 8;
  const wrappedLines = lines.reduce((sum, item) => sum + wrapSansLines(item, textWidth, fontSize).length, 0);
  const wanted = titleH + fontSize + Math.max(0, wrappedLines - 1) * lineHeight + Math.max(0, lines.length - 1) * 1.5 + 10;
  const room = SHEET_HEIGHT - 24 - tableBottom - 10;
  const h = r1(Math.min(wanted, room));
  const fit = fitBullets(lines, textWidth, h - titleH - 8, fontSize, lineHeight);
  return { y: r1(SHEET_HEIGHT - 24 - h), h, textWidth, tableBottom, fit, fits: fit.fits && h > titleH };
}

function paginateWireList(wires: readonly SheetWire[]): SheetWire[][] {
  if (wires.length <= 22) return [[...wires]];
  const pages: SheetWire[][] = [];
  for (let i = 0; i < wires.length; i += 20) {
    pages.push(wires.slice(i, i + 20));
  }
  return pages;
}

function SvgBadge({ x, y, number, colour }: { x: number; y: number; number: number; colour: string }) {
  const hex = wireHex(colour);
  const fg = isLightWire(colour) ? "#111111" : "#ffffff";
  const stroke = isWhiteWire(colour) ? "#111111" : "none";
  return (
    <g>
      <circle cx={x} cy={y} r={8.2} fill={hex} stroke={stroke} strokeWidth={1} />
      <text
        x={x}
        y={y + 3.2}
        fontFamily={SHEET_FONT_SANS}
        fontSize={8.6}
        fontWeight={700}
        fill={fg}
        textAnchor="middle"
      >
        {number}
      </text>
    </g>
  );
}

function SvgHeader({
  packTitle,
  title,
  sub,
  page,
  totalPages,
  step,
  totalSteps,
}: {
  packTitle: string;
  title: string;
  sub: string;
  page: number;
  totalPages: number;
  step?: number;
  totalSteps?: number;
}) {
  const leftText = formatSheetHeaderLeft(packTitle, title, step, totalSteps);
  const rightText = `IGOR · checked plan · page ${page}/${totalPages}`;
  const pillW = step !== undefined && totalSteps !== undefined ? 60 : 0;
  const titleW = estimateSansWidth(title, 17, true);
  const centerTotalW = pillW > 0 ? pillW + 8 + titleW : titleW;
  const centerLeft = r1(SHEET_WIDTH / 2 - centerTotalW / 2);
  const clippedSub = clipSans(sub, SHEET_WIDTH - 64, 10, false);

  return (
    <g data-layer="header">
      <rect width={SHEET_WIDTH} height={SHEET_HEIGHT} fill="#ffffff" />
      <text
        x={32}
        y={40}
        fontFamily={SHEET_FONT_SANS}
        fontSize={8.6}
        fontWeight={700}
        fill="#4b5563"
        letterSpacing="1.3"
      >
        {leftText}
      </text>
      <text
        x={SHEET_WIDTH - 32}
        y={40}
        fontFamily={SHEET_FONT_SANS}
        fontSize={8.6}
        fontWeight={400}
        fill="#4b5563"
        textAnchor="end"
      >
        {rightText}
      </text>

      {step !== undefined && totalSteps !== undefined ? (
        <g>
          <rect x={centerLeft} y={27} width={pillW} height={20} rx={5} fill={SHEET_INK} />
          <text
            x={centerLeft + pillW / 2}
            y={40.5}
            fontFamily={SHEET_FONT_SANS}
            fontSize={10}
            fontWeight={700}
            fill="#ffffff"
            textAnchor="middle"
          >
            {`STEP ${step}/${totalSteps}`}
          </text>
          <text
            x={centerLeft + pillW + 8}
            y={42}
            fontFamily={SHEET_FONT_SANS}
            fontSize={17}
            fontWeight={700}
            fill={SHEET_INK}
          >
            {title}
          </text>
        </g>
      ) : (
        <text
          x={SHEET_WIDTH / 2}
          y={42}
          fontFamily={SHEET_FONT_SANS}
          fontSize={17}
          fontWeight={700}
          fill={SHEET_INK}
          textAnchor="middle"
        >
          {title}
        </text>
      )}

      <line x1={32} y1={56} x2={SHEET_WIDTH - 32} y2={56} stroke={SHEET_INK} strokeWidth={0.8} />
      <text
        x={SHEET_WIDTH / 2}
        y={72}
        fontFamily={SHEET_FONT_SANS}
        fontSize={10}
        fontWeight={400}
        fill={SHEET_SUB}
        textAnchor="middle"
      >
        {clippedSub}
      </text>
    </g>
  );
}

function SvgBox({
  x,
  y,
  w,
  h,
  title,
  children,
}: {
  x: number;
  y: number;
  w: number;
  h: number;
  title: string;
  children?: ReactElement | ReactElement[] | null;
}) {
  return (
    <g>
      <rect x={x} y={y} width={w} height={h} rx={8} fill="#ffffff" stroke="#c9ccd3" strokeWidth={1} />
      <text
        x={x + 12}
        y={y + 18}
        fontFamily={SHEET_FONT_SANS}
        fontSize={8.6}
        fontWeight={700}
        fill={SHEET_SUB}
        letterSpacing="1.3"
      >
        {title}
      </text>
      {children}
    </g>
  );
}

/** Words printed bold at the start of a bullet. */
export const LEAD_BOLD_PREFIXES = [
  "Dot",
  "Numbers",
  "Rails and columns",
  "Yellow",
  "F–M / F–F / M–M",
  "F–M / F–F",
  "solder",
  "Nothing goes to VIN.",
  "VIN:",
  "USB unplugged",
  "Beep:",
  "Silent:",
];

function renderBoldLead(line: string, isFirstOfBullet: boolean) {
  if (!isFirstOfBullet) return line;
  for (const prefix of LEAD_BOLD_PREFIXES) {
    if (line.startsWith(prefix) && line.length > prefix.length) {
      return (
        <>
          <tspan fontWeight={700}>{prefix}</tspan>
          {line.slice(prefix.length)}
        </>
      );
    }
  }
  return line;
}

/** Steps down in type size for a bullet list that does not fit its box: [font size change, line height change, gap between bullets]. */
const BULLET_FIT_STEPS: readonly (readonly [number, number, number])[] = [
  [0, 0, 1.5],
  [-0.8, -1.4, 1.5],
  [-1.4, -2.4, 1.0],
  [-2.0, -3.2, 0.8],
  [-2.0, -3.8, 0.6],
  [-2.6, -4.4, 0.6],
];

export interface BulletFit {
  fontSize: number;
  lineHeight: number;
  /** Space between two bullets. */
  gap: number;
  /** Each item wrapped to the text width at `fontSize`. */
  wrapped: string[][];
  /** False when even the smallest type cannot show every line inside `height`. */
  fits: boolean;
}

/**
 * Picks the largest type size at which every line of a bullet list fits a box `height` tall
 * (measured from the top of the first line to the baseline of the last). Nothing is dropped
 * to make room: a longer list gets smaller type.
 */
export function fitBullets(
  items: readonly string[],
  textWidth: number,
  height: number,
  fontSize = 9.2,
  lineHeight = 12.2,
): BulletFit {
  let fit: BulletFit = { fontSize, lineHeight, gap: 1.5, wrapped: [], fits: false };
  for (const [dFont, dLine, gap] of BULLET_FIT_STEPS) {
    const fs = Math.max(6.6, r1(fontSize + dFont));
    const lh = Math.max(7.8, r1(lineHeight + dLine));
    const wrapped = items.map((item) => wrapSansLines(item, textWidth, fs));
    const lines = wrapped.reduce((sum, arr) => sum + arr.length, 0);
    const used = fs + Math.max(0, lines - 1) * lh + Math.max(0, items.length - 1) * gap;
    fit = { fontSize: fs, lineHeight: lh, gap, wrapped, fits: used <= height };
    if (fit.fits) break;
  }
  return fit;
}

/** Text width and usable height of the BEFORE YOU POWER and CHECK IT WORKS boxes on a step page. */
export const STEP_BOX_FIT = {
  before: { textWidth: 216, height: 134 },
  works: { textWidth: 200, height: 134 },
} as const;

function SvgBullets({
  x,
  y,
  w,
  maxY,
  items,
  fontSize = 9.2,
  lineHeight = 12.2,
}: {
  x: number;
  y: number;
  w: number;
  maxY: number;
  items: readonly string[];
  fontSize?: number;
  lineHeight?: number;
}) {
  // Smaller type, never fewer lines, when the list would run past the bottom of the box.
  const fit = fitBullets(items, w - 12, maxY - y, fontSize, lineHeight);
  const fs = fit.fontSize;
  const lh = fit.lineHeight;
  const wrapped = fit.wrapped;

  const elements: ReactElement[] = [];
  let cursorY = y + fs;
  wrapped.forEach((lines, bi) => {
    lines.forEach((ln, li) => {
      const cy = r1(cursorY);
      if (li === 0) {
        elements.push(
          <circle key={`dot-${bi}`} cx={r1(x + 2.5)} cy={r1(cy - 3)} r={1.6} fill={SHEET_INK} />,
        );
      }
      elements.push(
        <text
          key={`t-${bi}-${li}`}
          x={r1(x + 10)}
          y={cy}
          fontFamily={SHEET_FONT_SANS}
          fontSize={fs}
          fontWeight={400}
          fill={SHEET_INK}
        >
          {renderBoldLead(ln, li === 0)}
        </text>,
      );
      cursorY += lh;
    });
    cursorY += fit.gap;
  });

  return <g>{elements}</g>;
}

/** The HOW TO READ IT box of page 1, one string per bullet. The same list is printed on screen and on paper. */
export function howToReadItems(pack: SheetPack, usesBreadboard: boolean): string[] {
  return [
    "Dot = the wire ends there.",
    "Crossings without a dot are not joined.",
    "Numbers = build order and wire list row (last page).",
    ...(usesBreadboard
      ? [
          "Rails and columns are breadboard pieces: horizontal rails and vertical columns (holes a to e) are each joined.",
        ]
      : []),
    "Yellow on step pages = the ends you wire in that step.",
    "F–M / F–F / M–M = the jumper wire to use.",
    ...(pack.wires.some((w) => w.jumper === "solder")
      ? ["solder = no jumper fits that wire: solder or screw it."]
      : []),
    // Every safety check on the step pages is a "Beep:" or "Silent:" line, so the two words are explained once here.
    "Beep: meter on continuity, touch the two points, it must beep. Silent: it must not beep.",
  ];
}

/** Text width and usable height of the HOW TO READ IT and RULES boxes on page 1. */
export const OVERVIEW_BOX_FIT = {
  how: { textWidth: 242, height: 136 },
  rules: { textWidth: 235, height: 136 },
  fontSize: 8.5,
  lineHeight: 11.4,
} as const;

function OverviewSvgPage({
  pack,
  layout,
  totalPages,
}: {
  pack: SheetPack;
  layout: SheetLayout;
  totalPages: number;
}) {
  const usesBreadboard = layout.railStrips.length > 0 || layout.columns.length > 0;
  const howItems = howToReadItems(pack, usesBreadboard);
  const legendItems = pack.colourLegend.slice(0, 16);
  const twoColLegend = legendItems.length > 8;
  const rowsPerCol = twoColLegend ? Math.ceil(legendItems.length / 2) : legendItems.length;
  const legendRowStep = twoColLegend
    ? Math.min(16, Math.floor(126 / Math.max(1, rowsPerCol)))
    : legendItems.length <= 6
      ? 18
      : legendItems.length === 7
        ? 16.5
        : 15;
  const legendFontSize = twoColLegend ? 8.0 : legendItems.length > 6 ? 8.6 : 9.1;
  const partsDense = pack.partsNeeded.length > 8;
  const partsTwoCol = pack.partsNeeded.length > 10;
  const partsMid = Math.ceil(pack.partsNeeded.length / 2);

  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox={`0 0 ${SHEET_WIDTH} ${SHEET_HEIGHT}`}
      width={SHEET_WIDTH}
      height={SHEET_HEIGHT}
      data-sheet="overview"
    >
      <SvgHeader
        packTitle={pack.title}
        title="Everything on one page"
        sub={pack.verdictLine}
        page={1}
        totalPages={totalPages}
      />
      <SheetDiagramLayers layout={layout} activeStep={null} />

      <SvgBox x={32} y={BOX_Y} w={248} h={BOX_H} title="PARTS NEEDED">
        {partsTwoCol ? (
          <g>
            <SvgBullets
              x={44}
              y={BOX_Y + 25}
              w={110}
              maxY={BOX_Y + BOX_H - 7}
              items={pack.partsNeeded.slice(0, partsMid)}
              fontSize={7.8}
              lineHeight={10.8}
            />
            <SvgBullets
              x={158}
              y={BOX_Y + 25}
              w={110}
              maxY={BOX_Y + BOX_H - 7}
              items={pack.partsNeeded.slice(partsMid)}
              fontSize={7.8}
              lineHeight={10.8}
            />
          </g>
        ) : (
          <SvgBullets
            x={44}
            y={BOX_Y + 25}
            w={224}
            maxY={BOX_Y + BOX_H - 7}
            items={pack.partsNeeded}
            fontSize={partsDense ? 8.1 : 8.7}
            lineHeight={partsDense ? 11.4 : 13.0}
          />
        )}
      </SvgBox>

      <SvgBox x={290} y={BOX_Y} w={232} h={BOX_H} title="WIRE COLOURS">
        <g>
          {legendItems.map((item, i) => {
            const colIdx = twoColLegend ? Math.floor(i / rowsPerCol) : 0;
            const rowIdx = twoColLegend ? i % rowsPerCol : i;
            const cx = 302 + colIdx * 106;
            const cy = BOX_Y + 34 + rowIdx * legendRowStep;
            const hex = wireHex(item.colour);
            const white = isWhiteWire(item.colour);
            const swW = twoColLegend ? 16 : 22;
            const swH = twoColLegend ? 5 : 6;
            const textGap = twoColLegend ? 22 : 30;
            const labelMaxW = twoColLegend ? 82 : 178;
            return (
              <g key={`${item.colour}-${item.label}`}>
                <rect
                  x={cx}
                  y={cy - swH / 2 - 1}
                  width={swW}
                  height={swH}
                  rx={swH / 2}
                  fill={hex}
                  stroke={white ? "#111111" : "none"}
                  strokeWidth={white ? 0.8 : 0}
                />
                <text
                  x={cx + textGap}
                  y={cy + 2.4}
                  fontFamily={SHEET_FONT_SANS}
                  fontSize={legendFontSize}
                  fontWeight={400}
                  fill={SHEET_INK}
                >
                  {clipSans(item.label, labelMaxW, legendFontSize)}
                </text>
              </g>
            );
          })}
        </g>
      </SvgBox>

      <SvgBox x={532} y={BOX_Y} w={278} h={BOX_H} title="HOW TO READ IT">
        <SvgBullets
          x={544}
          y={BOX_Y + 25}
          w={254}
          maxY={BOX_Y + BOX_H - 7}
          items={howItems}
          fontSize={8.5}
          lineHeight={11.4}
        />
      </SvgBox>

      <SvgBox x={820} y={BOX_Y} w={271} h={BOX_H} title="RULES">
        <SvgBullets
          x={832}
          y={BOX_Y + 25}
          w={247}
          maxY={BOX_Y + BOX_H - 7}
          items={pack.rules}
          fontSize={8.5}
          lineHeight={11.4}
        />
      </SvgBox>
    </svg>
  );
}

function StepSvgPage({
  pack,
  layout,
  step,
  page,
  totalPages,
}: {
  pack: SheetPack;
  layout: SheetLayout;
  step: SheetStep;
  page: number;
  totalPages: number;
}) {
  const stepWires = pack.wires.filter((w) => w.step === step.number);
  const cols = stepWires.length > 10 ? 3 : 2;
  const per = Math.max(1, Math.ceil(stepWires.length / cols));
  const cw = 524 / cols;
  const rowStep = per >= 5 ? Math.min(24, Math.floor(124 / per)) : 25;
  // Three columns are too narrow for "from → to" on one line: the destination was cut off. The two ends go
  // on two lines there, and the colour swatch gives its room to the text (the number badge has the colour).
  const twoLine = cols === 3;
  const fontSize = twoLine ? (per >= 7 ? 7.0 : 7.6) : per >= 5 ? 8.6 : 9.2;
  const lineGap = twoLine ? Math.min(8.6, rowStep / 2 - 0.6) : 0;

  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox={`0 0 ${SHEET_WIDTH} ${SHEET_HEIGHT}`}
      width={SHEET_WIDTH}
      height={SHEET_HEIGHT}
      data-sheet={`step-${step.number}`}
    >
      <SvgHeader
        packTitle={pack.title}
        title={step.title}
        sub={step.subLine}
        page={page}
        totalPages={totalPages}
        step={step.number}
        totalSteps={pack.steps.length}
      />
      <SheetDiagramLayers layout={layout} activeStep={step.number} />

      <SvgBox x={32} y={BOX_Y} w={548} h={BOX_H} title="WIRES IN THIS STEP">
        <g>
          {stepWires.map((w, i) => {
            const colIdx = Math.floor(i / per);
            const rowIdx = i % per;
            const cx = 44 + colIdx * cw;
            const cy = BOX_Y + 38 + rowIdx * rowStep;
            const hex = wireHex(w.colour);
            const white = isWhiteWire(w.colour);
            const labelMaxW = twoLine ? cw - 66 : cw - 86;
            return (
              <g key={w.number}>
                <SvgBadge x={cx + 9} y={cy} number={w.number} colour={w.colour} />
                {twoLine ? (
                  <g>
                    <text
                      x={cx + 24}
                      y={r1(cy + 3.2 - lineGap / 2)}
                      fontFamily={SHEET_FONT_SANS}
                      fontSize={fontSize}
                      fontWeight={400}
                      fill={SHEET_INK}
                    >
                      {clipSans(`${w.from} →`, labelMaxW, fontSize)}
                    </text>
                    <text
                      x={cx + 24}
                      y={r1(cy + 3.2 + lineGap / 2)}
                      fontFamily={SHEET_FONT_SANS}
                      fontSize={fontSize}
                      fontWeight={400}
                      fill={SHEET_INK}
                    >
                      {clipSans(w.to, labelMaxW, fontSize)}
                    </text>
                  </g>
                ) : (
                  <text
                    x={cx + 24}
                    y={cy + 3.2}
                    fontFamily={SHEET_FONT_SANS}
                    fontSize={fontSize}
                    fontWeight={400}
                    fill={SHEET_INK}
                  >
                    {clipSans(`${w.from} → ${w.to}`, labelMaxW, fontSize)}
                  </text>
                )}
                {!twoLine && (
                  <rect
                    x={cx + cw - 58}
                    y={cy - 2.5}
                    width={16}
                    height={5}
                    rx={2.5}
                    fill={hex}
                    stroke={white ? "#111111" : "none"}
                    strokeWidth={white ? 0.8 : 0}
                  />
                )}
                <text
                  x={cx + cw - 36}
                  y={cy + 3.2}
                  fontFamily={SHEET_FONT_MONO}
                  fontSize={7.8}
                  fontWeight={600}
                  fill={SHEET_MUTED}
                >
                  {w.jumper}
                </text>
                {rowIdx < per - 1 && i + 1 < stepWires.length && (
                  <line
                    x1={cx + 2}
                    y1={cy + rowStep / 2}
                    x2={cx + cw - 12}
                    y2={cy + rowStep / 2}
                    stroke="#e5e7eb"
                    strokeWidth={0.7}
                  />
                )}
              </g>
            );
          })}
        </g>
      </SvgBox>

      <SvgBox x={592} y={BOX_Y} w={252} h={BOX_H} title="BEFORE YOU POWER">
        <SvgBullets x={604} y={BOX_Y + 26} w={228} maxY={BOX_Y + BOX_H - 8} items={step.before} />
      </SvgBox>

      <SvgBox x={856} y={BOX_Y} w={235} h={BOX_H} title="CHECK IT WORKS">
        <SvgBullets x={868} y={BOX_Y + 26} w={212} maxY={BOX_Y + BOX_H - 8} items={step.works} />
      </SvgBox>
    </svg>
  );
}

function WireListSvgPage({
  pack,
  wires,
  page,
  totalPages,
  continued,
  showSideCards,
}: {
  pack: SheetPack;
  wires: readonly SheetWire[];
  page: number;
  totalPages: number;
  continued: boolean;
  showSideCards: boolean;
}) {
  const y0 = WIRE_LIST_TOP;
  const rowStep = wireListRowStep(wires.length);
  const loadBox = showSideCards && pack.loadSketch.length > 0 ? loadSketchBoxFit(pack.loadSketch, wires.length) : null;
  const aiX = 596;
  const rawAiLines = pack.aiText.split("\n");
  const aiFit = fitAiBlock(pack.aiText, pack.neverRules);
  const wrappedAiLines = aiFit.lines;
  const aiCodeH = wrappedAiLines.length * aiFit.pitch + 16;
  const aiBoxH = Math.max(150, 58 + aiCodeH);
  const neverY = AI_BLOCK_TOP + aiBoxH + 16;
  const neverH = Math.min(SHEET_HEIGHT - 24 - neverY, neverBoxNeed(pack.neverRules));

  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox={`0 0 ${SHEET_WIDTH} ${SHEET_HEIGHT}`}
      width={SHEET_WIDTH}
      height={SHEET_HEIGHT}
      data-sheet={continued ? "wire-list-continued" : "wire-list"}
    >
      <SvgHeader
        packTitle={pack.title}
        title={
          continued
            ? "Wire list (continued) · tick each wire as you plug it in"
            : "Wire list · tick each wire as you plug it in"
        }
        sub={`The same ${pack.wires.length} wires as the drawings, in build order.`}
        page={page}
        totalPages={totalPages}
      />

      {/* Left wire table */}
      <g>
        {(
          [
            [40, "#"],
            [86, "FROM"],
            [262, "TO"],
            [430, "JUMPER"],
            [492, "STEP"],
          ] as const
        ).map(([hx, lab]) => (
          <text
            key={lab}
            x={hx}
            y={y0}
            fontFamily={SHEET_FONT_SANS}
            fontSize={8}
            fontWeight={700}
            fill={SHEET_MUTED}
            letterSpacing="1"
          >
            {lab}
          </text>
        ))}
        <line x1={32} y1={y0 + 7} x2={560} y2={y0 + 7} stroke={SHEET_INK} strokeWidth={0.7} />

        {wires.map((w, i) => {
          const y = y0 + 26 + i * rowStep;
          return (
            <g key={w.number}>
              <rect
                x={38}
                y={y - 9}
                width={12}
                height={12}
                rx={2}
                fill="#ffffff"
                stroke={SHEET_INK}
                strokeWidth={1.1}
              />
              <SvgBadge x={66} y={y - 3} number={w.number} colour={w.colour} />
              <text
                x={86}
                y={y}
                fontFamily={SHEET_FONT_SANS}
                fontSize={9.8}
                fontWeight={600}
                fill={SHEET_INK}
              >
                {clipSans(w.from, 168, 9.8, true)}
              </text>
              <text
                x={262}
                y={y}
                fontFamily={SHEET_FONT_SANS}
                fontSize={9.8}
                fontWeight={400}
                fill={SHEET_INK}
              >
                {clipSans(w.to, 160, 9.8, false)}
              </text>
              <text
                x={430}
                y={y}
                fontFamily={SHEET_FONT_MONO}
                fontSize={8.8}
                fontWeight={600}
                fill={SHEET_MUTED}
              >
                {w.jumper}
              </text>
              <text
                x={500}
                y={y}
                fontFamily={SHEET_FONT_SANS}
                fontSize={9.8}
                fontWeight={400}
                fill={SHEET_MUTED}
              >
                {w.step}
              </text>
              <line
                x1={32}
                y1={y + rowStep - 16}
                x2={560}
                y2={y + rowStep - 16}
                stroke="#e5e7eb"
                strokeWidth={0.7}
              />
            </g>
          );
        })}
      </g>

      {/* Under the wire table: how to load the sketch the sheets page offers */}
      {loadBox !== null && (
        <g data-box="load-sketch">
          <SvgBox x={LOAD_SKETCH_BOX.x} y={loadBox.y} w={LOAD_SKETCH_BOX.w} h={loadBox.h} title={LOAD_SKETCH_TITLE}>
            <SvgBullets
              x={LOAD_SKETCH_BOX.x + LOAD_SKETCH_BOX.pad}
              y={loadBox.y + LOAD_SKETCH_BOX.titleH}
              w={loadBox.textWidth + 12}
              maxY={loadBox.y + loadBox.h - 8}
              items={pack.loadSketch}
              fontSize={LOAD_SKETCH_BOX.fontSize}
              lineHeight={LOAD_SKETCH_BOX.lineHeight}
            />
          </SvgBox>
        </g>
      )}

      {/* Right column: FOR YOUR CODING AI + NEVER */}
      {showSideCards && (
        <g>
          <SvgBox
            x={aiX}
            y={96}
            w={496}
            h={aiBoxH}
            title={`FOR YOUR CODING AI · THE SAME PLAN IN ${rawAiLines.length} LINES`}
          >
            <g>
              <text
                x={aiX + 12}
                y={132}
                fontFamily={SHEET_FONT_SANS}
                fontSize={9.2}
                fontWeight={400}
                fill={SHEET_SUB}
              >
                Paste this into Claude, Kiro or ChatGPT and ask for the firmware.
              </text>
              <rect
                x={aiX + 12}
                y={142}
                width={472}
                height={aiCodeH}
                rx={6}
                fill="#f6f7f9"
                stroke="#e1e4ea"
                strokeWidth={1}
              />
              {wrappedAiLines.map((ln, idx) => (
                <text
                  key={idx}
                  x={aiX + 22}
                  y={r1(146 + aiFit.pitch + idx * aiFit.pitch)}
                  fontFamily={SHEET_FONT_MONO}
                  fontSize={aiFit.fontSize}
                  fontWeight={500}
                  fill={SHEET_INK}
                  xmlSpace="preserve"
                >
                  {ln}
                </text>
              ))}
            </g>
          </SvgBox>

          <SvgBox x={aiX} y={neverY} w={496} h={neverH} title="NEVER">
            <SvgBullets
              x={aiX + 12}
              y={neverY + 26}
              w={472}
              maxY={neverY + neverH - 8}
              items={pack.neverRules}
              fontSize={9.6}
              lineHeight={13}
            />
          </SvgBox>
        </g>
      )}
    </svg>
  );
}

/** Returns one standalone React `<svg>` element per printable sheet page. */
export function sheetPageSvgElements(pack: SheetPack, layout: SheetLayout): ReactElement[] {
  const wireListPages = paginateWireList(pack.wires);
  const totalPages = 1 + pack.steps.length + wireListPages.length;
  const pages: ReactElement[] = [
    <OverviewSvgPage key="overview" pack={pack} layout={layout} totalPages={totalPages} />,
  ];
  for (const step of pack.steps) {
    pages.push(
      <StepSvgPage
        key={step.stageId}
        pack={pack}
        layout={layout}
        step={step}
        page={step.number + 1}
        totalPages={totalPages}
      />,
    );
  }
  wireListPages.forEach((chunk, idx) => {
    pages.push(
      <WireListSvgPage
        key={`list-${idx}`}
        pack={pack}
        wires={chunk}
        page={1 + pack.steps.length + idx + 1}
        totalPages={totalPages}
        continued={idx > 0}
        showSideCards={idx === 0}
      />,
    );
  });
  return pages;
}
