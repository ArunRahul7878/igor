/**
 * Dedicated drawings of the parts the examples use, drawn from card data only
 * (guide-quality work on spec render-guide-print, Requirement 4). Simple but
 * recognisable, with every pin label exactly as the card prints it.
 *
 * Every drawing is laid out in a frame: the part's pins in a line (on the
 * breadboard, their holes; in a close-up, points in a row), `along` the pin line
 * and `out` the side the body goes. The family is chosen from card fields, never
 * from a part id (Requirement 4.1):
 *
 * - `buzzer`: interface load_kind buzzer. Two pins: the round body with its "+"
 *   on the + leg; three pins: the buzzer on its small board.
 * - `capacitor`: passive_kind capacitor. The round can with the stripe on the
 *   negative leg's side.
 * - `display`: identity category display. Board with the dark glass and the
 *   lit screen area, pins along one edge.
 * - `transducers`: interface type pulse. Board with two round transducers.
 * - `breakout`: card kind module with a male header (the BME280, the GY-521).
 *   The small board with its chip, name and pin labels.
 * - `probe-lead`: mount flying-leads with wire leads and category sensor (the
 *   soil sensor). A plug in the holes, the lead, and the blade with its line.
 *
 * Anything else falls back to the generic drawing in breadboard-view.tsx.
 */
import type { IGORPartCard, Library } from "../../parts";
import { isRailHole, parseHoleId } from "../../planner";
import type { PartPlacement } from "../guide";
import type { Point } from "./geometry";
import { PITCH, holeXY } from "./geometry";
import { fitLabelInBox } from "../fit-label";

export type Family = "buzzer" | "capacitor" | "display" | "transducers" | "breakout" | "probe-lead";

/** The family of a card, from card fields only; null for the generic drawing. */
export function familyOf(card: IGORPartCard | undefined): Family | null {
  if (card === undefined) return null;
  const i = card.interface as { type?: string; load_kind?: string; passive_kind?: string };
  if (i.load_kind === "buzzer") return "buzzer";
  if (i.passive_kind === "capacitor") return "capacitor";
  if (card.identity.category === "display" && card.physical.connector === "male-header") return "display";
  if (i.type === "pulse" && card.physical.connector === "male-header") return "transducers";
  if (card.kind === "module" && card.physical.connector === "male-header" && card.physical.mount === "breadboard") return "breakout";
  if (card.physical.mount === "flying-leads" && card.physical.connector === "wire-leads" && card.identity.category === "sensor") return "probe-lead";
  return null;
}

/** Pin labels as printed: the variant's own pins when it has them, else the card's. */
export function pinLabels(card: IGORPartCard, variantId: string | undefined): Map<string, string> {
  const variant = (card.variants ?? []).find((v) => v.id === (variantId ?? (card.variants ?? []).find((x) => x.default === true)?.id));
  const pins = (variant as { pins?: { id: string; label: string }[] } | undefined)?.pins ?? card.pins;
  return new Map(pins.map((p) => [p.id, p.label]));
}

/** The variant id a plan entry uses: its own, else the card's default. */
export function variantOf(card: IGORPartCard, variant: string | undefined): string | undefined {
  return variant ?? (card.variants ?? []).find((v) => v.default === true)?.id;
}

export interface PinSpot {
  id: string;
  label: string;
  p: Point;
}

export interface PartFrame {
  pins: PinSpot[];
  /** Unit vector along the pin line, first pin to last. */
  along: Point;
  /** Unit vector to the side the body goes. */
  out: Point;
  /** Drawing units per millimetre. */
  mm: number;
  current: boolean;
  /** Draw the labels (false in the overview). */
  detail: boolean;
  /** A larger label size for the close-up. */
  labelSize?: number;
  /** Where pin labels go: on the body side or the other side of the pins. */
  labelSide?: "body" | "away";
  /** Extra distance from the pins to the labels (past a round body). */
  labelOffset?: number;
}

const ACCENT = "#f2b33d";

