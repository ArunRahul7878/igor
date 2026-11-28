import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { IGORPartCard, IGORPlan } from "../../src/parts";
import { applyFixes, checkPlan } from "../../src/rules";
import type { CheckResult, Fix } from "../../src/rules/types";
import { arbFault, arbRulePlan } from "./arbitraries/rule-plan";
import { fcParams } from "./helpers/fc-config";
import { loadRealLibrary } from "./helpers/real-library";

// Feature: rules-and-recipes, Property 12: P4, offered fixes never violate a safety limit
/**
 * **Validates: Requirements 13.9, 17.14**
 *
 * P4, fix half. For every generated plan (valid plans with one injected fault, plus targeted
 * circuits that need a divider, an LED resistor or a pull-up), every fix that `checkPlan`
 * offers is applied alone with `applyFixes`. Every resistor the fix inserted is then checked
 * at every tolerance corner:
 *  - voltage: a board GPIO net that an inserted resistor touches must stay within
 *    [abs_min_v, abs_max_v] (Millman sum over the resistors that join the net to a source:
 *    rail at min or max, or a driven part output at 0 or its high level);
 *  - current: an LED whose series path contains an inserted resistor must stay at or below
 *    `design_limit_ma` (source at its max, forward voltage at its min, resistors at -tol).
 *
 * Oracle: this file only. A union-find over connections, plain bitmask loops over every
 * corner, limits read from the board JSON and card JSON. It never imports `corners.ts`,
 * `interval.ts`, `worst-case.ts` or the analyzer. Inserted parts that are not resistors
 * (level shifter, transistor, diode, capacitor) carry no electrical limit this oracle can
 * compute independently; they are counted but not judged.
 */

const real = loadRealLibrary();
const board = real.boards[0];
const context = { library: real.library, validator: real.validator };
const ABS_MAX_V = board.gpio_electrical.abs_max_v;
const ABS_MIN_V = board.gpio_electrical.abs_min_v ?? -0.3; // electrical-safety.md hard limit if the profile omits it
const LIMIT_MA = board.gpio_electrical.design_limit_ma;
/** Slack so an exact-boundary corner is never asserted on (rounding toward safety). */
const EPS_V = 1e-6;
const EPS_MA = 1e-6;

function card(id: string): IGORPartCard {
  const found = real.library.partCards.get(id)?.card;
  if (found === undefined) throw new Error(`no card ${id}`);
  return found;
}
const resistor = card("resistor");
const led = card("led-5mm");

function rail(name: "3V3" | "5V"): { pin: string; min_v: number; max_v: number } {
  const r = board.power.rails.find((x) => x.provides === name);
  if (r === undefined) throw new Error(`no rail ${name}`);
  return r;
}

/** Own parser: 220R, 2.2k, 4k7. Returns undefined for anything else. */
function ohms(text: string | undefined): number | undefined {
  if (text === undefined) return undefined;
  const mult = { R: 1, k: 1e3, M: 1e6 } as const;
  const simple = /^(\d+(?:\.\d+)?)(R|k|M)$/.exec(text);
  if (simple !== null) return Number(simple[1]) * mult[simple[2] as "R" | "k" | "M"];
  const split = /^(\d+)(R|k|M)(\d+)$/.exec(text);
  if (split === null) return undefined;
  return Number(`${split[1]}.${split[3]}`) * mult[split[2] as "R" | "k" | "M"];
}

function tolPct(variantId: string | undefined): number {
  const v = resistor.variants?.find((x) => x.id === variantId);
  const override = (v?.interface as { tolerance_pct?: number } | undefined)?.tolerance_pct;
  if (override !== undefined) return override;
  if (resistor.interface.type !== "passive" || resistor.interface.tolerance_pct === undefined) {
    throw new Error("resistor card has no tolerance_pct");
  }
  return resistor.interface.tolerance_pct;
}

function ledVfMin(variantId: string | undefined): number {
  const id = variantId ?? led.variants?.find((y) => y.default === true)?.id;
  const v = led.variants?.find((x) => x.id === id);
  const override = (v?.interface as { forward_voltage_v?: { min: number } } | undefined)?.forward_voltage_v;
  if (override !== undefined) return override.min;
  if (led.interface.type !== "load" || led.interface.forward_voltage_v == null) throw new Error("no vf");
  return led.interface.forward_voltage_v.min;
}

// ---------------------------------------------------------------------------
// The oracle: union-find, then corner loops
// ---------------------------------------------------------------------------

type PlanPart = IGORPlan["parts"][number];

