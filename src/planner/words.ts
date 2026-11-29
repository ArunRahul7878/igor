/**
 * Words that reach the user (spec planner, Requirement 16; fault sentences 10.6).
 * Pure.
 *
 * Every instruction is one plain sentence a beginner can follow: it names the
 * part (its card's name), the pin as printed on the part, the wire colour and
 * the exact holes, in the breadboard's printed terms (the number is the column,
 * the letter the row). No rule codes, refs or wire ids reach the person, with
 * one exception: when a plan holds two parts of one card, the plan's own name
 * for each tells them apart.
 *
 * Never an instruction to measure current across a supply, never one to skip a
 * check (16.4); a check that protects against damage says that skipping it
 * blocks "It's alive!" (16.5).
 */

import type { GuideGate, Hole, IGORBoardProfile, Placement, Wire } from "../parts";
import type { ResolvedPlan } from "../rules";

// ---------------------------------------------------------------------------
// Fixed texts (6.6, 6.7, 10.6)
// ---------------------------------------------------------------------------

/** Requirement 6.6: begins with "Unplug USB". */
export function unplugText(): string {
  return "Unplug USB before you change anything on the breadboards.";
}

/** Requirement 6.7. */
export function plugInText(): string {
  return "Plug in USB only when every meter check of this stage above has a recorded reading.";
}

export function stageDoneText(): string {
  return "This stage is done: unplug USB before the next one.";
}

/** Requirement 10.6: every repair instruction begins with "Unplug USB". */
export function repair(text: string): string {
  return `Unplug USB, then ${text.charAt(0).toLowerCase()}${text.slice(1)}`;
}

// ---------------------------------------------------------------------------
// Names
// ---------------------------------------------------------------------------

/** A card name cut to its head ("Resistor, through-hole, 1/4 W" -> "resistor"). */
export function shortName(cardName: string): string {
  const cut = [cardName.indexOf(","), cardName.indexOf(" (")].filter((i) => i > 0);
  const head = (cut.length === 0 ? cardName : cardName.slice(0, Math.min(...cut))).trim();
  return lowerCommonNoun(head);
}

/** Lower-cases the first letter of a word that is not an acronym ("Push button" -> "push button", "LED" stays). */
function lowerCommonNoun(s: string): string {
  if (s.length > 1 && s.charAt(0) === s.charAt(0).toUpperCase() && s.charAt(1) === s.charAt(1).toLowerCase() && /[a-z]/.test(s.charAt(1))) {
    return s.charAt(0).toLowerCase() + s.slice(1);
  }
  return s;
}

function article(word: string): string {
  return /^[aeiou]/i.test(word) ? "an" : "a";
}

function possessive(name: string): string {
  return name.endsWith("s") ? `${name}'` : `${name}'s`;
}

