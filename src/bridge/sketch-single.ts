/**
 * One-file Arduino sketch for a beginner: the two files of `sketchFor`
 * (`igor_pins.h` and `<plan>.ino`) joined into ONE `.ino`, because a person new
 * to Arduino IDE cannot place a second file correctly.
 *
 * - `singleInoFrom`: the pin constants go where `#include "igor_pins.h"` stood,
 *   under a header comment with the plan title, the board to choose in Arduino
 *   IDE, the libraries to install, the pin list and the line that IGOR has not
 *   compiled the sketch. The generator's code lines are kept as they are.
 * - `sketchDownloadFor`: runs `sketchFor` and returns the one file with its file
 *   name, or, when the generator fails closed, one plain sentence saying why.
 *   A plan without a behaviour rule gets no sketch either: it would do nothing.
 * - `sketchProblemReason`: a problem code as that plain sentence.
 *
 * Nothing here compiles the sketch. Pure: no clock, no randomness, no I/O.
 */
import type { IGORBoardProfile, IGORPlan } from "../parts";
import type { BuildGuide } from "../planner";
import { isTwoTerminalPassive, resolvedParts } from "./guide-graph";
import { pinMapOf } from "./pin-map";
import type { PartLibrary } from "./pin-map";
import type { BridgeProblem } from "./problems";
import { planFileStem, sketchFor } from "./sketch";

/** The line every IGOR sketch carries. Nothing in IGOR compiles the sketch. */
export const SKETCH_NOT_COMPILED_LINE = "Written by IGOR from your checked plan. IGOR has not compiled it.";

/** Arduino IDE refuses a sketch name longer than this. */
const ARDUINO_NAME_MAX = 63;

/** What to choose in Arduino IDE for a board IGOR knows, by board profile id. */
const ARDUINO_BOARD_CHOICE: Readonly<Record<string, string>> = {
  "esp32-devkit-v1-30pin": "DOIT ESP32 DEVKIT V1",
};

/** Headers that come with the ESP32 board package: nothing to install for them. */
const BUILT_IN_HEADERS: ReadonlySet<string> = new Set(["Arduino.h", "Wire.h", "SPI.h", "math.h", "WiFi.h", "EEPROM.h", "Preferences.h", "driver/gpio.h"]);

/** A library the sketch includes, as the person finds it in Arduino IDE's Library Manager. */
export interface SketchLibraryNote {
  /** The header the sketch includes, e.g. `Adafruit_SSD1306.h`. */
  include: string;
  /** The Library Manager name, when the card gives it. */
  name: string | null;
  /** Other libraries the Library Manager must install with it. */
  dependsOn: readonly string[];
}

/** One line of the pin list: a part pin and the board pin it is wired to. */
export interface SketchPinNote {
  /** The constant the sketch uses, e.g. `PIN_LED1_A`. */
  constant: string;
  /** The label printed on the board, e.g. `D25`. */
  boardLabel: string;
  gpio: number;
  /** The part and its pin in plain words, e.g. `LED, long leg`. */
  what: string;
}

export interface SingleInoInput {
  title: string;
  /** The board line, e.g. `Board: ESP32 DevKit V1 (30-pin). In Arduino IDE choose: DOIT ESP32 DEVKIT V1.` */
  boardLine: string;
  /** The generator's `igor_pins.h`. */
  pinsHeader: string;
  /** The generator's `<plan>.ino`. */
  ino: string;
  libraries: readonly SketchLibraryNote[];
  pins: readonly SketchPinNote[];
}

/** The header line of a sketch that does nothing until the person types in measured numbers. */
export const SKETCH_FILL_IN_LINE = "Before it works: this sketch has numbers you must measure and type in. Search for NAN.";

/** True when the sketch sets a value to NAN for the person to replace. */
export function hasUnfilledNumbers(ino: string): boolean {
  return /=\s*NAN\b/.test(ino);
}

/** What to choose as the board in Arduino IDE, or null for a board IGOR has no name for. */
export function arduinoBoardChoice(profileId: string): string | null {
  return ARDUINO_BOARD_CHOICE[profileId] ?? null;
}

const PINS_INCLUDE = /^[ \t]*#[ \t]*include[ \t]*"igor_pins\.h"[ \t]*(?:\/\/.*)?$/m;
const ANGLE_INCLUDE = /^[ \t]*#[ \t]*include[ \t]*<([^>]+)>/;

