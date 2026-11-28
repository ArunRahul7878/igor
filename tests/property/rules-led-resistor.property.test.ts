import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { IGORPartCard, IGORPlan } from "../../src/parts";
import { checkPlan } from "../../src/rules";
import type { CheckResult, Problem } from "../../src/rules/types";
import { fcParams } from "./helpers/fc-config";
import { loadRealLibrary } from "./helpers/real-library";

// Feature: rules-and-recipes, Property 10: LED resistor sizing holds at every corner
/**
 * **Validates: Requirements 8.3**
 *
 * For every LED circuit (driving source, LED colour, resistor value and tolerance, resistor on
 * the anode or cathode side, or no resistor at all):
 *  - if the current exceeds `design_limit_ma` at ANY corner, `checkPlan` returns a blocker
 *    `SERIES_RESISTOR_MISSING`; if it never does, it returns none;
 *  - when that blocker carries a fix, applying the fix gives a circuit whose current is within
 *    `design_limit_ma` at EVERY corner, and which no longer has the blocker.
 *
 * Oracle: written here, with plain loops over the corners (source at its max, LED forward
 * voltage at its min, every resistor at value x (1 - tolerance)). The loop below visits all
 * eight corner combinations of (source, Vf, resistors) and takes the largest current. It never imports
 * `src/rules/corners.ts`, `interval.ts` or `worst-case.ts`. Limits and ranges are read from the
 * board JSON and the card JSON.
 *
 * Driving voltage per source: a GPIO can output at most the 3V3 rail maximum (the pin is
 * supplied from it); 3V3 and VIN use their own rail maximum.
 * `applyOps` is a small applier for the four patch operations a fix uses; `applyFixes` in
 * `src/rules` is still a skeleton in this group.
 */

const real = loadRealLibrary();
const board = real.boards[0];
const context = { library: real.library, validator: real.validator };
const LIMIT_MA = board.gpio_electrical.design_limit_ma;
/** Currents this close to the limit are not asserted on (rounding toward safety). */
const BAND_MA = 0.01;

function card(id: string): IGORPartCard {
  const found = real.library.partCards.get(id)?.card;
  if (found === undefined) throw new Error(`no card ${id}`);
  return found;
}
const led = card("led-5mm");
const resistor = card("resistor");

function rail(name: "3V3" | "5V"): { pin: string; max_v: number } {
  const r = board.power.rails.find((x) => x.provides === name);
  if (r === undefined) throw new Error(`no rail ${name}`);
  return { pin: r.pin, max_v: r.max_v };
}

type Source = "gpio" | "3v3" | "vin";
const SOURCES: Source[] = ["gpio", "3v3", "vin"];
const GPIO_LABEL = "D18";

function sourceLabel(s: Source): string {
  return s === "gpio" ? GPIO_LABEL : s === "3v3" ? rail("3V3").pin : rail("5V").pin;
}
function sourceMaxV(s: Source): number {
  return s === "vin" ? rail("5V").max_v : rail("3V3").max_v;
}

const LED_VARIANTS = (led.variants ?? []).map((v) => v.id);
const R_VARIANTS = (resistor.variants ?? []).map((v) => v.id);
const VALUES = ["10R", "22R", "47R", "68R", "100R", "150R", "180R", "220R", "330R", "470R", "680R", "1k", "2.2k", "10k"];

/** Own parser: 220R, 2.2k, 4k7. */
function ohms(text: string): number {
  const simple = /^(\d+(?:\.\d+)?)(R|k|M)$/.exec(text);
  const mult = { R: 1, k: 1e3, M: 1e6 } as const;
  if (simple !== null) return Number(simple[1]) * mult[simple[2] as "R" | "k" | "M"];
  const split = /^(\d+)(R|k|M)(\d+)$/.exec(text);
  if (split === null) throw new Error(`cannot parse ${text}`);
  return Number(`${split[1]}.${split[3]}`) * mult[split[2] as "R" | "k" | "M"];
}

function vfMin(variantId: string | undefined): number {
  const v = led.variants?.find((x) => x.id === (variantId ?? led.variants?.find((y) => y.default === true)?.id));
  const override = (v?.interface as { forward_voltage_v?: { min: number } } | undefined)?.forward_voltage_v;
  if (override !== undefined) return override.min;
  if (led.interface.type !== "load" || led.interface.forward_voltage_v == null) throw new Error("no vf");
  return led.interface.forward_voltage_v.min;
}

function vfMax(variantId: string | undefined): number {
  const v = led.variants?.find((x) => x.id === (variantId ?? led.variants?.find((y) => y.default === true)?.id));
  const override = (v?.interface as { forward_voltage_v?: { max: number } } | undefined)?.forward_voltage_v;
  if (override !== undefined) return override.max;
  if (led.interface.type !== "load" || led.interface.forward_voltage_v == null) throw new Error("no vf");
  return led.interface.forward_voltage_v.max;
}

function tolPct(variantId: string | undefined): number {
  const v = resistor.variants?.find((x) => x.id === variantId);
  const override = (v?.interface as { tolerance_pct?: number } | undefined)?.tolerance_pct;
  if (override !== undefined) return override;
  if (resistor.interface.type !== "passive" || resistor.interface.tolerance_pct === undefined) throw new Error("no tol");
  return resistor.interface.tolerance_pct;
}

interface Part {
  ref: string;
  part: string;
  variant?: string;
  value?: string;
}

