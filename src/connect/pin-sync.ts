/**
 * The pin-constant parser and the pin comparison (spec connect, Requirement 9; shared
 * with spec 6, so there is exactly one copy). Pure: text in, values out.
 *
 * Naming rule that ties a constant to a plan signal (documented in docs/connect.md):
 * a plan signal is a GPIO of the board, named after the part pin wired to it, for
 * example `U1.Echo` on D19. A constant belongs to it when its name, upper-cased with
 * every non-alphanumeric run turned into `_` and without a leading `PIN_` or trailing
 * `_PIN`, is one of: `<REF>_<PIN>` (U1_ECHO); `<PIN>` when only one signal has that
 * pin name (ECHO); or, for a part behind one passive (a resistor), `<OWNER>_<PIN>`,
 * `<OWNER>_SIGNAL`, or `<OWNER>` when that part has one signal. Run configs use
 * `<REF>_<ROLE>` for each device pin and follow the same rule.
 */
import type { IGORBoardProfile, IGORPlan, Library } from "../parts";

export interface PinConstant {
  name: string;
  /** null when the value is not an integer literal. */
  pin: number | null;
  raw: string;
  /** 1-based; 0 for a run config, which has no text position. */
  line: number;
  column: number;
}

export interface PinMismatch {
  /** The plan signal, `<ref>.<part pin>`. */
  pin: string;
  source_value: number | null;
  plan_value: number;
  constant_name: string | null;
  severity: "blocker";
  message: string;
}

/** Replaces comments and string literals with spaces, keeping line breaks and positions. */
function mask(text: string, kind: "arduino" | "python"): string {
  const out = text.split("");
  const blank = (from: number, to: number): void => {
    for (let k = from; k < to && k < out.length; k++) if (out[k] !== "\n") out[k] = " ";
  };
  let i = 0;
  while (i < text.length) {
    const c = text[i];
    const two = text.slice(i, i + 2);
    const three = text.slice(i, i + 3);
    if (kind === "arduino" && two === "//") {
      let j = text.indexOf("\n", i);
      if (j < 0) j = text.length;
      blank(i, j);
      i = j;
    } else if (kind === "arduino" && two === "/*") {
      let j = text.indexOf("*/", i + 2);
      j = j < 0 ? text.length : j + 2;
      blank(i, j);
      i = j;
    } else if (kind === "python" && c === "#") {
      let j = text.indexOf("\n", i);
      if (j < 0) j = text.length;
      blank(i, j);
      i = j;
    } else if (kind === "python" && (three === '"""' || three === "'''")) {
      let j = text.indexOf(three, i + 3);
      j = j < 0 ? text.length : j + 3;
      blank(i, j);
      i = j;
    } else if (c === '"' || c === "'") {
      let j = i + 1;
      while (j < text.length && text[j] !== c && text[j] !== "\n") j += text[j] === "\\" ? 2 : 1;
      j = Math.min(j + 1, text.length);
      blank(i, j);
      i = j;
    } else {
      i += 1;
    }
  }
  return out.join("");
}

function integerOf(raw: string): number | null {
  const t = raw.trim().replace(/[uUlL]+$/, "");
  if (/^[0-9]+$/.test(t)) return Number(t);
  if (/^0[xX][0-9a-fA-F]+$/.test(t)) return parseInt(t, 16);
  return null;
}

const ARDUINO_CONST =
  /^[ \t]*(?:static[ \t]+)?(?:const|constexpr)[ \t]+(?:static[ \t]+)?(?:unsigned[ \t]+|signed[ \t]+)?[A-Za-z_][\w:]*[ \t]+([A-Za-z_]\w*)[ \t]*=[ \t]*([^;\n]*?)[ \t]*;/gm;
const ARDUINO_DEFINE = /^[ \t]*#[ \t]*define[ \t]+([A-Za-z_]\w*)[ \t]+([^\n]*?)[ \t]*$/gm;
const PYTHON_ASSIGN = /^([A-Za-z_]\w*)[ \t]*(?::[ \t]*[A-Za-z_][\w.]*[ \t]*)?=(?!=)[ \t]*([^\n]*?)[ \t]*$/gm;

function positionOf(text: string, index: number): { line: number; column: number } {
  let line = 1;
  let last = -1;
  for (let k = 0; k < index; k++) {
    if (text[k] === "\n") {
      line += 1;
      last = k;
    }
  }
  return { line, column: index - last };
}