class Nets {
  private parent = new Map<string, string>();
  find(x: string): string {
    let root = x;
    while ((this.parent.get(root) ?? root) !== root) root = this.parent.get(root) as string;
    this.parent.set(x, root);
    return root;
  }
  union(a: string, b: string): void {
    const ra = this.find(a);
    const rb = this.find(b);
    if (ra !== rb) this.parent.set(ra, rb);
  }
}

interface Model {
  nets: Nets;
  members: Map<string, string[]>;
  parts: Map<string, PlanPart>;
}

function model(plan: IGORPlan): Model {
  const nets = new Nets();
  const all = new Set<string>();
  for (const c of plan.connections) {
    nets.union(c.from, c.to);
    all.add(c.from);
    all.add(c.to);
  }
  const members = new Map<string, string[]>();
  for (const e of all) {
    const root = nets.find(e);
    members.set(root, [...(members.get(root) ?? []), e]);
  }
  return { nets, members, parts: new Map(plan.parts.map((p) => [p.ref, p])) };
}

function pinsOf(part: PlanPart): ReadonlyArray<IGORPartCard["pins"][number]> {
  const c = card(part.part);
  const variant = c.variants?.find((v) => v.id === part.variant);
  return variant?.pins ?? c.pins;
}

function roleOf(m: Model, endpoint: string): string | undefined {
  const dot = endpoint.indexOf(".");
  const part = m.parts.get(endpoint.slice(0, dot));
  if (part === undefined) return undefined;
  return pinsOf(part).find((p) => p.id === endpoint.slice(dot + 1))?.role;
}

const GPIO_LABELS = new Set(board.pins.filter((p) => p.kind === "gpio").map((p) => p.label));

type RailRange = { min: number; max: number };

/**
 * Rail range of a net. Undefined when the net holds no rail; "ambiguous" when it holds two
 * non-ground rails (a short between supplies, voltage not defined by the tolerance corners).
 * A net that holds ground is at 0 V even when a rail is shorted onto it: the ground pin is the
 * board reference and a rail shorted to it collapses. The short itself is a separate blocker
 * (Property 7, P3a). Counterexample: seed 1183171846, path "142:17", see
 * tests/fixtures/counterexamples/fix-safety-ground-short-oracle.test.ts.
 */
function railOfNet(m: Model, root: string): RailRange | "ambiguous" | undefined {
  const found = new Set<string>();
  for (const e of m.members.get(root) ?? []) {
    if (!e.startsWith("board.")) continue;
    const r = board.power.rails.find((x) => x.pin === e.slice(6));
    if (r !== undefined) found.add(r.pin);
  }
  const ground = board.power.rails.find((x) => x.provides === "GND" && found.has(x.pin));
  if (ground !== undefined) return { min: ground.min_v, max: ground.max_v };
  if (found.size === 0) return undefined;
  if (found.size > 1) return "ambiguous";
  const r = board.power.rails.find((x) => x.pin === [...found][0]);
  return r === undefined ? undefined : { min: r.min_v, max: r.max_v };
}

function railRange(m: Model, root: string): RailRange | undefined {
  const r = railOfNet(m, root);
  return r === "ambiguous" ? undefined : r;
}

/** High level of a driven part output on this net: card claim, else the supplying rail maximum. */
function drivenHigh(m: Model, root: string): number | undefined {
  let high: number | undefined;
  for (const e of m.members.get(root) ?? []) {
    if (e.startsWith("board.")) continue;
    const role = roleOf(m, e);
    if (role !== "digital-out" && role !== "pulse-out") continue;
    const part = m.parts.get(e.slice(0, e.indexOf(".")));
    if (part === undefined) continue;
    const c = card(part.part);
    const claim = c.electrical.logic.output_high_max_v;
    let level: number | undefined = claim ?? undefined;
    if (level === undefined) {
      const power = pinsOf(part).find((p) => p.role === "power");
      const r = power === undefined ? undefined : railRange(m, m.nets.find(`${part.ref}.${power.id}`));
      level = r?.max;
    }
    if (level === undefined) return undefined;
    high = Math.max(high ?? 0, level);
  }
  return high;
}

function sourceValues(m: Model, root: string): number[] | "ambiguous" | undefined {
  const r = railOfNet(m, root);
  if (r === "ambiguous") return r;
  if (r !== undefined) return [r.min, r.max];
  const high = drivenHigh(m, root);
  return high === undefined ? undefined : [0, high];
}

interface ResistorLeg {
  ref: string;
  ohm: number;
  tol: number;
  nearRoot: string;
  farRoot: string;
}

