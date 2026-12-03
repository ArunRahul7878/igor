/**
 * Pure React SVG diagram renderer for printable wiring sheets.
 * Renders the 1123 x 522 drawing band (y = 78..600 in the 1123 x 794 sheet coordinate system).
 */
import React from "react";
import type {
  LayoutBoard,
  LayoutColumn,
  LayoutModule,
  LayoutRailStrip,
  LayoutSymbol,
  LayoutWire,
  Point,
  SheetLayout,
} from "../../sheets/layout";
import {
  SHEET_FONT_MONO,
  SHEET_FONT_SANS,
  SHEET_HALO,
  SHEET_HALO_STROKE,
  SHEET_INK,
  SHEET_MUTED,
  isLightWire,
  isWhiteWire,
  ledPalette,
  resistorBandHexes,
  wireHex,
} from "./palette";
import { fitLabelInBox } from "../fit-label";

function pointsToPath(pts: readonly Point[]): string {
  if (pts.length === 0) return "";
  return `M${pts[0].x},${pts[0].y} ` + pts.slice(1).map((p) => `L${p.x},${p.y}`).join(" ");
}

function countWord(n: number): string {
  const words = ["zero", "one", "two", "three", "four", "five", "six"];
  return words[n] ?? String(n);
}

function breadboardCaptionLines(stripCount: number, colCount: number): string[] {
  const parts: string[] = [];
  if (stripCount > 0) {
    parts.push(`${countWord(stripCount)} ${stripCount === 1 ? "pair" : "pairs"} of rails`);
  }
  if (colCount > 0) {
    parts.push(`${countWord(colCount)} ${colCount === 1 ? "column" : "columns"}`);
  }
  if (parts.length === 0) return [];
  if (parts.length === 2) {
    return [
      "Only the pieces this build",
      `uses are drawn: ${parts[0].replace(" of rails", " of")}`,
      `rails and ${parts[1]}.`,
    ];
  }
  return ["Only the pieces this build", `uses are drawn: ${parts[0]}.`];
}

