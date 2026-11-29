/**
 * Example tests for Requirement 8 (currents, loads and power budget): one passing and one
 * failing case per criterion. Real cards from data/ where they fit (led-5mm, resistor,
 * active-buzzer, sg90); small in-memory cards for what the library lacks (transistor,
 * diode, capacitor, plain loads, plain 3-pin modules). Nothing in data/ is edited and no
 * card is marked verified.
 *
 * Board numbers (esp32-devkit-v1-30pin): per-pin design limit 12 mA, total 100 mA,
 * GPIO output-high at least 2.64 V (3.3 V supply, 3V3 rail up to 3.4 V), output-low at
 * most 0.33 V, 3V3 rail budget 200 mA, VIN rail 4.3 to 5.25 V with a 250 mA budget.
 * LED (led-5mm, red): forward voltage 1.6 to 2.3 V. Resistor (resistor): 5 % tolerance,
 * 0.25 W.
 */
import { describe, expect, it } from "vitest";
import { loadRealLibrary } from "../../tests/property/helpers/real-library";
import { parseValue } from "../parts";
import type { IGORPartCard, IGORPlan, Library } from "../parts";
import { checkPlan } from "./index";
import type { CheckResult, Problem } from "./types";

const real = loadRealLibrary();
const BOARD = "esp32-devkit-v1-30pin";

function realCard(id: string): Record<string, unknown> {
  const found = real.cards.find((c) => c.id === id);
  if (found === undefined) throw new Error(`no card ${id}`);
  return structuredClone(found) as unknown as Record<string, unknown>;
}

function withCards(...cards: Array<Record<string, unknown>>): Library {
  const partCards = new Map(real.library.partCards);
  for (const raw of cards) {
    const c = raw as unknown as IGORPartCard;
    partCards.set(c.id, { fileName: `${c.id}.json`, card: c });
  }
  return { ...real.library, partCards };
}

function plan(
  parts: Array<Record<string, unknown>>,
  connections: Array<[string, string]>,
): IGORPlan {
  return {
    igor_plan: "1.0",
    title: "t",
    board: BOARD,
    parts,
    connections: connections.map(([from, to]) => ({ from, to })),
  } as unknown as IGORPlan;
}

function run(p: IGORPlan, library: Library = real.library): CheckResult {
  return checkPlan(p, { library, validator: real.validator });
}

function find(result: CheckResult, code: string): Problem[] {
  return result.problems.filter((x) => x.code === code);
}

function ops(problem: Problem): Array<Record<string, unknown>> {
  return (problem.fix?.ops ?? []) as unknown as Array<Record<string, unknown>>;
}

function addedParts(problem: Problem): Array<Record<string, unknown>> {
  return ops(problem)
    .filter((o) => o.op === "add-part")
    .map((o) => o.part as Record<string, unknown>);
}

// ---------------------------------------------------------------------------
// In-memory cards
// ---------------------------------------------------------------------------

function pin(id: string, role: string, direction: string): Record<string, unknown> {
  return { id, label: id, role, direction };
}

/** A resistor-based passive: no variants, chosen kind and pins. */
function passive(
  id: string,
  kind: "diode" | "capacitor",
  pins: Array<Record<string, unknown>>,
  extra: Record<string, unknown>,
): Record<string, unknown> {
  const c = realCard("resistor");
  delete c.variants;
  c.id = id;
  c.pins = pins;
  c.interface = { type: "passive", passive_kind: kind, ...extra };
  return c;
}

const diode = (): Record<string, unknown> =>
  passive("1n4148", "diode", [pin("A", "anode", "passive"), pin("K", "cathode", "passive")], {
    value_required: false,
  });

