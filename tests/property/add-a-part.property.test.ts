/**
 * Spec add-a-part, task 2.3. Property AP7: the hook matches only card files.
 * The matcher is read from the real hook file. The oracle is plain string code.
 */
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { baseContext } from "../../app/check/library";
import { planBuild } from "../../src/planner";
import type { IGORPartCard, IGORPlan } from "../../src/parts";
import type { Library } from "../../src/parts";
import type { RuleContext } from "../../src/rules";
import { PARTS_DOCS } from "../../src/render/generated/library-data";
import { validateDocument } from "../../src/parts/schema/validator";
import { putOnBoard } from "../../src/bridge/board-session";
import { readPinConstants } from "../../src/connect";
import { sketchFor } from "../../src/bridge/sketch";
import { runPlanFor } from "../../src/bridge/run-plan";
import type { PinEcho } from "../../src/bridge/protocol";
import { emptyWorld } from "../../src/bridge/sim-world";
import { checkPlan } from "../../src/rules";
import { planVerdict } from "../../src/render/plan-verdict";
import { sheetPack } from "../../src/sheets/model";
import { connectedRig } from "../helpers/bridge-rig";
import { allowedBoardPins } from "../helpers/own-part-plan";
import { fcParams } from "./helpers/fc-config";
import { loadRealLibrary } from "./helpers/real-library";

const ROOT = path.resolve(__dirname, "../..");
const hookFile = JSON.parse(readFileSync(path.join(ROOT, ".kiro/hooks/validate-part-card-on-save.json"), "utf8")) as {
  hooks: { matcher: string }[];
};
const matcher = new RegExp(hookFile.hooks[0].matcher);

const hasSeparator = (s: string): boolean => s.includes("/") || s.includes("\\");

/** Plain-code rule: directory is data/parts (either separator), name has no separator, name ends in .json. */
function oracle(prefixSegments: string[], seps: string[], sep: string, name: string): boolean {
  const dirOk = prefixSegments.length === 2 && prefixSegments[0] === "data" && prefixSegments[1] === "parts";
  void seps;
  void sep;
  return dirOk && !hasSeparator(name) && name.endsWith(".json") && name.length > ".json".length;
}

const segment = fc.constantFrom("data", "parts", "sub", "src", "plans", "Data", "parts2");
const separator = fc.constantFrom("/", "\\");
const stem = fc.stringMatching(/^[a-z0-9_-]{1,8}$/);
const suffix = fc.constantFrom(".json", ".md", ".jsonl", ".json.bak", ".JSON", "");
// A name may also hold a separator, which makes it a nested path.
const name = fc
  .tuple(fc.option(fc.tuple(stem, separator), { nil: undefined }), stem, suffix)
  .map(([nested, s, suf]) => (nested ? `${nested[0]}${nested[1]}${s}${suf}` : `${s}${suf}`));