/**
 * Reads named constants from firmware source. Comment and string-literal text is
 * skipped, never read and never followed as an instruction (Requirement 9.12). A
 * value that is not an integer literal gives `pin: null`.
 */
export function parsePinConstants(sourceText: string, kind: "arduino" | "python"): PinConstant[] {
  const masked = mask(sourceText, kind);
  const found: Array<{ index: number; c: PinConstant }> = [];
  const patterns = kind === "arduino" ? [ARDUINO_CONST, ARDUINO_DEFINE] : [PYTHON_ASSIGN];
  for (const re of patterns) {
    re.lastIndex = 0;
    for (const m of masked.matchAll(re)) {
      const name = m[1];
      const nameAt = (m.index ?? 0) + m[0].indexOf(name);
      const raw = (m[2] ?? "").trim();
      const pos = positionOf(masked, nameAt);
      found.push({ index: nameAt, c: { name, pin: integerOf(raw), raw, line: pos.line, column: pos.column } });
    }
  }
  return found.sort((a, b) => a.index - b.index).map((f) => f.c);
}

/** Reads `devices[].pins` of a run config as constants named `<REF>_<ROLE>`. Anything else is ignored. */
export function parseRunConfigPins(runConfig: unknown): PinConstant[] {
  const out: PinConstant[] = [];
  if (typeof runConfig !== "object" || runConfig === null) return out;
  const devices = (runConfig as { devices?: unknown }).devices;
  if (!Array.isArray(devices)) return out;
  for (const d of devices) {
    if (typeof d !== "object" || d === null) continue;
    const { ref, pins } = d as { ref?: unknown; pins?: unknown };
    if (typeof ref !== "string" || typeof pins !== "object" || pins === null || Array.isArray(pins)) continue;
    for (const role of Object.keys(pins).sort()) {
      const v = (pins as Record<string, unknown>)[role];
      out.push({
        name: `${ref}_${role}`,
        pin: typeof v === "number" && Number.isInteger(v) ? v : null,
        raw: JSON.stringify(v) ?? "undefined",
        line: 0,
        column: 0,
      });
    }
  }
  return out;
}

