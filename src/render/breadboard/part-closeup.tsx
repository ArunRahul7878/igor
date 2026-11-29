/**
 * A part drawn large on its own, with its pin labels exactly as printed
 * (guide-quality work): the label callout on a part's placement screen, and the
 * picture of a check made on the part alone, with the red and black probe on
 * the legs they touch. Drawn from card data only; a family drawing when the
 * card has one (part-drawings.tsx), else a simple body for a resistor, an LED,
 * a button or anything else.
 */
import type { IGORPartCard, IGORPlan, Library } from "../../parts";
import { parseValue } from "../../parts";
import { resistorSpec } from "../guide-view";
import { FamilyBody, PinTags, familyOf, frameCloseup, pinLabels, variantOf } from "./part-drawings";
import type { PartFrame } from "./part-drawings";
import { BAND_HEX, resistorBands } from "./resistor-bands";

export interface CloseupProps {
  library: Library;
  plan: IGORPlan;
  ref_: string;
  /** Probe on a pin of this part: pin ids. */
  probes?: { red?: string; black?: string };
  /** Whether a button is shown held down. */
  held?: boolean;
  title?: string;
}

const W = 240;
const H = 170;

function uniquePins(card: IGORPartCard, variant: string | undefined): string[] {
  return [...pinLabels(card, variant).keys()];
}

function Probe({ x, y, colour }: { x: number; y: number; colour: "red" | "black" }) {
  const hex = colour === "red" ? "#e0372a" : "#151515";
  return (
    <g>
      <line x1={x} y1={y + 6} x2={x + (colour === "red" ? -14 : 14)} y2={y + 40} stroke={hex} strokeWidth={4} strokeLinecap="round" />
      <circle cx={x} cy={y} r={7} fill={hex} opacity={0.25} className="bb-glow" />
      <circle cx={x} cy={y} r={4.2} fill={hex} stroke="#ffffff" strokeWidth={1.4} />
    </g>
  );
}

/** The part on its own, large, with its printed labels and the probes. */
export function PartCloseup({ library, plan, ref_, probes, held, title }: CloseupProps) {
  const entry = plan.parts.find((p) => p.ref === ref_);
  const card = entry === undefined ? undefined : library.partCards.get(entry.part)?.card;
  if (entry === undefined || card === undefined) return null;
  const variant = variantOf(card, entry.variant);
  const pins = uniquePins(card, variant);
  const family = familyOf(card);
  const pitchMm = Math.max(card.physical.pitch_mm ?? 2.54, 2.54);
  // Simple bodies spread their legs so each printed label has room; family drawings keep their own scale.
  // Room for each printed label (13 px type, labels alternate depth when they would touch).
  const labelW = Math.max(...pins.map((id) => (pinLabels(card, variant).get(id) ?? id).length)) * 13 * 0.62 + 6;
  const fitMm = (W - 30) / Math.max(pitchMm * Math.max(1, pins.length - 1), card.physical.body_mm?.l ?? 0, 1);
  const mm =
    family === null
      ? Math.min(90, 170 / Math.max(1, pins.length - 1)) / pitchMm
      : family === "probe-lead"
        ? 2.2
        : Math.min(fitMm, Math.max(labelW * 0.6 / pitchMm, family === "buzzer" || family === "capacitor" ? 4.5 : 2.4));
  // The lead's plug: the pins as far apart as the labels need, the blade at its own small scale.
  const pitch = family === "probe-lead" ? labelW * 0.75 : pitchMm * mm;
  const width = pitch * (pins.length - 1);
  const origin = { x: W / 2 - width / 2, y: family === "probe-lead" ? 40 : 112 };
  const f: PartFrame = frameCloseup(card, variant, pins, origin, mm, 13, family === "probe-lead" ? pitch : undefined);
  const flipped: PartFrame = family === "probe-lead" ? { ...f, out: { x: 0, y: 1 }, labelSide: "away" } : f;
  const pinAt = (id: string | undefined) => flipped.pins.find((p) => p.id === id)?.p;
  const red = pinAt(probes?.red);
  const black = pinAt(probes?.black);
  return (
    <svg viewBox={`0 0 ${W} ${H}`} width="100%" height="100%" role="img" aria-label={title ?? `${card.identity.short_name ?? card.identity.name} on its own, labels as printed`}>
      <rect x={0} y={0} width={W} height={H} rx={8} fill="#1b211e" />
      {family !== null ? (
        <FamilyBody family={family} f={flipped} card={card} name={card.identity.short_name ?? card.identity.name} />
      ) : (
        <SimpleBody card={card} plan={plan} library={library} f={flipped} ref_={ref_} held={held === true} />
      )}
      <PinTags f={{ ...flipped, labelSide: family === "probe-lead" ? "away" : "away" }} />
      {red !== undefined && <Probe x={red.x} y={red.y} colour="red" />}
      {black !== undefined && <Probe x={black.x} y={black.y} colour="black" />}
    </svg>
  );
}