describe("AP7: the hook matches only card files", () => {
  it("accepts a path exactly when the directory is data/parts and the name is a .json file with no separator", () => {
    const biasedSegments: fc.Arbitrary<string[]> = fc.oneof(
      fc.constant<string[]>(["data", "parts"]),
      fc.array<string>(segment, { minLength: 1, maxLength: 3 }),
    );
    fc.assert(
      fc.property(
        biasedSegments,
        fc.array(separator, { minLength: 3, maxLength: 3 }),
        separator,
        name,
        (segments, seps, sep, fileName) => {
          const dir = segments.map((s, i) => (i === 0 ? s : seps[i - 1] + s)).join("");
          const full = `${dir}${sep}${fileName}`;
          expect(matcher.test(full), full).toBe(oracle(segments, seps, sep, fileName));
        },
      ),
      fcParams() as fc.Parameters<[string[], string[], string, string]>,
    );
  });

  it("accepts a plain card path with either separator", () => {
    expect(matcher.test("data/parts/led-5mm.json")).toBe(true);
    expect(matcher.test("data\\parts\\led-5mm.json")).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Task 5.1: AP1 to AP4. Spec add-a-part.
// ---------------------------------------------------------------------------

const real = loadRealLibrary();
const PARTS_DIR = path.join(ROOT, "data", "parts");
const cardFiles = readdirSync(PARTS_DIR)
  .filter((f) => f.endsWith(".json"))
  .sort();
const rawCards = cardFiles.map((file) => ({
  file,
  card: JSON.parse(readFileSync(path.join(PARTS_DIR, file), "utf8")) as IGORPartCard,
}));
const NEW_CARDS = ["tilt-switch-sw520d", "flame-sensor-ky026"];

interface TrustLike {
  level: string;
  verified: boolean;
  verified_by: string | null;
  verified_on: string | null;
  hand_checks: { done: boolean; result?: string | null }[];
}

/**
 * Plain-code oracle of the rule in parts-library.md. It answers: may this trust block say verified?
 * Needs level verified, a non-empty name, a date, and every hand check done with a recorded result.
 */
function mayBeVerified(t: TrustLike): boolean {
  const named = typeof t.verified_by === "string" && t.verified_by.trim().length > 0;
  const dated = typeof t.verified_on === "string" && /^\d{4}-\d{2}-\d{2}$/.test(t.verified_on);
  const checks = t.hand_checks.every((h) => h.done === true && typeof h.result === "string" && h.result.trim().length > 0);
  return t.level === "verified" && named && dated && checks;
}

/**
 * Plain-code oracle of what the schema must accept: a block that says verified must pass mayBeVerified;
 * a block that says unverified must not be level verified and must name nobody and have no date.
 */
function oracleAccepts(t: TrustLike): boolean {
  return t.verified
    ? mayBeVerified(t)
    : t.level !== "verified" && t.verified_by === null && t.verified_on === null;
}

describe("AP1: every card is valid and trust-honest", () => {
  it("each file in data/parts validates and its verified flag matches the oracle", () => {
    expect(cardFiles.length).toBeGreaterThanOrEqual(24);
    for (const { file, card } of rawCards) {
      const result = validateDocument(real.validator, "part-card", file, card);
      expect(result.issues, file).toEqual([]);
      const trust = card.trust as unknown as TrustLike;
      expect(trust.verified, file).toBe(mayBeVerified(trust));
      if (!trust.verified) {
        expect(trust.verified_by, file).toBeNull();
        expect(trust.level, file).not.toBe("verified");
      }
    }
  });

  it("the two new cards are unverified and open", () => {
    for (const id of NEW_CARDS) {
      const card = rawCards.find((c) => c.card.id === id)?.card;
      expect(card, id).toBeDefined();
      const trust = card?.trust as unknown as TrustLike;
      expect(trust.verified).toBe(false);
      expect(trust.verified_by).toBeNull();
      expect(trust.hand_checks.length).toBeGreaterThan(0);
      expect(trust.hand_checks.every((h) => h.done === false && (h.result ?? null) === null)).toBe(true);
    }
  });
});

describe("AP2: the schema's trust gate matches the written rule", () => {
  const edit = fc.record({
    cardIndex: fc.nat(rawCards.length - 1),
    verified: fc.boolean(),
    level: fc.constantFrom("verified", "community-tested", "imported"),
    by: fc.constantFrom<string | null>(null, "", "Arun", "A"),
    on: fc.constantFrom<string | null>(null, "2026-12-03"),
    ticks: fc.array(fc.boolean(), { minLength: 12, maxLength: 12 }),
    tickAll: fc.boolean(),
  });

  it("accepts an edited trust block exactly when the oracle does", () => {
    // Include a name and every check ticked often, so verified-true blocks that pass are common, not rare.
    fc.assert(
      fc.property(edit, (e) => {
        const base = rawCards[e.cardIndex]!.card;
        const card = structuredClone(base) as unknown as { trust: TrustLike };
        const t = card.trust;
        t.verified = e.verified;
        t.level = e.level;
        t.verified_by = e.by;
        t.verified_on = e.on;
        t.hand_checks.forEach((h, i) => {
          const done = e.tickAll || e.ticks[i % e.ticks.length]!;
          h.done = done;
          h.result = done ? "measured" : null;
        });
        const accepted = validateDocument(real.validator, "part-card", "edited.json", card).issues.length === 0;
        expect(accepted, JSON.stringify(t)).toBe(oracleAccepts(t));
      }),
      { ...(fcParams() as fc.Parameters<[unknown]>), numRuns: Math.max(1000, fcParams().numRuns ?? 500) },
    );
  });

  it("a fully verified block is accepted and one open check or missing name is refused", () => {
    const card = structuredClone(rawCards[0]!.card) as unknown as { trust: TrustLike };
    const t = card.trust;
    t.verified = true;
    t.level = "verified";
    t.verified_by = "Arun";
    t.verified_on = "2026-12-03";
    t.hand_checks.forEach((h) => {
      h.done = true;
      h.result = "measured";
    });
    expect(validateDocument(real.validator, "part-card", "x.json", card).issues).toEqual([]);
    t.verified_by = "";
    expect(validateDocument(real.validator, "part-card", "x.json", card).issues.length).toBeGreaterThan(0);
  });
});

describe("AP3: card round trip", () => {
  it("every card survives JSON round trip and is present in PARTS_DOCS unchanged", () => {
    const docs = new Map(PARTS_DOCS.map((d) => [d.fileName, d.json]));
    expect(docs.size).toBe(cardFiles.length);
    for (const { file, card } of rawCards) {
      expect(JSON.parse(JSON.stringify(card)), file).toEqual(card);
      expect(docs.has(file), `${file} missing from PARTS_DOCS`).toBe(true);
      expect(docs.get(file), file).toEqual(card);
    }
  });
});

// AP4 ------------------------------------------------------------------------

type Level = IGORPartCard["trust"]["level"];

function contextWith(cardId: string, level: Level): RuleContext {
  const entry = baseContext.library.partCards.get(cardId);
  if (entry === undefined) throw new Error(`card ${cardId} missing`);
  const copy = structuredClone(entry.card);
  copy.trust.level = level;
  const partCards = new Map(baseContext.library.partCards);
  partCards.set(cardId, { ...entry, card: copy });
  return { ...baseContext, library: { ...baseContext.library, partCards } as Library };
}

const tiltPlan = JSON.parse(readFileSync(path.join(ROOT, "data/plans/examples/tilt-light.igor.json"), "utf8")) as IGORPlan;

/** A plan for the flame card: supply on 3V3 and GND, D0 on D27, A0 left unwired, LED on D26 through 220 R. */
const flamePlan = {
  igor_plan: "1.0",
  title: "Flame light",
  description: "A red LED that lights while the flame sensor sees a flame.",
  board: "esp32-devkit-v1-30pin",
  power: { source: "usb" },
  wifi: false,
  parts: [
    { ref: "U1", part: "flame-sensor-ky026", name: "Flame sensor" },
    { ref: "LED1", part: "led-5mm", variant: "red", name: "Flame LED" },
    { ref: "R1", part: "resistor", value: "220R", name: "LED resistor" },
  ],
  connections: [
    { from: "U1.VCC", to: "board.3V3" },
    { from: "U1.GND", to: "board.GND" },
    { from: "U1.DO", to: "board.D27" },
    { from: "board.D26", to: "R1.1" },
    { from: "R1.2", to: "LED1.A" },
    { from: "LED1.K", to: "board.GND" },
  ],
  behavior: {
    summary: "While the sensor sees a flame, the LED is on.",
    sample_ms: 100,
    rules: [
      {
        when: { reading: "U1.flame", op: "eq", value: 1 },
        then: [{ target: "LED1", action: "on" }],
        otherwise: [{ target: "LED1", action: "off" }],
      },
    ],
  },
  source: { kind: "starter", prompt_version: "igor-prompt-1" },
} as unknown as IGORPlan;

/** Gates the guide puts before power, counted by id, for the plan with the card at the given level. */
function unpoweredGates(plan: IGORPlan, cardId: string, level: Level): string[] {
  const built = planBuild(plan, contextWith(cardId, level));
  if (!built.ok) throw new Error(`planBuild failed for ${cardId} at ${level}: ${JSON.stringify(built)}`);
  return built.guide.gates.filter((g) => g.phase === "unpowered").map((g) => g.id);
}

describe("AP4: an unverified card is never cheaper", () => {
  const cases: [string, IGORPlan][] = [
    ["tilt-switch-sw520d", tiltPlan],
    ["flame-sensor-ky026", flamePlan],
  ];
  const levels: Level[] = ["verified", "community-tested", "imported"];

  it("imported has at least the unpowered gates of verified, and all their ids, for both plans", () => {
    const counts = new Map<string, string[]>();
    for (const [id, plan] of cases) for (const level of levels) counts.set(`${id}/${level}`, unpoweredGates(plan, id, level));
    fc.assert(
      fc.property(fc.constantFrom(...cases), fc.constantFrom(...levels), ([id], level) => {
        const imported = counts.get(`${id}/imported`)!;
        const other = counts.get(`${id}/${level}`)!;
        expect(imported.length).toBeGreaterThanOrEqual(other.length);
        expect(other.filter((g) => !imported.includes(g))).toEqual([]);
      }),
      fcParams() as fc.Parameters<[[string, IGORPlan], Level]>,
    );
  });

  it("the plans use the real pins (A0 is unwired in the flame plan)", () => {
    expect(JSON.stringify(flamePlan.connections)).not.toContain("U1.A0");
    expect(unpoweredGates(flamePlan, "flame-sensor-ky026", "imported").length).toBeGreaterThan(0);
  });
});

// ---------------------------------------------------------------------------
// Task 5.2: AP5 and AP6. Spec add-a-part.
// ---------------------------------------------------------------------------

const BOARD_ID = "esp32-devkit-v1-30pin";
const boardProfile = baseContext.library.boardProfiles.get(BOARD_ID)!.board;
const gpioOfLabel = (label: string): number | null => boardProfile.pins.find((p) => p.label === label)?.gpio ?? null;

/** Legal signal pins for a digital input, taken from the profile as allowedBoardPins does. D26 carries the LED. */
const legalPins = allowedBoardPins("digital_out");

function rewired(pin: string): IGORPlan {
  const plan = structuredClone(tiltPlan);
  plan.connections = plan.connections.map((c) => (c.from === "U1.DO" ? { ...c, to: `board.${pin}` } : c)) as IGORPlan["connections"];
  return plan;
}

/** The board pin label U1.DO is wired to in this plan, read from the plan itself. */
function signalLabel(plan: IGORPlan): string {
  for (const c of plan.connections) {
    if (c.from === "U1.DO" && c.to.startsWith("board.")) return c.to.slice(6);
    if (c.to === "U1.DO" && c.from.startsWith("board.")) return c.from.slice(6);
  }
  throw new Error("U1.DO is not wired to a board pin");
}

const sortEcho = (p: readonly PinEcho[]) => [...p].sort((a, b) => `${a.ref}.${a.role}`.localeCompare(`${b.ref}.${b.role}`));

/** Everything AP5 asserts for one pin. The pin is read from the plan after IGOR's accepted fixes. */
function checkAp5(pin: string): void {
  const verdict = planVerdict(rewired(pin), baseContext);
  const fixed = verdict.plan;
  // No blocker is left once IGOR's own fixes are accepted.
  expect(verdict.open, `${pin}: ${JSON.stringify(verdict.check.problems.map((p) => p.code))}`).toBe(0);
  expect(checkPlan(fixed, baseContext).problems.filter((p) => p.severity === "blocker"), pin).toEqual([]);

  const pack = sheetPack(`tilt-${pin}`, fixed, baseContext);
  expect(pack.ok, pin).toBe(true);

  const built = planBuild(fixed, baseContext);
  expect(built.ok, `${pin} planBuild`).toBe(true);
  if (!built.ok) return;
  const sketch = sketchFor(fixed, built.guide, baseContext.library, boardProfile);
  expect(sketch.ok, `${pin} sketchFor ${JSON.stringify(sketch.ok ? "" : sketch.problems)}`).toBe(true);
  if (!sketch.ok) return;
  const parsed = readPinConstants(sketch.files["igor_pins.h"]);
  expect(parsed.ok, pin).toBe(true);
  if (!parsed.ok) return;

  // Oracle: the GPIOs of the board pins the fixed plan's own connections name.
  const planGpios = new Set<number>();
  for (const c of fixed.connections) {
    for (const end of [c.from, c.to]) {
      if (end.startsWith("board.")) {
        const g = gpioOfLabel(end.slice(6));
        if (g !== null) planGpios.add(g);
      }
    }
  }
  const u1 = parsed.pins.filter((p) => p.ref === "U1" && p.pin === "DO");
  expect(u1.map((p) => p.gpio), pin).toEqual([gpioOfLabel(signalLabel(fixed))]);
  for (const p of parsed.pins) expect(planGpios.has(p.gpio), `${pin} ${p.ref}.${p.pin} GPIO${p.gpio}`).toBe(true);
}

async function checkAp6(pin: string): Promise<void> {
  const fixed = planVerdict(rewired(pin), baseContext).plan;
  const run = runPlanFor(fixed, baseContext);
  expect(run.ok, `${pin} runPlanFor`).toBe(true);
  if (!run.ok) return;
  const { api, sim } = await connectedRig({ world: emptyWorld() });
  expect(await putOnBoard(api, run), pin).toEqual({ status: "running" });
  expect(sim.currentMode).toBe("run");
  const got = await api.config_get({});
  expect(got.ok && sortEcho(got.res.pins_echo)).toEqual(sortEcho(run.expected.pins));
  const pack = sheetPack(`tilt-${pin}`, fixed, baseContext);
  expect(pack.ok).toBe(true);
  if (!pack.ok) return;
  const used = new Set(pack.pack.boardPins.filter((b) => b.used && b.gpio !== null).map((b) => b.gpio));
  for (const e of run.expected.pins) expect(used.has(e.gpio), `${pin} ${e.ref}.${e.role} GPIO${e.gpio}`).toBe(true);
}

describe("AP5: the example plan holds on any legal pin", () => {
  it("the profile offers legal pins", () => {
    expect(legalPins.length).toBeGreaterThan(3);
    expect(legalPins).toContain("D27");
  });

  it("the plan as written (D27) checks, sheets and exports a sketch with D27's GPIO", () => {
    checkAp5("D27");
    const fixed = planVerdict(tiltPlan, baseContext).plan;
    expect(signalLabel(fixed)).toBe("D27");
  });

  it("any legal pin: no blocker after fixes, sheets ok, sketch pins equal the plan's GPIOs", { timeout: 120_000 }, () => {
    // The pin set is small (about a dozen labels), so constantFrom over the real list covers it.
    fc.assert(
      fc.property(fc.constantFrom(...legalPins), (pin) => checkAp5(pin)),
      { ...(fcParams() as fc.Parameters<[string]>), numRuns: 100 },
    );
  });
});

describe("AP6: Put it on my board reaches run mode with the sheets' pins", () => {
  it("the plan as written (D27)", { timeout: 60_000 }, async () => {
    await checkAp6("D27");
  });

  it("any legal pin", { timeout: 120_000 }, async () => {
    // Small pin set, so constantFrom over the real list covers it.
    await fc.assert(
      fc.asyncProperty(fc.constantFrom(...legalPins), (pin) => checkAp6(pin)),
      { ...(fcParams() as fc.Parameters<[string]>), numRuns: 100 },
    );
  });
});
