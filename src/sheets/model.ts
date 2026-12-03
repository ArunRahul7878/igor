/**
 * Wiring sheets model (pure, no React, no I/O).
 *
 * Turns any checked IGOR plan into a printable sheet pack: overview metadata,
 * parts (modules at the top, symbols below the board), board header pins,
 * breadboard rails and five-hole columns, numbered wires in build order,
 * per-step checks (BEFORE YOU POWER and CHECK IT WORKS), and a short text
 * summary for coding AIs.
 *
 * Content comes strictly from IGOR's engine (`planVerdict`, `plannedBuild`,
 * `resolvePlan`, `buildNetlist`, `groupModules`, `checkPlan`, part cards and
 * board profile). Nothing invents electrical facts or pin numbers.
 */
import { parseValue } from "../parts";
import type {
  BoardPin,
  GuideGate,
  IGORBoardProfile,
  IGORBuildGuide,
  IGORPartCard,
  IGORPlan,
  Pin,
  Variant,
} from "../parts";
import { effectiveInterface, runConfigFor } from "../bridge/run-config";
import { blinkParams } from "../bridge/blink-default";
import { arduinoBoardChoice, sketchDownloadFor } from "../bridge/sketch-single";
import type { SketchDownload } from "../bridge/sketch-single";
import { SIGNAL_PALETTE, groupModules, shortName, wordsFor } from "../planner";
import type { Words } from "../planner";
import { buildNetlist, checkPlan, netOf, resolvePlan } from "../rules";
import type { CheckResult, GateRequirement, Net, ResolvedPart, ResolvedPlan, RuleContext } from "../rules";
import { resistorBands } from "../render/breadboard/resistor-bands";
import { planVerdict } from "../render/plan-verdict";
import { deRef, plannedBuild } from "../render/planner-guide";

// ---------------------------------------------------------------------------
// Public types
// ---------------------------------------------------------------------------

/**
 * The jumper wire that fits both ends of a wire: F is a socket end (goes on a pin or a leg), M is a pin end
 * (goes into a breadboard hole or a socket). "solder" means no jumper fits: an end is a bare wire that has
 * to be soldered or screwed.
 */
export type SheetJumper = "F–M" | "F–F" | "M–M" | "solder";
export type SheetPartKind = "module" | "symbol";
export type SheetPlacement = "top" | "bottom";
export type SheetSymbolKind = "resistor" | "led" | "capacitor" | "button" | "buzzer";

export interface SheetPartPin {
  id: string;
  label: string;
  used: boolean;
  role: string;
}

export interface SheetPart {
  ref: string;
  partId: string;
  variant?: string;
  /** Short name shown on the drawing and in wire labels. */
  name: string;
  /** Short subtitle printed on a module block. */
  subtitle: string;
  /** Raw passive value from the plan, e.g. "220R". */
  value?: string;
  /** Formatted passive value for display, e.g. "220 Ω". */
  valueLabel?: string;
  kind: SheetPartKind;
  /** Side of the board where this part is placed: modules with bottom-row signal pins sit below. */
  placement: SheetPlacement;
  symbolKind?: SheetSymbolKind;
  /** True for display modules drawn with a dark glass inset. */
  screen: boolean;
  /** Rounded-rectangle fill hex for modules. */
  bodyColor: string;
  /** 1-based step index that introduces this part. */
  step: number;
  /** Pins in printed card / variant order. */
  pins: SheetPartPin[];
}

export interface SheetBoardPin {
  label: string;
  header: "left" | "right";
  /** 0-based position from antenna end (left) to USB end (right). */
  index: number;
  /** Top edge = board's right header; bottom edge = board's left header. */
  side: "top" | "bottom";
  gpio: number | null;
  used: boolean;
  /** Pins a plan must never use (marked red on the drawing). */
  never: boolean;
  /** True for VIN when no part in the plan uses 5 V. */
  unusedVin: boolean;
}

export interface SheetRail {
  id: string;
  net: string;
  polarity: "+" | "−";
  /** Full label beside the rail strip, e.g. "+ rail · 3.3 V". */
  label: string;
  /** Short label in wire tables, e.g. "+ rail". */
  shortLabel: string;
  colour: string;
  /** 0 for the primary rail pair, 1 for the second pair when both 3V3 and VIN rails exist. */
  pairIndex: number;
  used: boolean;
}

export interface SheetColumn {
  id: string;
  columnNumber: number;
  net: string;
  signalName: string;
  /** Label in wire tables, e.g. "column 10 (SCL)". */
  label: string;
  /** Title beside the column on the drawing, e.g. "column 10 · SCL". */
  displayTitle: string;
  colour: string;
  /** Board pin this column sits directly over, if any. */
  boardPin: { side: "top" | "bottom"; label: string } | null;
  /** Number of part wires ending on this column. */
  partCount: number;
}

export type SheetEndpoint =
  | { kind: "board"; side: "top" | "bottom"; label: string }
  | { kind: "part"; ref: string; pinId: string }
  | { kind: "rail"; railId: string }
  | { kind: "column"; columnId: string; role: "board" | "part"; slot: number };

export interface SheetWire {
  /** 1..N in build order, without gaps. */
  number: number;
  /** 1-based step number. */
  step: number;
  /** Electrical net name from the netlist. */
  net: string;
  /** Planner wire colour name. */
  colour: string;
  /** Human-readable start label. */
  from: string;
  /** Human-readable end label. */
  to: string;
  fromEnd: SheetEndpoint;
  toEnd: SheetEndpoint;
  jumper: SheetJumper;
}

/** The two places a meter check touches, as netlist nodes (`board:D26`, `part:R1.1`, `rail:3V3`, `rail:5V`, `rail:GND`). */
export interface SheetProbe {
  expect: "beep" | "silent";
  a: string;
  b: string;
}

export interface SheetCheckItem {
  text: string;
  gateIds: string[];
  /** Set on every "Beep:" and "Silent:" line, so the line can be compared with the netlist. */
  probe?: SheetProbe;
}

export interface SheetStep {
  /** 1-based step index. */
  number: number;
  stageId: string;
  /** Stage title after the dash, e.g. "OLED", "LED + resistor". */
  title: string;
  /** Short summary line under the step title, including wire range. */
  subLine: string;
  partRefs: string[];
  /** BEFORE YOU POWER lines: USB unplugged first, one check per line, the supply short check last. */
  before: string[];
  beforeChecks: SheetCheckItem[];
  /** CHECK IT WORKS lines: what the hardware shows; on the last step also what the loaded program should do. */
  works: string[];
}

export interface SheetColourLegendItem {
  colour: string;
  label: string;
}

export interface SheetPack {
  id: string;
  title: string;
  boardTitle: string;
  boardId: string;
  verdictLine: string;
  plan: IGORPlan;
  notes: string[];
  parts: SheetPart[];
  boardPins: SheetBoardPin[];
  rails: SheetRail[];
  columns: SheetColumn[];
  wires: SheetWire[];
  steps: SheetStep[];
  colourLegend: SheetColourLegendItem[];
  jumperCounts: { fm: number; ff: number; mm?: number; solder?: number };
  /** Page 1 PARTS NEEDED list: board, grouped parts with qty + value/variant, breadboard, jumper counts. */
  partsNeeded: string[];
  rules: string[];
  neverRules: string[];
  aiText: string;
  /** The one-file Arduino sketch for this plan, or why IGOR cannot write one. The sheets page offers it as a download. */
  sketch: SketchDownload;
  /** "How to load the sketch" lines for the last page. Empty when there is no sketch. */
  loadSketch: string[];
  /** True when the sheets page offers "Put it on my board" for this plan (the build has a run config). */
  canPutOnBoard: boolean;
}

export type SheetPackResult =
  | { ok: true; pack: SheetPack }
  | { ok: false; code: string; message: string };

// ---------------------------------------------------------------------------
// Constants & small helpers
// ---------------------------------------------------------------------------

const FIXED_NET_COLOUR: Readonly<Record<string, string>> = {
  "supply-5v": "red",
  "supply-3v3": "orange",
  ground: "black",
  "i2c-sda": "blue",
  "i2c-scl": "yellow",
};

const DEFAULT_MODULE_COLOR = "#2456a6";

function cap(s: string): string {
  return s.length === 0 ? s : s.charAt(0).toUpperCase() + s.slice(1);
}

