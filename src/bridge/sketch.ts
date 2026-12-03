/**
 * Arduino sketch export (spec firmware-and-bridge task 6.2): two files, the pin
 * constants `igor_pins.h` and `<plan id>.ino`, so a person can leave the IGOR
 * firmware and keep a project with the same pins as the drawing.
 *
 * - `igor_pins.h`: `#define PIN_<REF>_<PIN> <gpio>` per pin-map entry with the
 *   printed label in a comment, the plan hash, and every card not yet verified.
 * - `<plan id>.ino`: each card's `code.library` include and `code.snippet`
 *   globals and setup (placeholders `{{pin.<ID>}}` and `{{ref}}`), the card's
 *   demo loop replaced by the plan's `behavior.rules` translated to code. A rule
 *   whose reading is unknown (NaN) drives its outputs inactive, as the firmware
 *   does (C-08).
 * - What the export changes in a card's setup so the sketch is right on the board:
 *   every output gets its inactive level before it becomes an output and before any
 *   other setup; `Wire.begin` is written once for the whole bus; an I2C part the
 *   build puts on its other address gets that address; `INPUT_PULLUP` becomes
 *   `INPUT` on a pin with no pull-up of its own when the build has the resistor.
 * - Serial at 115200 baud: once per sample, one line with each reading the rules
 *   use and the state of each output (`U1.level_mv=1840 LED1=on BZ1=off`).
 * - Numbers for the person's own part: a threshold on an analog reading is a named
 *   number near the top (`RULE1_U1_level_mv`), said in the file header to be the
 *   plan's starting value. A reading that needs a two-point calibration is unknown
 *   until its four numbers replace NAN; the header says so and each sample prints
 *   the raw millivolts to measure with.
 * - Fail closed: a card with `code: null`, or code that does not show the I2C address
 *   the build must change, is `SKETCH_NO_CODE`; a placeholder for a
 *   pin the build does not put on a GPIO is `SKETCH_PIN_UNKNOWN`; a reading, an
 *   action or action params this export cannot write, or a pin that cannot do what
 *   the code asks, is `SKETCH_RULE_UNSUPPORTED`. No files then.
 *
 * `npm run check:sketches` syntax-checks the sketch of every example plan against
 * stub headers; it is not an ESP32 compile, and nothing here compiles the sketch of
 * the plan in hand: compiling that is a hand check for a person.
 * Pure: no part id, no clock, no randomness, no I/O.
 */
import type { IGORBoardProfile, IGORPlan } from "../parts";
import type { BuildGuide } from "../planner";
import { blinkParams } from "./blink-default";
import { guideGraph, isTwoTerminalPassive, resolvedParts } from "./guide-graph";
import { pinMapOf } from "./pin-map";
import type { PartLibrary, PinMapEntry } from "./pin-map";
import { buildPinPolicy } from "./pin-policy";
import { planHashOf } from "./plan-hash";
import type { BridgeProblem } from "./problems";
import { problem } from "./problems";
import { OUTPUT_KEYS, buildAddress, effectiveInterface } from "./run-config";
import { runtimePinKeys } from "./value-keys";

export type SketchResult = { ok: true; files: { "igor_pins.h": string; [ino: string]: string } } | { ok: false; problems: BridgeProblem[] };

/** Serial speed of every exported sketch. */
export const SKETCH_BAUD = 115200;

/** The constant name for one part pin. */
export function pinConstant(ref: string, pinId: string): string {
  return `PIN_${ref}_${pinId}`;
}

/**
 * The C++ name `{{ref}}` becomes: the ref itself, unless the ESP32 Arduino core
 * already uses that name (analog pins A0.., touch pins T0.., the binary constants
 * B0, B1, B10.., DAC1, RX2..), where a variable of that name would not compile.
 */
export function refIdentifier(ref: string): string {
  return /^(A\d+|T\d+|B[01]+|DAC\d|[RT]X\d)$/.test(ref) ? `${ref}_part` : ref;
}

/** File stem for the plan: its title in lower-case words joined by hyphens. */
export function planFileStem(plan: IGORPlan): string {
  const stem = plan.title
    .normalize("NFKD")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return stem === "" ? "igor-project" : stem;
}

type Cond = { reading?: string; op?: string; value?: number; for_ms?: number; all?: Cond[]; any?: Cond[] };
type Cmd = { target: string; action: string; params?: Record<string, unknown> };
/**
 * One reading the sketch can take: the C expression (float, NaN when unknown) and the decimals to print.
 * `adjust`: the rule's number is the plan's guess for this part (an analog voltage), so it gets a name the person can find.
 * `calibration`: a reading that stays unknown until the person types in measured numbers, written only when a rule uses it.
 */