function resistorLegs(m: Model): ResistorLeg[] {
  const legs: ResistorLeg[] = [];
  for (const part of m.parts.values()) {
    if (part.part !== resistor.id) continue;
    const ohm = ohms(part.value);
    const ids = resistor.pins.map((p) => p.id);
    if (ohm === undefined || ids.length !== 2) continue;
    legs.push({
      ref: part.ref,
      ohm,
      tol: tolPct(part.variant),
      nearRoot: m.nets.find(`${part.ref}.${ids[0]}`),
      farRoot: m.nets.find(`${part.ref}.${ids[1]}`),
    });
  }
  return legs;
}

/** Violations on inserted resistors, as readable strings. Empty means safe. */
function judge(fixed: IGORPlan, inserted: Set<string>): { violations: string[]; judged: number } {
  const m = model(fixed);
  const legs = resistorLegs(m);
  const violations: string[] = [];
  let judged = 0;

  // ---- Voltage on GPIO nets that an inserted resistor touches --------------------------------
  const roots = new Set<string>();
  for (const leg of legs) {
    if (!inserted.has(leg.ref)) continue;
    for (const root of [leg.nearRoot, leg.farRoot]) {
      const hasGpio = (m.members.get(root) ?? []).some((e) => e.startsWith("board.") && GPIO_LABELS.has(e.slice(6)));
      if (hasGpio) roots.add(root);
    }
  }
  for (const root of roots) {
    if (sourceValues(m, root) !== undefined) continue; // a source (or a short) sits on the net: not set by the resistors
    // Each resistor joining this net to a net that has a source.
    const joins: Array<{ leg: ResistorLeg; far: number[] }> = [];
    let ambiguous = false;
    for (const leg of legs) {
      const other = leg.nearRoot === root ? leg.farRoot : leg.farRoot === root ? leg.nearRoot : undefined;
      if (other === undefined || other === root) continue;
      const far = sourceValues(m, other);
      if (far === "ambiguous") ambiguous = true;
      else if (far !== undefined) joins.push({ leg, far });
    }
    // A leg to two shorted supplies has no defined voltage; dropping it would invent a reading.
    if (ambiguous || joins.length === 0) continue;
    judged += 1;
    const k = joins.length;
    // Corner loop: bit i picks resistor i at -tol or +tol, bit k+i picks source i at its min or max.
    for (let mask = 0; mask < 2 ** (2 * k); mask++) {
      let num = 0;
      let den = 0;
      for (let i = 0; i < k; i++) {
        const { leg, far } = joins[i];
        const sign = Math.floor(mask / 2 ** i) % 2 === 1 ? 1 : -1;
        const r = leg.ohm * (1 + (sign * leg.tol) / 100);
        const v = Math.floor(mask / 2 ** (k + i)) % 2 === 1 ? far[1] : far[0];
        num += v / r;
        den += 1 / r;
      }
      const v = num / den;
      if (v > ABS_MAX_V + EPS_V || v < ABS_MIN_V - EPS_V) {
        violations.push(`GPIO net ${[...(m.members.get(root) ?? [])].sort().join(",")} reaches ${v.toFixed(3)} V`);
        break;
      }
    }
  }

  // ---- LED current through a path that holds an inserted resistor ----------------------------
  for (const part of m.parts.values()) {
    if (part.part !== led.id) continue;
    const anode = pinsOf(part).find((p) => p.role === "anode");
    const cathode = pinsOf(part).find((p) => p.role === "cathode");
    if (anode === undefined || cathode === undefined) continue;
    const aRoot = m.nets.find(`${part.ref}.${anode.id}`);
    const kRoot = m.nets.find(`${part.ref}.${cathode.id}`);
    const sourceOf = (root: string): { v: number } | undefined => {
      const members = m.members.get(root) ?? [];
      const rl = railRange(m, root);
      if (rl !== undefined && !members.some((e) => e === "board.GND")) return { v: rl.max };
      if (members.some((e) => e.startsWith("board.") && GPIO_LABELS.has(e.slice(6)))) return { v: rail("3V3").max_v };
      return undefined;
    };
    const isGround = (root: string): boolean => (m.members.get(root) ?? []).includes("board.GND");
    const used: ResistorLeg[] = [];
    let source = sourceOf(aRoot);
    if (source === undefined) {
      const hops = legs.filter((l) => l.nearRoot === aRoot || l.farRoot === aRoot);
      if (hops.length !== 1) continue;
      const far = hops[0].nearRoot === aRoot ? hops[0].farRoot : hops[0].nearRoot;
      source = sourceOf(far);
      if (source === undefined) continue;
      used.push(hops[0]);
    }
    if (!isGround(kRoot)) {
      const hops = legs.filter((l) => l.nearRoot === kRoot || l.farRoot === kRoot);
      if (hops.length !== 1) continue;
      const far = hops[0].nearRoot === kRoot ? hops[0].farRoot : hops[0].nearRoot;
      if (!isGround(far)) continue;
      used.push(hops[0]);
    }
    if (!used.some((l) => inserted.has(l.ref))) continue;
    judged += 1;
    let r = 0;
    for (const l of used) r += l.ohm * (1 - l.tol / 100);
    const ma = (Math.max(source.v - ledVfMin(part.variant), 0) * 1000) / r;
    if (ma > LIMIT_MA + EPS_MA) violations.push(`${part.ref} carries ${ma.toFixed(2)} mA`);
  }
  return { violations, judged };
}