function renderBreadboard(strips: readonly LayoutRailStrip[], columns: readonly LayoutColumn[]) {
  const hasAnything = strips.length > 0 || columns.length > 0;
  const firstStrip = strips[0];
  const captionX =
    firstStrip !== undefined
      ? Math.max(32, firstStrip.box.x - 150)
      : columns[0] !== undefined
        ? Math.max(32, Math.min(122, columns[0].box.x - 160))
        : 122;
  const captionY = firstStrip !== undefined ? firstStrip.box.y + 20 : columns[0] !== undefined ? columns[0].box.y + 18 : 232;
  const captionLines = breadboardCaptionLines(strips.length, columns.length);

  return (
    <g data-layer="breadboard">
      {hasAnything && captionLines.length > 0 && (
        <g>
          <text
            x={captionX}
            y={captionY}
            fontFamily={SHEET_FONT_SANS}
            fontSize={8.5}
            fontWeight={700}
            fill={SHEET_INK}
            letterSpacing="1.1"
          >
            YOUR BREADBOARD
          </text>
          {captionLines.map((line, i) => (
            <text
              key={i}
              x={captionX}
              y={captionY + 14 + i * 11}
              fontFamily={SHEET_FONT_SANS}
              fontSize={8.2}
              fontWeight={400}
              fill={SHEET_MUTED}
            >
              {line}
            </text>
          ))}
        </g>
      )}

      {strips.map((strip) => {
        const { x, y, w, h } = strip.box;
        const x1 = x + w;
        const plusRail = strip.rails.find((r) => r.polarity === "+");
        const minusRail = strip.rails.find((r) => r.polarity === "−");
        return (
          <g key={`strip-${strip.pairIndex}`}>
            <rect
              x={x}
              y={y}
              width={w}
              height={h}
              rx={6}
              fill="#f4f0e3"
              stroke="#cfc8b4"
              strokeWidth={1}
            />
            {plusRail !== undefined && (
              <line
                x1={x + 12}
                y1={Math.max(y + 5, plusRail.y - 9)}
                x2={x1 - 12}
                y2={Math.max(y + 5, plusRail.y - 9)}
                stroke="#e03131"
                strokeWidth={1.4}
              />
            )}
            {minusRail !== undefined && (
              <line
                x1={x + 12}
                y1={Math.min(y + h - 5, minusRail.y + 9)}
                x2={x1 - 12}
                y2={Math.min(y + h - 5, minusRail.y + 9)}
                stroke="#1c7ed6"
                strokeWidth={1.4}
              />
            )}
            {strip.rails.map((rail) =>
              strip.holeXs.map((hx, hi) => (
                <rect
                  key={`${rail.id}-h-${hi}`}
                  x={hx - 1.6}
                  y={rail.y - 1.6}
                  width={3.2}
                  height={3.2}
                  rx={0.6}
                  fill="#8d8672"
                />
              )),
            )}
            {strip.rails.map((rail) => (
              <text
                key={`${rail.id}-label`}
                x={x1 + 8}
                y={rail.y + 3}
                fontFamily={SHEET_FONT_SANS}
                fontSize={8.4}
                fontWeight={rail.used ? 700 : 500}
                fill={!rail.used ? "#9ca3af" : rail.polarity === "+" ? "#c92a2a" : "#1864ab"}
              >
                {rail.label}
              </text>
            ))}
          </g>
        );
      })}

      {columns.map((col) => {
        const stroke = isWhiteWire(col.colour) ? SHEET_INK : wireHex(col.colour);
        const labelX = col.labelSide === "left" ? col.box.x - 10 : col.box.x + col.box.w + 10;
        const anchor = col.labelSide === "left" ? "end" : "start";
        return (
          <g key={col.id} data-column={col.id}>
            <rect
              x={col.box.x}
              y={col.box.y}
              width={col.box.w}
              height={col.box.h}
              rx={5}
              fill="#f4f0e3"
              stroke={stroke}
              strokeWidth={1.3}
            />
            {col.holeYs.map((hy, i) => (
              <rect
                key={`${col.id}-h-${i}`}
                x={col.xCenter - 1.6}
                y={hy - 1.6}
                width={3.2}
                height={3.2}
                rx={0.6}
                fill="#8d8672"
              />
            ))}
            <text
              x={col.xCenter}
              y={col.box.y - 3}
              fontFamily={SHEET_FONT_MONO}
              fontSize={6.5}
              fontWeight={600}
              fill={SHEET_MUTED}
              textAnchor="middle"
            >
              a
            </text>
            <text
              x={col.xCenter}
              y={col.box.y + col.box.h + 7.5}
              fontFamily={SHEET_FONT_MONO}
              fontSize={6.5}
              fontWeight={600}
              fill={SHEET_MUTED}
              textAnchor="middle"
            >
              e
            </text>
            <text
              x={labelX}
              y={col.labelY}
              fontFamily={SHEET_FONT_SANS}
              fontSize={8.4}
              fontWeight={700}
              fill={SHEET_INK}
              textAnchor={anchor}
            >
              {col.displayTitle}
            </text>
            <text
              x={labelX}
              y={col.labelY + 10}
              fontFamily={SHEET_FONT_SANS}
              fontSize={7.4}
              fontWeight={400}
              fill={SHEET_MUTED}
              textAnchor={anchor}
            >
              holes a to e are joined
            </text>
          </g>
        );
      })}
    </g>
  );
}

const MODULE_PAD_X = 6;
const BADGE_PAD_X = 4;
const BADGE_PAD_Y = 2;

export interface ModuleLabelLayout {
  title: { lines: string[]; fontSize: number; lineHeight: number; startY: number; maxLineWidth: number };
  subtitle: {
    lines: string[];
    fontSize: number;
    lineHeight: number;
    startY: number;
    maxLineWidth: number;
    pillX: number;
    pillY: number;
    pillW: number;
    pillH: number;
    isOwnBadge: boolean;
  } | null;
}

