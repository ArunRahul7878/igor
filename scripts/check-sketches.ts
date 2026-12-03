/**
 * Generates the Arduino sketch (src/bridge/sketch.ts) for every example plan and for
 * one own-part plan, in both shapes (the two files, and the one-file download of
 * src/bridge/sketch-single.ts), plus each part card's own demo (its globals, setup and loop as
 * the card gives them), then syntax-checks each with g++ against the small stub headers
 * in scripts/sketch-stubs/. A fast guard against a card snippet or a generator change
 * that no longer compiles. It is NOT the ESP32 compiler: the stubs only declare the
 * calls the sketches use, so a pass here means "the C++ is well formed and every call
 * exists with these argument types", not "it links for an ESP32".
 *
 * Usage:
 *   npm run check:sketches                     generate + stub check (skipped with a message when g++ is missing)
 *   npm run check:sketches -- --out <dir>      also write <dir>/<stem>/<stem>.ino and igor_pins.h (the one-file
 *                                              downloads under <dir>/one-file/<stem>/), ready for
 *                                              `arduino-cli compile --fqbn esp32:esp32:esp32doit-devkit-v1 <dir>/<stem>`
 *
 * Plans are prepared the way the guided build does (app/build/build-page.tsx): the
 * card's default version where the plan names none, IGOR's fixes accepted, `planBuild`.
 */
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { context } from "../app/check/library";
import { sketchFor } from "../src/bridge";
import { sketchDownloadFor } from "../src/bridge/sketch-single";
import { checkSketch, mapSketchToCard, mergeLibrary, readPastedSketch } from "../src/ownparts";
import type { PartSketch } from "../src/ownparts";
import type { IGORPlan } from "../src/parts";
import { planBuild } from "../src/planner";
import { planVerdict } from "../src/render/plan-verdict";
import type { RuleContext } from "../src/rules";

const ROOT = resolve(__dirname, "..");
const EXAMPLES_DIR = join(ROOT, "data/plans/examples");
const STUBS_DIR = join(ROOT, "scripts/sketch-stubs");

export interface SketchTarget {
  name: string;
  plan: IGORPlan;
  context: RuleContext;
}

export type GeneratedSketch =
  | { name: string; ok: true; stem: string; files: Record<string, string>; folder?: string }
  | { name: string; ok: false; reason: string };

/** The own-part plan: a 3-pin analog water level sensor described by a Part Sketch, a low-trigger buzzer module and an LED. */
export function ownPartTarget(): SketchTarget {
  const partSketch = {
    igor_part: "1.0",
    name: "Water level sensor",
    printed: ["S + -"],
    body_colour: "#9b2c2c",
    size_mm: { w: 62, h: 20 },
    pins: [
      { label: "S", role: "analog_out" },
      { label: "+", role: "power" },
      { label: "-", role: "ground" },
    ],
    supply: { min_v: 3.3, max_v: 5 },
    output_level: "follows_supply",
    current_ma: 20,
    i2c_address: null,
    notes: ["S gives a higher voltage the more of the striped area is under water."],
  };
  const read = readPastedSketch(JSON.stringify(partSketch), context.validator);
  if (!read.ok) throw new Error("own-part sketch: not readable");
  const checked = checkSketch(read.sketch, context.validator);
  if (!checked.ok) throw new Error("own-part sketch: refused by the checker");
  const card = mapSketchToCard({ sketch: checked.sketch as PartSketch, draftedOn: "2026-12-01", takenIds: new Set(context.library.partCards.keys()) });
  const library = mergeLibrary(context.library, [card], context.validator);
  const plan = {
    igor_plan: "1.0",
    title: "Water level checker",
    board: "esp32-devkit-v1-30pin",
    power: { source: "usb" },
    wifi: false,
    parts: [
      { ref: "U1", part: card.id, name: "Water level sensor" },
      { ref: "BZ1", part: "active-buzzer", variant: "module-low-trigger", name: "Buzzer" },
      { ref: "LED1", part: "led-5mm", variant: "red", name: "Water LED" },
      { ref: "R1", part: "resistor", value: "220R", name: "LED resistor" },
    ],
    connections: [
      { from: "U1.+", to: "board.3V3" },
      { from: "U1.-", to: "board.GND" },
      { from: "U1.S", to: "board.D34" },
      { from: "BZ1.VCC", to: "board.3V3" },
      { from: "BZ1.GND", to: "board.GND" },
      { from: "board.D25", to: "BZ1.IO" },
      { from: "board.D26", to: "R1.1" },
      { from: "R1.2", to: "LED1.A" },
      { from: "LED1.K", to: "board.GND" },
    ],
    behavior: {
      summary: "Buzz when there is no water. Turn the LED on when water is detected.",
      sample_ms: 500,
      rules: [
        {
          when: { reading: "U1.level_mv", op: "gt", value: 1000 },
          then: [{ target: "LED1", action: "on" }, { target: "BZ1", action: "off" }],
          otherwise: [{ target: "LED1", action: "off" }, { target: "BZ1", action: "on" }],
        },
      ],
    },
    source: { kind: "ai-chat" },
  } as unknown as IGORPlan;
  return { name: "own-part-water-level", plan, context: { library, validator: context.validator } };
}