/** Joins words: "a", "a and b", "a, b and c". */
export function listWords(items: readonly string[]): string {
  if (items.length <= 1) return items.join("");
  return `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

const BOARD_WORD: Readonly<Record<string, string>> = { A: "the left breadboard", B: "the right breadboard" };

/** "column 16, row a" or "the − rail (blue line) at column 17". */
export function holeWords(h: Hole): string {
  if ("rail" in h) {
    const plus = h.rail.endsWith("+");
    return `the ${plus ? "+" : "−"} rail (${plus ? "red" : "blue"} line) at column ${h.index}`;
  }
  return `column ${h.column}, row ${h.row}`;
}

/** The breadboard of a hole in words. */
export function breadboardWords(h: Hole): string {
  return BOARD_WORD[h.breadboard] ?? `breadboard ${h.breadboard}`;
}

/** A hole with its breadboard: "column 16, row a of the left breadboard". */
export function holeOnBoard(h: Hole): string {
  return `${holeWords(h)} of ${breadboardWords(h)}`;
}

// ---------------------------------------------------------------------------
// The words context of one plan and layout
// ---------------------------------------------------------------------------

/** What a wire joins, in words: the whole wire and each end. */
export interface WireWords {
  /** "the black wire from the LED's short leg (-) to the − rail". */
  text: string;
  /** What sits at the from end ("the board's GND pin"). */
  from: string;
  to: string;
  colour: string;
}

export interface FaultWordsContext {
  wire(id: string): WireWords;
  /** Part name for a ref ("the LED", or the plan's name when two parts share a card). */
  part(ref: string): string;
  /** Printed label of a part pin. */
  pinLabel(ref: string, pin: string): string;
  /** A part pin in words: "the LED's long leg (+)". */
  pinWhat(ref: string, pin: string): string;
  /** A hole in words, without its breadboard. */
  hole(h: Hole): string;
}

export interface Words extends FaultWordsContext {
  /** A netlist node in words: part pin, board pin or rail. */
  node(key: string): string;
  /** What sits in the strip of a hole, in words, or null. */
  at(h: Hole): string | null;
  boardName: string;
}

interface PartWords {
  name: string;
  /** Pins in card order: id, printed label, and whether it is one leg of a non-polar two-leg part. */
  pins: { id: string; label: string }[];
  /** Two plain legs with no polarity: "one leg" and "the other leg". */
  plainLegs: boolean;
}

function stripKey(h: Hole): string {
  return "rail" in h ? `${h.breadboard}:${h.rail}` : `${h.breadboard}:${h.column}:${h.half}`;
}

/** Builds the words of one plan on one layout. */
export function wordsFor(resolved: ResolvedPlan, placements: readonly Placement[], wires: readonly Wire[]): Words {
  const sameCard = new Map<string, number>();
  for (const p of resolved.parts) sameCard.set(p.card?.id ?? p.ref, (sameCard.get(p.card?.id ?? p.ref) ?? 0) + 1);
  const parts = new Map<string, PartWords>();
  for (const p of resolved.parts) {
    const cardName = p.card?.identity.name ?? p.entry.name ?? p.ref;
    // The card's short name when it has one ("soil sensor"), else its name cut to its head.
    const short = p.card?.identity.short_name ?? shortName(cardName);
    const shared = (sameCard.get(p.card?.id ?? p.ref) ?? 0) > 1;
    const name = shared ? lowerCommonNoun(p.entry.name ?? `${short} ${p.ref}`) : short;
    const iface = p.card?.interface as { type?: string; polarized?: boolean } | undefined;
    const plainLegs = p.pins.length === 2 && iface?.type === "passive" && iface.polarized !== true;
    parts.set(p.ref, { name, pins: p.pins.map((x) => ({ id: x.id, label: x.label })), plainLegs });
  }
  const board = resolved.board;
  const boardName = board.identity.name;
  const railPin = new Map<string, string>(board.power.rails.map((r) => [r.provides, r.pin]));

  const part = (ref: string): string => `the ${parts.get(ref)?.name ?? ref}`;
  const pinLabel = (ref: string, pin: string): string => parts.get(ref)?.pins.find((x) => x.id === pin)?.label ?? pin;
  const pinWhat = (ref: string, pin: string): string => {
    const pw = parts.get(ref);
    if (pw === undefined) return `${ref} ${pin}`;
    if (pw.plainLegs) return pw.pins[0]?.id === pin ? `one leg of the ${pw.name}` : `the other leg of the ${pw.name}`;
    const label = pinLabel(ref, pin);
    const named = /\b(leg|side|wire|terminal|lead)\b/i.test(label) ? label : `${label} pin`;
    return `${possessive(`the ${pw.name}`)} ${named}`;
  };
  const node = (key: string): string => {
    if (key.startsWith("part:")) {
      const [ref, pin] = key.slice(5).split(".");
      return pinWhat(ref, pin ?? "");
    }
    if (key.startsWith("board:")) return `the board's ${key.slice(6)} pin`;
    if (key.startsWith("rail:")) return `the board's ${railPin.get(key.slice(5)) ?? key.slice(5)} pin`;
    if (key.startsWith("hole:")) return key.slice(5);
    return key;
  };

  // What sits in each strip.
  const inStrip = new Map<string, string>();
  for (const p of placements) {
    for (const h of p.holes) {
      if (inStrip.has(stripKey(h.hole))) continue;
      if (p.ref === null) inStrip.set(stripKey(h.hole), `the board's ${h.pin_id.slice(h.pin_id.indexOf(".") + 1)} pin`);
      else inStrip.set(stripKey(h.hole), pinWhat(p.ref, h.pin_id));
    }
  }
  const at = (h: Hole): string | null => ("rail" in h ? null : (inStrip.get(stripKey(h)) ?? null));
  const endWhat = (h: Hole): string => ("rail" in h ? holeWords(h).replace(/ at column \d+$/, "") : (at(h) ?? holeWords(h)));

  const cache = new Map<string, WireWords>();
  const wire = (id: string): WireWords => {
    const known = cache.get(id);
    if (known !== undefined) return known;
    const w = wires.find((x) => x.id === id);
    const out: WireWords =
      w === undefined
        ? { text: "a wire", from: "one end", to: "the other end", colour: "" }
        : { text: `the ${w.colour} wire from ${endWhat(w.from)} to ${endWhat(w.to)}`, from: endWhat(w.from), to: endWhat(w.to), colour: w.colour };
    cache.set(id, out);
    return out;
  };

  return { wire, part, pinLabel, pinWhat, hole: holeWords, node, at, boardName };
}