/** Computes fitted 1-or-2-line module title and padded subtitle/badge strictly inside mod.box. */
export function layoutModuleLabels(mod: LayoutModule): ModuleLabelLayout {
  const { x, y, w, h } = mod.box;
  const cx = x + w / 2;
  const pinsOnTop = mod.pinSide === "top";
  const innerW = Math.max(24, w - MODULE_PAD_X * 2);
  const bodyTop = pinsOnTop ? y + 22 : y + 4;
  const bodyBottom = pinsOnTop ? y + h - 4 : y + h - 22;
  const bodyH = Math.max(18, bodyBottom - bodyTop);
  const hasSub = mod.subtitle.trim().length > 0;
  const isOwnBadge = /not hand-checked/i.test(mod.subtitle);

  const titleMaxH = hasSub ? Math.max(12, bodyH * 0.56) : bodyH - 2;
  const titleFit = fitLabelInBox(mod.name, innerW, titleMaxH, {
    maxFontSize: w < 96 ? 10 : 11.2,
    minFontSize: 6.4,
    bold: true,
    allowWrap: true,
    lineHeightRatio: 1.15,
  });

  if (!hasSub) {
    const titleBlockH = titleFit.lines.length * titleFit.lineHeight;
    const startY = bodyTop + (bodyH - titleBlockH) / 2 + titleFit.fontSize * 0.85;
    return {
      title: { ...titleFit, startY },
      subtitle: null,
    };
  }

  const subPadX = isOwnBadge ? BADGE_PAD_X : 0;
  const subPadY = isOwnBadge ? BADGE_PAD_Y : 0;
  const subMaxW = Math.max(20, innerW - subPadX * 2);
  const subMaxH = Math.max(10, bodyH - titleFit.lines.length * titleFit.lineHeight - 3 - subPadY * 2);
  const subFit = fitLabelInBox(mod.subtitle, subMaxW, subMaxH, {
    maxFontSize: 7.4,
    minFontSize: 5.4,
    bold: false,
    allowWrap: true,
    lineHeightRatio: 1.15,
  });

  const titleBlockH = titleFit.lines.length * titleFit.lineHeight;
  const subTextH = subFit.lines.length * subFit.lineHeight;
  const pillH = subTextH + subPadY * 2;
  const pillW = Math.min(innerW, subFit.maxLineWidth + subPadX * 2);
  const gap = Math.max(2, Math.min(4, (bodyH - titleBlockH - pillH) * 0.35));
  const totalH = titleBlockH + gap + pillH;
  const topY = bodyTop + Math.max(0, (bodyH - totalH) / 2);

  const titleStartY = topY + titleFit.fontSize * 0.85;
  const pillY = topY + titleBlockH + gap;
  const subStartY = pillY + subPadY + subFit.fontSize * 0.85;

  return {
    title: { ...titleFit, startY: titleStartY },
    subtitle: {
      ...subFit,
      startY: subStartY,
      pillX: cx - pillW / 2,
      pillY,
      pillW,
      pillH,
      isOwnBadge,
    },
  };
}