function listWords(items: readonly string[]): string {
  if (items.length <= 1) return items.join("");
  return `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

/**
 * Rounds decimal numbers in human-facing text to two significant figures while keeping
 * whole numbers whole (e.g. "0.17316 mA" -> "0.17 mA", "220 Ω" -> "220 Ω", "v1.2" untouched).
 */
export function roundHumanNumbers(text: string): string {
  return text.replace(/(?<![A-Za-z0-9._])(\d+\.\d+)(?![A-Za-z0-9.])/g, (match) => {
    const n = Number(match);
    if (!Number.isFinite(n)) return match;
    if (n === 0 || Number.isInteger(n)) return String(Math.round(n));
    if (Math.abs(n) >= 100) return String(Math.round(n));
    const rounded = Number(n.toPrecision(2));
    if (Number.isInteger(rounded)) return String(rounded);
    // Avoid scientific notation for small positive numbers like 0.00046 -> "0.00046"
    const s = String(rounded);
    if (s.includes("e-")) {
      const [, expStr] = s.split("e-");
      const decimals = Number(expStr) + 1;
      return rounded.toFixed(decimals).replace(/0+$/, "").replace(/\.$/, "");
    }
    return s;
  });
}

function prettyValue(raw: string | undefined): string | undefined {
  if (raw === undefined || raw.trim() === "") return undefined;
  const parsed = parseValue(raw);
  if (!parsed.ok) return raw;
  const { value, unit } = parsed.value;
  const fmt = (n: number) => String(Number(n.toPrecision(3)));
  if (unit === "ohm") {
    if (value >= 1e6) return `${fmt(value / 1e6)} MΩ`;
    if (value >= 1e3) return `${fmt(value / 1e3)} kΩ`;
    return `${fmt(value)} Ω`;
  }
  if (unit === "farad") {
    if (value >= 1e-6) return `${fmt(value * 1e6)} µF`;
    if (value >= 1e-9) return `${fmt(value * 1e9)} nF`;
    return `${fmt(value * 1e12)} pF`;
  }
  return raw;
}

function firstSentence(text: string): string {
  const trimmed = text.trim();
  const match = /^(.+?[.!?])(?:\s|$)/.exec(trimmed);
  return match !== null ? match[1] : trimmed;
}

function stripTrailingStop(s: string): string {
  return s.replace(/[.\s]+$/, "");
}

function variantOfPart(card: IGORPartCard, variantId: string | undefined): Variant | undefined {
  const variants = card.variants ?? [];
  if (variantId !== undefined) {
    const found = variants.find((v) => v.id === variantId);
    if (found !== undefined) return found;
  }
  return variants.find((v) => v.default === true) ?? variants[0];
}

/** Pins of a part in printed card/variant order. */
function orderedPinsOf(part: ResolvedPart): Pin[] {
  const card = part.card;
  if (card === null) return [...part.pins];
  const variant = variantOfPart(card, part.entry.variant);
  if (variant?.pins !== undefined) return [...variant.pins];
  if (variant?.pin_order !== undefined) {
    const byId = new Map(card.pins.map((p) => [p.id, p] as const));
    const ordered = variant.pin_order
      .map((id) => byId.get(id))
      .filter((p): p is Pin => p !== undefined);
    if (ordered.length === card.pins.length) return ordered;
  }
  return [...card.pins];
}

/** Symbol classification: parts without a header drawn as symbols below the board. */
function symbolKindOf(card: IGORPartCard | null, pinCount: number): SheetSymbolKind | undefined {
  if (card === null) return undefined;
  const iface = card.interface;
  if (iface.type === "passive") {
    if (iface.passive_kind === "resistor") return "resistor";
    if (iface.passive_kind === "capacitor") return "capacitor";
  }
  if (iface.type === "load") {
    if (iface.load_kind === "led") return "led";
    if (iface.load_kind === "buzzer" && pinCount === 2 && card.physical.connector === "legs") {
      return "buzzer";
    }
  }
  if (iface.type === "digital" && iface.output_type === "switch-to-gnd" && card.physical.connector === "legs") {
    return "button";
  }
  return undefined;
}

function moduleBodyColor(card: IGORPartCard | null, variant: Variant | undefined): string {
  if (card === null) return DEFAULT_MODULE_COLOR;
  if (card.trust.origin === "user-import") {
    for (const note of card.notes ?? []) {
      const m = /^Body colour:\s*(#[0-9a-fA-F]{6})$/i.exec(note.trim());
      if (m !== null) return m[1];
    }
  }
  if (card.identity.category === "display") return "#22303f";
  if (card.interface.type === "passive" && card.interface.passive_kind === "bridge") return "#4b5563";
  const cue = `${variant?.name ?? ""} ${variant?.how_to_tell ?? ""} ${card.identity.summary}`.toLowerCase();
  if (/\bpurple\b/.test(cue)) return "#5b3a8c";
  if (/\bgreen board\b|\bgreen\b/.test(variant?.name.toLowerCase() ?? "") || /\bgreen board\b/.test(cue)) return "#236b3f";
  if (/\bred board\b|\bred\b/.test(variant?.name.toLowerCase() ?? "")) return "#9b2c2c";
  if (/\bblack board\b/.test(cue)) return "#242830";
  return DEFAULT_MODULE_COLOR;
}

function moduleSubtitle(card: IGORPartCard | null, variant: Variant | undefined): string {
  if (card === null) return "";
  if (card.trust.origin === "user-import") return "your part, not hand-checked";
  const id = card.id;
  if (card.identity.category === "display") {
    const parts = card.identity.name.split(",").map((s) => s.trim());
    const chip = parts[0]?.split(/\s+/)[0] ?? "";
    const size = parts.find((p) => /\binch\b/i.test(p))?.replace(/inch/i, "in") ?? "";
    const bus = card.interface.type === "i2c" ? "I2C" : card.interface.type.toUpperCase();
    return [chip, size, bus].filter(Boolean).join(" · ");
  }
  const silk = card.identity.markings.find((m) => m.where === "silkscreen" && m.text.length <= 16 && !/\s/.test(m.text))?.text;
  if (card.interface.type === "i2c" && silk !== undefined) {
    if (/motion|accel|gyro/i.test(card.identity.summary + " " + card.identity.name)) return `${silk} motion sensor`;
    if (/temp|hum|press/i.test(card.identity.name)) return `${silk} · I2C`;
    return `${silk} · I2C`;
  }
  if (card.interface.type === "pulse") return "5 V · ultrasonic";
  if (card.interface.type === "analog") return "analog · 3.3 V";
  if (card.interface.type === "pwm-in") return "5 V · micro servo";
  if (card.interface.type === "load" && card.interface.load_kind === "buzzer") return "3-pin · active low";
  if (card.interface.type === "digital" && card.interface.protocol === "hx711") return "load-cell amp";
  if (card.interface.type === "passive" && card.interface.passive_kind === "potentiometer") return "10 kΩ linear";
  if (card.interface.type === "passive" && card.interface.passive_kind === "bridge") return "4-wire bridge";
  if (variant !== undefined && variant.name.length <= 26) return variant.name;
  return id;
}

function displayPartName(part: ResolvedPart, sameCardCount: number): string {
  const card = part.card;
  const short = card?.identity.short_name ?? shortName(card?.identity.name ?? part.entry.name ?? part.ref);
  if (sameCardCount <= 1) return short;
  const val = prettyValue(part.entry.value);
  if (card?.interface.type === "passive" && card.interface.passive_kind === "resistor" && val !== undefined) {
    return val;
  }
  return part.entry.name ?? `${short} ${part.ref}`;
}

/** Shortens verbose wire/terminal pin labels on drawn module pads so adjacent labels never overlap. */
function compactModulePinLabel(label: string): string {
  const trimmed = label.trim();
  const wireMatch = /^([a-z]+)\s+wire$/i.exec(trimmed);
  if (wireMatch !== null) return wireMatch[1].toLowerCase();
  const termMatch = /^terminal\s+(\d+)$/i.exec(trimmed);
  if (termMatch !== null) return `term ${termMatch[1]}`;
  return trimmed;
}

function boardDisplayTitle(board: IGORBoardProfile): string {
  const base = board.identity.name.replace(/\s*\(\d+-pin\)\s*$/i, "").trim();
  return `${base} · ${board.physical.pin_count} pin`;
}

// ---------------------------------------------------------------------------
// Stage grouping (from planner when available, or groupModules fallback)
// ---------------------------------------------------------------------------

interface StageInfo {
  number: number;
  stageId: string;
  title: string;
  partRefs: string[];
  /** Planner stage ids belonging to this step (the module stage + any sub-stages). */
  familyStageIds: string[];
}

function stageTitleAfterDash(rawTitle: string): string {
  const dash = rawTitle.indexOf("—");
  const tail = dash >= 0 ? rawTitle.slice(dash + 1).trim() : rawTitle.trim();
  // Collapse companion resistor pairs like "HC-SR04 + echo divider, top + echo divider, bottom" -> "HC-SR04 + echo divider".
  const parts = tail.split(/\s*\+\s*/).map((s) => s.trim());
  const collapsed: string[] = [];
  for (const seg of parts) {
    let base = seg.replace(/,\s*(?:top|bottom)$/i, "").trim();
    // "LED + LED resistor" -> "LED + resistor": do not repeat the name of the part just before it.
    for (const prev of collapsed) {
      if (base.toLowerCase().startsWith(`${prev.toLowerCase()} `)) base = base.slice(prev.length + 1).trim();
    }
    if (!collapsed.some((x) => x.toLowerCase() === base.toLowerCase())) {
      collapsed.push(base);
    }
  }
  return cap(collapsed.join(" + "));
}

function buildStagesFromPlanner(pg: IGORBuildGuide): StageInfo[] {
  const moduleStages = pg.stages.filter((s) => s.kind === "module");
  return moduleStages.map((stage, idx) => {
    const subs = pg.stages.filter((s) => s.parent === stage.id);
    const family = [stage, ...subs];
    const partRefs: string[] = [];
    for (const s of family) {
      for (const st of s.steps) {
        if (st.kind === "place-part" && !partRefs.includes(st.ref)) {
          partRefs.push(st.ref);
        }
      }
    }
    return {
      number: idx + 1,
      stageId: stage.id,
      title: stageTitleAfterDash(stage.title),
      partRefs,
      familyStageIds: family.map((s) => s.id),
    };
  });
}

function buildStagesFromModules(resolved: ResolvedPlan, partNames: ReadonlyMap<string, string>): StageInfo[] {
  const mods = groupModules(resolved);
  return mods.map((m, idx) => {
    const title = cap(m.refs.map((r) => partNames.get(r) ?? r).join(" + "));
    return {
      number: idx + 1,
      stageId: `S${idx + 1}`,
      title,
      partRefs: [...m.refs],
      familyStageIds: [`S${idx + 1}`],
    };
  });
}

// ---------------------------------------------------------------------------
// Net colour assignment
// ---------------------------------------------------------------------------

function buildNetColours(
  resolved: ResolvedPlan,
  nets: readonly Net[],
  planner: IGORBuildGuide | null,
): Map<string, string> {
  const map = new Map<string, string>();
  if (planner !== null) {
    for (const w of planner.wires) {
      if (!map.has(w.net)) map.set(w.net, w.colour);
    }
  }
  const roleOf = (net: Net): string | null => {
    if (net.klass !== "signal") return net.klass;
    for (const m of net.members) {
      if (!m.startsWith("part:")) continue;
      const [ref, pinId] = m.slice(5).split(".");
      const role = resolved.parts.find((p) => p.ref === ref)?.pins.find((p) => p.id === pinId)?.role;
      if (role === "i2c-sda" || role === "i2c-scl") return role;
    }
    return null;
  };
  let nextIdx = 0;
  for (const net of nets) {
    if (map.has(net.name)) continue;
    const role = roleOf(net);
    if (role !== null && FIXED_NET_COLOUR[role] !== undefined) {
      map.set(net.name, FIXED_NET_COLOUR[role]);
    } else {
      map.set(net.name, SIGNAL_PALETTE[nextIdx++ % SIGNAL_PALETTE.length]);
    }
  }
  return map;
}

// ---------------------------------------------------------------------------
// Formatting pin / probe labels
// ---------------------------------------------------------------------------

/** A pin printed as a bare sign reads badly in a sentence ("sensor + → + rail"), so it is named as a pin. */
function modulePinWords(partName: string, label: string): string {
  return /^[-+−]$/.test(label.trim()) ? `${partName} pin "${label.trim().replace("-", "−")}"` : `${partName} ${label.replace("-", "−")}`;
}

function formatPartPinLabel(part: SheetPart, pinId: string): string {
  const pin = part.pins.find((p) => p.id === pinId);
  const label = pin?.label ?? pinId;
  if (part.symbolKind === "resistor") {
    return `${part.name}, ${label}`;
  }
  if (part.symbolKind === "led") {
    return `${part.name} ${label.replace("-", "−")}`;
  }
  if (part.symbolKind === "capacitor") {
    const clean = label
      .replace("-", "−")
      .replace(/^stripe side\s*\(−\)$/i, "stripe (−)")
      .replace(/^long leg\s*\(\+\)$/i, "long leg (+)");
    const head = part.valueLabel ?? part.name;
    return `${head} ${clean}`;
  }
  if (part.symbolKind === "button") {
    return `${part.name}, ${label}`;
  }
  return part.kind === "module" ? modulePinWords(part.name, label) : `${part.name} ${label}`;
}

function boardPinLabel(
  label: string,
  side: "top" | "bottom",
  hasDualGnd: boolean,
): string {
  if (label === "GND" && hasDualGnd) {
    return side === "top" ? "Board GND (by 3V3)" : "Board GND (by VIN)";
  }
  return `Board ${label}`;
}

// ---------------------------------------------------------------------------
// BEFORE YOU POWER and CHECK IT WORKS formatting
// ---------------------------------------------------------------------------

function shortProbeName(
  node: string | null,
  fallbackProbe: string,
  partsByRef: ReadonlyMap<string, SheetPart>,
  railsByNet: ReadonlyMap<string, SheetRail>,
): string {
  if (node !== null) {
    if (node.startsWith("part:")) {
      const [ref, pinId] = node.slice(5).split(".");
      const part = partsByRef.get(ref);
      if (part !== undefined) {
        const pin = part.pins.find((p) => p.id === pinId);
        return modulePinWords(part.name, pin?.label ?? pinId);
      }
      return `${ref} ${pinId}`;
    }
    if (node.startsWith("board:")) {
      return `board ${node.slice(6)}`;
    }
    if (node.startsWith("rail:")) {
      const net = node.slice(5);
      if (net === "GND") return "board GND";
      if (net === "5V") return "board VIN";
      return `board ${net}`;
    }
  }
  // Fallback for feeder rail holes or rule probe strings.
  if (fallbackProbe.startsWith("board:")) {
    const lbl = fallbackProbe.slice(6);
    return `board ${lbl}`;
  }
  if (fallbackProbe.startsWith("ref:")) {
    const [ref, pinId] = fallbackProbe.slice(4).split(".");
    const part = partsByRef.get(ref);
    if (part !== undefined) {
      const pin = part.pins.find((p) => p.id === pinId);
      return `${part.name} ${(pin?.label ?? pinId).replace("-", "−")}`;
    }
  }
  const rail3 = railsByNet.get("3V3");
  const rail5 = railsByNet.get("5V");
  const railG = railsByNet.get("GND");
  if (/3V3/i.test(fallbackProbe)) return rail3 !== undefined ? rail3.shortLabel : "board 3V3";
  if (/5V|VIN/i.test(fallbackProbe)) return rail5 !== undefined ? rail5.shortLabel : "board VIN";
  if (/GND|−|-/i.test(fallbackProbe)) return railG !== undefined ? railG.shortLabel : "board GND";
  return fallbackProbe;
}

interface RawCheck {
  gateId: string;
  /** "supply" is a supply-to-ground short check: the sheet words those itself, for its own rails. */
  kind: "continuity" | "isolation" | "label" | "supply" | "other";
  required: boolean;
  text: string;
  /** Part the check is about (label checks). */
  ref?: string;
  /** Supply net of a "supply" check. */
  supplyNet?: "3V3" | "5V";
  probe?: SheetProbe;
}

/** Netlist node for a planner probe: the planner names supply nets `rail:<net>`; a rail hole is on its rail's net. */
function probeNode(node: string | null, fallbackProbe: string): string | null {
  if (node !== null) return node;
  if (/3V3/i.test(fallbackProbe)) return "rail:3V3";
  if (/5V|VIN/i.test(fallbackProbe)) return "rail:5V";
  if (/GND|−|-/.test(fallbackProbe)) return "rail:GND";
  return null;
}

function probeOf(expect: SheetProbe["expect"], a: string | null, b: string | null): { probe?: SheetProbe } {
  return a !== null && b !== null ? { probe: { expect, a, b } } : {};
}

function formatPlannerUnpoweredGate(
  g: GuideGate,
  partsByRef: ReadonlyMap<string, SheetPart>,
  railsByNet: ReadonlyMap<string, SheetRail>,
): RawCheck | null {
  const required = g.required !== false;

  if (g.kind === "label-confirm") {
    const part = g.ref !== null ? partsByRef.get(g.ref) : undefined;
    if (part === undefined) return null;
    if (part.kind === "module") {
      const pinsText = part.pins.map((p) => p.label).join(" ");
      return {
        gateId: g.id,
        kind: "label",
        required,
        ref: part.ref,
        text: `Read the labels on your ${part.name}: ${pinsText}.`,
      };
    }
    if (part.symbolKind === "led") {
      return {
        gateId: g.id,
        kind: "label",
        required,
        ref: part.ref,
        text: `${part.name}: long leg (+) toward resistor, short leg (−) to GND.`,
      };
    }
    if (part.symbolKind === "capacitor") {
      return {
        gateId: g.id,
        kind: "label",
        required,
        ref: part.ref,
        text: `${part.name}${part.valueLabel ? ` (${part.valueLabel})` : ""}: stripe marks the − leg (to GND).`,
      };
    }
    if (part.symbolKind === "resistor") {
      return {
        gateId: g.id,
        kind: "label",
        required,
        ref: part.ref,
        text: `Check your ${part.name}${part.valueLabel && !part.name.includes(part.valueLabel) ? ` (${part.valueLabel})` : ""}.`,
      };
    }
    if (part.symbolKind === "button") {
      return {
        gateId: g.id,
        kind: "label",
        required,
        ref: part.ref,
        text: `Check your ${part.name}: legs sit in joined pairs across the body.`,
      };
    }
    const pinsText = part.pins.map((p) => p.label).join(" ");
    return {
      gateId: g.id,
      kind: "label",
      required,
      ref: part.ref,
      text: `Read the labels on your ${part.name}: ${pinsText}.`,
    };
  }

  // Feeder checks (from S0)
  if (g.id.startsWith("feeder:")) {
    const isMinus = g.id.endsWith("-");
    const is3v3 = g.red_node === "rail:3V3" || g.black_node === "rail:3V3";
    const is5v = g.red_node === "rail:5V" || g.black_node === "rail:5V";
    if (isMinus) {
      const rail = railsByNet.get("GND");
      return {
        gateId: g.id,
        kind: "continuity",
        required,
        text: `Beep: board GND ↔ ${rail?.shortLabel ?? "− rail"}.`,
        probe: { expect: "beep", a: "rail:GND", b: "rail:GND" },
      };
    }
    if (is5v) {
      const rail = railsByNet.get("5V");
      return {
        gateId: g.id,
        kind: "continuity",
        required,
        text: `Beep: board VIN ↔ ${rail?.shortLabel ?? "+ rail (5 V)"}.`,
        probe: { expect: "beep", a: "rail:5V", b: "rail:5V" },
      };
    }
    if (is3v3) {
      const rail = railsByNet.get("3V3");
      return {
        gateId: g.id,
        kind: "continuity",
        required,
        text: `Beep: board 3V3 ↔ ${rail?.shortLabel ?? "+ rail"}.`,
        probe: { expect: "beep", a: "rail:3V3", b: "rail:3V3" },
      };
    }
  }

  // Supply-to-ground short checks: the step builder words these for the sheet's own rails.
  if (g.id.startsWith("board-short:")) {
    return { gateId: g.id, kind: "supply", required, text: "", supplyNet: g.id.includes(":5V") ? "5V" : "3V3" };
  }

  // A diode-test reading does not show which way round a capacitor is, so those checks are never printed.
  if (g.kind === "diode") return null;

  const expect = g.expect as { state?: string; min?: number; max?: number; unit?: string } | null;
  if (g.kind === "continuity" || expect?.state === "continuity") {
    const a = shortProbeName(g.red_node, g.red_probe, partsByRef, railsByNet);
    const b = shortProbeName(g.black_node, g.black_probe, partsByRef, railsByNet);
    return {
      gateId: g.id,
      kind: "continuity",
      required,
      text: `Beep: ${a} ↔ ${b}.`,
      ...probeOf("beep", probeNode(g.red_node, g.red_probe), probeNode(g.black_node, g.black_probe)),
    };
  }

  if (g.kind === "isolation" || expect?.state === "no-continuity") {
    const a = shortProbeName(g.red_node, g.red_probe, partsByRef, railsByNet);
    const b = shortProbeName(g.black_node, g.black_probe, partsByRef, railsByNet);
    return {
      gateId: g.id,
      kind: "isolation",
      // A part card's own unpowered check (the button must be open when released) is always printed.
      required: required || g.id.startsWith("card:"),
      text: `Silent: ${a} ↔ ${b}.`,
      ...probeOf("silent", probeNode(g.red_node, g.red_probe), probeNode(g.black_node, g.black_probe)),
    };
  }

  return null;
}

function formatRuleUnpoweredGate(
  g: GateRequirement,
  partsByRef: ReadonlyMap<string, SheetPart>,
  railsByNet: ReadonlyMap<string, SheetRail>,
): RawCheck | null {
  const mode = g.check.mode;
  const resolveNode = (probe: string): string | null => {
    if (probe.startsWith("pin:") && g.ref !== null) return `part:${g.ref}.${probe.slice(4)}`;
    if (probe.startsWith("ref:")) return `part:${probe.slice(4)}`;
    if (probe.startsWith("board:")) {
      const lbl = probe.slice(6);
      if (lbl === "3V3" || lbl === "GND") return `rail:${lbl}`;
      if (lbl === "VIN") return "rail:5V";
      return `board:${lbl}`;
    }
    return null;
  };
  if (mode === "label-confirm") {
    const part = g.ref !== null ? partsByRef.get(g.ref) : undefined;
    if (part === undefined) return null;
    if (part.kind === "module") {
      return {
        gateId: g.id,
        kind: "label",
        required: true,
        ref: part.ref,
        text: `Read the labels on your ${part.name}: ${part.pins.map((p) => p.label).join(" ")}.`,
      };
    }
    if (part.symbolKind === "capacitor") {
      return {
        gateId: g.id,
        kind: "label",
        required: true,
        ref: part.ref,
        text: `${part.name}${part.valueLabel ? ` (${part.valueLabel})` : ""}: stripe marks the − leg (to GND).`,
      };
    }
    return null;
  }
  const expect = g.check.expect as { state?: string } | undefined;
  const essential =
    g.id.startsWith("board-short:") ||
    g.id.startsWith("rail-cont:") ||
    g.id.startsWith("gnd-cont:");
  if (g.id.startsWith("board-short:")) {
    return { gateId: g.id, kind: "supply", required: true, text: "", supplyNet: g.id.includes(":5V") ? "5V" : "3V3" };
  }
  if (mode === "continuity" && expect?.state === "continuity") {
    const a = shortProbeName(resolveNode(g.check.red), g.check.red, partsByRef, railsByNet);
    const b = shortProbeName(resolveNode(g.check.black), g.check.black, partsByRef, railsByNet);
    return {
      gateId: g.id,
      kind: "continuity",
      required: essential,
      text: `Beep: ${a} ↔ ${b}.`,
      ...probeOf("beep", resolveNode(g.check.red), resolveNode(g.check.black)),
    };
  }
  if (mode === "continuity" && expect?.state === "no-continuity") {
    const a = shortProbeName(resolveNode(g.check.red), g.check.red, partsByRef, railsByNet);
    const b = shortProbeName(resolveNode(g.check.black), g.check.black, partsByRef, railsByNet);
    return {
      gateId: g.id,
      kind: "isolation",
      required: essential || g.id.startsWith("card:"),
      text: `Silent: ${a} ↔ ${b}.`,
      ...probeOf("silent", resolveNode(g.check.red), resolveNode(g.check.black)),
    };
  }
  return null;
}

/** A resistor below this value could make a continuity meter beep, so no "Silent" is asked across it. */
const SILENT_ACROSS_MIN_OHM = 470;

interface SheetDivider {
  /** Resistor between the part's output and the board pin. */
  top: SheetPart;
  topSourceLeg: string;
  topBoardLeg: string;
  /** Resistor from the board pin to ground. */
  bottom: SheetPart;
  bottomBoardLeg: string;
  bottomGroundLeg: string;
  /** The part pin whose voltage the divider lowers. */
  source: { ref: string; pinId: string };
  boardLabel: string;
}

/** Two-resistor dividers in the build: part output, top resistor, board pin, bottom resistor, ground. */
function findDividers(parts: readonly SheetPart[], netByNode: ReadonlyMap<string, Net>): SheetDivider[] {
  const out: SheetDivider[] = [];
  const resistors = parts.filter((p) => p.symbolKind === "resistor" && p.pins.length === 2);
  const isResistor = (ref: string): boolean => resistors.some((r) => r.ref === ref);
  for (const top of resistors) {
    for (const [boardLeg, sourceLeg] of [
      [top.pins[0].id, top.pins[1].id],
      [top.pins[1].id, top.pins[0].id],
    ]) {
      const mid = netByNode.get(`part:${top.ref}.${boardLeg}`);
      const src = netByNode.get(`part:${top.ref}.${sourceLeg}`);
      if (mid === undefined || src === undefined || mid.klass !== "signal" || src.klass !== "signal") continue;
      const boardMember = mid.members.find((m) => m.startsWith("board:"));
      if (boardMember === undefined || src.members.some((m) => m.startsWith("board:"))) continue;
      const sourceMember = src.members.find((m) => m.startsWith("part:") && !isResistor(m.slice(5, m.indexOf(".", 5))));
      if (sourceMember === undefined) continue;
      for (const bottom of resistors) {
        if (bottom.ref === top.ref) continue;
        const onMid = bottom.pins.find((pin) => mid.members.includes(`part:${bottom.ref}.${pin.id}`));
        const other = bottom.pins.find((pin) => pin.id !== onMid?.id);
        if (onMid === undefined || other === undefined) continue;
        if (netByNode.get(`part:${bottom.ref}.${other.id}`)?.klass !== "ground") continue;
        const dot = sourceMember.indexOf(".", 5);
        out.push({
          top,
          topSourceLeg: sourceLeg,
          topBoardLeg: boardLeg,
          bottom,
          bottomBoardLeg: onMid.id,
          bottomGroundLeg: other.id,
          source: { ref: sourceMember.slice(5, dot), pinId: sourceMember.slice(dot + 1) },
          boardLabel: boardMember.slice(6),
        });
      }
    }
  }
  return out;
}

/** "red-red-red-gold" for a resistor, from its value and the tolerance on its card; null when bands cannot show it. */
function bandWords(part: SheetPart, resolvedPart: ResolvedPart | undefined): string | null {
  const card = resolvedPart?.card ?? null;
  if (card === null || part.value === undefined) return null;
  const parsed = parseValue(part.value);
  if (!parsed.ok || parsed.value.unit !== "ohm") return null;
  const tolerance = (effectiveInterface(card, resolvedPart?.variantId ?? null) as { tolerance_pct?: unknown }).tolerance_pct;
  if (typeof tolerance !== "number") return null;
  const bands = resistorBands(parsed.value.value, tolerance);
  return bands === null ? null : bands.join("-");
}

/**
 * The checks that prove a divider before power. Without them every other check on the step passes with
 * the ground leg missing, or with the part's output also touching the board pin: both put the part's
 * full voltage on the pin.
 */
function dividerChecks(
  d: SheetDivider,
  partsByRef: ReadonlyMap<string, SheetPart>,
  railsByNet: ReadonlyMap<string, SheetRail>,
  resolvedOf: (ref: string) => ResolvedPart | undefined,
): { label: RawCheck; checks: RawCheck[] } {
  const topName = d.top.valueLabel ?? d.top.name;
  const bottomName = d.bottom.valueLabel ?? d.bottom.name;
  const topBands = bandWords(d.top, resolvedOf(d.top.ref));
  const bottomBands = bandWords(d.bottom, resolvedOf(d.bottom.ref));
  const sourceName = shortProbeName(`part:${d.source.ref}.${d.source.pinId}`, "", partsByRef, railsByNet);
  const labelText =
    topName === bottomName
      ? `Both resistors here are ${topName}${topBands !== null ? `: ${topBands} bands` : ""}. Not sure? Measure them.`
      : topBands !== null && bottomBands !== null
        ? `${topName} is ${topBands}, ${bottomName} is ${bottomBands}. Not sure? Measure them.`
        : `${topName} goes between ${sourceName} and ${d.boardLabel}, ${bottomName} from ${d.boardLabel} to GND. Measure them.`;
  const label: RawCheck = {
    gateId: `label-confirm:${d.top.ref}`,
    kind: "label",
    required: true,
    text: labelText,
  };
  const groundLeg = shortProbeName(`part:${d.bottom.ref}.${d.bottomGroundLeg}`, "", partsByRef, railsByNet);
  const checks: RawCheck[] = [
    {
      gateId: `gnd-cont:${d.bottom.ref}.${d.bottomGroundLeg}:GND`,
      kind: "continuity",
      required: true,
      text: `Beep: ${groundLeg} ↔ board GND.`,
      probe: { expect: "beep", a: `part:${d.bottom.ref}.${d.bottomGroundLeg}`, b: "rail:GND" },
    },
  ];
  const topOhm = d.top.value !== undefined ? parseValue(d.top.value) : null;
  if (topOhm !== null && topOhm.ok && topOhm.value.unit === "ohm" && topOhm.value.value >= SILENT_ACROSS_MIN_OHM) {
    checks.push({
      gateId: `divider-apart:${d.source.ref}.${d.source.pinId}:${d.boardLabel}`,
      kind: "isolation",
      required: true,
      text: `Silent: ${sourceName} ↔ board ${d.boardLabel}. (The ${topName} resistor sits between them.)`,
      probe: { expect: "silent", a: `part:${d.source.ref}.${d.source.pinId}`, b: `board:${d.boardLabel}` },
    });
  }
  return { label, checks };
}

/**
 * What to look at on a part before it is wired, for parts where "read the labels" is not the right
 * instruction: a servo lead has wire colours, a knob and a load cell have no printed labels at all.
 * Null keeps the line the check came with.
 */
function partLabelLine(part: SheetPart, resolvedPart: ResolvedPart | undefined, netByNode: ReadonlyMap<string, Net>): string | null {
  const card = resolvedPart?.card ?? null;
  if (card === null) return null;
  const name = cap(part.name);
  if (part.symbolKind === "button") {
    return part.variant === "two-leg" ? null : `${name}: put its two wires on legs diagonally opposite each other.`;
  }
  if (part.kind !== "module") return null;
  const colourLead = card.pins.length > 0 && card.pins.every((p) => /\bwire$/i.test(p.label));
  if (colourLead && card.physical.connector === "female-socket") {
    const what = part.pins.map((pin) => {
      const net = netByNode.get(`part:${part.ref}.${pin.id}`);
      const is = pin.role === "ground" ? "GND" : net?.klass === "supply-5v" ? "5 V" : net?.klass === "supply-3v3" ? "3.3 V" : "signal";
      return `${pin.label} = ${is}`;
    });
    return `${name} lead: ${what.join(", ")}.`;
  }
  if (colourLead) {
    // Bare bridge wires: the card says the colours are common but not guaranteed, and gives the meter proof.
    const pairs = card.checks.meter
      .filter((m) => m.phase === "part-alone" && m.mode === "resistance" && /pair$/.test(m.id) && !/adjacent/.test(m.id))
      .flatMap((m) => {
        const byVariant = (m as { expect_by_variant?: Record<string, { min?: number; max?: number }> }).expect_by_variant;
        const chosen = variantOfPart(card, resolvedPart?.entry.variant)?.id;
        const expect = (m.expect ?? (chosen !== undefined ? byVariant?.[chosen] : undefined)) as { min?: number; max?: number } | undefined;
        const labelOf = (probe: string): string | undefined => part.pins.find((x) => `pin:${x.id}` === probe)?.label;
        const a = labelOf(m.red);
        const b = labelOf(m.black);
        return expect?.min !== undefined && expect.max !== undefined && a !== undefined && b !== undefined
          ? [`${a} to ${b} ${expect.min} to ${expect.max} Ω`]
          : [];
      });
    return pairs.length > 0
      ? `${name}: wire colours can differ. Meter on Ω: ${pairs.join(", ")}.`
      : `${name}: wire colours can differ. Check them against the part's own sheet.`;
  }
  if (card.interface.type === "passive" && card.interface.passive_kind === "potentiometer") {
    const wiper = part.pins.find((x) => /wiper/i.test(x.label));
    return wiper !== undefined ? `${name}: the middle leg is the ${wiper.label}.` : null;
  }
  if (part.pins.some((x) => /^[-+−]$/.test(x.label.trim()))) {
    return `Read the labels on your ${part.name}: pins marked ${listWords(part.pins.map((x) => x.label.trim().replace("-", "−")))}.`;
  }
  return null;
}