function add(a: Point, b: Point, k = 1): Point {
  return { x: a.x + b.x * k, y: a.y + b.y * k };
}

/** A point in the frame: `u` along the pin line from the first pin, `v` out toward the body. */
function at(f: PartFrame, u: number, v: number): Point {
  return add(add(f.pins[0].p, f.along, u), f.out, v);
}

function span(f: PartFrame): number {
  const a = f.pins[0].p;
  const b = f.pins[f.pins.length - 1].p;
  return Math.hypot(b.x - a.x, b.y - a.y);
}

function poly(pts: Point[]): string {
  return `M${pts.map((p) => `${p.x.toFixed(2)},${p.y.toFixed(2)}`).join(" L")} Z`;
}

/** A rectangle in frame units (u0..u1 along, v0..v1 out), as a path. */
function rect(f: PartFrame, u0: number, u1: number, v0: number, v1: number): string {
  return poly([at(f, u0, v0), at(f, u1, v0), at(f, u1, v1), at(f, u0, v1)]);
}

function Pins({ f }: { f: PartFrame }) {
  return (
    <g>
      {f.pins.map((pin, i) => (
        <rect key={i} x={pin.p.x - 1.8} y={pin.p.y - 1.8} width={3.6} height={3.6} rx={0.5} fill="#d4ad55" stroke="#6b5520" strokeWidth={0.5} />
      ))}
    </g>
  );
}

/** Pin labels beside each pin, on the side away from the body (or on it), each label once. */
export function PinTags({ f }: { f: PartFrame }) {
  if (!f.detail) return null;
  const size = f.labelSize ?? 4.4;
  const side = f.labelSide === "body" ? 1 : -1;
  const seen = new Set<string>();
  return (
    <g>
      {f.pins.map((pin, i) => {
        if (seen.has(pin.label)) return null;
        seen.add(pin.label);
        const w = pin.label.length * size * 0.62 + 3;
        const h = size + 2.6;
        // Labels side by side along a level pin line take turns at two depths when they would touch.
        const prev = f.pins[i - 1];
        const gap = prev === undefined ? Infinity : Math.hypot(pin.p.x - prev.p.x, pin.p.y - prev.p.y);
        const level = Math.abs(f.along.x) > 0.5 && gap < w + 2 && i % 2 === 1 ? h + 2 : 0;
        const c = add(pin.p, f.out, side * ((f.labelOffset ?? 0) + level + h / 2 + 3.4 + (Math.abs(f.out.x) > 0.5 ? w / 2 - h / 2 : 0)));
        return (
          <g key={i}>
            <rect x={c.x - w / 2} y={c.y - h / 2} width={w} height={h} rx={1.6} fill="#13263b" opacity={0.94} />
            <text x={c.x} y={c.y + size * 0.36} textAnchor="middle" style={{ font: `700 ${size}px var(--font-plex-mono), ui-monospace, monospace`, fill: "#eef0e8" }}>{pin.label}</text>
          </g>
        );
      })}
    </g>
  );
}

function Name({ p, text, size = 4.2, fill = "#eef0e8" }: { p: Point; text: string; size?: number; fill?: string }) {
  return (
    <text x={p.x} y={p.y + size * 0.36} textAnchor="middle" style={{ font: `700 ${size}px var(--font-plex-sans), system-ui, sans-serif`, fill }}>{text}</text>
  );
}

/**
 * Multi-line fitted part name aligned along `f.along` (rotated -90° when vertical)
 * so long part names wrap neatly inside the box and never run over the chip or edge.
 */