// ---------------------------------------------------------------------------
// Step texts (16.1, 16.2)
// ---------------------------------------------------------------------------

/** One end of a wire: "column 20, row g, next to the resistor's other leg". */
function endPhrase(h: Hole, w: Words, withBoard: boolean): string {
  const where = withBoard ? holeOnBoard(h) : holeWords(h);
  const what = w.at(h);
  return what === null ? where : `${where}, next to ${what}`;
}

/** Requirement 16.2: one sentence naming the colour, both holes and what each end meets. */
export function wireText(wire: Wire, w: Words): string {
  const colour = `${wire.length_class} ${wire.colour}`;
  const same = wire.from.breadboard === wire.to.breadboard;
  const lead = same ? `On ${breadboardWords(wire.from)}, push` : "Push";
  return `${lead} one end of ${article(colour)} ${colour} wire into ${endPhrase(wire.from, w, !same)}, and the other end into ${endPhrase(wire.to, w, !same)}.`;
}

/** Where a part's legs go, one sentence. */
export function partText(placement: Placement, w: Words): string {
  const ref = placement.ref ?? "";
  const byPin = new Map<string, Hole[]>();
  for (const h of placement.holes) byPin.set(h.pin_id, [...(byPin.get(h.pin_id) ?? []), h.hole]);
  const pins = [...byPin.keys()];
  const holesOf = (hs: readonly Hole[]): string => {
    const main = hs.filter((h): h is Exclude<Hole, { rail: string }> => !("rail" in h));
    if (main.length === hs.length && main.length > 1 && main.every((h) => h.column === main[0].column)) {
      return `column ${main[0].column}, rows ${listWords(main.map((h) => h.row))}`;
    }
    return listWords(hs.map(holeWords));
  };
  const say = (pin: string) => `${w.pinWhat(ref, pin).replace(/^the [^']+'s? /, "its ").replace(/^(one|the other) leg of the .*$/, "$1 leg")} in ${holesOf(byPin.get(pin) ?? [])}`;
  const shown = pins.length <= 3 ? pins.map(say) : [say(pins[0]), say(pins[pins.length - 1])];
  const verb = placement.kind === "lead-terminal" ? "Push the leads of" : "Push";
  const into = placement.kind === "lead-terminal" ? `into ${breadboardWords(placement.holes[0]?.hole ?? { breadboard: placement.breadboard, column: 1, half: "t", row: "a" })}` : `into ${breadboardWords({ breadboard: placement.breadboard, column: 1, half: "t", row: "a" })}`;
  const across = placement.holes.some((h) => !("rail" in h.hole) && h.hole.half === "t") && placement.holes.some((h) => !("rail" in h.hole) && h.hole.half === "b");
  return `${verb} ${w.part(ref)} ${into}${across ? " across the centre gap" : ""}, ${listWords(shown)}${pins.length > 3 ? " (the drawing shows every pin)" : ""}.`;
}

/** The DevKit placement, one sentence, from the board placement's holes. */
export function boardText(placement: Placement, board: IGORBoardProfile): string {
  const firsts = board.headers.map((hd) => {
    const first = placement.holes.find((h) => h.pin_id === `${hd.id}.${hd.pins[0]}`);
    return first === undefined ? null : `its ${hd.pins[0]} pin in ${holeOnBoard(first.hole)}`;
  });
  const shown = firsts.filter((x): x is string => x !== null);
  return `Press the ${board.identity.name} into both breadboards with the antenna end at column 1: ${listWords(shown)}.`;
}