/** A capacitor with a + leg and a stripe leg: fitted backwards across a supply it can heat and burst. */
function isPolarisedCapacitor(part: SheetPart): boolean {
  return part.symbolKind === "capacitor" && part.pins.some((p) => p.role === "anode") && part.pins.some((p) => p.role === "cathode");
}

/**
 * The polarity line for a capacitor, printed before power: it is the one part in a beginner's build
 * that can hurt when it is the wrong way round, so it is not left to a hint after power-up.
 */
function capacitorPolarityLine(
  part: SheetPart,
  netByNode: ReadonlyMap<string, Net>,
  railsByNet: ReadonlyMap<string, SheetRail>,
): string {
  const placeOf = (role: string): string | null => {
    const pin = part.pins.find((p) => p.role === role);
    const net = pin !== undefined ? netByNode.get(`part:${part.ref}.${pin.id}`) : undefined;
    if (net === undefined) return null;
    if (net.klass === "ground") return "GND";
    const supply = net.klass === "supply-3v3" ? "3V3" : net.klass === "supply-5v" ? "5V" : null;
    if (supply === null) return null;
    const rail = railsByNet.get(supply);
    return rail !== undefined ? `the ${rail.shortLabel}` : supply === "5V" ? "board VIN" : "board 3V3";
  };
  const minus = placeOf("cathode");
  const plus = placeOf("anode");
  const where =
    minus !== null && plus !== null ? ` Stripe leg to ${minus}, the other leg to ${plus}.` : minus !== null ? ` Stripe leg to ${minus}.` : "";
  return `${part.valueLabel !== undefined ? `${part.valueLabel} ` : ""}capacitor: the leg beside the stripe is −.${where} Backwards it can overheat and burst.`;
}

const CAPACITOR_BACKWARDS_LINE = "Capacitor warm or bulging = it is backwards: unplug at once.";

/** Characters that fit on the verdict line under the page title. */
const VERDICT_LINE_MAX_CHARS = 175;
/** Characters that fit on the one line under a step title. */
const SUB_LINE_MAX_CHARS = 185;

const USB_UNPLUGGED_LINE = "USB unplugged while you move wires.";
/** Rough number of printed lines the BEFORE YOU POWER box can spare for a reminder that is not a check. */
const BEFORE_LINES_WITH_ROOM = 7;
const BEFORE_CHARS_PER_LINE = 44;

/**
 * Builds a step's BEFORE YOU POWER bullets, one instruction per bullet:
 * 1. "USB unplugged while you move wires."
 * 2. What to look at on each part (labels, polarity).
 * 3. Every required "Beep:" check, then every required "Silent:" check and what follows from one.
 * 4. A reminder of unused pins, only while the box has room.
 * 5. The supply short check, always last: it is the line to do right before power.
 */
function buildBeforeLines(
  requiredUnpowered: readonly RawCheck[],
  requiredLabels: readonly RawCheck[],
  supplyChecks: readonly SheetCheckItem[],
  stepParts: readonly SheetPart[],
): SheetCheckItem[] {
  const items: SheetCheckItem[] = [{ text: USB_UNPLUGGED_LINE, gateIds: [] }];
  const add = (c: SheetCheckItem): void => {
    const existing = items.find((x) => x.text === c.text);
    if (existing === undefined) {
      items.push({ ...c, gateIds: [...c.gateIds] });
      return;
    }
    for (const id of c.gateIds) if (!existing.gateIds.includes(id)) existing.gateIds.push(id);
  };

  // Label lines: one per part. An LED and its series resistor share one line.
  const ledPart = stepParts.find((p) => p.symbolKind === "led");
  const resPart = stepParts.find((p) => p.symbolKind === "resistor");
  const partOf = (c: RawCheck): SheetPart | undefined => stepParts.find((p) => p.ref === c.ref);
  const resistorLabelIds = requiredLabels.filter((c) => partOf(c)?.symbolKind === "resistor").map((c) => c.gateId);
  for (const c of requiredLabels) {
    const part = partOf(c);
    if (part?.symbolKind === "resistor") continue;
    if (part?.symbolKind === "led" && ledPart !== undefined && resPart !== undefined) {
      add({
        text: `${ledPart.name}: long leg (+) toward ${resPart.valueLabel ? `${resPart.valueLabel} ` : ""}resistor, short leg (−) to GND.`,
        gateIds: [c.gateId, ...resistorLabelIds],
      });
      if (ledPart.variant === "blue-white") add({ text: BLUE_WHITE_LED_LINE, gateIds: [] });
      continue;
    }
    add({ text: c.text, gateIds: [c.gateId] });
  }

  const toItem = (c: RawCheck): SheetCheckItem => ({
    text: c.text,
    gateIds: c.gateId === "" ? [] : [c.gateId],
    ...(c.probe !== undefined ? { probe: c.probe } : {}),
  });
  for (const c of requiredUnpowered) if (c.kind === "continuity") add(toItem(c));
  for (const c of requiredUnpowered) if (c.kind === "isolation") add(toItem(c));
  for (const c of requiredUnpowered) if (c.kind === "other") add(toItem(c));

  const printedLines = [...items, ...supplyChecks].reduce(
    (sum, it) => sum + Math.max(1, Math.ceil(it.text.length / BEFORE_CHARS_PER_LINE)),
    0,
  );
  if (printedLines < BEFORE_LINES_WITH_ROOM) {
    const unused = stepParts
      .filter((p) => p.kind === "module")
      .map((p) => ({ name: p.name, pins: p.pins.filter((pin) => !pin.used).map((pin) => pin.label) }))
      .find((x) => x.pins.length > 0);
    if (unused !== undefined) add({ text: `${listWords(unused.pins)} on ${theName(unused.name)} stay empty.`, gateIds: [] });
  }

  for (const c of supplyChecks) add(c);
  return items;
}

// ---------------------------------------------------------------------------
// CHECK IT WORKS
//
// No page of the app runs a per-part test on the person's board, so these lines
// never ask for one. Before the last step they say only what the hardware shows
// with no program loaded. The last step points to the plan text for the coding
// AI, then says what the plan's behaviour should look like once a program runs.
// ---------------------------------------------------------------------------

const LOAD_PROGRAM_LINE = "Load your program: give the plan text on the last page to your coding AI.";
/** The first way in, when the build has a run config: IGOR puts the plan on a board that has its firmware. */
const PUT_ON_BOARD_WAY = "press Put it on my board on IGOR's sheets page (a computer with Chrome or Edge)";
const LOAD_BOARD_LINE = `Load your program: ${PUT_ON_BOARD_WAY}. Or give the plan text on the last page to your coding AI.`;
const LOAD_BOARD_SKETCH_LINE = `Load your program: ${PUT_ON_BOARD_WAY}. Or press Download the sketch on IGOR's sheets page and upload it with Arduino IDE. Or give the plan text on the last page to your coding AI.`;
/** Where the LED's resistor is listed, for a blue or white LED (sizing the resistor by colour is a rule-engine change for later). */
const BLUE_WHITE_LED_LINE = "A blue or white LED may be dim with this resistor. For blue or white only, 47 to 100 Ω is fine on a 3.3 V pin. Keep this value for red, yellow and green.";
/** The same line when IGOR can write the sketch itself: the download first, the coding AI as the other way. */
const LOAD_SKETCH_LINE =
  "Load your program: press Download the sketch on IGOR's sheets page and upload it with Arduino IDE. Or give the plan text on the last page to your coding AI.";

/**
 * The "How to load the sketch" box of the last page: at most five short lines.
 * `boardChoice` is the board name to pick in Arduino IDE, or null when IGOR has none for this board.
 */
export function loadSketchLines(boardChoice: string | null, libraries: readonly string[], needsNumbers: boolean): string[] {
  return [
    libraries.length > 0
      ? `Install Arduino IDE. In Library Manager install: ${libraries.join(", ")}.`
      : "Install Arduino IDE on your computer.",
    "In Boards Manager install \"esp32 by Espressif Systems\".",
    boardChoice !== null ? `Choose the board \"${boardChoice}\" and the port.` : "Choose your board and the port.",
    "Open the .ino file and press Upload. If it says \"Connecting...\", hold the BOOT button.",
    "If Serial Monitor stays blank after upload, press the EN button on the board once.",
    `IGOR has not compiled this sketch.${needsNumbers ? " It has numbers you must measure: search it for NAN." : ""} If Arduino IDE shows an error, give the error and the plan text to your coding AI.`,
  ];
}
const UNPLUG_LINE = "Unplug USB before the next step.";

/** First power-up line: what the board itself shows, taken from the board profile. */
function powerUpLine(board: IGORBoardProfile): string {
  const hasPowerLight = (board.onboard ?? []).some((o) => /\bpower\s+(led|light)\b/i.test(o.what));
  return hasPowerLight
    ? "Plug in USB. The board's power light stays on and nothing gets warm."
    : "Plug in USB. Nothing gets warm.";
}

/** "the LED", "the soil sensor", but "Sensor A" for a name the plan gave. */
function theName(name: string): string {
  return /^[A-Z][a-z]+\s/.test(name) ? name : `the ${name}`;
}

/** A line only when the part's own card says its power light shows without a program. */
function visibleWithoutProgram(card: IGORPartCard | null, partName: string): string | null {
  if (card === null) return null;
  const texts = [card.identity.summary, ...(card.notes ?? []), card.physical.note ?? ""];
  for (const text of texts) {
    for (const sentence of text.split(/(?<=[.!?])\s+/)) {
      if (!/\b(power|pwr)\s+(led|light|lamp)\b/i.test(sentence)) continue;
      if (!/\b(lights?|lit|glows?|comes on|turns on|is on)\b/i.test(sentence)) continue;
      if (/\b(no|not|never|without|removed?)\b/i.test(sentence)) continue;
      return `${cap(theName(partName))}'s own power light comes on.`;
    }
  }
  return null;
}

const OP_WORD: Readonly<Record<string, string>> = {
  lt: "under",
  le: "at most",
  gt: "above",
  ge: "at least",
  eq: "equal to",
  ne: "not equal to",
};

function durationWords(ms: number): string {
  return ms >= 1000 && ms % 1000 === 0 ? `${ms / 1000} s` : `${ms} ms`;
}

type CardLookup = (ref: string) => IGORPartCard | null;
type NameLookup = (ref: string) => string;

/** A nested `all` or `any` inside another, in brackets, so "a and (b or c)" cannot be read two ways. */
function grouped(cond: unknown, words: string): string {
  const nested = typeof cond === "object" && cond !== null && (Array.isArray((cond as { all?: unknown }).all) || Array.isArray((cond as { any?: unknown }).any));
  return nested && words !== "" ? `(${words})` : words;
}

/** A plan condition as words a person can check by looking: "the HC-SR04 distance is under 20 cm". */
function conditionWords(cond: unknown, cardOf: CardLookup, nameOf: NameLookup): string {
  if (typeof cond !== "object" || cond === null) return "";
  const c = cond as { reading?: string; op?: string; value?: number; for_ms?: number; all?: unknown[]; any?: unknown[] };
  if (Array.isArray(c.all)) return c.all.map((x) => grouped(x, conditionWords(x, cardOf, nameOf))).join(" and ");
  if (Array.isArray(c.any)) return c.any.map((x) => grouped(x, conditionWords(x, cardOf, nameOf))).join(" or ");
  if (c.reading === undefined || c.op === undefined || c.value === undefined) return "";
  const dot = c.reading.indexOf(".");
  const ref = dot >= 0 ? c.reading.slice(0, dot) : c.reading;
  const readingId = dot >= 0 ? c.reading.slice(dot + 1) : "";
  const reading = cardOf(ref)?.runtime.readings.find((r) => r.id === readingId);
  const held = c.for_ms !== undefined ? ` for ${durationWords(c.for_ms)}` : "";
  if (reading === undefined) return `${c.reading} ${OP_SYMBOL[c.op] ?? c.op} ${c.value}${held}`;
  if (reading.unit === "bool") {
    const whenTrue = /^1 while (.+?), 0 otherwise/i.exec(reading.description)?.[1];
    const asksTrue =
      (c.op === "eq" && c.value === 1) || (c.op === "ne" && c.value === 0) || (c.op === "gt" && c.value === 0) || (c.op === "ge" && c.value === 1);
    if (whenTrue !== undefined && asksTrue) return `${whenTrue}${held}`;
    return `${theName(nameOf(ref))} ${readingId.replace(/_/g, " ")} is ${c.op === "eq" ? "" : `${OP_WORD[c.op] ?? c.op} `}${c.value}${held}`;
  }
  const label = readingId.replace(/_(cm|mm|m|pct|mv|v|ma|c|f|g|kg|hpa|pa|dps|us|ms|s|hz|lux|ppm)$/i, "").replace(/_/g, " ");
  const unit = reading.unit === "" || reading.unit === "counts" ? "" : ` ${reading.unit}`;
  return `${theName(nameOf(ref))} ${label} is ${OP_WORD[c.op] ?? c.op} ${c.value}${unit}${held}`;
}

const ACTION_WORD: Readonly<Record<string, string>> = {
  on: "on",
  off: "off",
  beep: "beeps",
  blink: "blinks",
  mute: "stays quiet",
  set_angle: "moves",
  release: "relaxes",
  show: "shows text",
  clear: "goes blank",
  tare: "is set to zero",
};

/** The parameters of a plan command in plain words; every parameter is kept. */
function paramWords(params: unknown): string {
  if (typeof params !== "object" || params === null) return "";
  const p = { ...(params as Record<string, unknown>) };
  const bits: string[] = [];
  const take = (key: string): unknown => {
    const v = p[key];
    delete p[key];
    return v;
  };
  if (typeof p.on_ms === "number") bits.push(`${take("on_ms") as number} ms on`);
  if (typeof p.off_ms === "number") bits.push(`${take("off_ms") as number} ms off`);
  if (typeof p.count === "number") {
    const n = take("count") as number;
    if (n > 0) bits.push(`${n} times`);
  }
  if (typeof p.for_s === "number") bits.push(`for ${take("for_s") as number} s`);
  if (typeof p.deg === "number") bits.push(`to ${take("deg") as number} degrees`);
  for (const [k, v] of Object.entries(p)) bits.push(`${k.replace(/_/g, " ")} ${String(v)}`);
  return bits.join(", ");
}

function commandWords(
  cmds: readonly { target: string; action: string; params?: unknown }[] | undefined,
  nameOf: NameLookup,
): string {
  if (cmds === undefined || cmds.length === 0) return "";
  return listWords(
    cmds.map((c) => {
      const word = ACTION_WORD[c.action] ?? c.action.replace(/_/g, " ");
      // A blink or beep without times runs with IGOR's default ones on the board and in the sketch: say them.
      const params = paramWords(blinkParams(c.action, c.params as Record<string, unknown> | undefined));
      const tail = params === "" ? "" : /^(for|to) /.test(params) ? ` ${params}` : ` (${params})`;
      return `${nameOf(c.target)} ${word}${tail}`;
    }),
  );
}