/** Electrolytic capacitor with three real variants (100, 470 and 1000 uF). A mark is compared as nominal. */
const capacitor = (): Record<string, unknown> => {
  const c = passive("cap-test", "capacitor", [pin("P", "anode", "passive"), pin("N", "cathode", "passive")], {
    value_required: true,
    tolerance_pct: 20,
  });
  const v = (id: string, nominal: string, isDefault = false): Record<string, unknown> => ({
    id,
    name: id,
    how_to_tell: "marked",
    ...(isDefault ? { default: true } : {}),
    pin_order: ["P", "N"],
    interface: { nominal_value: nominal },
  });
  c.variants = [v("uf-470", "470uF", true), v("uf-1000", "1000uF"), v("uf-100", "100uF")];
  return c;
};

/** NPN switch: base (digital-in), then collector and emitter as terminals. */
function transistor(): Record<string, unknown> {
  const c = realCard("hx711");
  delete c.variants;
  delete c.hosts;
  delete c.recipes;
  c.id = "npn-test";
  c.kind = "component";
  c.pins = [pin("B", "digital-in", "in"), pin("C", "terminal", "passive"), pin("E", "terminal", "passive")];
  c.electrical = {
    supply: null,
    logic: { family: "none", tolerant_5v: null },
    current_ma: { typ: 0, max: 0 },
  };
  c.interface = { type: "digital", output_type: "input-only", active_level: "n/a" };
  (c.trust as { level: string }).level = "community-tested";
  return c;
}

/** A plain load on two pins A and B, not an LED. */
function plainLoad(id: string, ma: number, drive: "direct-gpio" | "needs-driver"): Record<string, unknown> {
  const c = realCard("led-5mm");
  delete c.variants;
  c.id = id;
  c.pins = [pin("A", "terminal", "passive"), pin("B", "terminal", "passive")];
  c.electrical = {
    supply: null,
    logic: { family: "none", tolerant_5v: null },
    current_ma: { typ: ma, max: ma },
  };
  c.interface = {
    type: "load",
    load_kind: "resistive",
    current_ma: ma,
    inductive: false,
    polarized: false,
    needs_series_resistor: false,
    forward_voltage_v: null,
    drive,
    active_level: "high",
  };
  return c;
}

/** A 3-pin module on a rail: VCC, GND, SIG, with the given typical and maximum current. */
function moduleCard(id: string, typ: number | null, max: number | null): Record<string, unknown> {
  const c = realCard("hx711");
  delete c.variants;
  delete c.hosts;
  delete c.recipes;
  c.id = id;
  c.pins = [pin("VCC", "power", "power"), pin("GND", "ground", "power"), pin("SIG", "digital-out", "out")];
  c.electrical = {
    supply: { min_v: 2.6, typ_v: 3.3, max_v: 5.5, abs_max_v: null, recommended_rail: "3V3" },
    logic: { family: "follows-supply", input_high_min_v: null, input_low_max_v: null, output_high_max_v: null, tolerant_5v: null },
    current_ma: { typ, max },
  };
  c.interface = { type: "digital", output_type: "push-pull", active_level: "n/a" };
  (c.trust as { level: string }).level = "community-tested";
  return c;
}

const R = (ref: string, value: string): Record<string, unknown> => ({ ref, part: "resistor", value });
const LED = (ref = "LED1"): Record<string, unknown> => ({ ref, part: "led-5mm" });

// ---------------------------------------------------------------------------
// 8.1 current through board pins
// ---------------------------------------------------------------------------