function renderModule(mod: LayoutModule) {
  const { x, y, w, h } = mod.box;
  const cx = x + w / 2;
  const pinLabelSize = mod.pins.length > 8 ? 6.6 : 7.2;
  const pinsOnTop = mod.pinSide === "top";
  const screenH = pinsOnTop ? Math.max(24, h - 32) : 30;
  const screenY = pinsOnTop ? y + 25 : y + 8;
  const screenInnerW = Math.max(20, w - 28);
  const screenTitleFit = mod.screen
    ? fitLabelInBox(mod.name, screenInnerW, screenH - 4, {
        maxFontSize: 10,
        minFontSize: 6.2,
        bold: true,
        allowWrap: true,
        lineHeightRatio: 1.15,
      })
    : null;
  const labelLayout = mod.screen ? null : layoutModuleLabels(mod);

  return (
    <g key={mod.ref} data-module={mod.ref}>
      <rect x={x} y={y} width={w} height={h} rx={7} fill={mod.bodyColor} />
      {mod.screen && screenTitleFit !== null ? (
        <>
          <rect
            x={x + 10}
            y={screenY}
            width={Math.max(20, w - 20)}
            height={screenH}
            rx={3}
            fill="#0a0f14"
            stroke="#4b6584"
            strokeWidth={0.8}
          />
          <text
            x={cx}
            y={
              screenY +
              (screenH - screenTitleFit.lines.length * screenTitleFit.lineHeight) / 2 +
              screenTitleFit.fontSize * 0.85
            }
            fontFamily={SHEET_FONT_SANS}
            fontSize={screenTitleFit.fontSize}
            fontWeight={700}
            fill="#9fd3ff"
            textAnchor="middle"
          >
            {screenTitleFit.lines.map((ln, idx) => (
              <tspan key={idx} x={cx} dy={idx === 0 ? 0 : screenTitleFit.lineHeight}>
                {ln}
              </tspan>
            ))}
          </text>
          {mod.subtitle.length > 0 && (
            <text
              x={cx}
              y={pinsOnTop ? y + h + 11 : y - 6}
              fontFamily={SHEET_FONT_SANS}
              fontSize={7.6}
              fontWeight={400}
              fill={SHEET_MUTED}
              textAnchor="middle"
            >
              {mod.subtitle}
            </text>
          )}
        </>
      ) : labelLayout !== null ? (
        <>
          <text
            x={cx}
            y={labelLayout.title.startY}
            fontFamily={SHEET_FONT_SANS}
            fontSize={labelLayout.title.fontSize}
            fontWeight={700}
            fill="#ffffff"
            textAnchor="middle"
            data-module-title={mod.ref}
            aria-label={mod.name}
          >
            {labelLayout.title.lines.map((ln, idx) => (
              <tspan key={idx} x={cx} dy={idx === 0 ? 0 : labelLayout.title.lineHeight}>
                {idx < labelLayout.title.lines.length - 1 ? `${ln} ` : ln}
              </tspan>
            ))}
          </text>
          {labelLayout.subtitle !== null && (
            <g data-module-badge={mod.ref}>
              {labelLayout.subtitle.isOwnBadge && (
                <rect
                  x={labelLayout.subtitle.pillX}
                  y={labelLayout.subtitle.pillY}
                  width={labelLayout.subtitle.pillW}
                  height={labelLayout.subtitle.pillH}
                  rx={3}
                  fill="#0b1526"
                  fillOpacity={0.38}
                  stroke="#dbe6ff"
                  strokeOpacity={0.45}
                  strokeWidth={0.6}
                />
              )}
              <text
                x={cx}
                y={labelLayout.subtitle.startY}
                fontFamily={SHEET_FONT_SANS}
                fontSize={labelLayout.subtitle.fontSize}
                fontWeight={400}
                fill="#dbe6ff"
                textAnchor="middle"
                aria-label={mod.subtitle}
              >
                {labelLayout.subtitle.lines.map((ln, idx) => (
                  <tspan key={idx} x={cx} dy={idx === 0 ? 0 : labelLayout.subtitle!.lineHeight}>
                    {idx < labelLayout.subtitle!.lines.length - 1 ? `${ln} ` : ln}
                  </tspan>
                ))}
              </text>
            </g>
          )}
        </>
      ) : null}

      {mod.pins.map((pin) => (
        <g key={`${mod.ref}-${pin.id}`}>
          <rect
            x={pin.x - 4}
            y={pinsOnTop ? y - 1 : y + h - 7}
            width={8}
            height={8}
            rx={1.5}
            fill={pin.used ? "#f1c40f" : "#8b96a8"}
          />
          <text
            x={pin.x}
            y={pinsOnTop ? y + 18 : y + h - 12}
            fontFamily={SHEET_FONT_MONO}
            fontSize={pinLabelSize}
            fontWeight={pin.used ? 700 : 500}
            fill={pin.used ? "#ffffff" : "#b7c0cf"}
            textAnchor="middle"
          >
            {pin.label}
          </text>
        </g>
      ))}
    </g>
  );
}