type Read = {
  expr: string;
  rawMv: string | null;
  decimals: number;
  adjust: boolean;
  calibration: { base: string; globals: string[]; notice: string } | null;
};

const OPS: Record<string, string> = { lt: "<", le: "<=", gt: ">", ge: ">=", eq: "==", ne: "!=" };
const OP_WORDS: Record<string, string> = { lt: "is below", le: "is at or below", gt: "is above", ge: "is at or above", eq: "equals", ne: "is not" };

/** A C float literal, or null when the value is not a finite number. */
const num = (v: unknown): string | null => {
  if (typeof v !== "number" || !Number.isFinite(v)) return null;
  return Number.isInteger(v) ? `${v}` : `${v}f`;
};

/** A whole number within the limits the firmware accepts for the same param, or null. */
const whole = (v: unknown, lo: number, hi: number): number | null => (typeof v === "number" && Number.isInteger(v) && v >= lo && v <= hi ? v : null);

/** Limits of the action params, the same as the firmware's config reader (firmware/lib/igor_core/config.cpp). */
const PATTERN_MS: readonly [number, number] = [1, 60000];
const PATTERN_TIMES: readonly [number, number] = [0, 1000];
const MUTE_S: readonly [number, number] = [1, 86400];

const escapeRe = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export function sketchFor(plan: IGORPlan, guide: BuildGuide, library: PartLibrary, profile: IGORBoardProfile): SketchResult {
  const problems: BridgeProblem[] = [];
  const hash = planHashOf(plan);
  if (!hash.ok) problems.push(hash.problem);
  const parts = resolvedParts(plan, library);
  const map = pinMapOf(guide, plan, library, profile);
  if (!map.ok) problems.push(...map.problems);
  if (parts === null) return { ok: false, problems: [...problems, problem("SKETCH_NO_CODE", `IGOR does not know the board "${plan.board}".`, { field: "board" })] };
  const entries: PinMapEntry[] = map.ok ? map.entries : [];
  const graph = guideGraph(guide, parts, profile);
  const policy = buildPinPolicy(profile as never);

  // --- igor_pins.h
  const unverified = [...new Set(plan.parts.map((p) => parts.get(p.ref)?.card).filter((c) => c != null && c.trust.verified !== true).map((c) => c!.id))].sort();
  const header: string[] = [
    `// igor_pins.h: pin constants for "${plan.title}", generated by IGOR from the build guide. Do not edit by hand.`,
    `// plan_hash: ${hash.ok ? hash.hash : "unknown"}`,
    `// Unverified cards (their data is a draft; check each part by hand): ${unverified.length > 0 ? unverified.join(", ") : "none"}`,
    "// Nothing in this file has been compiled or run on a real board by IGOR.",
    "#pragma once",
    "",
  ];
  for (const e of entries) header.push(`#define ${pinConstant(e.ref, e.pin_id)} ${e.gpio}  // ${e.label}`);
  header.push("");

  // --- the sketch
  const includes: string[] = [];
  /** Library Manager names to install, each library before what it depends on. */
  const libraryNames: string[] = [];
  const globals: string[] = [];
  const setups: string[] = [];
  const reads = new Map<string, Read>(); // "REF.reading" -> how to take it
  const outputs = new Map<string, { activeHigh: boolean; pin: string; name: string }>();
  /** The one I2C bus of the sketch: the first part's pin constants and their GPIOs. */
  let bus: { sda: string; scl: string; sdaGpio: number; sclGpio: number; ref: string } | null = null;
  /** Parts that already have a problem: their rules are not reported a second time. */
  const failedRefs = new Set<string>();
  for (const entry of plan.parts) {
    const part = parts.get(entry.ref);
    if (part === undefined || part.card === null) continue;
    const card = part.card;
    if (isTwoTerminalPassive(card, part.pins) && card.runtime.driver === "none") continue;
    if (card.code === null || card.code === undefined) {
      if (card.runtime.driver === "none") continue;
      failedRefs.add(entry.ref);
      problems.push(problem("SKETCH_NO_CODE", `The card for ${card.identity.name} has no Arduino code yet, so IGOR cannot write a sketch for ${entry.ref}.`, { ref: entry.ref, card: card.id, field: "code" }));
      continue;
    }
    const mine = entries.filter((e) => e.ref === entry.ref);
    const gpioOf = (constant: string): number | undefined => mine.find((e) => pinConstant(e.ref, e.pin_id) === constant)?.gpio;
    const fail = (p: BridgeProblem): void => {
      failedRefs.add(entry.ref);
      problems.push(p);
    };
    // A variant with pins of its own may carry its own code (the card's names the default variant's pins).
    const code = card.variants?.find((v) => v.id === part.variantId)?.code ?? card.code;
    const lib = code.library;
    if (lib !== null && lib !== undefined) {
      if (!includes.includes(lib.include)) includes.push(lib.include);
      for (const name of [lib.name, ...(lib.depends_on ?? [])]) if (!libraryNames.includes(name)) libraryNames.push(name);
    }
    const fill = (text: string | undefined): string | null => {
      if (text === undefined) return "";
      let bad = false;
      const out = text.replace(/\{\{\s*(ref|pin\.([^}\s]+))\s*\}\}/g, (_m, all: string, pin: string | undefined) => {
        if (all === "ref") return refIdentifier(entry.ref);
        if (mine.some((e) => e.pin_id === pin)) return pinConstant(entry.ref, pin!);
        bad = true;
        fail(problem("SKETCH_PIN_UNKNOWN", `The Arduino code on the card for ${card.identity.name} uses pin ${pin}, but in this build ${entry.ref} has no such pin on the board (variant ${part.variantId ?? "default"}). The card's code needs fixing by a person.`, { ref: entry.ref, card: card.id, pin, field: "code.snippet" }));
        return "0";
      });
      return bad ? null : out;
    };
    const snip = code.snippet as { globals?: string; setup?: string };
    let g = fill(snip.globals);
    let s = fill(snip.setup);
    if (g === null || s === null) continue;

    const iface = effectiveInterface(card, part.variantId);
    const keys = runtimePinKeys({ id: card.id, pins: part.pins, runtime: card.runtime }, new Set(mine.map((e) => e.pin_id)));
    const signal = keys.ok ? keys.keys.signal : undefined;
    const sig = signal === undefined ? null : pinConstant(entry.ref, signal);
    const sigGpio = sig === null ? undefined : gpioOf(sig);

    // A pin the board drives must be able to drive: GPIO34 to 39 on an ESP32 can only read.
    let pinsOk = true;
    if (keys.ok) {
      for (const key of OUTPUT_KEYS[card.runtime.driver as keyof typeof OUTPUT_KEYS] ?? []) {
        const e = mine.find((m) => m.pin_id === keys.keys[key]);
        if (e === undefined || policy.classOf(e.gpio) !== "input_only") continue;
        pinsOk = false;
        fail(problem("SKETCH_RULE_UNSUPPORTED", `${entry.ref} is on ${e.label}, but ${e.label} can only read, and ${entry.ref} needs the board to drive it. Move it to another pin.`, { ref: entry.ref, card: card.id, pin: e.pin_id, field: key }));
      }
    }
    if (!pinsOk) continue;

    // The I2C address the build gives this part (its select pin wired high, or a plan param), written over the card's default.
    if (iface.type === "i2c") {
      const address = buildAddress(iface, entry.ref, entry.params as Record<string, unknown> | undefined, graph);
      const def = typeof iface.default_address === "string" ? iface.default_address : null;
      if (address !== null && def !== null && address.toLowerCase() !== def.toLowerCase()) {
        const literal = new RegExp(`\\b${escapeRe(def)}\\b`, "gi");
        if (!literal.test(`${g}\n${s}`)) {
          fail(problem("SKETCH_NO_CODE", `This build puts ${entry.ref} at I2C address ${address}, but the Arduino code on the card for ${card.identity.name} does not show where its address ${def} is set, so IGOR cannot change it. The card's code needs fixing by a person.`, { ref: entry.ref, card: card.id, field: "code.snippet" }));
          continue;
        }
        g = g.replace(literal, address);
        s = s.replace(literal, address);
      }
    }

    const setupLines: string[] = [];
    let setupOk = true;
    for (const line of s === "" ? [] : s.split("\n")) {
      // One Wire.begin for the whole bus, written by the export before any part's setup.
      const wire = /^\s*Wire\.begin\(\s*(\w+)\s*,\s*(\w+)\s*\);\s*$/.exec(line);
      const sdaGpio = wire === null ? undefined : gpioOf(wire[1]!);
      const sclGpio = wire === null ? undefined : gpioOf(wire[2]!);
      if (wire !== null && sdaGpio !== undefined && sclGpio !== undefined) {
        if (bus === null) bus = { sda: wire[1]!, scl: wire[2]!, sdaGpio, sclGpio, ref: entry.ref };
        else if (bus.sdaGpio !== sdaGpio || bus.sclGpio !== sclGpio) {
          setupOk = false;
          fail(problem("SKETCH_RULE_UNSUPPORTED", `${entry.ref} and ${bus.ref} are I2C parts on different board pins, and this sketch export writes one I2C bus only. Put both on the same two pins, or write that part of the sketch by hand.`, { ref: entry.ref, card: card.id, field: "code.snippet" }));
        }
        continue;
      }
      // INPUT_PULLUP on a pin with no pull-up of its own (GPIO34 to 39): the resistor of the build does the job, or nothing does.
      if (/\bINPUT_PULLUP\b/.test(line) && sigGpio !== undefined && !policy.hasInternalPull(sigGpio)) {
        const node = signal === undefined ? null : graph.nodeOfPin(entry.ref, signal);
        if (node === null || !graph.hasPullUpTo3v3(node)) {
          setupOk = false;
          fail(problem("SKETCH_RULE_UNSUPPORTED", `${entry.ref} needs a pull-up, but its pin has no built-in one and the build has no pull-up resistor on it. Move it to another pin.`, { ref: entry.ref, card: card.id, pin: signal, field: "pull" }));
          continue;
        }
        setupLines.push(`${line.replace(/\bINPUT_PULLUP\b/g, "INPUT")}  // this pin has no pull-up of its own: the resistor to 3V3 on the breadboard pulls it up`);
        continue;
      }
      setupLines.push(line);
    }
    if (!setupOk) continue;

    globals.push(`// ${entry.ref}: ${card.identity.name} (card ${card.id})`, g, "");
    if (setupLines.length > 0) setups.push(`  // ${entry.ref}`, ...setupLines.map((l) => `  ${l}`));

    if (card.runtime.driver === "digital-out" && sig !== null && (iface.active_level === "high" || iface.active_level === "low")) {
      outputs.set(entry.ref, { activeHigh: iface.active_level === "high", pin: sig, name: card.identity.name });
    }
    for (const r of card.runtime.readings) {
      const key = `${entry.ref}.${r.id}`;
      if (card.runtime.driver === "digital-in" && sig !== null && (iface.active_level === "high" || iface.active_level === "low")) {
        reads.set(key, { expr: `(digitalRead(${sig}) == ${iface.active_level === "low" ? "LOW" : "HIGH"} ? 1.0f : 0.0f)`, rawMv: null, decimals: 0, adjust: false, calibration: null });
      } else if (card.runtime.driver === "adc" && sig !== null && r.id.endsWith("_mv")) {
        reads.set(key, { expr: `(float)analogReadMilliVolts(${sig})`, rawMv: null, decimals: 0, adjust: true, calibration: null });
      } else if (card.runtime.driver === "adc" && sig !== null && r.calibration === "two-point") {
        const base = `${entry.ref}_${r.id}`;
        reads.set(key, {
          expr: `igor_map(igor_raw_${base}, ${base}_raw_lo, ${base}_raw_hi, ${base}_out_lo, ${base}_out_hi)`,
          rawMv: `(float)analogReadMilliVolts(${sig})`,
          decimals: 1,
          adjust: true,
          calibration: {
            base,
            globals: [
              `// ${key} needs your own two-point calibration. Open the Serial Monitor (${SKETCH_BAUD} baud) and read raw_mv at two known points`,
              `// (for example lowest and highest). ${base}_raw_lo and ${base}_raw_hi are those two raw_mv values; ${base}_out_lo and ${base}_out_hi`,
              `// are the ${r.id} values they stand for (for example 0 and 100). Replace each NAN. Until then the reading is unknown and its rules keep their outputs off.`,
              `float ${base}_raw_lo = NAN, ${base}_raw_hi = NAN, ${base}_out_lo = NAN, ${base}_out_hi = NAN;`,
              "",
            ],
            notice: `  if (isnan(${base}_raw_lo) || isnan(${base}_raw_hi) || isnan(${base}_out_lo) || isnan(${base}_out_hi)) Serial.println("${key} is not calibrated yet: its rules keep their outputs off. See the comment at ${base}_raw_lo in the sketch.");`,
          },
        });
      }
    }
  }

  // Rules
  const rules = ((plan.behavior?.rules ?? []) as unknown as { when: Cond; then: Cmd[]; otherwise?: Cmd[] }[]);
  const leafState: string[] = [];
  /** Readings the rules use, in the order they first appear: each is taken once per sample. */
  const used: string[] = [];
  /** The rules' numbers a person will want to change: an analog threshold is the plan's guess for this part. */
  const adjustable: { name: string; line: string; reading: string }[] = [];
  const varOf = (key: string): string => `igor_v_${key.replace(".", "_")}`;
  let leaves = 0;
  const unsupportedRead = (c: Cond, ruleIndex: number): null => {
    if (c.reading !== undefined && failedRefs.has(c.reading.split(".")[0]!)) return null;
    problems.push(problem("SKETCH_RULE_UNSUPPORTED", `Rule ${ruleIndex + 1} reads ${c.reading ?? "a value"}, which this sketch export cannot write code for yet. Write that part of the sketch by hand.`, { field: `behavior.rules[${ruleIndex}].when`, ...(c.reading !== undefined ? { ref: c.reading.split(".")[0]! } : {}) }));
    return null;
  };
  const condCode = (c: Cond, ruleIndex: number): string | null => {
    if (Array.isArray(c.all) || Array.isArray(c.any)) {
      const kids = (c.all ?? c.any)!.map((k) => condCode(k, ruleIndex));
      if (kids.some((k) => k === null)) return null;
      const fn = c.all !== undefined ? "igor_and" : "igor_or";
      return (kids as string[]).reduceRight((acc, k) => `${fn}(${k}, ${acc})`);
    }
    const read = c.reading === undefined ? undefined : reads.get(c.reading);
    const op = c.op === undefined ? undefined : OPS[c.op];
    const value = num(c.value);
    if (read === undefined || op === undefined || value === null) return unsupportedRead(c, ruleIndex);
    if (!used.includes(c.reading!)) used.push(c.reading!);
    const expr = varOf(c.reading!);
    const k = leaves++;
    let limit = value;
    if (read.adjust) {
      const stem = `RULE${ruleIndex + 1}_${c.reading!.replace(".", "_")}`;
      limit = adjustable.some((a) => a.name === stem) ? `${stem}_${k + 1}` : stem;
      adjustable.push({ name: limit, reading: c.reading!, line: `float ${limit} = ${value};  // rule ${ruleIndex + 1} acts when ${c.reading} ${OP_WORDS[c.op!]} this` });
    }
    if (c.for_ms !== undefined) {
      const held = whole(c.for_ms, 0, Number.MAX_SAFE_INTEGER);
      if (held === null) return unsupportedRead(c, ruleIndex);
      leafState.push(`unsigned long igor_since_${k} = 0;`);
      return `igor_held(igor_cmp(${expr}, ${limit}, IGOR_${c.op!.toUpperCase()}), &igor_since_${k}, ${held}UL)`;
    }
    return `igor_cmp(${expr}, ${limit}, IGOR_${c.op!.toUpperCase()})`;
  };
  /** Named blink times, one pair per blink action, and the outputs a rule can blink. */
  const blinkTimes: { stem: string; lines: string[] }[] = [];
  const blinking = new Set<string>();
  const actCode = (cmd: Cmd, ruleIndex: number): string | null => {
    const out = outputs.get(cmd.target);
    if (out === undefined) {
      if (failedRefs.has(cmd.target)) return null;
      problems.push(problem("SKETCH_RULE_UNSUPPORTED", `Rule ${ruleIndex + 1} acts on ${cmd.target}, which this sketch export cannot drive yet. Write that part of the sketch by hand.`, { ref: cmd.target, field: `behavior.rules[${ruleIndex}]` }));
      return null;
    }
    // A blink or beep with no times runs with IGOR's default ones, the same as on the board (blink-default.ts).
    const p = blinkParams(cmd.action, cmd.params) ?? {};
    const badParam = (name: string, [lo, hi]: readonly [number, number]): null => {
      problems.push(problem("SKETCH_RULE_UNSUPPORTED", `Rule ${ruleIndex + 1} asks ${cmd.target} to "${cmd.action}", but its ${name} must be a whole number from ${lo} to ${hi}. Correct the plan, or write that part of the sketch by hand.`, { ref: cmd.target, field: `behavior.rules[${ruleIndex}]` }));
      return null;
    };
    switch (cmd.action) {
      case "on":
        return `igor_out_${cmd.target}.mode = 1;`;
      case "off":
        return `igor_out_${cmd.target}.mode = 0;`;
      case "blink": {
        const onMs = whole(p.on_ms, ...PATTERN_MS);
        const offMs = whole(p.off_ms, ...PATTERN_MS);
        const times = p.count === undefined ? 0 : whole(p.count, ...PATTERN_TIMES);
        if (onMs === null) return badParam("on_ms", PATTERN_MS);
        if (offMs === null) return badParam("off_ms", PATTERN_MS);
        if (times === null) return badParam("count", PATTERN_TIMES);
        // The blink times are named at the top of the sketch, like the thresholds.
        let stem = `RULE${ruleIndex + 1}_${cmd.target}_BLINK`;
        if (blinkTimes.some((b) => b.stem === stem)) stem = `${stem}_${blinkTimes.length + 1}`;
        const whose = (key: string): string => (cmd.params?.[key] === undefined ? "IGOR's default, the plan gives none" : "from the plan");
        blinkTimes.push({
          stem,
          lines: [
            `const unsigned long ${stem}_ON_MS = ${onMs};  // rule ${ruleIndex + 1}: ${cmd.target} blinks, milliseconds on (${whose("on_ms")})`,
            `const unsigned long ${stem}_OFF_MS = ${offMs};  // rule ${ruleIndex + 1}: ${cmd.target} blinks, milliseconds off (${whose("off_ms")})`,
          ],
        });
        blinking.add(cmd.target);
        return `igor_pattern(&igor_out_${cmd.target}, ${stem}_ON_MS, ${stem}_OFF_MS, ${times});`;
      }
      case "beep": {
        const onMs = whole(p.on_ms, ...PATTERN_MS);
        const offMs = whole(p.off_ms, ...PATTERN_MS);
        const times = p.count === undefined ? 0 : whole(p.count, ...PATTERN_TIMES);
        if (onMs === null) return badParam("on_ms", PATTERN_MS);
        if (offMs === null) return badParam("off_ms", PATTERN_MS);
        if (times === null) return badParam("count", PATTERN_TIMES);
        return `igor_pattern(&igor_out_${cmd.target}, ${onMs}, ${offMs}, ${times});`;
      }
      case "mute": {
        const forS = whole(p.for_s, ...MUTE_S);
        if (forS === null) return badParam("for_s", MUTE_S);
        return `igor_out_${cmd.target}.muted_until = (millis() + ${forS * 1000}UL) | 1;`;
      }
      default:
        problems.push(problem("SKETCH_RULE_UNSUPPORTED", `Rule ${ruleIndex + 1} asks ${cmd.target} to "${cmd.action}", which this sketch export cannot write yet.`, { ref: cmd.target, field: `behavior.rules[${ruleIndex}]` }));
        return null;
    }
  };
  if ((plan.behavior?.display ?? []).length > 0) {
    problems.push(problem("SKETCH_RULE_UNSUPPORTED", "This plan shows text on a display, which this sketch export cannot write yet. Write the display code by hand.", { field: "behavior.display" }));
  }
  const ruleBlocks: string[] = [];
  rules.forEach((rule, i) => {
    const cond = condCode(rule.when, i);
    const then = rule.then.map((c) => actCode(c, i));
    const otherwise = (rule.otherwise ?? []).map((c) => actCode(c, i));
    if (cond === null || then.some((x) => x === null) || otherwise.some((x) => x === null)) return;
    const targets = [...new Set([...rule.then, ...(rule.otherwise ?? [])].map((c) => c.target))];
    ruleBlocks.push(
      `    { // rule ${i + 1}`,
      `      int s = ${cond};`,
      `      if (s != igor_rule_state[${i}]) {`,
      `        igor_rule_state[${i}] = s;`,
      `        if (s < 0) { ${targets.map((t) => `igor_out_${t}.mode = 0;`).join(" ")} }  // unknown reading: outputs off`,
      `        else if (s == 1) { ${then.join(" ")} }`,
      `        else { ${otherwise.join(" ")} }`,
      "      }",
      "    }",
    );
  });
  if (problems.length > 0) return { ok: false, problems };

  const sampleMs = plan.behavior?.sample_ms ?? 1000;
  const outList = [...outputs.entries()];
  // Each sample: take every reading the rules use once, so the rules and the Serial line see the same value.
  const sampleLines: string[] = [];
  const printed: string[] = [];
  for (const key of used) {
    const read = reads.get(key)!;
    const raw = `igor_raw_${key.replace(".", "_")}`;
    if (read.rawMv !== null) sampleLines.push(`    float ${raw} = ${read.rawMv};`);
    sampleLines.push(`    float ${varOf(key)} = ${read.expr};`);
    printed.push(`Serial.print("${printed.length > 0 ? " " : ""}${key}="); Serial.print(${varOf(key)}, ${read.decimals});`);
    if (read.rawMv !== null) printed.push(`Serial.print(" raw_mv="); Serial.print(${raw}, 0);`);
  }
  for (const [ref] of outList)
    printed.push(
      blinking.has(ref)
        ? `Serial.print("${printed.length > 0 ? " " : ""}${ref}="); Serial.print(igor_word(&igor_out_${ref}, igor_drive(&igor_out_${ref})));`
        : `Serial.print("${printed.length > 0 ? " " : ""}${ref}="); Serial.print(igor_drive(&igor_out_${ref}) ? "on" : "off");`,
    );
  // What the person must set before the sketch is right for their own part: said at the top, and where the numbers are.
  const calibrated = used.map((key) => ({ key, cal: reads.get(key)!.calibration })).filter((x): x is { key: string; cal: NonNullable<Read["calibration"]> } => x.cal !== null);
  const topNotes: string[] = [
    ...calibrated.map(
      ({ key, cal }) =>
        `// To calibrate: ${key} is unknown, and its rules keep their outputs off, until you replace the four NAN at ${cal.base}_raw_lo with numbers you measure. Watch raw_mv on the Serial Monitor at two known points; the comment there says which number goes where.`,
    ),
    ...adjustable.map(
      (a) => `// To adjust: ${a.name} (search for it) is the plan's starting value, not a measurement of your part. Watch ${a.reading} on the Serial Monitor and set the number for your part.`,
    ),
  ];
  const numbers: string[] = [
    ...calibrated.flatMap(({ cal }) => cal.globals),
    ...(adjustable.length > 0
      ? [
          "// --- numbers to adjust. Each is the plan's starting value, not a measurement of your part. Open the Serial Monitor",
          `// (${SKETCH_BAUD} baud), watch the reading in both states (for example sensor dry and sensor in water) and put a number`,
          "// between the two here. If the project acts the wrong way round, swap IGOR_LT and IGOR_GT in that rule in loop().",
          ...adjustable.map((a) => a.line),
          "",
        ]
      : []),
    ...(blinkTimes.length > 0
      ? ["// --- blink times, in milliseconds. Change them to blink faster or slower.", ...blinkTimes.flatMap((b) => b.lines), ""]
      : []),
  ];
  const notices = calibrated.map(({ cal }) => cal.notice);
  const statusLines = printed.length > 0 ? ["    // one line per sample for the Serial Monitor: the readings the rules use, then each output", ...printed.map((l) => `    ${l}`), "    Serial.println();"] : [];

  const ino: string[] = [
    `// ${planFileStem(plan)}.ino: "${plan.title}", generated by IGOR from the plan and its build guide.`,
    `// plan_hash: ${hash.ok ? hash.hash : "unknown"}`,
    "// IGOR has not compiled this sketch and it has not run on a real board. Compiling it is your hand check.",
    "// Pins come from igor_pins.h, the same pins as the drawing. The parts' demo loops are replaced by the plan's rules.",
    `// Libraries to install first (Arduino IDE, Library Manager): ${libraryNames.length > 0 ? libraryNames.join(", ") : "none"}.`,
    `// Serial Monitor: ${SKETCH_BAUD} baud. Each sample prints one line: the readings the rules use, then the state of each output.`,
    ...topNotes,
    "#include <Arduino.h>",
    ...(outList.length > 0 ? ["#include <driver/gpio.h>"] : []),
    ...(bus !== null ? ["#include <Wire.h>"] : []),
    ...includes.map((i) => `#include <${i}>`),
    '#include "igor_pins.h"',
    "",
    "// One output of the plan. Declared before any function, so the prototypes the Arduino IDE adds can name it.",
    "struct IgorOut { int pin; bool activeHigh; int mode; unsigned long on_ms, off_ms, count, started, muted_until; };",
    "",
    ...globals,
    ...numbers,
    "// --- run-mode helpers (the IGOR firmware's rule semantics, C-08: an unknown reading keeps a rule's outputs off)",
    "enum { IGOR_LT, IGOR_LE, IGOR_GT, IGOR_GE, IGOR_EQ, IGOR_NE };",
    "int igor_cmp(float v, float x, int op) {",
    "  if (isnan(v)) return -1;",
    "  switch (op) { case IGOR_LT: return v < x; case IGOR_LE: return v <= x; case IGOR_GT: return v > x; case IGOR_GE: return v >= x; case IGOR_EQ: return v == x; default: return v != x; }",
    "}",
    "int igor_and(int a, int b) { return (a == 0 || b == 0) ? 0 : ((a < 0 || b < 0) ? -1 : 1); }",
    "int igor_or(int a, int b) { return (a == 1 || b == 1) ? 1 : ((a < 0 || b < 0) ? -1 : 0); }",
    "int igor_held(int s, unsigned long* since, unsigned long ms) {",
    "  if (s != 1) { *since = 0; return s; }",
    "  if (*since == 0) *since = millis() | 1;",
    "  return millis() - *since >= ms ? 1 : 0;",
    "}",
    "float igor_map(float raw, float rlo, float rhi, float olo, float ohi) {",
    "  if (isnan(rlo) || isnan(rhi) || isnan(olo) || isnan(ohi) || rhi == rlo) return NAN;",
    "  return olo + (raw - rlo) * (ohi - olo) / (rhi - rlo);",
    "}",
    "// The inactive level goes into the pin's output register before the pin becomes an output, so a part that is on",
    "// at LOW (a low-trigger buzzer or relay board) stays off at power-up. digitalWrite() cannot do this on its own:",
    "// the ESP32 Arduino core (3.x and later) ignores it on a pin that is not an output yet.",
    "void igor_out_begin(struct IgorOut* o) {",
    "  gpio_set_level((gpio_num_t)o->pin, o->activeHigh ? 0 : 1);",
    "  pinMode(o->pin, OUTPUT);",
    "  digitalWrite(o->pin, o->activeHigh ? LOW : HIGH);",
    "}",
    "void igor_pattern(struct IgorOut* o, unsigned long on_ms, unsigned long off_ms, unsigned long count) { o->mode = 2; o->on_ms = on_ms; o->off_ms = off_ms; o->count = count; o->started = millis(); }",
    "// Writes the pin from the output's mode (0 off, 1 on, 2 pattern, timed with millis(), never delay()). True while it is on.",
    "bool igor_drive(struct IgorOut* o) {",
    "  bool on = o->mode == 1;",
    "  if (o->mode == 2) {",
    "    unsigned long period = o->on_ms + o->off_ms, t = millis() - o->started;",
    "    on = period > 0 && (o->count == 0 || t / period < o->count) && (t % period) < o->on_ms;",
    "  }",
    "  if (o->muted_until != 0 && (long)(millis() - o->muted_until) < 0) on = false;",
    "  digitalWrite(o->pin, on == o->activeHigh ? HIGH : LOW);",
    "  return on;",
    "}",
    ...(blinking.size > 0
      ? [
          "// The output's state for the Serial line: \"blink\" while a blink runs (in its on or its off time), else on or off.",
          "const char* igor_word(struct IgorOut* o, bool on) {",
          "  bool running = o->mode == 2 && (o->count == 0 || (millis() - o->started) / (o->on_ms + o->off_ms) < o->count);",
          "  if (running && !(o->muted_until != 0 && (long)(millis() - o->muted_until) < 0)) return \"blink\";",
          "  return on ? \"on\" : \"off\";",
          "}",
        ]
      : []),
    ...outList.map(([ref, o]) => `IgorOut igor_out_${ref} = { ${o.pin}, ${o.activeHigh ? "true" : "false"}, 0, 0, 0, 0, 0, 0 };  // ${o.name}`),
    ...leafState,
    `int igor_rule_state[${Math.max(1, rules.length)}] = { ${Array.from({ length: Math.max(1, rules.length) }, () => "-2").join(", ")} };`,
    `const unsigned long IGOR_SAMPLE_MS = ${sampleMs};`,
    "unsigned long igor_last_sample = 0;",
    "",
    "void setup() {",
    ...outList.map(([ref], i) => `  igor_out_begin(&igor_out_${ref});${i === 0 ? "  // outputs off first, before anything else" : ""}`),
    `  Serial.begin(${SKETCH_BAUD});`,
    ...(bus !== null ? [`  Wire.begin(${bus.sda}, ${bus.scl});  // the I2C bus, once, for every I2C part`] : []),
    ...setups,
    ...notices,
    "}",
    "",
    "void loop() {",
    "  if (igor_last_sample == 0 || millis() - igor_last_sample >= IGOR_SAMPLE_MS) {",
    "    igor_last_sample = millis() | 1;",
    ...sampleLines,
    ...ruleBlocks,
    ...statusLines,
    "  }",
    ...outList.map(([ref]) => `  igor_drive(&igor_out_${ref});`),
    "}",
    "",
  ];
  return { ok: true, files: { "igor_pins.h": header.join("\n"), [`${planFileStem(plan)}.ino`]: ino.join("\n") } };
}