describe("Requirement 8.1: pin and total current", () => {
  const load = (n: number, ma: number): Record<string, unknown> => plainLoad(`load-${String(n)}`, ma, "direct-gpio");

  it("per pin: two 6 mA loads (12 mA) pass, two 8 mA loads (16 mA > 12) fail", () => {
    // 6 + 6 = 12 mA, not above the 12 mA limit. 8 + 8 = 16 mA is above it.
    const build = (ma: number): { p: IGORPlan; lib: Library } => ({
      p: plan(
        [{ ref: "U1", part: "load-1" }, { ref: "U2", part: "load-1" }],
        [["U1.A", "board.D18"], ["U2.A", "board.D18"], ["U1.B", "board.GND"], ["U2.B", "board.GND"]],
      ),
      lib: withCards({ ...load(1, ma), id: "load-1" }),
    });
    const ok = build(6);
    expect(find(run(ok.p, ok.lib), "LOAD_NEEDS_DRIVER")).toHaveLength(0);
    const bad = build(8);
    const found = find(run(bad.p, bad.lib), "LOAD_NEEDS_DRIVER");
    expect(found).toHaveLength(1);
    expect(found[0].severity).toBe("blocker");
    expect(found[0].message).toContain("16");
    expect(run(bad.p, bad.lib).buildable).toBe(false);
  });

  it("total: eight pins of 12 mA (96 mA) pass, nine (108 mA > 100) fail", () => {
    const labels = ["D23", "D19", "D18", "D4", "D13", "D27", "D26", "D25", "TX2"];
    const build = (n: number): IGORPlan => {
      const parts = labels.slice(0, n).map((_, i) => ({ ref: `U${String(i + 1)}`, part: "load-1" }));
      const conns: Array<[string, string]> = [];
      labels.slice(0, n).forEach((label, i) => {
        conns.push([`U${String(i + 1)}.A`, `board.${label}`], [`U${String(i + 1)}.B`, "board.GND"]);
      });
      return plan(parts, conns);
    };
    const lib = withCards({ ...load(1, 12), id: "load-1" });
    expect(find(run(build(8), lib), "LOAD_NEEDS_DRIVER")).toHaveLength(0);
    const found = find(run(build(9), lib), "LOAD_NEEDS_DRIVER");
    expect(found).toHaveLength(1);
    expect(found[0].message).toContain("108");
  });
});

// ---------------------------------------------------------------------------
// 8.2, 8.3, 8.4 LED resistor
// ---------------------------------------------------------------------------