function FittedBoardName({
  p,
  along,
  text,
  maxWidth,
  maxHeight,
  maxSize = 4.4,
  fill = "#eef0e8",
  testAttr,
}: {
  p: Point;
  along: Point;
  text: string;
  maxWidth: number;
  maxHeight: number;
  maxSize?: number;
  fill?: string;
  testAttr?: string;
}) {
  const fit = fitLabelInBox(text, maxWidth, maxHeight, {
    maxFontSize: maxSize,
    minFontSize: 2.2,
    bold: true,
    allowWrap: true,
    lineHeightRatio: 1.18,
  });
  const angle = Math.abs(along.y) > 0.5 ? -90 : 0;
  const totalH = fit.lines.length * fit.lineHeight;
  const startY = -totalH / 2 + fit.fontSize * 0.85;
  return (
    <g transform={`translate(${p.x.toFixed(2)},${p.y.toFixed(2)}) rotate(${angle})`}>
      <text
        x={0}
        y={startY}
        textAnchor="middle"
        data-bench-part-label={testAttr}
        style={{ font: `700 ${fit.fontSize}px var(--font-plex-sans), system-ui, sans-serif`, fill }}
      >
        {fit.lines.map((ln, idx) => (
          <tspan key={idx} x={0} dy={idx === 0 ? 0 : fit.lineHeight}>
            {idx < fit.lines.length - 1 ? `${ln} ` : ln}
          </tspan>
        ))}
      </text>
    </g>
  );
}

function Glow({ d, show }: { d: string; show: boolean }) {
  if (!show) return null;
  return <path d={d} fill="none" stroke={ACCENT} strokeWidth={4.5} strokeLinejoin="round" opacity={0.8} className="bb-glow" />;
}