function renderBoard(board: LayoutBoard) {
  const { x, y, w, h } = board.box;
  const x1 = x + w;
  const unusedVinPin = board.pins.find((p) => p.unusedVin);

  return (
    <g data-layer="board">
      <rect x={x} y={y} width={w} height={h} rx={8} fill="#18233f" />

      {/* PCB antenna meander (left) */}
      <path
        d={`M${x + 10},${y + 44} v40 M${x + 10},${y + 44} h8 v40 h8 v-40 h8 v40`}
        fill="none"
        stroke="#d4a017"
        strokeWidth={1.6}
      />
      <text
        x={x + 22}
        y={y + 98}
        fontFamily={SHEET_FONT_SANS}
        fontSize={6.4}
        fontWeight={500}
        fill="#9aa6c4"
        textAnchor="middle"
      >
        antenna
      </text>

      {/* RF shield can */}
      <rect x={x + 50} y={y + 38} width={150} height={52} rx={3} fill="#b9bec9" />
      <text
        x={x + 125}
        y={y + 62}
        fontFamily={SHEET_FONT_SANS}
        fontSize={12}
        fontWeight={700}
        fill="#2b3245"
        textAnchor="middle"
      >
        ESP32
      </text>
      <text
        x={x + 125}
        y={y + 76}
        fontFamily={SHEET_FONT_SANS}
        fontSize={7}
        fontWeight={500}
        fill="#4a5266"
        textAnchor="middle"
      >
        WROOM-32
      </text>

      {/* Board title and legend */}
      <text
        x={x + w / 2 + 60}
        y={y + 60}
        fontFamily={SHEET_FONT_SANS}
        fontSize={10.5}
        fontWeight={700}
        fill="#dfe6f7"
        textAnchor="middle"
      >
        {board.title}
      </text>
      <text
        x={x + w / 2 + 60}
        y={y + 74}
        fontFamily={SHEET_FONT_SANS}
        fontSize={7.6}
        fontWeight={400}
        fill="#9aa6c4"
        textAnchor="middle"
      >
        pin names exactly as printed on the board
      </text>

      {/* USB connector (right) */}
      <rect
        x={board.usbBox.x}
        y={board.usbBox.y}
        width={board.usbBox.w}
        height={board.usbBox.h}
        rx={3}
        fill="#c9ccd3"
        stroke="#6b7280"
        strokeWidth={0.8}
      />
      <text
        x={board.usbBox.x + board.usbBox.w + 6}
        y={board.usbBox.y + 20}
        fontFamily={SHEET_FONT_SANS}
        fontSize={8}
        fontWeight={700}
        fill={SHEET_MUTED}
      >
        USB
      </text>

      {/* Pin pads and printed labels */}
      {board.pins.map((pin) => {
        const isTop = pin.side === "top";
        const padY = isTop ? y - 1 : y + h - 8;
        const labelY = isTop ? y + 20 : y + h - 13;
        const padFill = pin.used ? "#f1c40f" : pin.never ? "#e03131" : "#7f8aa3";
        const labelFill = pin.never ? "#ff8787" : pin.used ? "#ffffff" : "#8f9bb8";
        return (
          <g key={`${pin.side}-${pin.index}-${pin.label}`}>
            <rect x={pin.x - 4.5} y={padY} width={9} height={9} rx={1.5} fill={padFill} />
            <text
              x={pin.x}
              y={labelY}
              fontFamily={SHEET_FONT_MONO}
              fontSize={7.6}
              fontWeight={pin.used || pin.never ? 700 : 500}
              fill={labelFill}
              textAnchor="middle"
            >
              {pin.label}
            </text>
          </g>
        );
      })}

      {/* Unused VIN warning callout */}
      {unusedVinPin !== undefined && (
        <text
          x={Math.min(x1 - 12, unusedVinPin.x + 22)}
          y={y + h + 14}
          fontFamily={SHEET_FONT_SANS}
          fontSize={7.6}
          fontWeight={700}
          fill="#c92a2a"
          textAnchor="start"
        >
          VIN (5 V): nothing here
        </text>
      )}
    </g>
  );
}