/** Guess the language of firmware text: Arduino C++ unless it reads like Python. */
export function inferKind(source: string): "arduino" | "python" {
  if (/^[ \t]*#[ \t]*(?:define|include)\b|;[ \t]*$|\bconst\b|\bvoid\b/m.test(source)) return "arduino";
  if (/^[A-Za-z_]\w*[ \t]*=|^[ \t]*(?:import|from|def)\b/m.test(source)) return "python";
  return "arduino";
}

const norm = (s: string): string => s.toUpperCase().replace(/[^A-Z0-9]+/g, "_").replace(/^_+|_+$/g, "");
const stripPin = (n: string): string => n.replace(/^PIN_/, "").replace(/_PIN$/, "");

interface Signal {
  /** `<ref>.<part pin>` of the first part end, sorted. */
  pin: string;
  label: string;
  gpio: number;
  aliases: Set<string>;
}

/** The GPIO signals the plan assigns, read directly from its connections and the board profile. */
export function planSignals(plan: IGORPlan, board: IGORBoardProfile, library: Library): Signal[] {
  const gpioOf = new Map<string, number>();
  for (const p of board.pins) if (p.gpio !== null) gpioOf.set(p.label, p.gpio);
  const isPassive = (ref: string): boolean => {
    const part = plan.parts.find((p) => p.ref === ref)?.part;
    return part !== undefined && library.partCards.get(part)?.card.kind === "passive";
  };
  const split = (e: string): [string, string] => {
    const k = e.indexOf(".");
    return [e.slice(0, k), e.slice(k + 1)];
  };
  const byLabel = new Map<string, { ends: Array<[string, string]> }>();
  for (const c of plan.connections) {
    const [a, b] = [c.from, c.to];
    for (const [boardEnd, other] of [[a, b], [b, a]] as const) {
      const [side, label] = split(boardEnd);
      const [oref] = split(other);
      if (side !== "board" || oref === "board" || !gpioOf.has(label)) continue;
      const entry = byLabel.get(label) ?? { ends: [] };
      entry.ends.push(split(other));
      byLabel.set(label, entry);
    }
  }
  const ownerOf = (ref: string, pin: string): string => {
    if (!isPassive(ref)) return ref;
    for (const c of plan.connections) {
      for (const [x, y] of [[c.from, c.to], [c.to, c.from]] as const) {
        const [xr, xp] = split(x);
        const [yr] = split(y);
        if (xr === ref && xp !== pin && yr !== "board" && yr !== ref && !isPassive(yr)) return yr;
      }
    }
    return ref;
  };
  const signals: Signal[] = [];
  const ends = [...byLabel.entries()].map(([label, v]) => ({
    label,
    ends: v.ends.map(([ref, pin]) => ({ ref, pin, owner: ownerOf(ref, pin) })),
  }));
  const pinNameCount = new Map<string, number>();
  const ownerCount = new Map<string, number>();
  for (const s of ends) {
    for (const n of new Set(s.ends.map((e) => norm(e.pin)))) pinNameCount.set(n, (pinNameCount.get(n) ?? 0) + 1);
    for (const o of new Set(s.ends.map((e) => e.owner))) ownerCount.set(o, (ownerCount.get(o) ?? 0) + 1);
  }
  for (const s of ends) {
    const sorted = [...s.ends].sort((a, b) => (`${a.ref}.${a.pin}` < `${b.ref}.${b.pin}` ? -1 : 1));
    const aliases = new Set<string>();
    for (const e of sorted) {
      aliases.add(norm(`${e.ref}_${e.pin}`));
      if (pinNameCount.get(norm(e.pin)) === 1) aliases.add(norm(e.pin));
      if (e.owner !== e.ref) aliases.add(norm(`${e.owner}_${e.pin}`));
      if (ownerCount.get(e.owner) === 1) {
        aliases.add(norm(e.owner));
        aliases.add(norm(`${e.owner}_SIGNAL`));
      }
    }
    signals.push({
      pin: `${sorted[0].ref}.${sorted[0].pin}`,
      label: s.label,
      gpio: gpioOf.get(s.label) as number,
      aliases,
    });
  }
  return signals.sort((a, b) => (a.pin < b.pin ? -1 : a.pin > b.pin ? 1 : 0));
}

function mismatch(s: Signal, source: number | null, name: string | null, why: string): PinMismatch {
  return {
    pin: s.pin,
    source_value: source,
    plan_value: s.gpio,
    constant_name: name,
    severity: "blocker",
    message: `${s.pin} (board ${s.label}): ${why}. The plan says GPIO ${s.gpio}.`,
  };
}

/**
 * Pin mismatches between constants and the plan, sorted by pin then constant name.
 * Each is a blocker. A plan signal with no constant is one; an unreadable constant
 * that belongs to a plan signal, or that is named like a pin (`*_PIN`, `PIN_*`), is
 * one and no value is assumed (Requirements 9.4, 9.6, 9.7).
 */
export function pinMismatches(
  plan: IGORPlan,
  board: IGORBoardProfile,
  constants: PinConstant[],
  library: Library,
): PinMismatch[] {
  const signals = planSignals(plan, board, library);
  const out: PinMismatch[] = [];
  const claimed = new Set<PinConstant>();
  for (const s of signals) {
    const mine = constants.filter((c) => s.aliases.has(stripPin(norm(c.name))));
    mine.forEach((c) => claimed.add(c));
    if (mine.length === 0) {
      out.push(mismatch(s, null, null, "no pin constant for it was found in the source"));
      continue;
    }
    for (const c of mine) {
      if (c.pin === null) out.push(mismatch(s, null, c.name, `${c.name} is "${c.raw}", which is not a pin number`));
      else if (c.pin !== s.gpio) out.push(mismatch(s, c.pin, c.name, `${c.name} is ${c.pin}`));
    }
  }
  for (const c of constants) {
    if (claimed.has(c) || c.pin !== null) continue;
    const n = norm(c.name);
    if (n.endsWith("_PIN") || n.startsWith("PIN_")) {
      out.push({
        pin: c.name,
        source_value: null,
        plan_value: -1,
        constant_name: c.name,
        severity: "blocker",
        message: `${c.name} is "${c.raw}", which is not a pin number, and it matches no plan signal.`,
      });
    }
  }
  return out.sort(
    (a, b) => (a.pin < b.pin ? -1 : a.pin > b.pin ? 1 : 0) || ((a.constant_name ?? "") < (b.constant_name ?? "") ? -1 : 1),
  );
}