// ---------------------------------------------------------------------------
// Generators
// ---------------------------------------------------------------------------

const GPIO_PINS = board.planner.assignment_order;
const OHM_NAMES = ["100R", "220R", "470R", "1k", "2.2k", "3.3k", "4.7k", "10k", "22k", "33k", "100k"];
const R_VARIANTS = (resistor.variants ?? []).map((v) => v.id);
const LED_VARIANTS = (led.variants ?? []).map((v) => v.id);

function plan(parts: unknown[], connections: Array<[string, string]>): IGORPlan {
  return {
    igor_plan: "1.0",
    title: "Fix safety",
    board: board.id,
    power: { source: "usb" },
    wifi: false,
    parts,
    connections: connections.map(([from, to]) => ({ from, to })),
    source: { kind: "human" },
  } as unknown as IGORPlan;
}

const arbRes = fc.record({ value: fc.constantFrom(...OHM_NAMES), variant: fc.constantFrom(...R_VARIANTS) });

/** HC-SR04 echo: direct to a GPIO, through a divider of random values, or through one resistor. */
const arbEcho: fc.Arbitrary<IGORPlan> = fc
  .record({
    rail: fc.constantFrom("3V3", "5V" as const),
    label: fc.constantFrom(...GPIO_PINS),
    shape: fc.constantFrom("direct", "divider", "top-only", "bottom-only"),
    top: arbRes,
    bottom: arbRes,
  })
  .map(({ rail: railName, label, shape, top, bottom }) => {
    const sensor = card("hc-sr04");
    const variant = sensor.variants?.find((v) => v.default === true)?.id;
    const parts: unknown[] = [{ ref: "U1", part: sensor.id, ...(variant === undefined ? {} : { variant }) }];
    const wires: Array<[string, string]> = [
      ["U1.VCC", `board.${rail(railName as "3V3" | "5V").pin}`],
      ["U1.GND", "board.GND"],
    ];
    if (shape === "direct") wires.push(["U1.Echo", `board.${label}`]);
    if (shape === "divider" || shape === "top-only") {
      parts.push({ ref: "R1", part: "resistor", ...top });
      wires.push(["U1.Echo", "R1.1"], ["R1.2", `board.${label}`]);
    }
    if (shape === "divider") {
      parts.push({ ref: "R2", part: "resistor", ...bottom });
      wires.push(["R1.2", "R2.1"], ["R2.2", "board.GND"]);
    }
    if (shape === "bottom-only") {
      parts.push({ ref: "R2", part: "resistor", ...bottom });
      wires.push(["U1.Echo", `board.${label}`], [`board.${label}`, "R2.1"], ["R2.2", "board.GND"]);
    }
    return plan(parts, wires);
  });

/** LED from a GPIO, 3V3 or VIN, with an optional resistor on either side. */
const arbLed: fc.Arbitrary<IGORPlan> = fc
  .record({
    source: fc.constantFrom("gpio", "3v3", "vin"),
    variant: fc.constantFrom(...LED_VARIANTS),
    res: fc.option(fc.record({ r: arbRes, side: fc.constantFrom("anode", "cathode") }), { nil: null, freq: 3 }),
  })
  .map(({ source, variant, res }) => {
    const src = source === "gpio" ? "board.D18" : source === "3v3" ? `board.${rail("3V3").pin}` : `board.${rail("5V").pin}`;
    const parts: unknown[] = [{ ref: "LED1", part: "led-5mm", variant }];
    let wires: Array<[string, string]>;
    if (res === null) wires = [[src, "LED1.A"], ["LED1.K", "board.GND"]];
    else {
      parts.push({ ref: "R1", part: "resistor", ...res.r });
      wires =
        res.side === "anode"
          ? [[src, "R1.1"], ["R1.2", "LED1.A"], ["LED1.K", "board.GND"]]
          : [[src, "LED1.A"], ["LED1.K", "R1.1"], ["R1.2", "board.GND"]];
    }
    return plan(parts, wires);
  });