function renderSymbol(sym: LayoutSymbol, dimmed: boolean) {
  const [p0, p1] = sym.pins;
  const xL = Math.min(p0.x, p1.x);
  const xR = Math.max(p0.x, p1.x);
  const y = p0.y;
  const cx = (xL + xR) / 2;

  return (
    <g key={sym.ref} data-symbol={sym.ref} opacity={dimmed ? 0.3 : 1}>
      <line x1={xL} y1={y} x2={xR} y2={y} stroke="#8a8f98" strokeWidth={1.6} />

      {sym.symbolKind === "resistor" && (() => {
        const bands = resistorBandHexes(sym.value);
        const bodyX = xL + 12;
        const bodyW = Math.max(20, xR - xL - 24);
        return (
          <>
            <rect
              x={bodyX}
              y={y - 6}
              width={bodyW}
              height={12}
              rx={5}
              fill="#e6c98a"
              stroke="#a07d3a"
              strokeWidth={0.8}
            />
            {bands.map((hex, i) => (
              <rect
                key={i}
                x={bodyX + 6 + i * 6}
                y={y - 6}
                width={2.6}
                height={12}
                fill={hex}
              />
            ))}
            <text
              x={cx}
              y={y + 20}
              fontFamily={SHEET_FONT_SANS}
              fontSize={8.2}
              fontWeight={700}
              fill={SHEET_INK}
              textAnchor="middle"
            >
              {sym.valueLabel ?? sym.name}
            </text>
          </>
        );
      })()}

      {sym.symbolKind === "led" && (() => {
        const pal = ledPalette(sym.variant);
        const aPin = sym.pins.find((p) => p.id === "A" || p.label.includes("+")) ?? p0;
        const kPin = sym.pins.find((p) => p !== aPin) ?? p1;
        const topPlaced = sym.placement === "top";
        return (
          <>
            <circle cx={cx} cy={y} r={9} fill={pal.fill} stroke={pal.stroke} strokeWidth={1} />
            <text
              x={cx}
              y={topPlaced ? y + 20 : y - 15}
              fontFamily={SHEET_FONT_SANS}
              fontSize={8.2}
              fontWeight={700}
              fill={SHEET_INK}
              textAnchor="middle"
            >
              LED
            </text>
            <text
              x={aPin.x + 1}
              y={topPlaced ? y - 14 : y + 20}
              fontFamily={SHEET_FONT_SANS}
              fontSize={7.4}
              fontWeight={700}
              fill={SHEET_INK}
              textAnchor="middle"
            >
              long +
            </text>
            <text
              x={kPin.x + 2}
              y={topPlaced ? y - 14 : y + 20}
              fontFamily={SHEET_FONT_SANS}
              fontSize={7.4}
              fontWeight={700}
              fill={SHEET_INK}
              textAnchor="middle"
            >
              short −
            </text>
          </>
        );
      })()}

      {sym.symbolKind === "capacitor" && (() => {
        const negPin = sym.pins.find((p) => p.id === "-" || p.label.includes("−")) ?? p1;
        const posPin = sym.pins.find((p) => p !== negPin) ?? p0;
        const bodyX = cx - 12;
        const negOnRight = negPin.x >= posPin.x;
        const topPlaced = sym.placement === "top";
        return (
          <>
            <rect
              x={bodyX}
              y={y - 9}
              width={24}
              height={18}
              rx={4}
              fill="#2b4c7e"
              stroke="#18233f"
              strokeWidth={1}
            />
            <rect
              x={negOnRight ? bodyX + 17 : bodyX + 2}
              y={y - 8}
              width={5}
              height={16}
              rx={1}
              fill="#cbd5e1"
            />
            <text
              x={posPin.x}
              y={topPlaced ? y - 14 : y + 20}
              fontFamily={SHEET_FONT_SANS}
              fontSize={7.6}
              fontWeight={700}
              fill={SHEET_INK}
              textAnchor="middle"
            >
              +
            </text>
            <text
              x={negPin.x}
              y={topPlaced ? y - 14 : y + 20}
              fontFamily={SHEET_FONT_SANS}
              fontSize={7.6}
              fontWeight={700}
              fill={SHEET_INK}
              textAnchor="middle"
            >
              −
            </text>
            <text
              x={cx}
              y={topPlaced ? y + 20 : y - 14}
              fontFamily={SHEET_FONT_SANS}
              fontSize={8.2}
              fontWeight={700}
              fill={SHEET_INK}
              textAnchor="middle"
            >
              {sym.valueLabel ?? sym.name}
            </text>
          </>
        );
      })()}

      {sym.symbolKind === "button" && (
        <>
          <rect
            x={cx - 11}
            y={y - 11}
            width={22}
            height={22}
            rx={4}
            fill="#4b5563"
            stroke="#1f2937"
            strokeWidth={1}
          />
          <circle cx={cx} cy={y} r={6} fill="#111827" stroke="#9ca3af" strokeWidth={0.8} />
          <text
            x={cx}
            y={y + 22}
            fontFamily={SHEET_FONT_SANS}
            fontSize={8.2}
            fontWeight={700}
            fill={SHEET_INK}
            textAnchor="middle"
          >
            {sym.name}
          </text>
        </>
      )}

      {sym.symbolKind === "buzzer" && (() => {
        const posPin = sym.pins.find((p) => p.id === "+" || p.label.includes("+")) ?? p0;
        const negPin = sym.pins.find((p) => p !== posPin) ?? p1;
        return (
          <>
            <circle cx={cx} cy={y} r={10} fill="#1f2937" stroke="#111827" strokeWidth={1} />
            <circle cx={cx} cy={y} r={3.5} fill="#4b5563" />
            <text
              x={cx}
              y={y - 15}
              fontFamily={SHEET_FONT_SANS}
              fontSize={8.2}
              fontWeight={700}
              fill={SHEET_INK}
              textAnchor="middle"
            >
              {sym.name}
            </text>
            <text
              x={posPin.x}
              y={y + 20}
              fontFamily={SHEET_FONT_SANS}
              fontSize={7.6}
              fontWeight={700}
              fill={SHEET_INK}
              textAnchor="middle"
            >
              +
            </text>
            <text
              x={negPin.x}
              y={y + 20}
              fontFamily={SHEET_FONT_SANS}
              fontSize={7.6}
              fontWeight={700}
              fill={SHEET_INK}
              textAnchor="middle"
            >
              −
            </text>
          </>
        );
      })()}
    </g>
  );
}