/** The body of a family, drawn in a frame. `name` is the card's short name, printed where the real part has one. */
export function FamilyBody({ family, f, card, name }: { family: Family; f: PartFrame; card: IGORPartCard; name: string }) {
  const L = span(f);
  const mm = f.mm;
  // One hole pitch in this frame's units (PITCH on the breadboard; larger in a close-up).
  const P = 2.54 * mm;
  const body = card.physical.body_mm ?? null;
  switch (family) {
    case "buzzer": {
      const plus = f.pins.find((p) => /\+/.test(p.label) || p.id === "VCC") ?? f.pins[0];
      if (f.pins.length === 2) {
        // The bare buzzer: a black cylinder between its legs, "+" printed on top by the + leg.
        const r = ((body?.w ?? 12) * mm) / 2;
        const c = at(f, L / 2, 0);
        const toPlus = { x: plus.p.x - c.x, y: plus.p.y - c.y };
        const n = Math.hypot(toPlus.x, toPlus.y) || 1;
        const mark = add(c, { x: toPlus.x / n, y: toPlus.y / n }, r * 0.55);
        return (
          <g>
            {f.current && <circle cx={c.x} cy={c.y} r={r + 3} fill="none" stroke={ACCENT} strokeWidth={2} className="bb-glow" />}
            <circle cx={c.x} cy={c.y} r={r} fill="#1f2023" stroke="#0b0b0c" strokeWidth={0.8} />
            <circle cx={c.x} cy={c.y} r={r * 0.62} fill="none" stroke="#3a3c40" strokeWidth={0.8} />
            <circle cx={c.x} cy={c.y} r={r * 0.16} fill="#0b0b0c" />
            <Name p={mark} text="+" size={r * 0.5} fill="#f4f1e6" />
            <Pins f={f} />
          </g>
        );
      }
      // The buzzer on its little board: the board beside its pins, the round buzzer on it.
      const r = Math.min(((body?.w ?? 12) * mm) / 2, 1.5 * P);
      const d = rect(f, -0.8 * P, L + 0.8 * P, -0.7 * P, 2 * r + 1.1 * P);
      const c = at(f, L / 2, r + 0.8 * P);
      return (
        <g>
          <Glow d={d} show={f.current} />
          <path d={d} fill="#1d4f8c" stroke="#0f2d52" strokeWidth={0.8} />
          <circle cx={c.x} cy={c.y} r={r} fill="#1f2023" stroke="#0b0b0c" strokeWidth={0.8} />
          <circle cx={c.x} cy={c.y} r={r * 0.18} fill="#0b0b0c" />
          <Name p={add(c, f.along, -r * 0.55)} text="+" size={r * 0.7} />
          <Pins f={f} />
        </g>
      );
    }
    case "capacitor": {
      const minus = f.pins.find((p) => p.id === "-" || /-|−/.test(p.label)) ?? f.pins[f.pins.length - 1];
      const r = Math.max(1.25 * P, (L / 2) * 1.9);
      const c = at(f, L / 2, 0);
      const dir = { x: minus.p.x - c.x, y: minus.p.y - c.y };
      const n = Math.hypot(dir.x, dir.y) || 1;
      const ux = dir.x / n;
      const uy = dir.y / n;
      // The stripe: the band of the can on the negative leg's side, with minus signs on it.
      const a0 = Math.atan2(uy, ux) - 0.75;
      const a1 = Math.atan2(uy, ux) + 0.75;
      const p0 = { x: c.x + Math.cos(a0) * r, y: c.y + Math.sin(a0) * r };
      const p1 = { x: c.x + Math.cos(a1) * r, y: c.y + Math.sin(a1) * r };
      const q = r * 0.62;
      const q0 = { x: c.x + Math.cos(a0) * q, y: c.y + Math.sin(a0) * q };
      const q1 = { x: c.x + Math.cos(a1) * q, y: c.y + Math.sin(a1) * q };
      const stripe = `M${p0.x},${p0.y} A${r},${r} 0 0 1 ${p1.x},${p1.y} L${q1.x},${q1.y} A${q},${q} 0 0 0 ${q0.x},${q0.y} Z`;
      const markAt = add(c, { x: ux, y: uy }, r * 0.81);
      return (
        <g>
          {f.current && <circle cx={c.x} cy={c.y} r={r + 3} fill="none" stroke={ACCENT} strokeWidth={2} className="bb-glow" />}
          <circle cx={c.x} cy={c.y} r={r} fill="#22355e" stroke="#101a30" strokeWidth={0.8} />
          <path d={stripe} fill="#c9ced8" />
          <Name p={markAt} text="−" size={r * 0.4} fill="#22355e" />
          <circle cx={c.x} cy={c.y} r={r * 0.4} fill="none" stroke="#8a93a6" strokeWidth={0.7} />
          <Pins f={f} />
        </g>
      );
    }
    case "display": {
      // An upright module seen from above and in front: the board along its pins, glass and screen.
      const len = Math.max(L + 2 * P, (body?.l ?? 27) * mm);
      const u0 = L / 2 - len / 2;
      const deep = Math.min((body?.w ?? 27) * mm * 0.42, 4.2 * P);
      const d = rect(f, u0, u0 + len, -0.7 * P, deep);
      const glass = rect(f, u0 + 0.06 * len, u0 + 0.94 * len, 0.55 * P, deep - 0.35 * P);
      const screen = rect(f, u0 + 0.12 * len, u0 + 0.88 * len, 0.85 * P, deep - 0.65 * P);
      const screenW = Math.max(10, 0.76 * len - 4);
      const screenH = Math.max(8, deep - 1.5 * P - 2);
      return (
        <g>
          <Glow d={d} show={f.current} />
          <path d={d} fill="#1d3f78" stroke="#0e2245" strokeWidth={0.8} />
          <path d={glass} fill="#101215" />
          <path d={screen} fill="#1f6fb8" opacity={0.85} />
          {f.detail && (
            <FittedBoardName
              p={at(f, L / 2, (0.85 * P + deep - 0.65 * P) / 2)}
              along={f.along}
              text={name}
              maxWidth={screenW}
              maxHeight={screenH}
              maxSize={4.4}
              fill="#dcecff"
              testAttr={card.id}
            />
          )}
          <Pins f={f} />
        </g>
      );
    }
    case "transducers": {
      // Drawn shorter than life (it stands upright at the board edge): its pins and both transducers, no more.
      const len = Math.min(Math.max(L + 2 * P, (body?.l ?? 45) * mm), L + 7 * P);
      const u0 = L / 2 - len / 2;
      const deep = 2.6 * P;
      const d = rect(f, u0, u0 + len, -0.7 * P, deep);
      const r = Math.min(len * 0.2, 2.3 * P);
      const c1 = at(f, u0 + len * 0.22, deep + r * 0.55);
      const c2 = at(f, u0 + len * 0.78, deep + r * 0.55);
      return (
        <g>
          <Glow d={d} show={f.current} />
          <path d={d} fill="#1d4f8c" stroke="#0f2d52" strokeWidth={0.8} />
          {[c1, c2].map((c, i) => (
            <g key={i}>
              <circle cx={c.x} cy={c.y} r={r} fill="#c4c8cc" stroke="#7d8287" strokeWidth={0.9} />
              <circle cx={c.x} cy={c.y} r={r * 0.72} fill="#2a2c30" />
              <circle cx={c.x} cy={c.y} r={r * 0.45} fill="none" stroke="#4a4d52" strokeWidth={0.6} />
              {f.detail && <Name p={c} text={i === 0 ? "T" : "R"} size={r * 0.6} fill="#eef0e8" />}
            </g>
          ))}
          {f.detail && (
            <FittedBoardName
              p={at(f, L / 2, deep * 0.55)}
              along={f.along}
              text={name}
              maxWidth={Math.max(12, len - 6)}
              maxHeight={Math.max(8, deep - 0.7 * P)}
              maxSize={4}
              testAttr={card.id}
            />
          )}
          <Pins f={f} />
        </g>
      );
    }
    case "breakout": {
      // Flat board: pins along one edge, 1.3 mm in from it, the board toward `out`.
      // Place the chip toward the outer half and fit/wrap the part name inside the clear
      // band between the pin header and the chip so long names never touch the chip or edge.
      const len = Math.max(L + 1.6 * P, (body?.l ?? L / mm + 3) * mm);
      const wid = Math.max(2.6 * P, (body?.w ?? 12) * mm);
      const u0 = L / 2 - len / 2;
      const v0 = -1.3 * mm - 0.4 * P;
      const d = rect(f, u0, u0 + len, v0, v0 + wid);
      const headerOuterV = 0.5 * P;
      const usableBand = Math.max(8, v0 + wid - headerOuterV - 2);
      const chip = Math.min(usableBand * 0.34, len * 0.22);
      const chipCenterV = v0 + wid - Math.max(chip / 2 + 2.5, usableBand * 0.24);
      const chipInnerV = chipCenterV - chip / 2;
      const cc = at(f, L / 2, chipCenterV);
      const chipD = rect({ ...f, pins: [{ ...f.pins[0], p: cc }] }, -chip / 2, chip / 2, -chip / 2, chip / 2);
      const header = rect(f, -0.55 * P, L + 0.55 * P, -0.5 * P, 0.5 * P);
      const labelBandTop = headerOuterV + 1.5;
      const labelBandBottom = Math.max(labelBandTop + 6, chipInnerV - 1.5);
      const labelV = (labelBandTop + labelBandBottom) / 2;
      const labelMaxW = Math.max(12, len - 6);
      const labelMaxH = Math.max(6, labelBandBottom - labelBandTop);
      return (
        <g>
          <Glow d={d} show={f.current} />
          <path d={d} fill="#264a9e" fillOpacity={0.93} stroke="#13285a" strokeWidth={0.8} />
          {[[u0 + 1.6 * mm, v0 + wid - 1.6 * mm], [u0 + len - 1.6 * mm, v0 + wid - 1.6 * mm]].map(([u, v], i) => {
            const h = at(f, u, v);
            return <circle key={i} cx={h.x} cy={h.y} r={1.3 * mm} fill="#151a18" stroke="#d4ad55" strokeWidth={0.6} />;
          })}
          <path d={header} fill="#15171b" />
          <path d={chipD} fill="#1b1c1f" stroke="#55585e" strokeWidth={0.5} data-bench-chip={card.id} />
          {f.detail && (
            <FittedBoardName
              p={at(f, L / 2, labelV)}
              along={f.along}
              text={name}
              maxWidth={labelMaxW}
              maxHeight={labelMaxH}
              maxSize={4.4}
              testAttr={card.id}
            />
          )}
          <Pins f={f} />
        </g>
      );
    }
    case "probe-lead": {
      // The plug in the holes; the three-wire lead runs out to the blade, which lies beside the
      // plug, along it, drawn smaller than life; the white line marks how deep it may go in the soil.
      const plug = rect(f, -0.6 * P, L + 0.6 * P, -0.75 * P, 0.75 * P);
      const bw = Math.max(2.4 * P, ((body?.w ?? 23) * mm) * 0.3);
      const bl = Math.max(8 * P, ((body?.l ?? 98) * mm) * 0.3);
      const v0 = 2.2 * P;
      const u0 = -0.5 * P;
      const blade = poly([
        at(f, u0, v0),
        at(f, u0, v0 + bw),
        at(f, u0 + bl * 0.84, v0 + bw),
        at(f, u0 + bl, v0 + bw / 2),
        at(f, u0 + bl * 0.84, v0),
      ]);
      const line0 = at(f, u0 + bl * 0.34, v0);
      const line1 = at(f, u0 + bl * 0.34, v0 + bw);
      const wires = ["#1b1b1b", "#d6402e", "#e8c63a"];
      const lead = (i: number) => {
        const a = at(f, (L * i) / Math.max(1, f.pins.length - 1), 0.75 * P);
        const b = at(f, u0 + 0.6 * P + i * 0.5 * P, v0 + 0.4 * P);
        return `M${a.x},${a.y} Q${(a.x + b.x) / 2 + f.out.x * 4},${(a.y + b.y) / 2 + f.out.y * 4} ${b.x},${b.y}`;
      };
      return (
        <g>
          <Glow d={plug} show={f.current} />
          <path d={blade} fill="#1c1d20" stroke="#0b0b0c" strokeWidth={0.8} />
          <line x1={line0.x} y1={line0.y} x2={line1.x} y2={line1.y} stroke="#f1efe6" strokeWidth={1.4} />
          {f.pins.map((_, i) => <path key={i} d={lead(i)} stroke={wires[i % wires.length]} strokeWidth={1.3} fill="none" />)}
          {f.detail && (
            <g transform={`translate(${at(f, u0 + bl * 0.62, v0 + bw / 2).x},${at(f, u0 + bl * 0.62, v0 + bw / 2).y}) rotate(${Math.abs(f.along.y) > 0.5 ? 90 : 0})`}>
              <Name p={{ x: 0, y: 0 }} text={name} size={4.2} />
            </g>
          )}
          <path d={plug} fill="#f1efe6" stroke="#9c988c" strokeWidth={0.7} />
          <Pins f={f} />
        </g>
      );
    }
  }
}