/** Button on a GPIO with an optional pull-up to a rail (the 5 V rail is over the pin maximum). */
const arbButton: fc.Arbitrary<IGORPlan> = fc
  .record({
    label: fc.constantFrom(...GPIO_PINS),
    pull: fc.option(fc.record({ rail: fc.constantFrom("3V3", "5V" as const), r: arbRes }), { nil: null }),
  })
  .map(({ label, pull }) => {
    const button = card("push-button");
    const parts: unknown[] = [{ ref: "SW1", part: button.id }];
    const wires: Array<[string, string]> = [[`SW1.${button.pins[0].id}`, `board.${label}`], [`SW1.${button.pins[1].id}`, "board.GND"]];
    if (pull !== null) {
      parts.push({ ref: "R1", part: "resistor", ...pull.r });
      wires.push(["R1.1", `board.${rail(pull.rail as "3V3" | "5V").pin}`], ["R1.2", `board.${label}`]);
    }
    return plan(parts, wires);
  });

const arbFaulted: fc.Arbitrary<IGORPlan> = arbRulePlan(real.library)
  .chain((p) => arbFault(p, real.library))
  .map((f) => f.plan);

const arbAnyPlan = fc.oneof(arbEcho, arbLed, arbButton, arbFaulted);

// ---------------------------------------------------------------------------

function offeredFixes(result: CheckResult): Fix[] {
  const seen = new Set<string>();
  const out: Fix[] = [];
  for (const p of result.problems) {
    if (p.fix === null) continue;
    const key = JSON.stringify(p.fix.ops);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(p.fix);
  }
  return out;
}

describe("Property 12: P4, offered fixes never violate a safety limit", () => {
  it("the oracle can fail: a hand-built unsafe divider and a hand-built unsafe LED are flagged", () => {
    const bad = plan(
      [
        { ref: "U1", part: "hc-sr04" },
        { ref: "R1", part: "resistor", value: "100R" },
        { ref: "R2", part: "resistor", value: "100k" },
      ],
      [
        ["U1.VCC", `board.${rail("5V").pin}`],
        ["U1.GND", "board.GND"],
        ["U1.Echo", "R1.1"],
        ["R1.2", "board.D18"],
        ["R1.2", "R2.1"],
        ["R2.2", "board.GND"],
      ],
    );
    expect(judge(bad, new Set(["R1", "R2"])).violations.length).toBeGreaterThan(0);
    const badLed = plan(
      [
        { ref: "LED1", part: "led-5mm" },
        { ref: "R1", part: "resistor", value: "10R" },
      ],
      [
        ["board.D18", "R1.1"],
        ["R1.2", "LED1.A"],
        ["LED1.K", "board.GND"],
      ],
    );
    expect(judge(badLed, new Set(["R1"])).violations.length).toBeGreaterThan(0);
  });

  it(
    "no fix inserts a resistor that breaks a voltage or current limit at any corner",
    { timeout: 60000 },
    () => {
      let fixesSeen = 0;
      let insertedSeen = 0;
      let judgedSeen = 0;
      fc.assert(
        fc.property(arbAnyPlan, (p) => {
          const result = checkPlan(p, context);
          for (const fix of offeredFixes(result)) {
            fixesSeen += 1;
            const fixed = applyFixes(p, { problems: [{ fix }] } as unknown as CheckResult);
            const before = new Set(p.parts.map((x) => x.ref));
            const inserted = new Set(fixed.parts.map((x) => x.ref).filter((ref) => !before.has(ref)));
            if (inserted.size === 0) continue;
            insertedSeen += 1;
            const { violations, judged } = judge(fixed, inserted);
            judgedSeen += judged;
            expect(violations, `fix ${fix.id}: ${fix.summary}`).toEqual([]);
          }
        }),
        fcParams(),
      );
      // Not vacuous: the generators reach fixes that insert parts, and the oracle judged some.
      expect(fixesSeen).toBeGreaterThan(0);
      expect(insertedSeen).toBeGreaterThan(0);
      expect(judgedSeen).toBeGreaterThan(0);
    },
  );
});