function renderWirePath(w: LayoutWire, dimmed: boolean) {
  const d = pointsToPath(w.path);
  const hex = wireHex(w.colour);
  const white = isWhiteWire(w.colour);

  if (dimmed) {
    const tint = white || w.colour.toLowerCase() === "black" ? "#c9c9c9" : hex;
    return (
      <path
        key={`w-dim-${w.number}`}
        d={d}
        fill="none"
        stroke={tint}
        strokeWidth={2.4}
        strokeLinejoin="round"
        opacity={0.28}
      />
    );
  }

  return (
    <g key={`w-act-${w.number}`} data-wire={w.number}>
      <path d={d} fill="none" stroke="#ffffff" strokeWidth={7} strokeLinejoin="round" />
      {white ? (
        <>
          <path d={d} fill="none" stroke="#111111" strokeWidth={4.4} strokeLinejoin="round" />
          <path d={d} fill="none" stroke="#ffffff" strokeWidth={2.4} strokeLinejoin="round" />
        </>
      ) : (
        <path d={d} fill="none" stroke={hex} strokeWidth={3.2} strokeLinejoin="round" />
      )}
    </g>
  );
}

function renderWireEnds(w: LayoutWire, showHalo: boolean) {
  const hex = isWhiteWire(w.colour) ? "#111111" : wireHex(w.colour);
  const start = w.path[0];
  const end = w.path[w.path.length - 1];
  if (start === undefined || end === undefined) return null;

  return (
    <g key={`ends-${w.number}`}>
      {[start, end].map((pt, idx) => (
        <g key={idx}>
          {showHalo && (
            <circle
              cx={pt.x}
              cy={pt.y}
              r={8.5}
              fill={SHEET_HALO}
              stroke={SHEET_HALO_STROKE}
              strokeWidth={0.8}
            />
          )}
          <circle cx={pt.x} cy={pt.y} r={3.6} fill="#ffffff" stroke={hex} strokeWidth={2} />
        </g>
      ))}
    </g>
  );
}