/** The owner's plan of 3 Dec 2026: the water-level fixture with "otherwise LED1 blink" and no blink times. */
export function blinkTarget(): SketchTarget {
  const plan = JSON.parse(readFileSync(join(ROOT, "tests/fixtures/water-level-led.igor.json"), "utf8")) as IGORPlan;
  (plan.behavior!.rules![0] as unknown as { otherwise: unknown[] }).otherwise = [{ target: "LED1", action: "blink" }];
  return { name: "water-level-blink", plan, context };
}

/** A rule that joins two conditions: light under 1200 mV and the button pressed ("all"), and the same with "any". */
export function allAnyTargets(): SketchTarget[] {
  const plan = JSON.parse(readFileSync(join(ROOT, "tests/fixtures/light-and-button.igor.json"), "utf8")) as IGORPlan;
  const any = structuredClone(plan);
  const rule = any.behavior!.rules![0] as unknown as { when: { all?: unknown[]; any?: unknown[] } };
  rule.when = { any: rule.when.all };
  return [
    { name: "light-and-button-all", plan, context },
    { name: "light-or-button-any", plan: { ...any, title: "LED on when it is dark or the button is pressed" }, context },
  ];
}

export function exampleTargets(): SketchTarget[] {
  return readdirSync(EXAMPLES_DIR)
    .filter((f) => f.endsWith(".igor.json"))
    .sort()
    .map((f) => ({ name: f.replace(/\.igor\.json$/, ""), plan: JSON.parse(readFileSync(join(EXAMPLES_DIR, f), "utf8")) as IGORPlan, context }));
}

/** The sketches for one plan, prepared the way the guided build prepares it: the two files, then the one-file download. */
export function generate(target: SketchTarget): GeneratedSketch[] {
  const two = generateTwoFiles(target);
  if (!two.ok) return [two];
  const { name, context: ctx } = target;
  const fixed = preparedPlan(target);
  const built = planBuild(fixed, ctx);
  const profile = ctx.library.boardProfiles.get(fixed.board)!.board;
  const one = sketchDownloadFor(fixed, built.ok ? built.guide : null, ctx.library, profile);
  if (!one.ok) return [two, { name: `${name} (one file)`, ok: false, reason: `no download: ${one.reason}` }];
  const stem = one.fileName.replace(/\.ino$/, "");
  return [two, { name: `${name} (one file)`, ok: true, stem, files: { [one.fileName]: one.text }, folder: join("one-file", stem) }];
}