export function confirmLabelsText(ref: string, w: Words): string {
  return `Before ${w.part(ref)} goes in, read the labels printed on it and do the checks on the part alone.`;
}

// ---------------------------------------------------------------------------
// Gate texts (16.3, 16.5)
// ---------------------------------------------------------------------------

function num(v: number): string {
  return String(Number(v.toFixed(v >= 100 ? 0 : 2)));
}

function ohms(v: number): string {
  return v >= 1000 ? `${num(v / 1000)} kΩ` : `${num(v)} Ω`;
}

/** The expected reading in words. */
export function expectWords(gate: Pick<GuideGate, "kind" | "expect">): string {
  const e = gate.expect as { state?: string; min?: number; max?: number; unit?: string } | null;
  if (e === null) return "";
  if (e.state === "continuity") return gate.kind === "diode" ? "it should show a reading, not OL" : "it should beep";
  if (e.state === "no-continuity") return gate.kind === "diode" ? "it should show OL" : "it should stay silent";
  if (e.min !== undefined && e.max !== undefined) {
    if (e.unit === "ohm" && e.max >= 1e6) return `it should read more than ${ohms(e.min)}`;
    if (e.unit === "ohm") return `it should read ${ohms(e.min)} to ${ohms(e.max)}`;
    return `it should read ${num(e.min)} to ${num(e.max)} ${e.unit ?? ""}`.trim();
  }
  return "";
}

const SETTING: Readonly<Record<string, string>> = {
  continuity: "Set the meter to beep",
  isolation: "Set the meter to beep",
  resistance: "Set the meter to ohms (Ω)",
  diode: "Set the meter to the diode setting",
  "rail-voltage": "With USB plugged in, set the meter to DC volts",
  bound: "With USB plugged in, set the meter to DC volts",
};

/** Where a probe goes, in words. */
export function probeWords(gate: GuideGate, which: "red" | "black", w: Words): string {
  const node = which === "red" ? gate.red_node : gate.black_node;
  if (node !== null) return w.node(node);
  const hole = which === "red" ? gate.red : gate.black;
  if (hole !== null && !("body" in hole)) return `${"rail" in hole ? "" : "the hole at "}${holeOnBoard(hole)}`.replace(/^the (\+|−) rail/, "the far end of the $1 rail");
  return gate.ref === null ? "the part" : w.part(gate.ref);
}

/** Requirement 16.3: meter mode, both probes, the expected reading and what to do if it differs. */
export function gateText(gate: GuideGate, w: Words): string {
  const part = gate.ref === null ? "the part" : w.part(gate.ref);
  const protect = gate.protects_against !== null && gate.protects_against.length > 0;
  if (gate.kind === "label-confirm") {
    return `Read the labels printed on ${part} and check each one against the drawing before it goes in; if one differs, stop and do not wire it.`;
  }
  if (gate.kind === "self-test") {
    // The card's action can be several sentences; on screen it is one, joined with "then".
    const ask = (gate.user_action ?? "did it work?").replace(/\.\s+([A-Z])/g, (_m, c: string) => `, then ${c.toLowerCase()}`);
    return `With USB plugged in, IGOR tests ${part} from the board: ${ask.charAt(0).toLowerCase()}${ask.slice(1)}`;
  }
  const samePart = gate.red_node !== null && gate.black_node !== null && gate.ref !== null && gate.red_node.startsWith(`part:${gate.ref}.`) && gate.black_node.startsWith(`part:${gate.ref}.`);
  const held = gate.kind === "continuity" && gate.phase !== "powered" && samePart && gate.user_action !== null && /\bhold\b/i.test(gate.user_action);
  const hold = held ? `hold ${part} down, ` : "";
  const setting = SETTING[gate.kind] ?? "Set the meter";
  const alone = gate.phase === "part-alone" ? ` with ${part} on its own` : "";
  const reading = expectWords(gate);
  const after = protect ? "if it does not, keep USB unplugged and find the cause, because a skipped check blocks “It's alive!”" : "if it does not, find the cause before you go on";
  const lead = hold === "" ? setting : `${setting.charAt(0).toLowerCase()}${setting.slice(1)}`;
  const start = hold === "" ? lead : `${hold.charAt(0).toUpperCase()}${hold.slice(1)}${lead}`;
  return `${start}${alone} and touch the red probe to ${probeWords(gate, "red", w)} and the black probe to ${probeWords(gate, "black", w)}: ${reading}; ${after}.`;
}