function renderWireBadge(w: LayoutWire) {
  const hex = wireHex(w.colour);
  const fg = isLightWire(w.colour) ? "#111111" : "#ffffff";
  const stroke = isWhiteWire(w.colour) ? "#111111" : "none";

  return (
    <g key={`badge-${w.number}`} data-badge={w.number}>
      <circle
        cx={w.badge.x}
        cy={w.badge.y}
        r={8.2}
        fill={hex}
        stroke={stroke}
        strokeWidth={1}
      />
      <text
        x={w.badge.x}
        y={w.badge.y + 3.2}
        fontFamily={SHEET_FONT_SANS}
        fontSize={8.6}
        fontWeight={700}
        fill={fg}
        textAnchor="middle"
      >
        {w.number}
      </text>
    </g>
  );
}

/** Small numbered wire badge for wire tables and step summaries. */
export function WireBadgeInline({
  number,
  colour,
}: {
  number: number;
  colour: string;
}) {
  const hex = wireHex(colour);
  const fg = isLightWire(colour) ? "#111111" : "#ffffff";
  const stroke = isWhiteWire(colour) ? "#111111" : "none";

  return (
    <svg
      width={18}
      height={18}
      viewBox="0 0 18 18"
      aria-hidden
      className="shrink-0"
    >
      <circle cx={9} cy={9} r={8.2} fill={hex} stroke={stroke} strokeWidth={1} />
      <text
        x={9}
        y={12.2}
        fontFamily={SHEET_FONT_SANS}
        fontSize={8.6}
        fontWeight={700}
        fill={fg}
        textAnchor="middle"
      >
        {number}
      </text>
    </svg>
  );
}

/** Small rounded pill swatch matching a wire colour. */
export function WireSwatch({
  colour,
  width = 18,
  height = 5,
}: {
  colour: string;
  width?: number;
  height?: number;
}) {
  const hex = wireHex(colour);
  const white = isWhiteWire(colour);
  return (
    <span
      aria-hidden
      style={{
        display: "inline-block",
        width,
        height,
        borderRadius: height / 2,
        backgroundColor: hex,
        border: white ? "0.9px solid #111111" : "none",
        flexShrink: 0,
      }}
    />
  );
}

/** Pure SVG `<g>` layers for the wiring diagram (shared by web pages and standalone SVG export). */
export function SheetDiagramLayers({
  layout,
  activeStep,
}: {
  layout: SheetLayout;
  /** null = overview (all wires bright, no halos); number = 1-based step index. */
  activeStep: number | null;
}) {
  const dimWires =
    activeStep === null ? [] : layout.wires.filter((w) => w.step !== activeStep);
  const activeWires =
    activeStep === null ? layout.wires : layout.wires.filter((w) => w.step === activeStep);

  return (
    <g data-layer="sheet-diagram">
      {renderBreadboard(layout.railStrips, layout.columns)}
      <g data-layer="modules">{layout.modules.map((m) => renderModule(m))}</g>
      {renderBoard(layout.board)}
      <g data-layer="symbols">
        {layout.symbols.map((s) => renderSymbol(s, activeStep !== null && s.step !== activeStep))}
      </g>
      <g data-layer="wires-dimmed">{dimWires.map((w) => renderWirePath(w, true))}</g>
      <g data-layer="wires-active">{activeWires.map((w) => renderWirePath(w, false))}</g>
      <g data-layer="wire-ends">{activeWires.map((w) => renderWireEnds(w, activeStep !== null))}</g>
      <g data-layer="wire-badges">{activeWires.map((w) => renderWireBadge(w))}</g>
    </g>
  );
}

export function SheetDiagram({
  layout,
  activeStep,
  ariaLabel,
}: {
  layout: SheetLayout;
  /** null = overview (all wires bright, no halos); number = 1-based step index. */
  activeStep: number | null;
  ariaLabel: string;
}) {
  return (
    <svg
      viewBox="0 78 1123 522"
      width={1123}
      height={522}
      role="img"
      aria-label={ariaLabel}
      style={{ width: "100%", height: "522px", display: "block", flexShrink: 0 }}
    >
      <SheetDiagramLayers layout={layout} activeStep={activeStep} />
    </svg>
  );
}