/**
 * What the build should do once the person's program runs, from the plan's behaviour:
 * one line per rule, one per display, or the plan's own summary when it has neither.
 */
function behaviourOutcomeLines(plan: IGORPlan, cardOf: CardLookup, nameOf: NameLookup): string[] {
  const beh = plan.behavior;
  if (beh === undefined) return [];
  const lines: string[] = [];
  const rules = beh.rules ?? [];
  const shownRules = rules.slice(0, 3);
  for (const r of shownRules) {
    const when = conditionWords(r.when, cardOf, nameOf);
    const then = commandWords(r.then, nameOf);
    const otherwise = commandWords(r.otherwise, nameOf);
    if (then === "" || when === "") continue;
    lines.push(`${cap(then)} when ${when}.${otherwise !== "" ? ` Otherwise ${otherwise}.` : ""}`);
  }
  if (rules.length > shownRules.length) {
    const more = rules.length - shownRules.length;
    lines.push(`${more} more ${more === 1 ? "rule is" : "rules are"} in the plan text on the last page.`);
  }
  for (const d of beh.display ?? []) {
    const fixed = d.lines.find((l) => !l.includes("{") && l.trim() !== "");
    const live = d.lines.some((l) => l.includes("{"));
    const what = [fixed !== undefined ? `"${fixed.trim()}"` : null, live ? "the readings" : null].filter(Boolean).join(" and ");
    if (what !== "") lines.push(`${cap(theName(nameOf(d.target)))} shows ${what}.`);
  }
  if (lines.length === 0 && beh.summary.trim() !== "") {
    const summary = beh.summary.trim().replace(/\s+/g, " ");
    lines.push(`Then it should do this: ${/[.!?]$/.test(summary) ? summary : `${summary}.`}`);
  }
  return lines;
}

const NUMBER_WORD = ["no", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"];

interface HintContext {
  /** Number of wires in the part's step. */
  stepWireCount: number;
  /** Board pin label on the part's signal wire, if it has one. */
  signalBoardPin: string | null;
  /** True when the build has a capacitor across this part's supply. */
  capacitorOnSupply: boolean;
}

/**
 * At most one "what went wrong" line that is true for a jumper build and for the
 * chosen part version. The cards' own first hints were written for parts pushed
 * into breadboard rows and for the default version, so those are replaced here.
 */
function failureHint(part: SheetPart, card: IGORPartCard | null, ctx: HintContext): string | null {
  if (card === null) return null;
  if (part.symbolKind === "led") {
    const n = NUMBER_WORD[ctx.stepWireCount] ?? String(ctx.stepWireCount);
    return `Stays dark = ${part.name} the wrong way round, or one of this step's ${n} wires is loose.`;
  }
  if (part.symbolKind === "button") {
    return part.variant === "two-leg"
      ? "Nothing happens when pressed = signal wire on the wrong board pin, or the GND wire is missing."
      : "Reads pressed all the time = both wires are on the same pair of legs. Move one wire to the leg diagonally opposite.";
  }
  if (card.interface.type === "load" && card.interface.load_kind === "buzzer" && part.kind === "module") {
    const io = part.pins.find((p) => p.role !== "power" && p.role !== "ground")?.label ?? "signal";
    const pin = ctx.signalBoardPin !== null ? ` not on ${ctx.signalBoardPin}` : " loose";
    return `No beep = ${io} wire${pin}, or VCC and GND swapped.`;
  }
  if (card.identity.category === "display") {
    return "Nothing on the screen = SDA and SCL swapped, or a loose wire.";
  }
  if (card.interface.type === "pwm-in" && ctx.capacitorOnSupply) {
    // The card's hint lists a backwards capacitor as a cause of resets. A backwards capacitor is a hazard,
    // not a nuisance: it has its own line before power and its own line at power-up.
    return `Board restarts when the ${part.name} moves = capacitor missing or USB port weak.`;
  }
  const entries = card.checks.self_test?.if_fail ?? [];
  const usable = entries.find((e) => !/\brows?\b|breadboard|quarter turn|capacitor/i.test(`${e.reading} ${e.likely}`));
  if (usable === undefined) return null;
  const reading = stripTrailingStop(usable.reading).replace(/^Silent$/i, "No beep");
  return `${reading} = ${usable.likely}`;
}

interface WorksContext {
  isLastStep: boolean;
  board: IGORBoardProfile;
  plan: IGORPlan;
  stepParts: readonly SheetPart[];
  stepWires: readonly SheetWire[];
  cardOf: CardLookup;
  nameOf: NameLookup;
  /** True when the build has a capacitor across the supply this part is on. */
  capacitorOnSupplyOf: (ref: string) => boolean;
  /** Every I2C part of the build with the address its wiring gives it. */
  i2cAddresses: readonly { ref: string; cardId: string; address: string; tied: boolean }[];
  /** Outputs of this step's own parts to measure before their signal wire goes on, with that wire. */
  outputChecks: readonly { place: string; min: number; max: number; wire: SheetWire | undefined }[];
  /** What to tell the coding AI when an own sensor works the opposite way to the plan. */
  wrongWayLines: readonly string[];
  /** True when IGOR can write the Arduino sketch for this plan, so the sheets page offers it as a download. */
  hasSketch: boolean;
  /** True when the build has a run config, so IGOR's sheets page can put the plan on a board that has IGOR's firmware. */
  hasBoardRun: boolean;
}

function buildWorksLines(ctx: WorksContext): string[] {
  const lines: string[] = [powerUpLine(ctx.board)];
  for (const p of ctx.stepParts) {
    const seen = visibleWithoutProgram(ctx.cardOf(p.ref), p.name);
    if (seen !== null) lines.push(seen);
  }

  if (ctx.stepParts.some(isPolarisedCapacitor)) lines.push(CAPACITOR_BACKWARDS_LINE);

  // An own part with a driver is read or switched by the person's program like any other part. For a part
  // on 5 V the meter first proves that its output is safe for the board pin, before that wire is fitted.
  for (const c of ctx.outputChecks) {
    lines.push(`Meter on DC volts: red on ${c.place}, black on board GND. It must read ${c.min} to ${c.max} V.`);
    if (c.wire !== undefined) {
      lines.push(`Unplug USB. If the reading was right, fit wire ${c.wire.number}: ${c.wire.from} → ${c.wire.to}.`);
    } else {
      lines.push("Unplug USB.");
    }
  }
  const refitted = ctx.outputChecks.length > 0;
  // An own part without a driver (several signal pins, or I2C): IGOR knows its pins and nothing else.
  const ownPartWithoutDriver = ctx.stepParts.some((p) => {
    const card = ctx.cardOf(p.ref);
    return card !== null && card.trust.origin === "user-import" && card.runtime.driver === "none";
  });
  if (ownPartWithoutDriver) {
    lines.push("IGOR has no ready-made test for this part. Your own program tests it.");
    if (!ctx.isLastStep) lines.push("The plan text for your coding AI is on the last page.");
  }

  if (!ctx.isLastStep) {
    lines.push(refitted ? "Do the Silent checks again before the next step." : UNPLUG_LINE);
    return lines;
  }

  if (refitted) lines.push("Do the Silent checks again, then plug in USB.");
  lines.push(ctx.hasBoardRun ? (ctx.hasSketch ? LOAD_BOARD_SKETCH_LINE : LOAD_BOARD_LINE) : ctx.hasSketch ? LOAD_SKETCH_LINE : LOAD_PROGRAM_LINE);
  lines.push(...behaviourOutcomeLines(ctx.plan, ctx.cardOf, ctx.nameOf));
  // Where a wire sets an I2C address, say which address each of those parts ends up at.
  const tiedCards = new Set(ctx.i2cAddresses.filter((a) => a.tied).map((a) => a.cardId));
  const addressed = ctx.i2cAddresses.filter((a) => tiedCards.has(a.cardId));
  if (addressed.length > 0) {
    const bits = addressed.map((a, i) => `${ctx.nameOf(a.ref)}${i === 0 ? " at address" : " at"} ${a.address}`);
    lines.push(`Your program finds ${listWords(bits)}.`);
  }
  lines.push(...ctx.wrongWayLines);
  for (const p of ctx.stepParts) {
    const signalWire = ctx.stepWires.find(
      (w) =>
        (w.fromEnd.kind === "board" && w.toEnd.kind === "part" && w.toEnd.ref === p.ref) ||
        (w.toEnd.kind === "board" && w.fromEnd.kind === "part" && w.fromEnd.ref === p.ref && w.net !== "GND"),
    );
    const boardEnd =
      signalWire === undefined ? null : signalWire.fromEnd.kind === "board" ? signalWire.fromEnd : signalWire.toEnd;
    const hint = failureHint(p, ctx.cardOf(p.ref), {
      stepWireCount: ctx.stepWires.length,
      signalBoardPin: boardEnd !== null && boardEnd.kind === "board" && signalWire?.net.startsWith("board:") ? boardEnd.label : null,
      capacitorOnSupply: ctx.capacitorOnSupplyOf(p.ref),
    });
    if (hint !== null) {
      lines.push(hint);
      break;
    }
  }
  return lines;
}

// ---------------------------------------------------------------------------
// FOR YOUR CODING AI text block
//
// A coding AI writes the firmware from this text alone, so it carries every
// fact the code depends on: pins, I2C addresses, active levels of the chosen
// part version, what each reading means, and every behaviour rule with its
// parameters. Nothing is cut: when the text grows too long for the page, part
// descriptions are shortened and the behaviour is kept whole.
// ---------------------------------------------------------------------------

/** Text that still fits the last page; above this the part descriptions are shortened. */
const AI_TEXT_MAX_PRINTED_LINES = 30;
/** Characters of the monospace block that fit on one printed line. */
const AI_TEXT_CHARS_PER_LINE = 88;

const OP_SYMBOL: Readonly<Record<string, string>> = {
  lt: "<",
  le: "<=",
  gt: ">",
  ge: ">=",
  eq: "=",
  ne: "!=",
};

function formatCondition(cond: unknown): string {
  if (typeof cond !== "object" || cond === null) return "";
  const c = cond as { reading?: string; op?: string; value?: number; for_ms?: number; all?: unknown[]; any?: unknown[] };
  if (Array.isArray(c.all)) return c.all.map((x) => grouped(x, formatCondition(x))).join(" and ");
  if (Array.isArray(c.any)) return c.any.map((x) => grouped(x, formatCondition(x))).join(" or ");
  if (c.reading !== undefined && c.op !== undefined && c.value !== undefined) {
    const dur = c.for_ms !== undefined ? ` for ${c.for_ms >= 1000 ? `${c.for_ms / 1000}s` : `${c.for_ms}ms`}` : "";
    return `${c.reading} ${OP_SYMBOL[c.op] ?? c.op} ${c.value}${dur}`;
  }
  return "";
}

/** Command parameters for the coding AI. Every parameter the plan gives is kept. */
function aiParamText(params: unknown): string {
  if (typeof params !== "object" || params === null) return "";
  const p = { ...(params as Record<string, unknown>) };
  const bits: string[] = [];
  const take = (key: string): number => {
    const v = p[key] as number;
    delete p[key];
    return v;
  };
  if (typeof p.on_ms === "number") bits.push(`${take("on_ms")} ms on`);
  if (typeof p.off_ms === "number") bits.push(`${take("off_ms")} ms off`);
  if (typeof p.count === "number") {
    const n = take("count");
    bits.push(n === 0 ? "repeat until told off" : `${n} times`);
  }
  if (typeof p.for_s === "number") bits.push(`for ${take("for_s")} s`);
  if (typeof p.deg === "number") bits.push(`to ${take("deg")} deg`);
  for (const [k, v] of Object.entries(p)) bits.push(`${k}=${String(v)}`);
  return bits.join(", ");
}

function formatCommands(cmds: readonly { target: string; action: string; params?: unknown }[] | undefined): string {
  if (cmds === undefined || cmds.length === 0) return "";
  return cmds
    .map((c) => {
      const params = aiParamText(c.params);
      const tail = params === "" ? "" : /^(for|to) /.test(params) ? ` ${params}` : ` (${params})`;
      return `${c.target} ${c.action}${tail}`;
    })
    .join(", ");
}

/** Every `<ref>.<reading>` a behaviour condition or display line uses, in first-use order. */
function readingsUsed(beh: NonNullable<IGORPlan["behavior"]>): string[] {
  const out: string[] = [];
  const add = (r: string) => {
    if (!out.includes(r)) out.push(r);
  };
  const walk = (cond: unknown): void => {
    if (typeof cond !== "object" || cond === null) return;
    const c = cond as { reading?: string; all?: unknown[]; any?: unknown[] };
    if (typeof c.reading === "string") add(c.reading);
    for (const x of c.all ?? []) walk(x);
    for (const x of c.any ?? []) walk(x);
  };
  for (const r of beh.rules ?? []) walk(r.when);
  for (const d of beh.display ?? []) {
    for (const line of d.lines) {
      for (const m of line.matchAll(/\{([^}:]+)(?::[^}]*)?\}/g)) add(m[1]);
    }
  }
  return out;
}

/** The I2C address a part answers at in this build: the wire on its address pin decides. */
function i2cAddressInBuild(
  ref: string,
  card: IGORPartCard,
  netByNode: ReadonlyMap<string, Net>,
): { address: string; pin: string | null; tiedTo: "3V3" | "GND" | null } | null {
  const iface = card.interface;
  if (iface.type !== "i2c") return null;
  if (iface.address_pin !== undefined) {
    const apNet = netByNode.get(`part:${ref}.${iface.address_pin.pin}`);
    if (apNet?.klass === "supply-3v3") return { address: iface.address_pin.high, pin: iface.address_pin.pin, tiedTo: "3V3" };
    if (apNet?.klass === "ground") return { address: iface.address_pin.low, pin: iface.address_pin.pin, tiedTo: "GND" };
  }
  return { address: iface.default_address, pin: null, tiedTo: null };
}

/**
 * What the code must know about a part's signal level, for the chosen part version.
 * Empty when the level does not matter to the code.
 */
function activeLevelText(part: ResolvedPart, signalLabel: string): string {
  const card = part.card;
  if (card === null) return "";
  const iface = effectiveInterface(card, part.variantId) as { type?: string; load_kind?: string; active_level?: string };
  const own = card.trust.origin === "user-import";
  const driver = card.runtime.driver;
  if (iface.type === "load") {
    const [on, off] = iface.load_kind === "buzzer" ? ["to beep", "for silent"] : ["to switch it on", "for off"];
    if (iface.active_level === "low") return `, active LOW: write LOW ${on}, HIGH ${off}; write HIGH first in setup()`;
    return `, active HIGH: write HIGH ${on}, LOW ${off}`;
  }
  if (!own || iface.type !== "digital") return "";
  if (driver === "digital-in") {
    // An own card says "low" only when the part sketch stated that the pin idles high. "high" is also the
    // value the card gets when the sketch said nothing, so it is not printed as a known fact.
    if (iface.active_level === "low") return `, ${signalLabel} is LOW when active (idle HIGH)`;
    return ", active level not known: test it (IGOR assumes HIGH when active)";
  }
  if (driver === "digital-out") {
    if (iface.active_level === "low") return ", active LOW: write LOW to switch it on, HIGH for off; write HIGH first in setup()";
    return ", active level not known: test it (IGOR assumes HIGH switches it on)";
  }
  return "";
}

function aiPrintedLineCount(lines: readonly string[]): number {
  return lines.reduce((sum, l) => sum + Math.max(1, Math.ceil(l.length / AI_TEXT_CHARS_PER_LINE)), 0);
}

function buildAiText(
  plan: IGORPlan,
  resolved: ResolvedPlan,
  parts: readonly SheetPart[],
  netByNode: ReadonlyMap<string, Net>,
  board: IGORBoardProfile,
  uses5V: boolean,
): string {
  const full = aiTextLines(plan, resolved, parts, netByNode, board, uses5V, false);
  if (aiPrintedLineCount(full) <= AI_TEXT_MAX_PRINTED_LINES) return full.join("\n");
  // Too long for the page: shorten the part descriptions. The behaviour lines are never shortened.
  return aiTextLines(plan, resolved, parts, netByNode, board, uses5V, true).join("\n");
}

