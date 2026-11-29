/**
 * Words that reach the user (spec planner, Requirement 16). Pure.
 *
 * Task group 4 and 5 need the fixed texts of the unplug, plug-in and stage-done
 * steps (6.6, 6.7) and the fault sentences (10.6). Task 6.1 (planner-3) adds the
 * step and gate templates of Requirement 16 here.
 */

import type { Hole } from "../parts";

/** Requirement 6.6: begins with "Unplug USB". */
export function unplugText(): string {
  return "Unplug USB. Nothing on the breadboards may change while the board has power.";
}

/** Requirement 6.7. */
export function plugInText(): string {
  return "Plug USB in only when every meter check of this stage above has a recorded reading.";
}

export function stageDoneText(): string {
  return "Stage done. Unplug USB before the next stage.";
}

/** Requirement 10.6: every repair instruction begins with "Unplug USB". */
export function repair(text: string): string {
  return `Unplug USB. ${text}`;
}

/** What a wire joins, in words: the whole wire and each end. */
export interface WireWords {
  /** "LED1 cathode (K) to the GND rail". */
  text: string;
  from: string;
  to: string;
}

export interface FaultWordsContext {
  wire(id: string): WireWords;
  /** Part name for a ref, as the plan names it. */
  part(ref: string): string;
  /** Printed label of a part pin. */
  pinLabel(ref: string, pin: string): string;
  hole(h: Hole): string;
}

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
 * Requirement 10.6: one plain sentence naming the part, the printed pin label and
 * the wire id, and a repair that begins with "Unplug USB".
 */
export function faultSentence(f: FaultForWords, w: FaultWordsContext): { sentence: string; fix: string } {
  const c = f.change;
  const where = (h: Hole | null) => (h === null ? "" : w.hole(h));
  switch (c.type) {
    case "remove-wire": {
      const ww = w.wire(c.wire);
      return { sentence: `Wire ${c.wire} (${ww.text}) is missing.`, fix: repair(`Put in wire ${c.wire} from ${ww.from} to ${ww.to}, as the step shows.`) };
    }
    case "move-end": {
      const ww = w.wire(c.wire);
      const endText = c.end === "from" ? ww.from : ww.to;
      const how = f.klass === "across-gap" ? "across the centre gap" : "one column off";
      return {
        sentence: `The ${endText} end of wire ${c.wire} is ${how}: it is in ${where(f.moved_to)} instead of ${where(f.should_be)}.`,
        fix: repair(`Move that end of wire ${c.wire} from ${where(f.moved_to)} to ${where(f.should_be)}.`),
      };
    }
    case "swap-ends": {
      const a = w.wire(c.a.wire);
      const b = w.wire(c.b.wire);
      if (f.klass === "wrong-rail") {
        return {
          sentence: `The supply wires ${c.a.wire} (${a.text}) and ${c.b.wire} (${b.text}) are swapped at the board pins.`,
          fix: repair(`Put the board end of wire ${c.a.wire} back in ${where(f.should_be)} and the board end of wire ${c.b.wire} in ${where(f.moved_to)}.`),
        };
      }
      const aEnd = c.a.end === "from" ? a.from : a.to;
      const bEnd = c.b.end === "from" ? b.from : b.to;
      return {
        sentence: `Wires ${c.a.wire} and ${c.b.wire} have one end swapped: the ${aEnd} end of ${c.a.wire} is where the ${bEnd} end of ${c.b.wire} belongs.`,
        fix: repair(`Swap those two ends back: wire ${c.a.wire} ends in ${where(f.should_be)}, wire ${c.b.wire} in ${where(f.moved_to)}.`),
      };
    }
    case "rotate": {
      const first = c.legs[0];
      const name = w.part(c.ref);
      const label = first === undefined ? "" : w.pinLabel(c.ref, first.pin);
      return {
        sentence: `${name} (${c.ref}) is in the wrong way round: its ${label} leg is in ${first === undefined ? "" : w.hole(first.hole)}.`,
        fix: repair(`Lift ${c.ref} out, turn it round and put it back as the step shows.`),
      };
    }
  }
}