function preparedPlan(target: SketchTarget): IGORPlan {
  const plan = structuredClone(target.plan);
  for (const p of plan.parts) {
    const card = target.context.library.partCards.get(p.part)?.card;
    if (p.variant === undefined && (card?.variants?.length ?? 0) > 1) p.variant = card?.variants?.find((v) => v.default === true)?.id;
  }
  return planVerdict(plan, target.context).plan;
}

function generateTwoFiles(target: SketchTarget): GeneratedSketch {
  const { name, context: ctx } = target;
  const fixed = preparedPlan(target);
  const built = planBuild(fixed, ctx);
  if (!built.ok) return { name, ok: false, reason: `no build guide (${built.codes.join(", ")})` };
  const profile = ctx.library.boardProfiles.get(fixed.board)?.board;
  if (profile === undefined) return { name, ok: false, reason: `unknown board ${fixed.board}` };
  const sketch = sketchFor(fixed, built.guide, ctx.library, profile);
  if (!sketch.ok) return { name, ok: false, reason: `no sketch: ${sketch.problems.map((p) => `${p.code}: ${p.sentence}`).join(" | ")}` };
  const ino = Object.keys(sketch.files).find((f) => f.endsWith(".ino"))!;
  return { name, ok: true, stem: ino.replace(/\.ino$/, ""), files: sketch.files };
}

/**
 * One demo sketch per card (and per variant with code of its own): globals, setup and loop
 * exactly as the card gives them, on stand-in pins. This reaches the cards no example plan
 * gets a sketch for (servo, load cell amplifier, display, ultrasonic).
 */
export function cardDemos(): GeneratedSketch[] {
  const pool = [25, 26, 27, 32, 33, 18, 19, 23];
  const demos: GeneratedSketch[] = [];
  const ids = [...context.library.partCards.keys()].sort();
  for (const id of ids) {
    const card = context.library.partCards.get(id)!.card;
    const codes: { name: string; code: NonNullable<typeof card.code> }[] = [];
    if (card.code !== null && card.code !== undefined) codes.push({ name: id, code: card.code });
    for (const v of card.variants ?? []) if (v.code !== null && v.code !== undefined) codes.push({ name: `${id}-${v.id}`, code: v.code });
    for (const { name, code } of codes) {
      const pins = new Map<string, number>();
      const fill = (text: string | undefined): string =>
        (text ?? "")
          .replace(/\{\{\s*pin\.([^}\s]+)\s*\}\}/g, (_m, pin: string) => {
            if (!pins.has(pin)) pins.set(pin, pin === "SDA" ? 21 : pin === "SCL" ? 22 : pool[pins.size % pool.length]!);
            return `${pins.get(pin)}`;
          })
          .replace(/\{\{\s*ref\s*\}\}/g, "U1");
      const snip = code.snippet as { globals?: string; setup?: string; loop?: string };
      const indent = (text: string): string[] => (text === "" ? [] : text.split("\n").map((l) => `  ${l}`));
      const stem = `card-${name}`.replace(/[^a-z0-9]+/g, "-");
      const ino = [
        `// ${stem}.ino: the demo code of card ${name}, as the card gives it. Written by scripts/check-sketches.ts.`,
        "#include <Arduino.h>",
        ...(code.library !== null && code.library !== undefined ? [`#include <${code.library.include}>`] : []),
        "",
        fill(snip.globals),
        "",
        "void setup() {",
        "  Serial.begin(115200);",
        ...indent(fill(snip.setup)),
        "}",
        "",
        "void loop() {",
        ...indent(fill(snip.loop)),
        "}",
        "",
      ].join("\n");
      demos.push({ name: `card ${name}`, ok: true, stem, files: { [`${stem}.ino`]: ino } });
    }
  }
  return demos;
}

function hasGpp(): boolean {
  return spawnSync("g++", ["--version"], { encoding: "utf8" }).status === 0;
}