/** A resistor, LED or button drawn large; a plain body for anything else. */
function SimpleBody({ card, plan, library, f, ref_, held }: { card: IGORPartCard; plan: IGORPlan; library: Library; f: PartFrame; ref_: string; held: boolean }) {
  const k = card.interface as { passive_kind?: string; load_kind?: string };
  const a = f.pins[0].p;
  const b = f.pins[f.pins.length - 1].p;
  const legs = f.pins.map(({ p }, i) => (
    <g key={i}>
      <line x1={p.x} y1={p.y} x2={p.x} y2={p.y - 30} stroke="#9ea2a6" strokeWidth={2.4} />
      <rect x={p.x - 3} y={p.y - 3} width={6} height={6} rx={1} fill="#d4ad55" />
    </g>
  ));
  const cx = (a.x + b.x) / 2;
  if (k.passive_kind === "resistor") {
    const spec = resistorSpec(ref_, library, plan, parseValue);
    const bands = spec === null ? null : resistorBands(spec.ohms, spec.tolerancePct);
    const len = Math.max(60, (b.x - a.x) * 0.7);
    const y = a.y - 34;
    return (
      <g>
        <path d={`M${a.x},${a.y} L${a.x},${y} L${cx - len / 2},${y}`} stroke="#9ea2a6" strokeWidth={2.4} fill="none" />
        <path d={`M${b.x},${b.y} L${b.x},${y} L${cx + len / 2},${y}`} stroke="#9ea2a6" strokeWidth={2.4} fill="none" />
        <rect x={cx - len / 2} y={y - 9} width={len} height={18} rx={8} fill="#dcc398" stroke="#a88f63" />
        {bands?.map((c, i) => {
          const n = bands.length;
          const step = len / (n + 2.2);
          const x = i === n - 1 ? cx + len / 2 - step * 1.1 : cx - len / 2 + step * (1 + i);
          return <rect key={i} x={x - step * 0.32} y={y - 9} width={step * 0.64} height={18} fill={BAND_HEX[c]} />;
        })}
        {f.pins.map(({ p }, i) => <rect key={i} x={p.x - 3} y={p.y - 3} width={6} height={6} rx={1} fill="#d4ad55" />)}
      </g>
    );
  }
  if (k.load_kind === "led") {
    const long = (f.pins.find((p) => p.id === "A") ?? f.pins[0]).p;
    return (
      <g>
        {f.pins.map(({ p }, i) => (
          <g key={i}>
            <line x1={p.x} y1={p.y + (p === long ? 10 : 0)} x2={cx + (p.x - cx) * 0.4} y2={a.y - 34} stroke="#9ea2a6" strokeWidth={2.4} />
            <rect x={p.x - 3} y={p.y - 3 + (p === long ? 10 : 0)} width={6} height={6} rx={1} fill="#d4ad55" />
          </g>
        ))}
        <path d={`M${cx - 15},${a.y - 34} L${cx - 15},${a.y - 62} A15,15 0 0 1 ${cx + 15},${a.y - 62} L${cx + 15},${a.y - 34} Z`} fill="#e3392b" stroke="#8a1d14" />
        <rect x={cx - 18} y={a.y - 38} width={36} height={6} rx={2} fill="#c22e22" />
        <text x={long.x - 12} y={a.y - 14} textAnchor="middle" style={{ font: "800 14px var(--font-plex-sans), sans-serif", fill: "#ff8a7a" }}>+</text>
      </g>
    );
  }
  // A body over the legs: square for a button (with its plunger), a rounded block for anything else.
  const size = Math.max(40, b.x - a.x + 26);
  const top = a.y - 30 - size * 0.8;
  const isButton = (card.interface as { type?: string }).type === "digital" && card.physical.connector === "legs";
  return (
    <g>
      {legs}
      <rect x={cx - size / 2} y={top} width={size} height={size * 0.8} rx={6} fill="#2d2f33" stroke="#17181a" />
      {isButton && <circle cx={cx} cy={top + size * 0.4} r={size * 0.2} fill={held ? "#5b5e64" : "#43464c"} stroke="#1c1d20" />}
      {!isButton && (
        <text x={cx} y={top + size * 0.45} textAnchor="middle" style={{ font: "700 10px var(--font-plex-sans), sans-serif", fill: "#eef0e8" }}>{card.identity.short_name ?? card.identity.name}</text>
      )}
    </g>
  );
}