function aiTextLines(
  plan: IGORPlan,
  resolved: ResolvedPlan,
  parts: readonly SheetPart[],
  netByNode: ReadonlyMap<string, Net>,
  board: IGORBoardProfile,
  uses5V: boolean,
  short: boolean,
): string[] {
  const gpioByLabel = new Map<string, string>();
  for (const p of board.pins) {
    if (p.gpio !== null) gpioByLabel.set(p.label, `GPIO${p.gpio}`);
  }
  const boardPinOnNet = (net: Net | undefined): string | null => {
    if (net === undefined) return null;
    if (net.klass === "supply-3v3") return "3.3V";
    if (net.klass === "supply-5v") return "VIN(5V)";
    if (net.klass === "ground") return "GND";
    const bm = net.members.find((m) => m.startsWith("board:"));
    if (bm === undefined) return null;
    const lbl = bm.slice(6);
    return gpioByLabel.get(lbl) ?? lbl;
  };
  const pinTarget = (ref: string, pinId: string): string | null => {
    const net = netByNode.get(`part:${ref}.${pinId}`);
    if (net === undefined) return null;
    const bp = boardPinOnNet(net);
    if (bp !== null) return bp;
    const other = net.members.find((m) => m.startsWith("part:") && m !== `part:${ref}.${pinId}`);
    return other !== undefined ? other.slice(5) : null;
  };

  const lines: string[] = [];
  const powerWord =
    plan.power?.source === "external-vin"
      ? `external ${plan.power.external_v ?? "?"} V on VIN`
      : "USB power";
  const wifiWord = plan.wifi === true ? "Wi-Fi on" : "no Wi-Fi";
  lines.push(`IGOR checked plan · ${board.identity.name} · ${powerWord} · ${wifiWord}`);

  const resolvedByRef = new Map(resolved.parts.map((p) => [p.ref, p] as const));
  const handledRefs = new Set<string>();
  const ownSuffixOf = (rp: ResolvedPart | undefined, p: SheetPart): string =>
    rp?.card?.trust.origin === "user-import"
      ? ` (your own part, not hand-checked, IGOR has no ready-made test for it; pins ${p.pins.map((x) => x.label).join(" ")})`
      : "";
  /** What the person wrote about their own part: the only description of what it senses. */
  const ownNoteLine = (rp: ResolvedPart | undefined, p: SheetPart): string | null => {
    if (short || rp?.card?.trust.origin !== "user-import") return null;
    const said = (rp.card.notes ?? []).filter((n) => !/^Body colour:/i.test(n.trim()) && n.trim() !== "");
    return said.length > 0 ? `  ${p.ref} note from its part sketch: ${said.join(" ")}` : null;
  };

  // 1. I2C bus section
  const i2cParts = parts.filter((p) => resolvedByRef.get(p.ref)?.card?.interface.type === "i2c");
  if (i2cParts.length > 0) {
    let sdaPin = gpioByLabel.get(board.buses.i2c.sda) ?? board.buses.i2c.sda;
    let sclPin = gpioByLabel.get(board.buses.i2c.scl) ?? board.buses.i2c.scl;
    for (const ip of i2cParts) {
      const rp = resolvedByRef.get(ip.ref);
      const sda = rp?.pins.find((x) => x.role === "i2c-sda");
      const scl = rp?.pins.find((x) => x.role === "i2c-scl");
      if (sda !== undefined) sdaPin = pinTarget(ip.ref, sda.id) ?? sdaPin;
      if (scl !== undefined) sclPin = pinTarget(ip.ref, scl.id) ?? sclPin;
    }
    lines.push(`I2C bus: SDA=${sdaPin} SCL=${sclPin}, 3.3 V`);
    for (const ip of i2cParts) {
      handledRefs.add(ip.ref);
      const rp = resolvedByRef.get(ip.ref)!;
      const addr = i2cAddressInBuild(ip.ref, rp.card!, netByNode);
      const addrNote =
        addr === null ? "" : `addr ${addr.address}${addr.tiedTo !== null ? ` (${addr.pin}=${addr.tiedTo})` : ""}`;
      const headerNote =
        !short && (rp.card?.variants?.length ?? 0) > 1
          ? `  header ${ip.pins.map((x) => x.label).join(" ")}`
          : "";
      lines.push(`  ${ip.ref} ${ip.name}  ${addrNote}${headerNote}${ownSuffixOf(rp, ip)}`.trimEnd());
      const note = ownNoteLine(rp, ip);
      if (note !== null) lines.push(note);
    }
  }

  // 2. LEDs (with series resistors folded in)
  for (const p of parts) {
    if (handledRefs.has(p.ref) || p.symbolKind !== "led") continue;
    const anodeNet = netByNode.get(`part:${p.ref}.A`);
    const cathodeNet = netByNode.get(`part:${p.ref}.K`);
    let gpio: string | null = boardPinOnNet(anodeNet);
    let viaRes: string | null = null;
    if (gpio === null && anodeNet !== undefined) {
      const otherPart = anodeNet.members.find((m) => m.startsWith("part:") && !m.startsWith(`part:${p.ref}.`));
      if (otherPart !== undefined) {
        const [rRef, rPin] = otherPart.slice(5).split(".");
        const rPart = parts.find((x) => x.ref === rRef && x.symbolKind === "resistor");
        if (rPart !== undefined) {
          const otherLeg = rPin === "1" ? "2" : "1";
          gpio = boardPinOnNet(netByNode.get(`part:${rRef}.${otherLeg}`));
          viaRes = rPart.value ?? rPart.valueLabel ?? "resistor";
          handledRefs.add(rRef);
        }
      }
    }
    const colour = p.variant ?? "red";
    const toGnd = cathodeNet?.klass === "ground" ? "cathode - to GND" : `cathode - to ${boardPinOnNet(cathodeNet) ?? "?"}`;
    const through = viaRes !== null ? ` through ${viaRes}` : "";
    lines.push(`${p.ref} ${colour} LED, active high on ${gpio ?? "?"}${through}${short ? "" : ` (anode +, ${toGnd})`}`);
    handledRefs.add(p.ref);
  }

  // 3. Remaining parts (fold divider resistors into their sensor where applicable)
  for (const p of parts) {
    if (handledRefs.has(p.ref)) continue;
    const rp = resolvedByRef.get(p.ref);
    if (p.symbolKind === "resistor") continue; // listed below if still unhandled
    handledRefs.add(p.ref);

    if (p.symbolKind === "button") {
      const sig = pinTarget(p.ref, "A") ?? pinTarget(p.ref, "B") ?? "?";
      lines.push(`${p.ref} button on ${sig} to GND (internal pull-up, active low)`);
      continue;
    }
    if (p.symbolKind === "capacitor") {
      const pos = pinTarget(p.ref, "+") ?? "?";
      const neg = pinTarget(p.ref, "-") ?? "?";
      lines.push(`${p.ref} ${p.value ?? "capacitor"} polarised (+ to ${pos}, stripe - to ${neg})`);
      continue;
    }
    if (p.symbolKind === "buzzer") {
      const pos = pinTarget(p.ref, "+") ?? "?";
      const neg = pinTarget(p.ref, "-") ?? "?";
      lines.push(`${p.ref} buzzer polarised (+ to ${pos}, - to ${neg})`);
      continue;
    }

    const railNet = p.pins
      .map((pin) => netByNode.get(`part:${p.ref}.${pin.id}`))
      .find((n) => n?.klass === "supply-3v3" || n?.klass === "supply-5v");
    const railText = railNet?.klass === "supply-5v" ? "VIN(5V)" : railNet?.klass === "supply-3v3" ? "3.3V" : null;
    const isOwn = rp?.card?.trust.origin === "user-import";

    const sigs: string[] = [];
    let signalLabel = "";
    for (const pin of p.pins) {
      if (!pin.used || pin.role === "power" || pin.role === "ground") continue;
      if (signalLabel === "") signalLabel = pin.label;
      const direct = pinTarget(p.ref, pin.id);
      // Detect two-resistor voltage divider on a signal output (e.g. HC-SR04 Echo).
      const net = netByNode.get(`part:${p.ref}.${pin.id}`);
      const rMember = net?.members.find((m) => {
        if (!m.startsWith("part:") || m.startsWith(`part:${p.ref}.`)) return false;
        const rRef = m.slice(5).split(".")[0];
        return parts.some((x) => x.ref === rRef && x.symbolKind === "resistor");
      });
      if (rMember !== undefined) {
        const [r1Ref, r1Pin] = rMember.slice(5).split(".");
        const r1 = parts.find((x) => x.ref === r1Ref);
        const r1Other = r1Pin === "1" ? "2" : "1";
        const midNet = netByNode.get(`part:${r1Ref}.${r1Other}`);
        const boardAtMid = boardPinOnNet(midNet);
        const r2Member = midNet?.members.find((m) => {
          if (!m.startsWith("part:") || m.startsWith(`part:${r1Ref}.`)) return false;
          const rRef = m.slice(5).split(".")[0];
          return parts.some((x) => x.ref === rRef && x.symbolKind === "resistor");
        });
        if (boardAtMid !== null && r1 !== undefined && r2Member !== undefined) {
          const r2Ref = r2Member.slice(5).split(".")[0];
          const r2 = parts.find((x) => x.ref === r2Ref);
          handledRefs.add(r1Ref);
          handledRefs.add(r2Ref);
          sigs.push(`${pin.label}=${boardAtMid} (via ${r1.value ?? r1Ref}/${r2?.value ?? r2Ref} divider)`);
          continue;
        }
      }
      if (direct !== null) sigs.push(`${pin.label}=${direct}${isOwn && pin.role === "analog-out" ? " analog" : ""}`);
    }
    // The chosen version decides how the code drives the part, so it is named when it changes the interface.
    const chosen = rp?.card?.variants?.find((v) => v.id === rp.variantId);
    const versionNote = chosen !== undefined && (chosen as { interface?: unknown }).interface !== undefined ? ` (${chosen.name})` : "";
    const level = rp !== undefined ? activeLevelText(rp, signalLabel) : "";
    const meta = [railText, sigs.join(" ")].filter(Boolean).join(" · ");
    lines.push(`${p.ref} ${p.name}${versionNote}${meta ? `: ${meta}` : ""}${level}${ownSuffixOf(rp, p)}`);
    const note = ownNoteLine(rp, p);
    if (note !== null) lines.push(note);
  }

  // Any remaining standalone resistors
  for (const p of parts) {
    if (handledRefs.has(p.ref)) continue;
    const a = pinTarget(p.ref, "1") ?? "?";
    const b = pinTarget(p.ref, "2") ?? "?";
    lines.push(`${p.ref} ${p.value ?? "resistor"} between ${a} and ${b}`);
  }

  // 4. Unused pins + pins never to use on one line
  const unusedNotes = short
    ? []
    : parts
        .filter((p) => p.kind === "module")
        .map((p) => {
          const u = p.pins.filter((x) => !x.used).map((x) => x.label);
          return u.length > 0 ? `Unused on ${p.ref}: ${u.join(" ")}.` : null;
        })
        .filter((x): x is string => x !== null);
  const neverBoardPins = [
    ...new Set(board.pins.filter((bp) => bp.class === "never").map((bp) => bp.label)),
  ];
  if (!uses5V && !neverBoardPins.includes("VIN")) neverBoardPins.push("VIN");
  if (neverBoardPins.length > 0) {
    unusedNotes.push(`Never use: ${neverBoardPins.join(" ")}.`);
  }
  if (unusedNotes.length > 0) lines.push(unusedNotes.join("  "));

  // 5. Behaviour: the plan's own sentence, the sample rate, then every display line and every rule in full.
  const beh = plan.behavior;
  if (beh !== undefined) {
    const summary = beh.summary.trim().replace(/\s+/g, " ");
    const hasDisplay = (beh.display?.length ?? 0) > 0;
    const hasRules = (beh.rules?.length ?? 0) > 0;
    if (summary !== "" || hasDisplay || hasRules || beh.sample_ms !== undefined) {
      lines.push(summary !== "" ? `Behaviour: ${summary}` : "Behaviour:");
    }
    if (beh.sample_ms !== undefined) lines.push(`  sample every ${beh.sample_ms} ms`);
    for (const d of beh.display ?? []) {
      const cleaned = d.lines.map((l) => l.replace(/\{[^}]+\}/g, (m) => m.slice(1, -1).split(":")[0])).join(" / ");
      lines.push(`  ${d.target} lines: ${cleaned}`);
    }
    for (const r of beh.rules ?? []) {
      const when = formatCondition(r.when);
      const thenText = formatCommands(r.then);
      const elseText = formatCommands(r.otherwise);
      lines.push(`  ${thenText} when ${when}${elseText ? `, else ${elseText}` : ""}.`);
    }
    // What each reading in those lines means, from the part's card.
    for (const used of readingsUsed(beh)) {
      const dot = used.indexOf(".");
      if (dot < 0) continue;
      const reading = resolvedByRef
        .get(used.slice(0, dot))
        ?.card?.runtime.readings.find((x) => x.id === used.slice(dot + 1));
      if (reading === undefined) continue;
      lines.push(`  ${used} (${reading.unit}): ${reading.description}`);
    }
  }

  return lines;
}

/** An own part's output wired straight to a board pin. */
interface OwnOutputCheck {
  ref: string;
  pinId: string;
  boardLabel: string;
  min: number;
  max: number;
  /** True when the output is measured, powered, before its signal wire is fitted: only for a part on 5 V. */
  measure: boolean;
}

// ---------------------------------------------------------------------------
// Jumper types
// ---------------------------------------------------------------------------

/**
 * What a wire end plugs onto:
 * - "header": a pin of the board or of a module's pin header. Takes a socket (F).
 * - "hole": a breadboard rail or column hole. Takes a pin (M).
 * - "socket": a part whose lead ends in a socket (a servo). Takes a pin (M).
 * - "leg": a bare leg (LED, resistor, button, capacitor, knob). A socket (F) is pushed onto it.
 * - "lead": a lead supplied with the part, with socket ends or bare ends that take pins. Takes a pin (M).
 * - "bare-wire": a thin loose wire (a load cell). No jumper fits: solder or screw it.
 */
type EndFit = "header" | "hole" | "socket" | "leg" | "lead" | "bare-wire";

function jumperFor(a: EndFit, b: EndFit): SheetJumper {
  if (a === "bare-wire" || b === "bare-wire") return "solder";
  const gender = (e: EndFit): "F" | "M" => (e === "header" || e === "leg" ? "F" : "M");
  const pair = [gender(a), gender(b)].sort().join("");
  return pair === "FF" ? "F–F" : pair === "MM" ? "M–M" : "F–M";
}

// ---------------------------------------------------------------------------
// Main entry: sheetPack
// ---------------------------------------------------------------------------

/**
 * Turns a plan into a complete wiring sheet pack. Pure, deterministic, no React.
 * Runs `planVerdict` (fixing fixable mistakes) and `plannedBuild` (falling back
 * cleanly to `resolvePlan` + `groupModules` + `checkPlan` only when the breadboard
 * footprint of a part is unmeasured, since wiring sheets use jumper wires).
 */