/** Card of a placed part, for callers that only have the library. */
export function cardOf(library: Library, part: string): IGORPartCard | undefined {
  return library.partCards.get(part)?.card;
}

/** How far the body reaches from the pin line toward `out`, and past the pins along it (drawing units). */
export function bodyReach(family: Family, f: PartFrame, card: IGORPartCard): { out: number; back: number; past: number } {
  const L = span(f);
  const body = card.physical.body_mm ?? null;
  const mm = f.mm;
  const P = 2.54 * mm;
  switch (family) {
    case "buzzer": {
      const r = ((body?.w ?? 12) * mm) / 2;
      const rm = Math.min(r, 1.5 * P);
      return f.pins.length === 2 ? { out: r, back: r, past: Math.max(0, r - L / 2) } : { out: 2 * rm + 1.1 * P, back: 0.7 * P, past: 0.8 * P };
    }
    case "capacitor": {
      const r = Math.max(1.25 * P, (L / 2) * 1.9);
      return { out: r, back: r, past: Math.max(0, r - L / 2) };
    }
    case "display": {
      const len = Math.max(L + 2 * P, (body?.l ?? 27) * mm);
      return { out: Math.min((body?.w ?? 27) * mm * 0.42, 4.2 * P), back: 0.7 * P, past: (len - L) / 2 };
    }
    case "transducers": {
      // Drawn shorter than life (it stands upright at the board edge): its pins and both transducers, no more.
      const len = Math.min(Math.max(L + 2 * P, (body?.l ?? 45) * mm), L + 7 * P);
      const r = Math.min(len * 0.2, 2.3 * P);
      return { out: 2.6 * P + 1.55 * r, back: 0.7 * P, past: (len - L) / 2 };
    }
    case "breakout": {
      const len = Math.max(L + 1.2 * P, (body?.l ?? L / mm + 3) * mm);
      const wid = Math.max(2 * P, (body?.w ?? 12) * mm);
      return { out: wid - 1.3 * mm - 0.4 * P, back: 1.3 * mm + 0.4 * P, past: (len - L) / 2 };
    }
    case "probe-lead": {
      const bl = Math.max(8 * P, ((body?.l ?? 98) * mm) * 0.3);
      const bw = Math.max(2.4 * P, ((body?.w ?? 23) * mm) * 0.3);
      return { out: 2.2 * P + bw, back: 0.75 * P, past: Math.max(0.6 * P, bl - 0.5 * P - L) };
    }
  }
}