/** A comment may not end with a backslash (it would join the next line) and holds one line only. */
function commentSafe(text: string): string {
  return text.replace(/\s+/g, " ").replace(/\\+$/g, "").trim();
}

/** Splits a generated file into its leading `//` comment lines and the rest. */
function splitLeadingComments(text: string): { comments: string[]; rest: string[] } {
  const lines = text.split("\n");
  let i = 0;
  while (i < lines.length && lines[i]!.trimStart().startsWith("//")) i++;
  return { comments: lines.slice(0, i), rest: lines.slice(i) };
}

/** The headers a sketch includes with angle brackets, in order, each once. */
export function sketchIncludes(ino: string): string[] {
  const out: string[] = [];
  for (const line of ino.split("\n")) {
    const m = ANGLE_INCLUDE.exec(line);
    if (m !== null && !out.includes(m[1]!.trim())) out.push(m[1]!.trim());
  }
  return out;
}

/**
 * Joins the generator's two files into one `.ino`. The pin constants replace
 * `#include "igor_pins.h"`; no line of code is changed.
 */
export function singleInoFrom(input: SingleInoInput): string {
  const header = splitLeadingComments(input.pinsHeader);
  const sketch = splitLeadingComments(input.ino);
  // Facts the generator states about this build (the plan hash, the cards not yet verified) are kept.
  const kept = [...sketch.comments, ...header.comments]
    .filter((l) => /plan_hash:|Unverified cards/.test(l))
    .filter((l, i, all) => all.indexOf(l) === i);
  // So is what the generator tells the person to do: the Serial Monitor speed, and each number to adjust or measure.
  const howTo = sketch.comments.filter((l) => /^\/\/ (Serial Monitor|To adjust|To calibrate):/.test(l));

  const top: string[] = [`// ${commentSafe(input.title)}`, "//", `// ${commentSafe(input.boardLine)}`, "//"];
  if (input.libraries.length === 0) {
    top.push("// Libraries to install: none.");
  } else {
    top.push("// Libraries to install (Arduino IDE: Tools > Manage Libraries):");
    for (const lib of input.libraries) {
      const needs = lib.dependsOn.length > 0 ? ` It also needs: ${lib.dependsOn.join(", ")}.` : "";
      top.push(
        lib.name !== null
          ? `//   - ${commentSafe(lib.name)} (for ${lib.include}).${needs}`
          : `//   - the library that has ${lib.include}.${needs}`,
      );
    }
  }
  top.push("//");
  if (input.pins.length === 0) {
    top.push("// Pins: this plan uses no board pin.");
  } else {
    top.push("// Pins (the same pins as the wiring sheets):");
    for (const p of input.pins) top.push(`//   - ${p.boardLabel} (GPIO ${p.gpio}) = ${p.constant}: ${commentSafe(p.what)}`);
  }
  top.push("//", `// ${SKETCH_NOT_COMPILED_LINE}`, "// If Arduino IDE shows an error, give the error and the plan text to your coding AI.");
  // A reading that needs the person's own measurements stays unknown until they are typed in, and its outputs stay off.
  if (hasUnfilledNumbers(input.ino)) top.push("//", `// ${SKETCH_FILL_IN_LINE}`);
  if (howTo.length > 0) top.push("//", ...howTo);
  if (kept.length > 0) top.push("//", ...kept);
  top.push("");

  const pinLines = header.rest.filter((l) => !/^[ \t]*#[ \t]*pragma[ \t]+once\b/.test(l));
  while (pinLines.length > 0 && pinLines[0]!.trim() === "") pinLines.shift();
  while (pinLines.length > 0 && pinLines[pinLines.length - 1]!.trim() === "") pinLines.pop();
  const pinBlock = ["// --- pins (the same pins as the wiring sheets)", ...pinLines];
  // Arduino IDE writes a prototype for every function and puts them above the first function. A function
  // that takes a struct defined further down would then not compile, so each such struct is named here first.
  const structs = [...new Set(sketch.rest.map((l) => /^struct[ \t]+([A-Za-z_]\w*)[ \t]*\{/.exec(l)?.[1]).filter((n): n is string => n !== undefined))];
  if (structs.length > 0) pinBlock.push("", "// --- types the helper functions use, named before Arduino IDE's automatic prototypes", ...structs.map((n) => `struct ${n};`));

  const body = [...sketch.rest];
  let at = body.findIndex((l) => PINS_INCLUDE.test(l));
  if (at >= 0) {
    body.splice(at, 1, ...pinBlock);
  } else {
    // No include line to replace: the constants still go above the first line that is not an include.
    at = 0;
    while (at < body.length && (body[at]!.trim() === "" || ANGLE_INCLUDE.test(body[at]!))) at++;
    body.splice(at, 0, ...pinBlock, "");
  }
  return [...top, ...body].join("\n");
}

export type SketchDownload =
  | {
      ok: true;
      fileName: string;
      text: string;
      /** Library Manager names to install (the header name when the card gives no name), dependencies included. */
      libraries: string[];
      /** True when the sketch has numbers the person must measure and type in before it does anything. */
      needsNumbers: boolean;
    }
  /** `reason` is one plain sentence without its full stop, to follow "IGOR cannot write a sketch for this plan: ". */
  | { ok: false; code: string; reason: string };

/** The `.ino` file name for a plan: its title stem, kept inside Arduino IDE's name length. */
export function sketchFileName(plan: IGORPlan): string {
  const stem = planFileStem(plan).slice(0, ARDUINO_NAME_MAX).replace(/-+$/g, "");
  return `${stem === "" ? "igor-project" : stem}.ino`;
}

const REASON_ORDER = ["SKETCH_NO_CODE", "SKETCH_PIN_UNKNOWN", "SKETCH_RULE_UNSUPPORTED"];

/**
 * Why no sketch can be written, as one plain sentence without its full stop.
 * `nameOf` gives the part's name for a plan ref, or null when it is not known.
 */
export function sketchProblemReason(problems: readonly BridgeProblem[], nameOf: (ref: string) => string | null = () => null): { code: string; reason: string } {
  const first =
    REASON_ORDER.map((code) => problems.find((p) => p.code === code)).find((p) => p !== undefined) ?? problems[0];
  if (first === undefined) return { code: "SKETCH_UNKNOWN", reason: "something in it is not ready for code yet" };
  const name = first.ref === undefined ? null : nameOf(first.ref);
  switch (first.code) {
    case "SKETCH_NO_CODE":
      if (first.field === "board") return { code: first.code, reason: "IGOR does not know this board" };
      return { code: first.code, reason: name !== null ? `IGOR has no Arduino code for the ${name} yet` : "IGOR has no Arduino code for one of the parts yet" };
    case "SKETCH_PIN_UNKNOWN":
      return {
        code: first.code,
        reason: name !== null ? `IGOR's Arduino code for the ${name} does not fit this version of the part` : "IGOR's Arduino code for one part does not fit this version of the part",
      };
    case "SKETCH_RULE_UNSUPPORTED":
      if (first.field === "behavior.display") return { code: first.code, reason: "it shows text on a display, and IGOR cannot write display code yet" };
      return {
        code: first.code,
        reason: name !== null ? `IGOR cannot yet write the code that uses the ${name}` : "it asks for something IGOR cannot write code for yet",
      };
    case "PIN_MAP_MISSING":
    case "PIN_MAP_AMBIGUOUS":
      return { code: first.code, reason: name !== null ? `IGOR cannot tell which board pin the ${name} is on` : "IGOR cannot tell which board pin one of the parts is on" };
    default:
      return { code: first.code, reason: "something in it is not ready for code yet" };
  }
}

/**
 * The one-file sketch for a plan and its build guide, or why there is none.
 * `guide` is null when the planner drew no guide (a part of unknown size):
 * without it IGOR cannot be sure of the pins, so no sketch is written.
 */
export function sketchDownloadFor(plan: IGORPlan, guide: BuildGuide | null, library: PartLibrary, profile: IGORBoardProfile): SketchDownload {
  const parts = resolvedParts(plan, library);
  const partName = (ref: string): string | null => {
    const name = parts?.get(ref)?.card?.identity.name;
    // The short name: a card name's detail after a comma or in brackets is left out of the sentence.
    const short = name?.split(/,| \(/)[0]?.trim();
    return short === undefined || short === "" ? null : lowerFirstWord(short);
  };
  if (guide === null) {
    // No guide: say first whether a part has no code at all, the commoner and clearer reason.
    for (const entry of plan.parts) {
      const part = parts?.get(entry.ref);
      const card = part?.card ?? null;
      if (part === undefined || card === null || isTwoTerminalPassive(card, part.pins) || card.runtime.driver === "none") continue;
      if (card.code === null || card.code === undefined) {
        return { ok: false, ...sketchProblemReason([{ code: "SKETCH_NO_CODE", ref: entry.ref, card: card.id, field: "code", sentence: "" }], partName) };
      }
    }
    return { ok: false, code: "SKETCH_NO_GUIDE", reason: "IGOR does not know the size of one of the parts, so it cannot be sure of the pins" };
  }

  const sketch = sketchFor(plan, guide, library, profile);
  if (!sketch.ok) return { ok: false, ...sketchProblemReason(sketch.problems, partName) };
  // A plan without a rule gives a sketch that sets the pins up and then does nothing: not a program to hand out.
  if ((plan.behavior?.rules ?? []).length === 0) {
    return { ok: false, code: "SKETCH_NO_RULES", reason: "the plan does not say what the parts should do, so there is no program to write" };
  }
  const inoKey = Object.keys(sketch.files).find((k) => k.endsWith(".ino"));
  const ino = inoKey === undefined ? undefined : sketch.files[inoKey];
  if (ino === undefined) return { ok: false, code: "SKETCH_UNKNOWN", reason: "something in it is not ready for code yet" };

  // Libraries: what the sketch includes, named as the cards name them.
  const known = new Map<string, SketchLibraryNote>();
  for (const entry of plan.parts) {
    const part = parts?.get(entry.ref);
    const card = part?.card ?? null;
    if (part === undefined || card === null) continue;
    for (const code of [card.variants?.find((v) => v.id === part.variantId)?.code, card.code]) {
      const lib = code?.library;
      if (lib === null || lib === undefined || known.has(lib.include)) continue;
      const extra = lib as { name?: string | null; depends_on?: readonly string[] | null };
      known.set(lib.include, {
        include: lib.include,
        name: typeof extra.name === "string" && extra.name.trim() !== "" ? extra.name : null,
        dependsOn: [...(extra.depends_on ?? [])],
      });
    }
  }
  const libraries: SketchLibraryNote[] = sketchIncludes(ino)
    .filter((inc) => !BUILT_IN_HEADERS.has(inc))
    .map((inc) => known.get(inc) ?? { include: inc, name: null, dependsOn: [] });

  const map = pinMapOf(guide, plan, library, profile);
  const pins: SketchPinNote[] = (map.ok ? map.entries : []).map((e) => {
    const part = parts?.get(e.ref);
    const pin = part?.pins.find((p) => p.id === e.pin_id);
    const name = part?.card?.identity.name ?? e.ref;
    return { constant: `PIN_${e.ref}_${e.pin_id}`, boardLabel: e.label, gpio: e.gpio, what: `${name}, pin ${pin?.label ?? e.pin_id}` };
  });

  const choice = arduinoBoardChoice(profile.id);
  const boardLine =
    choice !== null
      ? `Board: ${profile.identity.name}. In Arduino IDE choose: ${choice}.`
      : `Board: ${profile.identity.name}. In Arduino IDE choose the board that matches yours.`;

  return {
    ok: true,
    fileName: sketchFileName(plan),
    text: singleInoFrom({ title: plan.title, boardLine, pinsHeader: sketch.files["igor_pins.h"], ino, libraries, pins }),
    libraries: [...new Set(libraries.flatMap((l) => [l.name ?? l.include, ...l.dependsOn]))],
    needsNumbers: hasUnfilledNumbers(ino),
  };
}

/** "HC-SR04 ultrasonic sensor" stays; "Push button" reads "push button" after "the". */
function lowerFirstWord(name: string): string {
  const first = name.split(/\s+/)[0] ?? "";
  // A word with a digit or a second capital is a part number or an acronym: keep it.
  if (/\d/.test(first) || /[A-Z]/.test(first.slice(1))) return name;
  return name.charAt(0).toLowerCase() + name.slice(1);
}