export function sheetPack(id: string, inputPlan: IGORPlan, context: RuleContext): SheetPackResult {
  const verdict = planVerdict(inputPlan, context);
  if (verdict.tone === "refused") {
    return { ok: false, code: "REFUSED", message: verdict.headline };
  }
  if (verdict.open > 0) {
    return { ok: false, code: "OPEN_BLOCKERS", message: verdict.headline };
  }

  const fixedPlan = verdict.plan;
  const resolvedResult = resolvePlan(fixedPlan, context.library);
  const resolved = resolvedResult.resolved;
  if (resolved === null) {
    return { ok: false, code: "RESOLVE_FAILED", message: "IGOR could not read the parts or board in this plan." };
  }
  const board = resolved.board;

  const netlist = buildNetlist(resolved);
  const netByNode = netOf(netlist);
  const activeNets = netlist.nets.filter((n) => n.members.length >= 2);

  // Check 4-part limit on non-power nets before calling the breadboard planner.
  for (const net of activeNets) {
    if (net.klass !== "signal") continue;
    const boardMembers = net.members.filter((m) => m.startsWith("board:"));
    const partMembers = net.members.filter((m) => m.startsWith("part:"));
    const maxParts = boardMembers.length > 0 ? 4 : 5;
    if (partMembers.length > maxParts) {
      const lineName = boardMembers[0]?.slice(6) ?? net.name;
      return {
        ok: false,
        code: "NET_TOO_WIDE",
        message: `Too many parts (${partMembers.length}) share ${lineName}. A five-hole breadboard column holds at most four parts with the board wire.`,
      };
    }
  }

  const built = plannedBuild(id, fixedPlan, context);
  let planner: IGORBuildGuide | null = null;
  let ruleCheck: CheckResult | null = null;
  if (built.ok) {
    planner = built.build.planner;
  } else if (built.codes.every((c) => c === "FOOTPRINT_UNKNOWN")) {
    // Wiring sheets do not plug parts into breadboard holes, so unmeasured footprints still work.
    ruleCheck = checkPlan(fixedPlan, context);
  } else {
    return {
      ok: false,
      code: built.codes[0] ?? "PLANNER_FAILED",
      message: built.sentences[0] ?? "IGOR could not prepare wiring sheets for this plan.",
    };
  }

  // The Arduino sketch, from the same plan and the same guide as the sheets. Without a guide there is none.
  const sketch = sketchDownloadFor(fixedPlan, planner, context.library, board);
  // The run config the sheets page sends to the board: the same plan, the same guide, the same pins.
  const hasBoardRun = planner !== null && runConfigFor(fixedPlan, planner, context.library, board).ok;

  const netColours = buildNetColours(resolved, netlist.nets, planner);

  // Count how many parts share each card id so names stay clear when a card repeats.
  const cardCounts = new Map<string, number>();
  for (const rp of resolved.parts) {
    const cid = rp.card?.id ?? rp.ref;
    cardCounts.set(cid, (cardCounts.get(cid) ?? 0) + 1);
  }
  const partNameMap = new Map<string, string>();
  for (const rp of resolved.parts) {
    partNameMap.set(rp.ref, displayPartName(rp, cardCounts.get(rp.card?.id ?? rp.ref) ?? 1));
  }

  // Stages (1-based steps)
  const stageInfos =
    planner !== null ? buildStagesFromPlanner(planner) : buildStagesFromModules(resolved, partNameMap);
  const stepOfRef = new Map<string, number>();
  for (const st of stageInfos) {
    for (const ref of st.partRefs) stepOfRef.set(ref, st.number);
  }
  // Ensure every part in fixedPlan has a step.
  for (const rp of resolved.parts) {
    if (!stepOfRef.has(rp.ref)) {
      const nextNum = stageInfos.length + 1;
      stageInfos.push({
        number: nextNum,
        stageId: `S${nextNum}`,
        title: cap(partNameMap.get(rp.ref) ?? rp.ref),
        partRefs: [rp.ref],
        familyStageIds: [`S${nextNum}`],
      });
      stepOfRef.set(rp.ref, nextNum);
    }
  }

  // Board pin lookup (right header = top row, left header = bottom row)
  const rightHeader = board.headers.find((h) => h.id === "right");
  const leftHeader = board.headers.find((h) => h.id === "left");
  const topLabels = rightHeader?.pins ?? [];
  const botLabels = leftHeader?.pins ?? [];
  const topLabelSet = new Set(topLabels);
  const botLabelSet = new Set(botLabels);

  // Determine which modules have their signal board pins exclusively on the board's bottom row
  // (e.g. plant-alarm's buzzer on D25, soil sensor on D34, servo-pot's knob on D34) so they sit
  // cleanly below the board with pins facing up instead of looping round the ESP32.
  const bottomRowModuleRefs = new Set<string>();
  const sigSidesByRef = new Map<string, { top: number; bottom: number }>();
  for (const net of activeNets) {
    if (net.klass !== "signal") continue;
    const boardPinsOnNet = net.members.filter((m) => m.startsWith("board:")).map((m) => m.slice(6));
    if (boardPinsOnNet.length === 0) continue;
    let hasTop = false;
    let hasBot = false;
    for (const lbl of boardPinsOnNet) {
      if (topLabelSet.has(lbl)) hasTop = true;
      else if (botLabelSet.has(lbl)) hasBot = true;
    }
    for (const m of net.members) {
      if (!m.startsWith("part:")) continue;
      const ref = m.slice(5, m.indexOf(".", 5));
      const rec = sigSidesByRef.get(ref) ?? { top: 0, bottom: 0 };
      if (hasTop) rec.top++;
      if (hasBot) rec.bottom++;
      sigSidesByRef.set(ref, rec);
    }
  }
  for (const [ref, rec] of sigSidesByRef) {
    if (rec.bottom > 0 && rec.top === 0) bottomRowModuleRefs.add(ref);
  }

  // Classify symbol parts (resistors, LEDs, capacitors, buttons) by connected component:
  // symbols whose signal/power connections link only to top-row board pins or top modules
  // (e.g. ultrasonic-distance's echo divider on D19/HC-SR04 and LED on D23) sit above the board
  // so their wires stay short and never loop round the ESP32.
  const symRefSet = new Set<string>();
  const topModRefSet = new Set<string>();
  for (const rp of resolved.parts) {
    const orderedPins = orderedPinsOf(rp);
    const symKind = symbolKindOf(rp.card, orderedPins.length);
    if (symKind !== undefined) symRefSet.add(rp.ref);
    else if (!bottomRowModuleRefs.has(rp.ref)) topModRefSet.add(rp.ref);
  }
  const topSymbolRefs = new Set<string>();
  if (symRefSet.size > 0) {
    const symAdj = new Map<string, Set<string>>();
    for (const r of symRefSet) symAdj.set(r, new Set());
    for (const net of activeNets) {
      if (net.klass !== "signal") continue;
      const symsOnNet = [
        ...new Set(
          net.members
            .filter((m) => m.startsWith("part:"))
            .map((m) => m.slice(5, m.indexOf(".", 5)))
            .filter((r) => symRefSet.has(r)),
        ),
      ];
      for (let i = 0; i < symsOnNet.length; i++) {
        for (let j = i + 1; j < symsOnNet.length; j++) {
          symAdj.get(symsOnNet[i])!.add(symsOnNet[j]);
          symAdj.get(symsOnNet[j])!.add(symsOnNet[i]);
        }
      }
    }
    const visitedSym = new Set<string>();
    for (const r of symRefSet) {
      if (visitedSym.has(r)) continue;
      const comp: string[] = [];
      const queue = [r];
      visitedSym.add(r);
      while (queue.length > 0) {
        const cur = queue.shift()!;
        comp.push(cur);
        for (const nxt of symAdj.get(cur) ?? []) {
          if (!visitedSym.has(nxt)) {
            visitedSym.add(nxt);
            queue.push(nxt);
          }
        }
      }
      const compSet = new Set(comp);
      let hasTopLink = false;
      let hasBotLink = false;
      for (const net of activeNets) {
        const touchesComp = net.members.some(
          (m) => m.startsWith("part:") && compSet.has(m.slice(5, m.indexOf(".", 5))),
        );
        if (!touchesComp) continue;
        if (net.klass === "supply-5v") {
          // VIN sits on the board's bottom row, so 5 V bulk passives (e.g. servo-pot C1) belong below the board.
          hasBotLink = true;
          continue;
        }
        if (net.klass !== "signal") continue;
        for (const m of net.members) {
          if (m.startsWith("board:")) {
            const lbl = m.slice(6);
            if (topLabelSet.has(lbl)) hasTopLink = true;
            else if (botLabelSet.has(lbl)) hasBotLink = true;
          } else if (m.startsWith("part:")) {
            const other = m.slice(5, m.indexOf(".", 5));
            if (topModRefSet.has(other)) hasTopLink = true;
            else if (bottomRowModuleRefs.has(other)) hasBotLink = true;
          }
        }
      }
      if (hasTopLink && !hasBotLink) {
        for (const cr of comp) topSymbolRefs.add(cr);
      }
    }
  }

  // Build SheetParts (ordered by step, then module stage order)
  const usedPartPins = new Set<string>();
  for (const net of netlist.nets) {
    if (net.members.length < 2) continue;
    for (const m of net.members) {
      if (m.startsWith("part:")) usedPartPins.add(m.slice(5));
    }
  }

  const orderedRefs = stageInfos.flatMap((s) => s.partRefs);
  const parts: SheetPart[] = [];
  const partsByRef = new Map<string, SheetPart>();
  for (const ref of orderedRefs) {
    const rp = resolved.parts.find((p) => p.ref === ref);
    if (rp === undefined) continue;
    const card = rp.card;
    const variant = card !== null ? variantOfPart(card, rp.entry.variant) : undefined;
    const orderedPins = orderedPinsOf(rp);
    const symKind = symbolKindOf(card, orderedPins.length);
    const placement: SheetPlacement =
      symKind !== undefined
        ? topSymbolRefs.has(rp.ref)
          ? "top"
          : "bottom"
        : bottomRowModuleRefs.has(rp.ref)
          ? "bottom"
          : "top";
    const sp: SheetPart = {
      ref: rp.ref,
      partId: rp.entry.part,
      ...(rp.entry.variant !== undefined ? { variant: rp.entry.variant } : {}),
      name: partNameMap.get(rp.ref) ?? rp.ref,
      subtitle: moduleSubtitle(card, variant),
      ...(rp.entry.value !== undefined ? { value: rp.entry.value } : {}),
      ...(rp.entry.value !== undefined ? { valueLabel: prettyValue(rp.entry.value) } : {}),
      kind: symKind !== undefined ? "symbol" : "module",
      placement,
      ...(symKind !== undefined ? { symbolKind: symKind } : {}),
      screen: card?.identity.category === "display",
      bodyColor: moduleBodyColor(card, variant),
      step: stepOfRef.get(rp.ref) ?? 1,
      pins: orderedPins.map((pin) => ({
        id: pin.id,
        label: symKind === undefined ? compactModulePinLabel(pin.label) : pin.label,
        used: usedPartPins.has(`${rp.ref}.${pin.id}`),
        role: pin.role,
      })),
    };
    parts.push(sp);
    partsByRef.set(sp.ref, sp);
  }

  const boardPinMeta = new Map<string, BoardPin>();
  for (const bp of board.pins) {
    boardPinMeta.set(`${bp.header}:${bp.label}`, bp);
  }
  const hasTopGnd = topLabels.includes("GND");
  const hasBotGnd = botLabels.includes("GND");
  const hasDualGnd = hasTopGnd && hasBotGnd;

  const findBoardPin = (label: string, preferSide?: "top" | "bottom"): { side: "top" | "bottom"; label: string; index: number } => {
    const ti = topLabels.indexOf(label);
    const bi = botLabels.indexOf(label);
    if (preferSide === "bottom" && bi >= 0) return { side: "bottom", label, index: bi };
    if (preferSide === "top" && ti >= 0) return { side: "top", label, index: ti };
    if (ti >= 0) return { side: "top", label, index: ti };
    if (bi >= 0) return { side: "bottom", label, index: bi };
    return { side: "top", label, index: 0 };
  };

  // Helper to resolve rail net -> board pin label
  const railBoardLabel = (netClass: Net["klass"]): string => {
    const provides = netClass === "supply-3v3" ? "3V3" : netClass === "supply-5v" ? "5V" : "GND";
    return board.power.rails.find((r) => r.provides === provides)?.pin ?? provides;
  };

  // Parse part member keys (`part:<ref>.<pinId>`)
  const parsePartMember = (m: string): { ref: string; pinId: string } => {
    const dot = m.indexOf(".", 5);
    return { ref: m.slice(5, dot), pinId: m.slice(dot + 1) };
  };

  // Decide power rails & dual-GND shortcut
  const powerNetByClass = new Map<Net["klass"], Net>();
  for (const net of activeNets) {
    if (net.klass !== "signal") powerNetByClass.set(net.klass, net);
  }
  const partMembersOf = (net: Net | undefined) =>
    net === undefined ? [] : net.members.filter((m) => m.startsWith("part:")).map(parsePartMember);

  const p3v3 = partMembersOf(powerNetByClass.get("supply-3v3"));
  const p5v = partMembersOf(powerNetByClass.get("supply-5v"));
  const pGnd = partMembersOf(powerNetByClass.get("ground"));

  const hasTopParts = parts.some((p) => p.placement === "top");
  const topGndPins = pGnd.filter((x) => partsByRef.get(x.ref)?.placement === "top");
  const botSymbolGndPins = pGnd.filter(
    (x) => partsByRef.get(x.ref)?.kind === "symbol" && partsByRef.get(x.ref)?.placement === "bottom",
  );
  // When top parts exist and there is a single bottom symbol on GND (with >= 2 other GND pins
  // remaining for the rail), wire that symbol directly to Board GND (by VIN) as in reference/page1..5.
  const directBotGndPin =
    hasDualGnd && hasTopParts && pGnd.length >= 3 && botSymbolGndPins.length === 1 && topGndPins.length >= 1
      ? botSymbolGndPins[0]
      : null;
  const gndRailPins =
    directBotGndPin !== null
      ? pGnd.filter((x) => !(x.ref === directBotGndPin.ref && x.pinId === directBotGndPin.pinId))
      : pGnd;

  const needs3v3Rail = p3v3.length >= 2;
  const needs5vRail = p5v.length >= 2;
  const needsGndRail = gndRailPins.length >= 2;
  const usesBothRails = needs3v3Rail && needs5vRail;

  const rails: SheetRail[] = [];
  const railsByNet = new Map<string, SheetRail>();
  if (needs3v3Rail) {
    const r: SheetRail = {
      id: "rail:3V3",
      net: "3V3",
      polarity: "+",
      label: "+ rail · 3.3 V",
      shortLabel: usesBothRails ? "+ rail (3.3 V)" : "+ rail",
      colour: netColours.get("3V3") ?? "orange",
      pairIndex: 0,
      used: true,
    };
    rails.push(r);
    railsByNet.set("3V3", r);
  }
  if (needsGndRail) {
    const r: SheetRail = {
      id: "rail:GND",
      net: "GND",
      polarity: "−",
      label: "− rail · GND",
      shortLabel: "− rail",
      colour: netColours.get("GND") ?? "black",
      pairIndex: 0,
      used: true,
    };
    rails.push(r);
    railsByNet.set("GND", r);
  }
  if (needs5vRail) {
    const r: SheetRail = {
      id: "rail:5V",
      net: "5V",
      polarity: "+",
      label: "+ rail · 5 V (VIN)",
      shortLabel: usesBothRails ? "+ rail (5 V)" : "+ rail",
      colour: netColours.get("5V") ?? "red",
      pairIndex: usesBothRails ? 1 : 0,
      used: true,
    };
    rails.push(r);
    railsByNet.set("5V", r);
  }

  // Decide five-hole columns for non-power nets with >= 3 total members (1 board + >=2 parts, or >=3 parts)
  interface PendingColumn {
    net: Net;
    boardPin: { side: "top" | "bottom"; label: string; index: number } | null;
    partMembers: { ref: string; pinId: string }[];
    signalName: string;
    colour: string;
  }
  const pendingCols: PendingColumn[] = [];
  for (const net of activeNets) {
    if (net.klass !== "signal") continue;
    const boardMembers = net.members.filter((m) => m.startsWith("board:"));
    const partMembers = net.members.filter((m) => m.startsWith("part:")).map(parsePartMember);
    const needsCol =
      (boardMembers.length === 1 && partMembers.length >= 2) ||
      (boardMembers.length === 0 && partMembers.length >= 3) ||
      boardMembers.length >= 2;
    if (!needsCol) continue;
    const bLabel = boardMembers[0]?.slice(6);
    const bp = bLabel !== undefined ? findBoardPin(bLabel) : null;
    let sigName = bLabel ?? net.name;
    for (const pm of partMembers) {
      const role = partsByRef.get(pm.ref)?.pins.find((x) => x.id === pm.pinId)?.role;
      if (role === "i2c-scl") {
        sigName = "SCL";
        break;
      }
      if (role === "i2c-sda") {
        sigName = "SDA";
        break;
      }
    }
    pendingCols.push({
      net,
      boardPin: bp,
      partMembers,
      signalName: sigName,
      colour: netColours.get(net.name) ?? "green",
    });
  }
  // Sort columns left-to-right by their board pin index so SCL (D22, idx 1) is column 10 and SDA (D21, idx 4) is column 12.
  pendingCols.sort(
    (a, b) =>
      (a.boardPin?.index ?? 99) - (b.boardPin?.index ?? 99) ||
      a.signalName.localeCompare(b.signalName),
  );

  const columns: SheetColumn[] = [];
  const columnByNet = new Map<string, SheetColumn>();
  for (let i = 0; i < pendingCols.length; i++) {
    const pc = pendingCols[i];
    const colNum = 10 + i * 2;
    const col: SheetColumn = {
      id: `col:${colNum}`,
      columnNumber: colNum,
      net: pc.net.name,
      signalName: pc.signalName,
      label: `column ${colNum} (${pc.signalName})`,
      displayTitle: `column ${colNum} · ${pc.signalName}`,
      colour: pc.colour,
      boardPin: pc.boardPin !== null ? { side: pc.boardPin.side, label: pc.boardPin.label } : null,
      partCount: pc.partMembers.length,
    };
    columns.push(col);
    columnByNet.set(pc.net.name, col);
  }

  // Generate draft wires (before final build-order sorting and numbering)
  interface DraftWire {
    step: number;
    /** Sort bucket inside a step: 0 = board->rail, 1 = board->column, 2 = board->part (non-GND), 3 = part wires / chains, 4 = GND returns, 5 = the signal wire of an own part's output. */
    bucket: number;
    /** Secondary order inside bucket. */
    orderA: number;
    orderB: number;
    net: string;
    colour: string;
    from: string;
    to: string;
    fromEnd: SheetEndpoint;
    toEnd: SheetEndpoint;
  }

  // Outputs of own parts that go straight to a board pin, read back from the engine's "imported-out-v"
  // check. Their signal wire is always the last wire of the step. The reading itself is asked for only
  // when a wrong claim on the card could damage the board: the part is powered from 5 V, so its output
  // could be 5 V whatever the part sketch says. A part on the 3.3 V supply cannot put out more than its
  // supply, and an output that reaches the pin through a divider is covered by the divider's own checks
  // (it has no direct wire to a board pin, so it is not in this list). Nobody is asked to measure
  // something that cannot protect the board.
  const outputChecks: OwnOutputCheck[] = [];
  const noteOutputCheck = (id: string, expect: unknown): void => {
    const m = /^imported-out-v:([^.:]+)\.(.+):([^:]+)$/.exec(id);
    const range = expect as { min?: number; max?: number; unit?: string } | null | undefined;
    if (m === null || range?.min === undefined || range.max === undefined) return;
    const rp = resolved.parts.find((p) => p.ref === m[1]);
    if (rp?.card?.trust.origin !== "user-import" || outputChecks.some((c) => c.ref === m[1] && c.pinId === m[2])) return;
    const onFiveVolts = rp.pins.some((pin) => netByNode.get(`part:${rp.ref}.${pin.id}`)?.klass === "supply-5v");
    const straightToBoard =
      netByNode.get(`part:${m[1]}.${m[2]}`)?.members.some((member) => member.startsWith("board:")) === true;
    outputChecks.push({
      ref: m[1],
      pinId: m[2],
      boardLabel: m[3],
      min: range.min,
      max: range.max,
      measure: onFiveVolts && straightToBoard,
    });
  };
  if (planner !== null) for (const g of planner.gates) noteOutputCheck(g.id, g.expect);
  else if (ruleCheck !== null) for (const g of ruleCheck.gates) noteOutputCheck(g.id, g.check.expect);
  const signalLast = (pm: { ref: string; pinId: string }): boolean =>
    outputChecks.some((c) => c.ref === pm.ref && c.pinId === pm.pinId);

  const drafts: DraftWire[] = [];
  const usedBoardKeys = new Set<string>(); // `${side}:${label}`
  const markBoardUsed = (side: "top" | "bottom", label: string) => usedBoardKeys.add(`${side}:${label}`);

  const partRank = new Map<string, number>();
  parts.forEach((p, idx) => partRank.set(p.ref, idx));
  const pinRank = (ref: string, pinId: string): number => {
    const part = partsByRef.get(ref);
    if (part === undefined) return 999;
    const idx = part.pins.findIndex((x) => x.id === pinId);
    return idx >= 0 ? idx : 999;
  };

  // Helper: earliest step among a set of part pins
  const firstStepOf = (pms: readonly { ref: string; pinId: string }[]): number =>
    pms.length === 0 ? 1 : Math.min(...pms.map((pm) => stepOfRef.get(pm.ref) ?? 1));

  // 1. Power rail nets (3V3, 5V, GND)
  // When every part sits below the board (no top modules and no columns), the breadboard rail
  // sits below the board too, so GND feeds directly from Board GND (by VIN) on the bottom edge.
  const bottomRailLayout = !hasTopParts && columns.length === 0 && !usesBothRails;
  const addPowerRail = (
    rail: SheetRail,
    pms: readonly { ref: string; pinId: string }[],
    railOrder: number,
  ) => {
    const bpLabel = railBoardLabel(
      rail.net === "3V3" ? "supply-3v3" : rail.net === "5V" ? "supply-5v" : "ground",
    );
    const preferSide: "top" | "bottom" =
      rail.net === "GND" && bottomRailLayout && hasBotGnd ? "bottom" : "top";
    const bp = findBoardPin(bpLabel, preferSide);
    markBoardUsed(bp.side, bp.label);
    const feederStep = firstStepOf(pms);
    drafts.push({
      step: feederStep,
      bucket: 0,
      orderA: railOrder,
      orderB: 0,
      net: rail.net,
      colour: rail.colour,
      from: boardPinLabel(bp.label, bp.side, hasDualGnd),
      to: rail.shortLabel,
      fromEnd: { kind: "board", side: bp.side, label: bp.label },
      toEnd: { kind: "rail", railId: rail.id },
    });
    for (const pm of pms) {
      const part = partsByRef.get(pm.ref)!;
      const isSymbolGnd = rail.net === "GND" && part.kind === "symbol";
      drafts.push({
        step: part.step,
        bucket: isSymbolGnd ? 4 : 3,
        orderA: partRank.get(pm.ref) ?? 99,
        orderB: pinRank(pm.ref, pm.pinId),
        net: rail.net,
        colour: rail.colour,
        from: formatPartPinLabel(part, pm.pinId),
        to: rail.shortLabel,
        fromEnd: { kind: "part", ref: pm.ref, pinId: pm.pinId },
        toEnd: { kind: "rail", railId: rail.id },
      });
    }
  };

  const rail3 = railsByNet.get("3V3");
  if (rail3 !== undefined) addPowerRail(rail3, p3v3, 0);
  const rail5 = railsByNet.get("5V");
  if (rail5 !== undefined) addPowerRail(rail5, p5v, 1);
  const railG = railsByNet.get("GND");
  if (railG !== undefined) addPowerRail(railG, gndRailPins, 2);

  // Direct single-pin power nets (and directBotGndPin shortcut)
  const addDirectBoardPart = (
    netName: string,
    colour: string,
    bp: { side: "top" | "bottom"; label: string },
    pm: { ref: string; pinId: string },
    isGnd: boolean,
  ) => {
    markBoardUsed(bp.side, bp.label);
    const part = partsByRef.get(pm.ref)!;
    const bLabel = boardPinLabel(bp.label, bp.side, hasDualGnd);
    const pLabel = formatPartPinLabel(part, pm.pinId);
    if (isGnd) {
      drafts.push({
        step: part.step,
        bucket: 4, // GND return at the end of a chain/step
        orderA: partRank.get(pm.ref) ?? 99,
        orderB: pinRank(pm.ref, pm.pinId),
        net: netName,
        colour,
        from: pLabel,
        to: bLabel,
        fromEnd: { kind: "part", ref: pm.ref, pinId: pm.pinId },
        toEnd: { kind: "board", side: bp.side, label: bp.label },
      });
    } else {
      drafts.push({
        step: part.step,
        bucket: signalLast(pm) ? 5 : 2, // an own part's signal wire is the last wire of its step
        orderA: partRank.get(pm.ref) ?? 99,
        orderB: pinRank(pm.ref, pm.pinId),
        net: netName,
        colour,
        from: bLabel,
        to: pLabel,
        fromEnd: { kind: "board", side: bp.side, label: bp.label },
        toEnd: { kind: "part", ref: pm.ref, pinId: pm.pinId },
      });
    }
  };

  if (!needs3v3Rail && p3v3.length === 1) {
    addDirectBoardPart("3V3", netColours.get("3V3") ?? "orange", findBoardPin(railBoardLabel("supply-3v3"), "top"), p3v3[0], false);
  }
  if (!needs5vRail && p5v.length === 1) {
    addDirectBoardPart("5V", netColours.get("5V") ?? "red", findBoardPin(railBoardLabel("supply-5v"), "bottom"), p5v[0], false);
  }
  if (!needsGndRail && gndRailPins.length === 1) {
    const targetSide = partsByRef.get(gndRailPins[0].ref)?.kind === "symbol" && hasBotGnd ? "bottom" : "top";
    addDirectBoardPart("GND", netColours.get("GND") ?? "black", findBoardPin("GND", targetSide), gndRailPins[0], true);
  }
  if (directBotGndPin !== null) {
    addDirectBoardPart("GND", netColours.get("GND") ?? "black", findBoardPin("GND", "bottom"), directBotGndPin, true);
  }

  // 2. Column nets (signal nets with 1 board pin + >=2 parts, or >=3 parts)
  for (let ci = 0; ci < pendingCols.length; ci++) {
    const pc = pendingCols[ci];
    const col = columnByNet.get(pc.net.name)!;
    if (pc.boardPin !== null) {
      markBoardUsed(pc.boardPin.side, pc.boardPin.label);
      const feederStep = firstStepOf(pc.partMembers);
      drafts.push({
        step: feederStep,
        bucket: 1,
        orderA: ci,
        orderB: 0,
        net: pc.net.name,
        colour: col.colour,
        from: boardPinLabel(pc.boardPin.label, pc.boardPin.side, hasDualGnd),
        to: col.label,
        fromEnd: { kind: "board", side: pc.boardPin.side, label: pc.boardPin.label },
        toEnd: { kind: "column", columnId: col.id, role: "board", slot: 0 },
      });
    }
    // Sort part pins by step then part order so slots are deterministic.
    const sortedPms = [...pc.partMembers].sort(
      (a, b) =>
        (stepOfRef.get(a.ref) ?? 1) - (stepOfRef.get(b.ref) ?? 1) ||
        (partRank.get(a.ref) ?? 99) - (partRank.get(b.ref) ?? 99) ||
        pinRank(a.ref, a.pinId) - pinRank(b.ref, b.pinId),
    );
    sortedPms.forEach((pm, slot) => {
      const part = partsByRef.get(pm.ref)!;
      drafts.push({
        step: part.step,
        bucket: signalLast(pm) ? 5 : 3,
        orderA: partRank.get(pm.ref) ?? 99,
        orderB: pinRank(pm.ref, pm.pinId),
        net: pc.net.name,
        colour: col.colour,
        from: formatPartPinLabel(part, pm.pinId),
        to: col.label,
        fromEnd: { kind: "part", ref: pm.ref, pinId: pm.pinId },
        toEnd: { kind: "column", columnId: col.id, role: "part", slot },
      });
    });
  }

  // 3. Direct signal nets (1 board + 1 part, or 2 parts)
  for (const net of activeNets) {
    if (net.klass !== "signal" || columnByNet.has(net.name)) continue;
    const boardMembers = net.members.filter((m) => m.startsWith("board:"));
    const partMembers = net.members.filter((m) => m.startsWith("part:")).map(parsePartMember);
    const colour = netColours.get(net.name) ?? "green";
    if (boardMembers.length === 1 && partMembers.length === 1) {
      const bp = findBoardPin(boardMembers[0].slice(6));
      addDirectBoardPart(net.name, colour, bp, partMembers[0], false);
    } else if (boardMembers.length === 0 && partMembers.length === 2) {
      // Order the pair sensibly: module before symbol, or resistor before LED, else by partRank.
      const [a, b] = partMembers;
      const pa = partsByRef.get(a.ref)!;
      const pb = partsByRef.get(b.ref)!;
      const swap =
        (pa.kind === "symbol" && pb.kind === "module") ||
        (pa.symbolKind === "led" && pb.symbolKind === "resistor") ||
        (pa.kind === pb.kind &&
          pa.symbolKind !== "resistor" &&
          pb.symbolKind !== "led" &&
          (partRank.get(a.ref) ?? 99) > (partRank.get(b.ref) ?? 99));
      const [first, second] = swap ? [b, a] : [a, b];
      const pFirst = partsByRef.get(first.ref)!;
      const pSecond = partsByRef.get(second.ref)!;
      drafts.push({
        step: Math.max(pFirst.step, pSecond.step),
        bucket: 3,
        orderA: partRank.get(first.ref) ?? 99,
        orderB: pinRank(first.ref, first.pinId),
        net: net.name,
        colour,
        from: formatPartPinLabel(pFirst, first.pinId),
        to: formatPartPinLabel(pSecond, second.pinId),
        fromEnd: { kind: "part", ref: first.ref, pinId: first.pinId },
        toEnd: { kind: "part", ref: second.ref, pinId: second.pinId },
      });
    }
  }

  // What each end of a wire is, read from the part card, so the jumper type fits the real connector.
  const endFitOf = (end: SheetEndpoint): EndFit => {
    if (end.kind === "board") return "header";
    if (end.kind === "rail" || end.kind === "column") return "hole";
    const rp = resolved.parts.find((p) => p.ref === end.ref);
    const card = rp?.card ?? null;
    if (card === null) return "header";
    // A part version with its own pin list is a different physical thing from the base card (the 3-pin
    // buzzer module against the bare two-leg buzzer): it has header pins.
    const version = variantOfPart(card, rp?.entry.variant);
    if (version?.pins !== undefined) return "header";
    switch (card.physical.connector) {
      case "female-socket":
        return "socket";
      case "legs":
        return "leg";
      case "wire-leads":
        // A lead that comes with the part ends in sockets (or bare ends that take pins); loose bridge wires do not.
        return card.physical.mount === "flying-leads" ? "lead" : "bare-wire";
      default:
        return "header";
    }
  };

  // Sort drafts in build order and number 1..N
  drafts.sort(
    (a, b) =>
      a.step - b.step ||
      a.bucket - b.bucket ||
      a.orderA - b.orderA ||
      a.orderB - b.orderB ||
      a.from.localeCompare(b.from) ||
      a.to.localeCompare(b.to),
  );

  const wires: SheetWire[] = drafts.map((d, idx) => ({
    number: idx + 1,
    step: d.step,
    net: d.net,
    colour: d.colour,
    from: d.from,
    to: d.to,
    fromEnd: d.fromEnd,
    toEnd: d.toEnd,
    jumper: jumperFor(endFitOf(d.fromEnd), endFitOf(d.toEnd)),
  }));

  // Build boardPins list (top row = right header, bottom row = left header)
  const uses5V = p5v.length > 0;
  const uses3V3 = p3v3.length > 0;
  const boardPins: SheetBoardPin[] = [
    ...topLabels.map((label, index) => {
      const meta = boardPinMeta.get(`right:${label}`);
      const used = usedBoardKeys.has(`top:${label}`);
      const unusedVin = label === "VIN" && !uses5V;
      return {
        label,
        header: "right" as const,
        index,
        side: "top" as const,
        gpio: meta?.gpio ?? null,
        used,
        never: meta?.class === "never" || unusedVin,
        unusedVin,
      };
    }),
    ...botLabels.map((label, index) => {
      const meta = boardPinMeta.get(`left:${label}`);
      const used = usedBoardKeys.has(`bottom:${label}`);
      const unusedVin = label === "VIN" && !uses5V;
      return {
        label,
        header: "left" as const,
        index,
        side: "bottom" as const,
        gpio: meta?.gpio ?? null,
        used,
        never: meta?.class === "never" || unusedVin,
        unusedVin,
      };
    }),
  ];

  // Collect S0 (power stage) required unpowered checks and assign each to the first step that uses its rail
  const first3v3Step = p3v3.length > 0 ? firstStepOf(p3v3) : 1;
  const first5vStep = p5v.length > 0 ? firstStepOf(p5v) : 1;
  const firstGndStep = pGnd.length > 0 ? firstStepOf(pGnd) : 1;
  const s0ChecksByStep = new Map<number, RawCheck[]>();
  const addS0Check = (stepNum: number, c: RawCheck) => {
    const arr = s0ChecksByStep.get(stepNum) ?? [];
    arr.push(c);
    s0ChecksByStep.set(stepNum, arr);
  };
  // Supply short checks the engine asks for, by step and supply net. The sheet prints its own line for
  // each (see supplyChecksFor); these ids say which engine checks that line carries.
  const supplyGateIds = new Map<string, { ids: string[]; required: boolean }>();
  const noteSupplyGate = (stepNum: number, c: RawCheck): void => {
    const key = `${stepNum}:${c.supplyNet ?? "3V3"}`;
    const rec = supplyGateIds.get(key) ?? { ids: [], required: false };
    if (!rec.ids.includes(c.gateId)) rec.ids.push(c.gateId);
    rec.required = rec.required || c.required;
    supplyGateIds.set(key, rec);
  };
  if (planner !== null) {
    const s0 = planner.stages.find((s) => s.kind === "power");
    if (s0 !== undefined) {
      const gateById = new Map(planner.gates.map((g) => [g.id, g] as const));
      for (const st of s0.steps) {
        if (st.kind !== "gate") continue;
        const g = gateById.get(st.gate_id);
        if (g === undefined || g.phase !== "unpowered") continue;
        const formatted = formatPlannerUnpoweredGate(g, partsByRef, railsByNet);
        if (formatted === null) continue;
        if (formatted.kind === "supply") {
          noteSupplyGate(formatted.supplyNet === "5V" ? first5vStep : first3v3Step, formatted);
          continue;
        }
        if (g.required === false) continue;
        const targetStep =
          g.id.includes(":5V") || g.red_node === "rail:5V"
            ? first5vStep
            : g.id.endsWith("-")
              ? firstGndStep
              : first3v3Step;
        addS0Check(targetStep, formatted);
      }
    }
  } else if (ruleCheck !== null) {
    for (const g of ruleCheck.gates) {
      if (g.phase !== "unpowered" || !g.id.startsWith("board-short:")) continue;
      const formatted = formatRuleUnpoweredGate(g, partsByRef, railsByNet);
      if (formatted === null) continue;
      noteSupplyGate(g.id.includes(":5V") ? first5vStep : first3v3Step, formatted);
    }
  }

  /**
   * The supply short checks of one step, printed last in BEFORE YOU POWER on every step, because
   * every step ends with plugging in USB. They name the places of this build: a rail once its feeder
   * wire is in, else the board pin. A supply net counts from the step that first wires something to it.
   */
  const supplyChecksFor = (stepNum: number): SheetCheckItem[] => {
    const wiredBy = (net: string): boolean => wires.some((w) => w.net === net && w.step <= stepNum);
    const place = (net: "3V3" | "5V" | "GND"): string => {
      const rail = railsByNet.get(net);
      if (rail !== undefined && wiredBy(net)) return rail.shortLabel;
      return net === "3V3" ? "board 3V3" : net === "5V" ? "board VIN" : "board GND";
    };
    const gateOf = (net: "3V3" | "5V") => supplyGateIds.get(`${stepNum}:${net}`);
    const inPlay = (["3V3", "5V"] as const).filter((net) => wiredBy(net) || gateOf(net)?.required === true);
    const out: SheetCheckItem[] = [];
    if (inPlay.length === 2) {
      // Both supplies are on the table: a feeder wire in the wrong strip puts USB 5 V on every 3.3 V part.
      out.push({
        text: `Silent: ${place("3V3")} ↔ ${place("5V")}.`,
        gateIds: [],
        probe: { expect: "silent", a: "rail:3V3", b: "rail:5V" },
      });
    }
    const nets: readonly ("3V3" | "5V")[] = inPlay.length > 0 ? inPlay : ["3V3"];
    for (const net of nets) {
      // A capacitor across this supply makes many meters beep for a moment while it charges.
      const klass = net === "3V3" ? "supply-3v3" : "supply-5v";
      const capAcross = parts.some((p) => {
        if (p.symbolKind !== "capacitor" || p.step > stepNum) return false;
        const klasses = p.pins.map((pin) => netByNode.get(`part:${p.ref}.${pin.id}`)?.klass);
        return klasses.includes(klass) && klasses.includes("ground");
      });
      out.push({
        text: `Silent: ${place(net)} ↔ ${place("GND")}.${capAcross ? " A short beep that stops is only the capacitor filling." : ""}`,
        gateIds: [...(gateOf(net)?.ids ?? [])],
        probe: { expect: "silent", a: `rail:${net}`, b: "rail:GND" },
      });
    }
    return out;
  };

  // Build steps (BEFORE YOU POWER + CHECK IT WORKS + sub-line)
  const cardOf: CardLookup = (ref) => resolved.parts.find((p) => p.ref === ref)?.card ?? null;
  const nameOf: NameLookup = (ref) => partsByRef.get(ref)?.name ?? ref;
  const i2cAddresses = parts.flatMap((p) => {
    const card = cardOf(p.ref);
    const addr = card !== null ? i2cAddressInBuild(p.ref, card, netByNode) : null;
    return card !== null && addr !== null
      ? [{ ref: p.ref, cardId: card.id, address: addr.address, pin: addr.pin, tiedTo: addr.tiedTo, tied: addr.tiedTo !== null }]
      : [];
  });
  const heldBackWireOf = (c: OwnOutputCheck): SheetWire | undefined =>
    wires.find((w) =>
      [w.fromEnd, w.toEnd].some((e) => e.kind === "part" && e.ref === c.ref && e.pinId === c.pinId) && w.net.startsWith("board:"),
    );
  // An own sensor is never hand-checked, so which way round it works is not certain. One line per kind
  // says what to tell the coding AI if the build does the opposite of the plan.
  const ownSensors = resolved.parts.filter((p) => p.card !== null && p.card.trust.origin === "user-import");
  const wrongWayLines: string[] = [];
  const digitalSensor = ownSensors.find((p) => p.card!.runtime.driver === "digital-in");
  if (digitalSensor !== undefined) {
    const saysLow = (effectiveInterface(digitalSensor.card!, digitalSensor.variantId) as { active_level?: string }).active_level === "low";
    wrongWayLines.push(`If it works the wrong way round, tell your coding AI the sensor is active-${saysLow ? "high" : "low"}.`);
  }
  if (ownSensors.some((p) => p.card!.runtime.driver === "adc")) {
    wrongWayLines.push("If it works the wrong way round, tell your coding AI to swap above and below.");
  }
  const dividers = findDividers(parts, netByNode);
  const supplyKlassesOf = (p: SheetPart): Net["klass"][] =>
    p.pins
      .map((pin) => netByNode.get(`part:${p.ref}.${pin.id}`)?.klass)
      .filter((k): k is Net["klass"] => k === "supply-3v3" || k === "supply-5v");
  const capacitorOnSupplyOf = (ref: string): boolean => {
    const part = partsByRef.get(ref);
    if (part === undefined) return false;
    const mine = supplyKlassesOf(part);
    return parts.some((c) => isPolarisedCapacitor(c) && supplyKlassesOf(c).some((k) => mine.includes(k)));
  };
  const gateById = planner !== null ? new Map(planner.gates.map((g) => [g.id, g] as const)) : null;
  const steps: SheetStep[] = stageInfos.map((st, idx) => {
    const isLast = idx === stageInfos.length - 1;
    const stepWires = wires.filter((w) => w.step === st.number);
    const stepParts = st.partRefs
      .map((r) => partsByRef.get(r))
      .filter((p): p is SheetPart => p !== undefined);

    const requiredUnpowered: RawCheck[] = [...(s0ChecksByStep.get(st.number) ?? [])];
    const requiredLabels: RawCheck[] = [];

    if (planner !== null && gateById !== null) {
      const familySet = new Set(st.familyStageIds);
      const seenGateIds = new Set<string>();
      for (const stage of planner.stages) {
        if (!familySet.has(stage.id)) continue;
        for (const stepItem of stage.steps) {
          if (stepItem.kind !== "gate" || seenGateIds.has(stepItem.gate_id)) continue;
          seenGateIds.add(stepItem.gate_id);
          const g = gateById.get(stepItem.gate_id);
          if (g === undefined) continue;
          if (g.phase !== "unpowered" && g.kind !== "label-confirm") continue;
          const formatted = formatPlannerUnpoweredGate(g, partsByRef, railsByNet);
          if (formatted === null) continue;
          if (formatted.kind === "supply") noteSupplyGate(st.number, formatted);
          else if (g.kind === "label-confirm") {
            if (formatted.required) requiredLabels.push(formatted);
          } else if (formatted.required) requiredUnpowered.push(formatted);
        }
      }
    } else if (ruleCheck !== null) {
      const refSet = new Set(st.partRefs);
      for (const g of ruleCheck.gates) {
        if (g.ref === null || !refSet.has(g.ref)) continue;
        if (g.phase !== "unpowered" && g.check.mode !== "label-confirm") continue;
        const formatted = formatRuleUnpoweredGate(g, partsByRef, railsByNet);
        if (formatted === null) continue;
        if (formatted.kind === "supply") noteSupplyGate(st.number, formatted);
        else if (g.check.mode === "label-confirm") requiredLabels.push(formatted);
        else if (formatted.required) requiredUnpowered.push(formatted);
      }
    }

    // Parts where "read the labels" is the wrong instruction get their own line.
    for (let i = requiredLabels.length - 1; i >= 0; i--) {
      const c = requiredLabels[i];
      const part = c.ref !== undefined ? partsByRef.get(c.ref) : undefined;
      if (part === undefined) continue;
      if (part.symbolKind === "button" && part.variant === "two-leg") {
        requiredLabels.splice(i, 1);
        continue;
      }
      const own = partLabelLine(part, resolved.parts.find((p) => p.ref === part.ref), netByNode);
      if (own !== null) requiredLabels[i] = { ...c, text: own };
    }
    // The button card has two unpowered checks: open when released, closed when pressed. The second proves
    // the choice of legs, so it follows the first.
    for (const p of stepParts) {
      const openCheck = requiredUnpowered.find((c) => c.gateId === `card:${p.ref}:open-when-released`);
      const closes = cardOf(p.ref)?.checks.meter.find((m) => m.id === "closed-when-pressed" && m.phase === "unpowered");
      const action = (closes as { user_action?: string } | undefined)?.user_action;
      if (openCheck === undefined || closes === undefined || action === undefined) continue;
      requiredUnpowered.push({
        // No engine id on this line: it is true only while the button is held, and a line that carries a
        // continuity check's id reads as "these two places are one wire".
        gateId: "",
        kind: "other",
        required: true,
        text: `${stripTrailingStop(action)}: the same two legs beep.`,
      });
    }

    // Every polarised capacitor of the step gets its polarity line, whatever the engine marked required.
    for (const p of stepParts) {
      if (!isPolarisedCapacitor(p)) continue;
      for (let i = requiredLabels.length - 1; i >= 0; i--) {
        if (requiredLabels[i].ref === p.ref) requiredLabels.splice(i, 1);
      }
      requiredLabels.push({
        gateId: `label-confirm:${p.ref}`,
        kind: "label",
        required: true,
        text: capacitorPolarityLine(p, netByNode, railsByNet),
        ref: p.ref,
      });
    }

    // A divider (IGOR's own fix when a 5 V output meets a 3.3 V pin) is proven before power.
    for (const d of dividers) {
      if (Math.max(d.top.step, d.bottom.step) !== st.number) continue;
      const proof = dividerChecks(d, partsByRef, railsByNet, (ref) => resolved.parts.find((p) => p.ref === ref));
      requiredLabels.push({ ...proof.label, gateId: `label-confirm:${d.top.ref}` });
      requiredLabels.push({ ...proof.label, gateId: `label-confirm:${d.bottom.ref}` });
      for (const c of proof.checks) {
        const same = requiredUnpowered.find((x) => x.text === c.text);
        if (same === undefined) requiredUnpowered.push(c);
      }
    }

    // A wire that sets an I2C address is one of IGOR's own fixes when two parts clash, so it is always checked.
    for (const a of i2cAddresses) {
      if (!a.tied || a.pin === null || !st.partRefs.includes(a.ref)) continue;
      const part = partsByRef.get(a.ref);
      const pinLabel = part?.pins.find((x) => x.id === a.pin)?.label ?? a.pin;
      const text = `Beep: ${part?.name ?? a.ref} ${pinLabel} ↔ board ${a.tiedTo}.`;
      if (requiredUnpowered.some((c) => c.text === text)) continue;
      requiredUnpowered.push({
        gateId: a.tiedTo === "GND" ? `gnd-cont:${a.ref}.${a.pin}:GND` : `rail-cont:${a.ref}.${a.pin}:3V3`,
        kind: "continuity",
        required: true,
        text,
        probe: { expect: "beep", a: `part:${a.ref}.${a.pin}`, b: `rail:${a.tiedTo}` },
      });
    }

    const beforeChecks = buildBeforeLines(requiredUnpowered, requiredLabels, supplyChecksFor(st.number), stepParts).map(
      (c) => ({ ...c, text: roundHumanNumbers(c.text) }),
    );
    // The held-back signal wire of an own part on 5 V: say so first, before the person plugs everything in.
    const stepOutputChecks = outputChecks.filter((c) => c.measure && st.partRefs.includes(c.ref));
    for (const c of stepOutputChecks) {
      const wire = heldBackWireOf(c);
      if (wire === undefined) continue;
      beforeChecks.splice(1, 0, {
        text: `Leave wire ${wire.number} out for now: ${wire.from} → ${wire.to}.`,
        gateIds: [`imported-out-v:${c.ref}.${c.pinId}:${c.boardLabel}`],
      });
    }
    const works = buildWorksLines({
      isLastStep: isLast,
      board,
      plan: fixedPlan,
      stepParts,
      stepWires,
      cardOf,
      nameOf,
      capacitorOnSupplyOf,
      i2cAddresses,
      outputChecks: stepOutputChecks.map((c) => ({
        place: shortProbeName(`part:${c.ref}.${c.pinId}`, "", partsByRef, railsByNet),
        min: c.min,
        max: c.max,
        wire: heldBackWireOf(c),
      })),
      wrongWayLines,
      hasSketch: sketch.ok,
      hasBoardRun,
    }).map((line) => roundHumanNumbers(line));

    // Step sub-line: mention rails/columns introduced in this step + wire range.
    const wireRange =
      stepWires.length === 0
        ? ""
        : stepWires.length === 1
          ? `Wire ${stepWires[0].number}.`
          : `Wires ${stepWires[0].number} to ${stepWires[stepWires.length - 1].number}.`;
    const introBits: string[] = [];
    const stepRailFeeders = stepWires.filter((w) => w.fromEnd.kind === "board" && w.toEnd.kind === "rail");
    const stepColFeeders = stepWires.filter((w) => w.fromEnd.kind === "board" && w.toEnd.kind === "column");
    if (stepRailFeeders.length > 0) {
      const fedPlus = stepRailFeeders.some((w) => w.net !== "GND");
      const fedMinus = stepRailFeeders.some((w) => w.net === "GND");
      introBits.push(fedPlus && fedMinus ? "power rails" : fedPlus ? "the + rail" : "the − rail");
    }
    for (const cw of stepColFeeders) introBits.push(cw.to);
    const subParts: string[] = [];
    if (introBits.length > 0) {
      subParts.push(`Sets up ${listWords(introBits)} and connects ${st.title}.`);
    } else {
      subParts.push(`Connects ${st.title}.`);
    }
    if (wireRange !== "") subParts.push(wireRange);
    // One line on how to make the ends that no jumper simply plugs onto. The parts stay loose on the
    // table as drawn, so a legged part gets a socket end pushed onto each leg.
    const partEnds = stepWires.flatMap((w) => [w.fromEnd, w.toEnd].filter((e) => e.kind === "part"));
    const endsOf = (fit: EndFit): string[] => [
      ...new Set(partEnds.filter((e) => endFitOf(e) === fit).map((e) => (e.kind === "part" ? nameOf(e.ref) : ""))),
    ];
    const holdLines: string[] = [];
    if (endsOf("leg").length > 0) holdLines.push("Push the F ends firmly onto the bare legs and keep the legs apart.");
    for (const name of endsOf("lead")) holdLines.push(`If the ${name} lead has bare ends, fit pins first.`);
    for (const name of endsOf("bare-wire")) {
      holdLines.push(`${cap(theName(name))} wires: solder or screw them on. No jumper fits.`);
    }
    // The line under the step title is one printed line. What does not fit there goes to the top of the checks.
    for (const line of holdLines) {
      if ([...subParts, line].join(" ").length <= SUB_LINE_MAX_CHARS) subParts.push(line);
      else beforeChecks.splice(1, 0, { text: line, gateIds: [] });
    }

    return {
      number: st.number,
      stageId: st.stageId,
      title: st.title,
      subLine: roundHumanNumbers(subParts.join(" ")),
      partRefs: [...st.partRefs],
      before: beforeChecks.map((c) => c.text),
      beforeChecks,
      works,
    };
  });

  // Notes & verdict line (using deRef so no raw refs like "U1" or "LED1" appear)
  const rawNotes =
    planner !== null
      ? planner.notes
      : (ruleCheck?.problems.filter((p) => p.severity !== "blocker").map((p) => p.message) ?? []);
  const words: Pick<Words, "part"> =
    planner !== null
      ? wordsFor(resolved, planner.placements, planner.wires)
      : { part: (ref: string) => `the ${partNameMap.get(ref) ?? ref}` };
  const allRefs = resolved.parts.map((p) => p.ref);
  const notes = rawNotes.map((n) => roundHumanNumbers(deRef(n, allRefs, words)));

  // What IGOR changed in the plan, in the plan's own change list. The sheets only match the changed plan,
  // so the person has to be able to see which parts and wires their AI never mentioned.
  const sheetWords: Pick<Words, "part"> = { part: (ref: string) => theName(partNameMap.get(ref) ?? ref) };
  const changes = (fixedPlan.revision?.changes ?? []).map((c) => {
    // "U2.AD0" is a plan address; on the sheet it is "Sensor B pin AD0".
    const plain = c.replace(/\b([A-Za-z]+\d+)\.([A-Za-z0-9_+-]+)/g, (m, ref: string, pin: string) =>
      allRefs.includes(ref) ? `${ref} pin ${pin}` : m,
    );
    const said = deRef(plain, allRefs, sheetWords).replace(/\b\d+(?:\.\d+)?(?:R|[kKM]\d*|uF|nF|pF)\b/g, (v) => prettyValue(v) ?? v);
    return /[.!?]$/.test(said) ? said : `${said}.`;
  });
  const fixedCount = verdict.fixed;
  const withChanges = (lead: string, list: readonly string[]): string => `${lead} ${list.join(" ")}`;
  const changeLead =
    fixedCount > 0
      ? `IGOR fixed ${fixedCount === 1 ? "1 mistake" : `${fixedCount} mistakes`}:`
      : changes.length === 1
        ? "IGOR's change:"
        : "IGOR's changes:";
  let verdictHead = roundHumanNumbers(verdict.headline);
  if (changes.length > 0) {
    const full = fixedCount > 0 ? `${verdictHead}: ${changes.join(" ")}` : `${verdictHead} · ${withChanges(changeLead, changes)}`;
    const shortForm = withChanges(changeLead, changes);
    const firstOnly = `${withChanges(changeLead, changes.slice(0, 1))} ${changes.length - 1} more ${changes.length - 1 === 1 ? "change is" : "changes are"} in the wire list.`;
    verdictHead = [full, shortForm, firstOnly].find((v) => v.length <= VERDICT_LINE_MAX_CHARS) ?? firstOnly;
  }
  const verdictParts: string[] = [roundHumanNumbers(verdictHead)];
  if (notes.length > 0) {
    const note = `Note: ${roundHumanNumbers(firstSentence(notes[0]))}`;
    if ([...verdictParts, note].join(" · ").length <= VERDICT_LINE_MAX_CHARS) verdictParts.push(note);
  }
  const supplyTag =
    uses3V3 && uses5V
      ? "uses 3.3 V and VIN (5 V)"
      : uses5V
        ? "uses VIN (5 V)"
        : uses3V3
          ? "every part runs on 3.3 V"
          : null;
  if (supplyTag !== null && verdictParts.join(" · ").length < 95) {
    verdictParts.push(supplyTag);
  }
  const verdictLine = roundHumanNumbers(verdictParts.join(" · "));

  // Wire colour legend (one entry per colour actually used on the wires)
  const colourLegend: SheetColourLegendItem[] = [];
  const seenColours = new Set<string>();
  const netLabelForLegend = (w: SheetWire): string => {
    if (w.net === "3V3") return "3.3 V";
    if (w.net === "5V") return "5 V (VIN)";
    if (w.net === "GND") return "GND";
    const col = columnByNet.get(w.net);
    if (col !== undefined) {
      if (col.signalName === "SCL") return "SCL (I2C clock)";
      if (col.signalName === "SDA") return "SDA (I2C data)";
      return col.signalName;
    }
    const shortEnd = (s: string) =>
      s
        .replace(/^Board /, "")
        .replace(/, either leg$/, "")
        .replace(/, other leg$/, "")
        .replace(/, one side$/, "")
        .replace(/, other side$/, "")
        .replace(/\s+long leg \(\+\)$/, "")
        .replace(/\s+short leg \(−\)$/, "")
        .replace(/^load cell\s+/, "cell ");
    return `${shortEnd(w.from)} to ${shortEnd(w.to)}`;
  };
  for (const w of wires) {
    if (seenColours.has(w.colour)) continue;
    seenColours.add(w.colour);
    colourLegend.push({ colour: w.colour, label: netLabelForLegend(w) });
  }

  // Jumper counts (exact per-type totals matching the wire list)
  const fm = wires.filter((w) => w.jumper === "F–M").length;
  const ff = wires.filter((w) => w.jumper === "F–F").length;
  const mm = wires.filter((w) => w.jumper === "M–M").length;
  const solder = wires.filter((w) => w.jumper === "solder").length;

  // PARTS NEEDED box (page 1): board, every part grouped by quantity + value/variant, breadboard, jumpers.
  const boardNeededName = board.identity.name.replace(/\s*\(\d+-pin\)\s*$/i, "").trim();
  const partNeededLabel = (p: SheetPart): string => {
    const rp = resolved.parts.find((x) => x.ref === p.ref);
    const card = rp?.card ?? null;
    const variant = card !== null ? variantOfPart(card, p.variant) : undefined;
    if (p.symbolKind === "resistor") {
      return `resistor ${p.valueLabel ?? p.value ?? ""}`.trim();
    }
    if (p.symbolKind === "led") {
      const colour = p.variant ?? variant?.name?.toLowerCase() ?? "";
      const size = /5\s*mm/i.test(card?.identity.name ?? "") ? "5 mm" : "";
      return ["LED", colour, size].filter(Boolean).join(" ");
    }
    if (p.symbolKind === "capacitor") {
      return `capacitor ${p.valueLabel ?? p.value ?? ""}`.trim();
    }
    if (p.symbolKind === "button") return "push button";
    if (p.symbolKind === "buzzer") return "active buzzer (bare 2-pin)";
    const baseName = card?.identity.short_name ?? p.name;
    if (card?.identity.category === "display") {
      const vShort = variant?.name ? ` (${variant.name})` : "";
      return `SSD1306 ${baseName}${vShort}`;
    }
    if (card?.id === "mpu6050-gy521") return "MPU-6050 (GY-521)";
    if (card?.id === "hc-sr04") {
      return variant?.id === "hc-sr04p-3v3" ? "HC-SR04P (3.3 V)" : "HC-SR04 (5 V)";
    }
    if (card?.id === "sg90-servo" || card?.id === "servo-sg90" || /^sg90\b/i.test(card?.identity.name ?? "")) {
      return "SG90 servo";
    }
    if (card?.id === "potentiometer-10k") return "10 kΩ potentiometer";
    if (card?.id === "load-cell-4wire") return "4-wire load cell";
    if (card?.id === "active-buzzer") return "active buzzer (3-pin module)";
    if (card?.id === "soil-moisture-capacitive") return "soil sensor";
    if (card?.id === "bme280") {
      return variant?.id === "gy-4pin-5v" ? "BME280 (4-pin 5 V)" : "BME280 (6-pin 3.3 V)";
    }
    if (card?.id === "hx711") {
      return variant?.id === "sparkfun-red" ? "HX711 (SparkFun red)" : "HX711 (load cell amp)";
    }
    if (variant !== undefined && (card?.variants?.length ?? 0) > 1) {
      return `${baseName} (${variant.name})`;
    }
    return baseName;
  };
  const partQtyOrder: string[] = [];
  const partQtyMap = new Map<string, number>();
  for (const p of parts) {
    const label = roundHumanNumbers(partNeededLabel(p));
    if (!partQtyMap.has(label)) partQtyOrder.push(label);
    partQtyMap.set(label, (partQtyMap.get(label) ?? 0) + 1);
  }
  const partsNeeded: string[] = [`1 × ${boardNeededName}`];
  for (const lbl of partQtyOrder) {
    partsNeeded.push(`${partQtyMap.get(lbl)!} × ${lbl}`);
  }
  if (rails.length > 0 || columns.length > 0) {
    partsNeeded.push("1 × breadboard");
  }
  const jumperBits: string[] = [];
  if (fm > 0) jumperBits.push(`${fm} F–M`);
  if (ff > 0) jumperBits.push(`${ff} F–F`);
  if (mm > 0) jumperBits.push(`${mm} M–M`);
  if (jumperBits.length > 0) {
    partsNeeded.push(`Jumpers: ${jumperBits.join(", ")}`);
  }
  if (solder > 0) {
    partsNeeded.push(`${solder} ${solder === 1 ? "wire" : "wires"} to solder or screw (no jumper)`);
  }

  // Rules box (page 1)
  const rules: string[] = [
    "USB unplugged while you move wires.",
    "One step at a time: wire it, check it, then the next.",
    !uses5V
      ? "Nothing goes to VIN. Every part here runs on 3.3 V."
      : uses3V3
        ? "Keep 3.3 V parts off VIN (5 V). Check the rail labels."
        : "Only 5 V parts go to VIN. Signal pins are still 3.3 V.",
  ];
  const unusedByPart = parts
    .filter((p) => p.kind === "module")
    .map((p) => ({ name: p.name, pins: p.pins.filter((x) => !x.used).map((x) => x.label) }))
    .filter((x) => x.pins.length > 0);
  if (unusedByPart.length > 0) {
    const u = unusedByPart[0];
    rules.push(`${listWords(u.pins)} on ${theName(u.name)} stay empty.`);
  }
  if (rails.length > 0 || columns.length > 0) {
    // Every board wire has a socket end, which only works with the board lying beside the breadboard.
    rules.push("The board and the parts sit on the table, not in the breadboard. Only wire ends go into it.");
  }
  if (rails.length > 0) {
    rules.push("Use one end of the breadboard only: its long strips are often split in the middle.");
  }
  const hasUnverified =
    !board.trust.verified || resolved.parts.some((p) => p.card !== null && !p.card.trust.verified);
  if (hasUnverified) {
    rules.push("Part data comes from datasheets and is not hand-checked yet, so read the labels on your own parts.");
  }

  // NEVER box (last page)
  const usedSignalBoardPins = boardPins
    .filter((bp) => bp.used && bp.gpio !== null)
    .map((bp) => bp.label);
  const neverRules: string[] = [
    !uses5V
      ? "VIN: never. It is 5 V."
      : "Never connect a 3.3 V part or signal pin straight to VIN (5 V).",
    usedSignalBoardPins.length > 0
      ? `Only ${listWords(usedSignalBoardPins)} are used on the board; leave EN, TX0 and RX0 empty.`
      : "Leave EN, TX0 and RX0 empty.",
    rails.some((r) => r.polarity === "+")
      ? "The + rail and the − rail must never touch: check with the meter before every power-up."
      : "Never let a power wire touch GND: check with the meter before every power-up.",
    "If you move a part to another pin, paste the plan into IGOR again. These sheets only match this plan.",
  ];

  // FOR YOUR CODING AI text block
  const aiText = roundHumanNumbers(buildAiText(fixedPlan, resolved, parts, netByNode, board, uses5V));

  return {
    ok: true,
    pack: {
      id,
      title: fixedPlan.title,
      boardTitle: boardDisplayTitle(board),
      boardId: board.id,
      verdictLine,
      plan: fixedPlan,
      notes,
      parts,
      boardPins,
      rails,
      columns,
      wires,
      steps,
      colourLegend,
      jumperCounts: { fm, ff, ...(mm > 0 ? { mm } : {}), ...(solder > 0 ? { solder } : {}) },
      partsNeeded,
      rules: rules.map(roundHumanNumbers),
      neverRules: neverRules.map(roundHumanNumbers),
      aiText,
      sketch,
      canPutOnBoard: hasBoardRun,
      loadSketch: sketch.ok ? loadSketchLines(arduinoBoardChoice(board.id), sketch.libraries, sketch.needsNumbers) : [],
    },
  };
}