/**
 * What the Arduino IDE does to an .ino before it compiles it: a prototype for every function, written
 * above the first function. A sketch that names its own type in a function's parameters only compiles
 * when the type is declared above that point; plain g++ on the .ino would not notice. `#line` keeps
 * the compiler's line numbers those of the .ino.
 */
export function withPrototypes(ino: string, fileName: string): string {
  const lines = ino.split("\n");
  const definition = /^(?!(?:struct|enum|class|union|typedef|namespace|if|for|while|switch|else|return)\b)([A-Za-z_][\w:<>,*& ]*?[\s*&])(\w+)\s*\(([^()]*)\)\s*\{/;
  const prototypes: string[] = [];
  let first = -1;
  lines.forEach((line, i) => {
    const m = definition.exec(line);
    if (m === null) return;
    if (first < 0) first = i;
    prototypes.push(`${m[1]!.trim()} ${m[2]}(${m[3]});`);
  });
  if (first < 0) return ino;
  return [`#line 1 "${fileName}"`, ...lines.slice(0, first), ...prototypes, `#line ${first + 1} "${fileName}"`, ...lines.slice(first)].join("\n");
}

/** Syntax-only compile of one sketch folder against the stub headers. Returns the compiler's complaints, "" when clean. */
function stubCheck(dir: string, stem: string, scratch: string): string {
  const cpp = join(scratch, `${stem}.ino.cpp`);
  writeFileSync(cpp, withPrototypes(readFileSync(join(dir, `${stem}.ino`), "utf8"), `${stem}.ino`), "utf8");
  const r = spawnSync("g++", ["-std=gnu++17", "-fsyntax-only", "-Wall", "-Wextra", "-Werror=return-type", "-I", STUBS_DIR, "-I", dir, cpp], { encoding: "utf8" });
  return r.status === 0 ? "" : `${r.stdout}${r.stderr}`.trim();
}

function main(): void {
  const args = process.argv.slice(2);
  const outAt = args.indexOf("--out");
  const keep = outAt >= 0 && args[outAt + 1] !== undefined;
  const scratch = mkdtempSync(join(tmpdir(), "igor-sketches-"));
  const outDir = keep ? resolve(args[outAt + 1]!) : join(scratch, "sketches");
  const gpp = hasGpp();
  if (!gpp) console.log("check:sketches: g++ is not installed, so the stub syntax check is SKIPPED. The sketches are still generated.");

  let failed = 0;
  let written = 0;
  const all = [...[...exampleTargets(), ownPartTarget(), blinkTarget(), ...allAnyTargets()].flatMap((t) => generate(t)), ...cardDemos()];
  for (const g of all) {
    if (!g.ok) {
      // A plan the export refuses is not a failure of this check: it writes no files (fail closed).
      console.log(`  --    ${g.name}: ${g.reason}`);
      continue;
    }
    const dir = join(outDir, g.folder ?? g.stem);
    mkdirSync(dir, { recursive: true });
    for (const [file, text] of Object.entries(g.files)) writeFileSync(join(dir, file), text, "utf8");
    written += 1;
    if (!gpp) {
      console.log(`  made  ${g.name}: ${g.stem}.ino`);
      continue;
    }
    const complaints = stubCheck(dir, g.stem, scratch);
    if (complaints === "") console.log(`  ok    ${g.name}: ${g.stem}.ino`);
    else {
      failed += 1;
      console.log(`  FAIL  ${g.name}: ${g.stem}.ino\n${complaints}`);
    }
  }
  if (keep) console.log(`check:sketches: ${written} sketch folders written under ${outDir}`);
  rmSync(scratch, { recursive: true, force: true });
  if (failed > 0) {
    console.log(`check:sketches: ${failed} sketch(es) do not pass the stub syntax check.`);
    process.exit(1);
  }
  console.log(gpp ? "check:sketches: every generated sketch passes the stub syntax check (not an ESP32 compile)." : "check:sketches: generated only.");
}

if (require.main === module) main();