/** The corners of the box a part's drawing fills (for the camera). */
export function bodyCorners(family: Family, f: PartFrame, card: IGORPartCard): Point[] {
  const r = bodyReach(family, f, card);
  const L = span(f);
  return [at(f, -r.past, -r.back), at(f, L + r.past, -r.back), at(f, L + r.past, r.out), at(f, -r.past, r.out)];
}

/** Families whose body goes toward the centre gap (an upright or flat module beside its pins). */
const TOWARD_GAP: ReadonlySet<Family> = new Set(["display", "transducers", "breakout", "probe-lead"]);

/**
 * The frame of a placed part on the breadboard: its legs in placement order, the
 * body toward the centre gap for a module (the side its wires do not use: they
 * come in from the rows away from the gap), and the board's own scale.
 */
export function frameOnBoard(part: PartPlacement, card: IGORPartCard, family: Family, variant: string | undefined, current: boolean, detail: boolean): PartFrame {
  const labels = pinLabels(card, variant);
  const pins = part.legs.map((l) => ({ id: l.pin, label: labels.get(l.pin) ?? l.pin, p: holeXY(l.hole) }));
  const a = pins[0].p;
  const b = pins[pins.length - 1].p;
  const n = Math.hypot(b.x - a.x, b.y - a.y);
  const along = n > 0 ? { x: (b.x - a.x) / n, y: (b.y - a.y) / n } : { x: 0, y: 1 };
  const first = parseHoleId(part.legs[0].hole);
  const half = first !== null && !isRailHole(first) ? first.half : "t";
  const gap = { x: half === "t" ? 1 : -1, y: 0 };
  const module3 = family === "buzzer" && pins.length > 2;
  const out = TOWARD_GAP.has(family) || module3 ? gap : { x: -gap.x, y: 0 };
  const frame: PartFrame = { pins, along: Math.abs(along.y) > 0.5 ? along : { x: 0, y: 1 }, out, mm: PITCH / 2.54, current, detail };
  const round = family === "capacitor" || (family === "buzzer" && pins.length === 2);
  return round ? { ...frame, labelOffset: bodyReach(family, frame, card).back } : frame;
}

/**
 * The frame of a part in a close-up (the label callout, a check on the part
 * alone): pins in a row along x at the card's pitch (2.54 mm when it gives
 * none), the body above them, labels below.
 */
export function frameCloseup(card: IGORPartCard, variant: string | undefined, pinIds: readonly string[], origin: Point, mm: number, labelSize: number, stepOverride?: number): PartFrame {
  const labels = pinLabels(card, variant);
  const pitchMm = card.physical.pitch_mm ?? 2.54;
  const step = stepOverride ?? Math.max(pitchMm, 2.54) * mm;
  const pins = pinIds.map((id, i) => ({ id, label: labels.get(id) ?? id, p: { x: origin.x + i * step, y: origin.y } }));
  return { pins, along: { x: 1, y: 0 }, out: { x: 0, y: -1 }, mm, current: false, detail: true, labelSize, labelSide: "away" };
}