/** Worst current in mA over all corners, or Infinity with no resistor. */
function worstMa(sourceV: number, ledVariant: string | undefined, resistors: Part[]): number {
  const vfRange = [vfMin(ledVariant), vfMax(ledVariant)];
  let worst = -Infinity;
  // Every corner: source at min and max, Vf at min and max, all resistors at -tol or all at +tol.
  for (const v of [0, sourceV]) {
    for (const vf of vfRange) {
      for (const sign of [-1, 1]) {
        let r = 0;
        for (const p of resistors) r += ohms(p.value ?? "0R") * (1 + (sign * tolPct(p.variant)) / 100);
        const ma = r <= 0 ? Infinity : (Math.max(v - vf, 0) * 1000) / r;
        worst = Math.max(worst, ma);
      }
    }
  }
  return worst;
}

interface Scenario {
  source: Source;
  ledVariant: string;
  resistor: { value: string; variant: string; side: "anode" | "cathode" } | null;
}

function build(s: Scenario): IGORPlan {
  const src = `board.${sourceLabel(s.source)}`;
  const parts: Part[] = [{ ref: "LED1", part: "led-5mm", variant: s.ledVariant }];
  let connections: Array<[string, string]>;
  if (s.resistor === null) {
    connections = [
      [src, "LED1.A"],
      ["LED1.K", "board.GND"],
    ];
  } else {
    parts.push({ ref: "R1", part: "resistor", variant: s.resistor.variant, value: s.resistor.value });
    connections =
      s.resistor.side === "anode"
        ? [
            [src, "R1.1"],
            ["R1.2", "LED1.A"],
            ["LED1.K", "board.GND"],
          ]
        : [
            [src, "LED1.A"],
            ["LED1.K", "R1.1"],
            ["R1.2", "board.GND"],
          ];
  }
  return {
    igor_plan: "1.0",
    title: "LED sizing",
    board: board.id,
    power: { source: "usb" },
    wifi: false,
    parts,
    connections: connections.map(([from, to]) => ({ from, to })),
    source: { kind: "human" },
  } as unknown as IGORPlan;
}

const arbScenario: fc.Arbitrary<Scenario> = fc.record({
  source: fc.constantFrom(...SOURCES),
  ledVariant: fc.constantFrom(...LED_VARIANTS),
  resistor: fc.option(
    fc.record({
      value: fc.constantFrom(...VALUES),
      variant: fc.constantFrom(...R_VARIANTS),
      side: fc.constantFrom("anode" as const, "cathode" as const),
    }),
    { freq: 5, nil: null },
  ),
});

function blockers(result: CheckResult): Problem[] {
  return result.problems.filter((p) => p.code === "SERIES_RESISTOR_MISSING" && p.severity === "blocker");
}

/** Apply the four operations an LED-resistor fix uses. Connection indexes refer to the original plan. */
function applyOps(plan: IGORPlan, fix: NonNullable<Problem["fix"]>): IGORPlan {
  const parts = structuredClone(plan.parts) as unknown as Part[];
  const connections = structuredClone(plan.connections) as Array<{ from: string; to: string }>;
  const added: Array<{ from: string; to: string }> = [];
  for (const op of fix.ops as unknown as Array<Record<string, unknown>>) {
    if (op.op === "add-part") parts.push(op.part as Part);
    else if (op.op === "add-connection") added.push({ from: op.from as string, to: op.to as string });
    else if (op.op === "move-end") connections[op.connection as number][op.end as "from" | "to"] = op.to as string;
    else if (op.op === "set-value") {
      const p = parts.find((x) => x.ref === op.ref);
      if (p === undefined) throw new Error(`set-value on missing ${String(op.ref)}`);
      p.value = op.value as string;
    } else throw new Error(`unexpected op ${String(op.op)}`);
  }
  return { ...plan, parts, connections: [...connections, ...added] } as unknown as IGORPlan;
}

describe("Property 10: LED resistor sizing holds at every corner", () => {
  it("the cards and board have the numbers the oracle reads", () => {
    expect(LIMIT_MA).toBe(12);
    expect(LED_VARIANTS.length).toBeGreaterThan(1);
    expect(R_VARIANTS.length).toBeGreaterThan(1);
    expect(sourceMaxV("vin")).toBeGreaterThan(sourceMaxV("3v3"));
  });

  it(
    "over the limit at any corner gives a blocker; within it gives none; an offered fix is safe at every corner",
    { timeout: 60000 },
    () => {
      fc.assert(
        fc.property(arbScenario, (s) => {
          const plan = build(s);
          const parts = plan.parts as unknown as Part[];
          const resistors = parts.filter((p) => p.part === "resistor");
          const ma = worstMa(sourceMaxV(s.source), s.ledVariant, resistors);
          fc.pre(Math.abs(ma - LIMIT_MA) > BAND_MA);

          const result = checkPlan(plan, context);
          const found = blockers(result);

          if (ma > LIMIT_MA) {
            expect(found.length).toBeGreaterThan(0);
            expect(result.buildable).toBe(false);
            if (s.resistor === null) {
              // Nothing in series: a fix that inserts one is required (8.2) and must be safe.
              expect(found.some((p) => p.fix !== null)).toBe(true);
            }
            for (const problem of found) {
              if (problem.fix === null) continue;
              const fixed = applyOps(plan, problem.fix);
              const fixedParts = fixed.parts as unknown as Part[];
              const fixedMa = worstMa(
                sourceMaxV(s.source),
                s.ledVariant,
                fixedParts.filter((p) => p.part === "resistor"),
              );
              expect(fixedMa).toBeLessThanOrEqual(LIMIT_MA + BAND_MA);
              expect(blockers(checkPlan(fixed, context))).toHaveLength(0);
            }
          } else {
            expect(found).toHaveLength(0);
          }
        }),
        fcParams(),
      );
    },
  );
});