// ---------------------------------------------------------------------------
// Fault sentences (10.6)
// ---------------------------------------------------------------------------

type FaultForWords = {
  klass: "missing-wire" | "one-column-off" | "across-gap" | "swapped-wires" | "wrong-rail" | "rotated-part";
  change:
    | { type: "remove-wire"; wire: string }
    | { type: "move-end"; wire: string; end: "from" | "to"; to: Hole }
    | { type: "swap-ends"; a: { wire: string; end: "from" | "to" }; b: { wire: string; end: "from" | "to" } }
    | { type: "rotate"; ref: string; legs: { pin: string; hole: Hole }[] };
  should_be: Hole | null;
  moved_to: Hole | null;
};

/**
 * Requirement 10.6: one plain sentence naming the part, the printed pin label
 * and the wire, and a repair that begins with "Unplug USB".
 */
export function faultSentence(f: FaultForWords, w: FaultWordsContext): { sentence: string; fix: string } {
  const c = f.change;
  const where = (h: Hole | null) => (h === null ? "" : w.hole(h));
  switch (c.type) {
    case "remove-wire": {
      const ww = w.wire(c.wire);
      return {
        sentence: `${cap(ww.text)} is missing.`,
        fix: repair(`put in ${ww.text}, as the drawing shows.`),
      };
    }
    case "move-end": {
      const ww = w.wire(c.wire);
      const endText = c.end === "from" ? ww.from : ww.to;
      const how = f.klass === "across-gap" ? "is across the centre gap" : "is one column off";
      return {
        sentence: `The end of the ${ww.colour} wire that belongs next to ${endText} ${how}: it is in ${where(f.moved_to)} instead of ${where(f.should_be)}.`,
        fix: repair(`move that end of the ${ww.colour} wire from ${where(f.moved_to)} to ${where(f.should_be)}.`),
      };
    }
    case "swap-ends": {
      const a = w.wire(c.a.wire);
      const b = w.wire(c.b.wire);
      if (f.klass === "wrong-rail") {
        return {
          sentence: `The two supply wires are swapped at the board: ${a.text} and ${b.text} have exchanged their board ends.`,
          fix: repair(`put the board end of the ${a.colour} wire back in ${where(f.should_be)} and the board end of the ${b.colour} wire in ${where(f.moved_to)}.`),
        };
      }
      const aEnd = c.a.end === "from" ? a.from : a.to;
      const bEnd = c.b.end === "from" ? b.from : b.to;
      return {
        sentence: `Two wires have swapped one end: the ${a.colour} wire's end that belongs next to ${aEnd} is where the ${b.colour} wire's end for ${bEnd} belongs.`,
        fix: repair(`swap those two ends back: the ${a.colour} wire's end goes in ${where(f.should_be)}, the ${b.colour} wire's end in ${where(f.moved_to)}.`),
      };
    }
    case "rotate": {
      const first = c.legs[0];
      const name = w.part(c.ref);
      const what = first === undefined ? "first pin" : w.pinWhat(c.ref, first.pin).replace(/^the [^']+'s? /, "");
      return {
        sentence: `${cap(name)} is in the wrong way round: its ${what} is in ${first === undefined ? "the wrong hole" : w.hole(first.hole)}.`,
        fix: repair(`lift ${name} out, turn it round and put it back as the drawing shows.`),
      };
    }
  }
}

function cap(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

// ---------------------------------------------------------------------------
// Blockers in words
// ---------------------------------------------------------------------------

/** The sentence a beginner sees when IGOR will not write a guide. */
export function blockedSentence(code: string, message: string): string {
  if (code === "RULES_BLOCKED") return "IGOR's rule check found problems that must be fixed before a guided build can be written.";
  return message;
}