describe("Requirements 8.2 to 8.4: LED series resistor", () => {
  const ledPlan = (value: string | null): IGORPlan =>
    value === null
      ? plan([LED()], [["LED1.A", "board.D18"], ["LED1.K", "board.GND"]])
      : plan(
          [R("R1", value), LED()],
          [["R1.1", "board.D18"], ["R1.2", "LED1.A"], ["LED1.K", "board.GND"]],
        );

  it("8.2 passes with a 220R resistor, fails without one and offers a 220R resistor", () => {
    expect(find(run(ledPlan("220R")), "SERIES_RESISTOR_MISSING")).toHaveLength(0);
    const found = find(run(ledPlan(null)), "SERIES_RESISTOR_MISSING");
    expect(found).toHaveLength(1);
    expect(found[0].severity).toBe("blocker");
    expect(addedParts(found[0])).toEqual([expect.objectContaining({ part: "resistor", value: "220R" })]);
  });

  it("8.3 sizes at the worst corner: 220R is safe, 100R is not", () => {
    // Worst case: highest drive 3.4 V (3V3 rail maximum), lowest forward voltage 1.6 V,
    // lowest resistor value at 5 %.
    // 220R: 220 x 0.95 = 209 ohm. (3.4 - 0 - 1.6) / 209 = 8.61 mA, under 12 mA.
    // 100R: 100 x 0.95 = 95 ohm.  (3.4 - 0 - 1.6) / 95  = 18.95 mA, over 12 mA.
    const ok = run(ledPlan("220R"));
    const report = ok.constraints.find((c) => c.id === "loads:led-current-max:LED1");
    expect(report?.worst).toBeCloseTo(8.612, 1);
    expect(report?.limit).toBe(12);
    const bad = run(ledPlan("100R"));
    const found = find(bad, "SERIES_RESISTOR_MISSING");
    expect(found).toHaveLength(1);
    expect(bad.constraints.find((c) => c.id === "loads:led-current-max:LED1")?.worst).toBeCloseTo(18.947, 1);
    // The offered value is checked at the same corners: 220R passes, so 220R is offered.
    expect(ops(found[0])[0]).toMatchObject({ op: "set-value", ref: "R1", value: "220R" });
  });

  it("8.4 passes at 220R and warns at 1k", () => {
    // Weakest corner: lowest drive 2.64 V (GPIO output-high minimum), highest forward
    // voltage 2.3 V, highest resistor value at 5 %.
    // 220R: 220 x 1.05 = 231 ohm. (2.64 - 2.3) / 231 = 1.47 mA, at least 1 mA.
    // 1k:   1000 x 1.05 = 1050 ohm. (2.64 - 2.3) / 1050 = 0.32 mA, under 1 mA.
    expect(find(run(ledPlan("220R")), "LED_TOO_DIM")).toHaveLength(0);
    const dim = find(run(ledPlan("1k")), "LED_TOO_DIM");
    expect(dim).toHaveLength(1);
    expect(dim[0].severity).toBe("warning");
    expect(dim[0].message).toContain("resistor is too large");
    expect(find(run(ledPlan("1k")), "SERIES_RESISTOR_MISSING")).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------
// 8.5, 8.6 driver and flyback diode
// ---------------------------------------------------------------------------

describe("Requirements 8.5 and 8.6: driver and flyback diode", () => {
  const lib = (): Library => withCards(transistor(), diode());
  const direct = (): IGORPlan =>
    plan([{ ref: "BZ1", part: "active-buzzer", variant: "bare-5v" }], [["BZ1.POS", "board.D18"], ["BZ1.NEG", "board.GND"]]);
  const driven = (withDiode: boolean): IGORPlan =>
    plan(
      [
        { ref: "BZ1", part: "active-buzzer", variant: "bare-5v" },
        { ref: "Q1", part: "npn-test" },
        R("R1", "1k"),
        ...(withDiode ? [{ ref: "D1", part: "1n4148" }] : []),
      ],
      [
        ["board.D18", "R1.1"],
        ["R1.2", "Q1.B"],
        ["BZ1.POS", "board.3V3"],
        ["BZ1.NEG", "Q1.C"],
        ["Q1.E", "board.GND"],
        ...(withDiode ? ([["D1.K", "board.3V3"], ["D1.A", "Q1.C"]] as Array<[string, string]>) : []),
      ],
    );

  it("8.5 buzzer (30 mA, needs-driver) straight on D18 fails with a transistor fix", () => {
    const found = find(run(direct(), lib()), "LOAD_NEEDS_DRIVER");
    expect(found).toHaveLength(1);
    expect(found[0].severity).toBe("blocker");
    const added = addedParts(found[0]);
    expect(added.map((a) => a.part)).toEqual(["resistor", "npn-test", "1n4148"]);
    expect(added[0].value).toBe("1k");
    expect(ops(found[0])).toEqual(
      expect.arrayContaining([
        { op: "move-end", connection: 0, end: "from", to: "R1.1" },
        { op: "move-end", connection: 1, end: "from", to: "Q1.E" },
        { op: "add-connection", from: "R1.2", to: "Q1.B" },
        { op: "add-connection", from: "BZ1.POS", to: "board.3V3" },
        { op: "add-connection", from: "BZ1.NEG", to: "Q1.C" },
      ]),
    );
  });

  it("8.5 gives the blocker but no fix when the library has no transistor", () => {
    const found = find(run(direct()), "LOAD_NEEDS_DRIVER");
    expect(found).toHaveLength(1);
    expect(found[0].fix).toBeNull();
  });

  it("8.5 a 20 mA load marked direct-gpio is also above the 12 mA limit", () => {
    const heavy = withCards(plainLoad("heavy", 20, "direct-gpio"));
    const p = plan([{ ref: "U1", part: "heavy" }], [["U1.A", "board.D18"], ["U1.B", "board.GND"]]);
    expect(find(run(p, heavy), "LOAD_NEEDS_DRIVER")).toHaveLength(1);
    const light = withCards(plainLoad("light", 10, "direct-gpio"));
    const q = plan([{ ref: "U1", part: "light" }], [["U1.A", "board.D18"], ["U1.B", "board.GND"]]);
    expect(find(run(q, light), "LOAD_NEEDS_DRIVER")).toHaveLength(0);
  });

  it("8.5 passes once the buzzer is switched by a transistor", () => {
    const result = run(driven(true), lib());
    expect(find(result, "LOAD_NEEDS_DRIVER")).toHaveLength(0);
    expect(find(result, "FLYBACK_MISSING")).toHaveLength(0);
  });

  it("8.6 fails without a diode and offers one, stripe toward the supply", () => {
    const found = find(run(driven(false), lib()), "FLYBACK_MISSING");
    expect(found).toHaveLength(1);
    expect(found[0].severity).toBe("blocker");
    expect(addedParts(found[0])).toEqual([expect.objectContaining({ part: "1n4148" })]);
    expect(ops(found[0])).toEqual(
      expect.arrayContaining([
        { op: "add-connection", from: "D1.K", to: "BZ1.POS" },
        { op: "add-connection", from: "D1.A", to: "BZ1.NEG" },
      ]),
    );
  });
});

// ---------------------------------------------------------------------------
// 8.7, 8.8 surge
// ---------------------------------------------------------------------------

describe("Requirements 8.7 and 8.8: surge capacitor and budget", () => {
  const servo = (cap: string | null, part = "sg90"): IGORPlan =>
    plan(
      [
        { ref: "U1", part },
        ...(cap === null ? [] : [{ ref: "C1", part: "cap-test", value: cap }]),
      ],
      [
        ["U1.VCC", "board.VIN"],
        ["U1.GND", "board.GND"],
        ["U1.SIG", "board.D18"],
        ...(cap === null ? [] : ([["C1.P", "board.VIN"], ["C1.N", "board.GND"]] as Array<[string, string]>)),
      ],
    );

  it("8.7 passes with 470uF and 1000uF (nominal), fails with 330uF and with none", () => {
    // The SG90 card recommends 470 uF. The recommendation is nominal, so a 470 uF part meets it.
    const lib = withCards(capacitor());
    expect(find(run(servo("1000uF"), lib), "BULK_CAP_MISSING")).toHaveLength(0);
    expect(find(run(servo("470uF"), lib), "BULK_CAP_MISSING")).toHaveLength(0);
    const small = find(run(servo("330uF"), lib), "BULK_CAP_MISSING");
    expect(small).toHaveLength(1);
    expect(small[0].reason).toContain("330");
    expect(find(run(servo(null), lib), "BULK_CAP_MISSING")).toHaveLength(1);
  });

  it("8.7 offers the smallest real variant that meets the recommendation, never a computed value", () => {
    const found = find(run(servo(null), withCards(capacitor())), "BULK_CAP_MISSING");
    expect(found).toHaveLength(1);
    const added = addedParts(found[0]);
    expect(added).toEqual([expect.objectContaining({ part: "cap-test", variant: "uf-470", value: "470uF" })]);
    expect(ops(found[0])).toEqual(
      expect.arrayContaining([
        { op: "add-connection", from: "C1.P", to: "U1.VCC" },
        { op: "add-connection", from: "C1.N", to: "U1.GND" },
      ]),
    );
  });

  it("8.7 with no variant large enough, no fix is offered", () => {
    const c = capacitor();
    c.variants = (c.variants as Array<Record<string, unknown>>).filter((v) => v.id === "uf-100");
    (c.variants as Array<Record<string, unknown>>)[0].default = true;
    const found = find(run(servo(null), withCards(c)), "BULK_CAP_MISSING");
    expect(found).toHaveLength(1);
    expect(found[0].fix).toBeNull();
  });

  it("8.8 warns when the surge is above the rail budget, and not when below", () => {
    // SG90 peak 700 mA against the VIN budget of 250 mA. A lite servo peaking at 100 mA fits.
    const warn = find(run(servo("1000uF"), withCards(capacitor())), "SURGE_ABOVE_BUDGET");
    expect(warn).toHaveLength(1);
    expect(warn[0].severity).toBe("warning");
    const lite = realCard("sg90");
    lite.id = "sg90-lite";
    (lite.electrical as { surge: { peak_ma: number } }).surge.peak_ma = 100;
    const result = run(servo("1000uF", "sg90-lite"), withCards(capacitor(), lite));
    expect(find(result, "SURGE_ABOVE_BUDGET")).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------
// 8.9, 8.10, 8.11 rail budget, resistor heat, missing data
// ---------------------------------------------------------------------------

describe("Requirements 8.9 to 8.11: rail budget, resistor power, missing data", () => {
  const onRail = (typ: number | null, count: number): { p: IGORPlan; lib: Library } => {
    const parts = Array.from({ length: count }, (_, i) => ({ ref: `U${String(i + 1)}`, part: "mod-test" }));
    const conns: Array<[string, string]> = [];
    for (let i = 1; i <= count; i++) {
      conns.push([`U${String(i)}.VCC`, "board.3V3"], [`U${String(i)}.GND`, "board.GND"]);
    }
    return { p: plan(parts, conns), lib: withCards(moduleCard("mod-test", typ, typ ?? 10)) };
  };

  it("8.9 two 80 mA parts (160 mA) fit the 200 mA 3V3 budget, two 120 mA (240 mA) do not", () => {
    const ok = onRail(80, 2);
    expect(find(run(ok.p, ok.lib), "RAIL_OVER_BUDGET")).toHaveLength(0);
    const bad = onRail(120, 2);
    const found = find(run(bad.p, bad.lib), "RAIL_OVER_BUDGET");
    expect(found).toHaveLength(1);
    expect(found[0].severity).toBe("blocker");
    expect(found[0].message).toContain("U1 120 mA");
    expect(found[0].message).toContain("U2 120 mA");
    expect(found[0].message).toContain("240");
  });

  it("8.10 220R across VIN and GND is fine, 100R is too hot", () => {
    // Highest voltage 5.25 V (VIN maximum), lowest resistance at 5 %, rating 0.25 W.
    // 220R: 220 x 0.95 = 209 ohm. 5.25^2 / 209 = 27.56 / 209 = 0.132 W, under 0.25 W.
    // 100R: 100 x 0.95 = 95 ohm.  27.56 / 95 = 0.290 W, over 0.25 W.
    const across = (value: string): IGORPlan =>
      plan([R("R1", value)], [["R1.1", "board.VIN"], ["R1.2", "board.GND"]]);
    expect(find(run(across("220R")), "RESISTOR_OVERPOWER")).toHaveLength(0);
    const found = find(run(across("100R")), "RESISTOR_OVERPOWER");
    expect(found).toHaveLength(1);
    expect(found[0].severity).toBe("blocker");
    expect(found[0].message).toContain("0.25");
  });

  it("8.11 names the card and field when a needed current is null", () => {
    const missing = onRail(null, 1);
    const found = find(run(missing.p, missing.lib), "DATA_MISSING");
    expect(found.some((p) => p.reason.includes("mod-test") && p.reason.includes("electrical.current_ma.typ"))).toBe(true);
    const known = onRail(50, 1);
    expect(find(run(known.p, known.lib), "DATA_MISSING")).toHaveLength(0);

    const led = realCard("led-5mm");
    led.id = "led-no-vf";
    delete led.variants;
    (led.interface as { forward_voltage_v: unknown }).forward_voltage_v = null;
    const p = plan([{ ref: "LED1", part: "led-no-vf" }], [["LED1.A", "board.D18"], ["LED1.K", "board.GND"]]);
    const noVf = find(run(p, withCards(led)), "DATA_MISSING");
    expect(noVf).toHaveLength(1);
    expect(noVf[0].message).toContain("forward_voltage_v");
  });
});
