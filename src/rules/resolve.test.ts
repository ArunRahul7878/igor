/**
 * Example tests for Requirements 2, 3.6 and 4: one passing and one failing case
 * per criterion. Real cards from data/ (hc-sr04, resistor, hx711); small
 * in-memory variants for hazards, 12 V, 1000 mA, variants and ambiguity.
 */
import { describe, expect, it } from "vitest";
import { loadRealLibrary } from "../../tests/property/helpers/real-library";
import type { IGORPartCard, IGORPlan, Library } from "../parts";
import { checkPlan } from "./index";
import { buildNetlist } from "./netlist";
import { refusalProblems } from "./refuse";
import { resolvePlan } from "./resolve";
import type { RuleContext } from "./types";

const real = loadRealLibrary();
const context: RuleContext = { library: real.library, validator: real.validator };
const BOARD = "esp32-devkit-v1-30pin";

function card(id: string): IGORPartCard {
  const found = real.cards.find((c) => c.id === id);
  if (found === undefined) throw new Error(`no card ${id}`);
  return structuredClone(found);
}

function withCards(...cards: IGORPartCard[]): Library {
  const partCards = new Map(real.library.partCards);
  for (const c of cards) partCards.set(c.id, { fileName: `${c.id}.json`, card: c });
  return { ...real.library, partCards };
}

function ctx(library: Library): RuleContext {
  return { library, validator: real.validator };
}

function plan(
  parts: Array<Record<string, unknown>>,
  connections: Array<[string, string]>,
  extra: Record<string, unknown> = {},
): IGORPlan {
  return {
    igor_plan: "1.0",
    title: "t",
    board: BOARD,
    parts,
    connections: connections.map(([from, to]) => ({ from, to })),
    ...extra,
  } as unknown as IGORPlan;
}

const sensorOnly = plan(
  [{ ref: "U1", part: "hc-sr04", variant: "hc-sr04-5v" }],
  [
    ["U1.VCC", "board.VIN"],
    ["U1.GND", "board.GND"],
    ["U1.Trig", "board.D18"],
    ["U1.Echo", "board.D19"],
  ],
);

function codes(p: IGORPlan, library: Library = real.library): string[] {
  return resolvePlan(p, library).problems.map((x) => x.code);
}

describe("Requirement 2: resolution", () => {
  it("2.1 a plan that is not valid against the schema gives one PLAN_INVALID and nothing else", () => {
    const result = checkPlan({ igor_plan: "1.0" }, context);
    expect(result.problems.map((p) => p.code)).toEqual(["PLAN_INVALID"]);
    expect(result.problems[0].message).toContain("/");
  });
  it("2.1 a valid plan does not give PLAN_INVALID", () => {
    expect(checkPlan(sensorOnly, context).problems.map((p) => p.code)).not.toContain("PLAN_INVALID");
  });

  it("2.2 an unknown board gives BOARD_UNKNOWN and no resolution", () => {
    const r = resolvePlan({ ...sensorOnly, board: "no-such-board" }, real.library);
    expect(r.problems.map((p) => p.code)).toEqual(["BOARD_UNKNOWN"]);
    expect(r.resolved).toBeNull();
  });
  it("2.2 a known board resolves", () => {
    expect(resolvePlan(sensorOnly, real.library).resolved).not.toBeNull();
  });

  it("2.3 unknown and missing-card parts give PART_NEEDS_IDENTIFY without saying 'not supported'", () => {
    const p = plan(
      [
        { ref: "U1", part: "unknown", unknown: { description: "a blue board" } },
        { ref: "U2", part: "no-such-card" },
      ],
      [["U1.A", "board.D18"]],
    );
    const found = resolvePlan(p, real.library).problems.filter((x) => x.code === "PART_NEEDS_IDENTIFY");
    expect(found.map((x) => x.refs[0])).toEqual(["U1", "U2"]);
    for (const x of found) {
      expect(x.severity).toBe("blocker");
      expect(x.message.toLowerCase()).not.toContain("not supported");
      expect(x.message.toLowerCase()).toMatch(/identify|import/);
    }
  });
  it("2.3 a part with a card does not give PART_NEEDS_IDENTIFY", () => {
    expect(codes(sensorOnly)).not.toContain("PART_NEEDS_IDENTIFY");
  });

  it("2.4 variants that reorder pins and are not named give VARIANT_UNCONFIRMED listing how_to_tell", () => {
    const c = card("hc-sr04");
    c.variants = [
      { ...c.variants![0], pin_order: ["VCC", "Trig", "Echo", "GND"] },
      { ...c.variants![1], pin_order: ["GND", "Echo", "Trig", "VCC"], how_to_tell: "Marked backwards." },
    ];
    c.variants[1].default = undefined;
    const p = plan([{ ref: "U1", part: "hc-sr04" }], [["U1.VCC", "board.VIN"]]);
    const found = resolvePlan(p, withCards(c)).problems.find((x) => x.code === "VARIANT_UNCONFIRMED");
    expect(found?.severity).toBe("blocker");
    expect(found?.message).toContain("Marked backwards.");
    expect(found?.message).toContain(c.variants[0].how_to_tell);
  });
  it("2.4 naming the variant, or variants with the same pins, gives no VARIANT_UNCONFIRMED", () => {
    expect(codes(sensorOnly)).not.toContain("VARIANT_UNCONFIRMED");
    const p = plan([{ ref: "U1", part: "hc-sr04" }], [["U1.VCC", "board.VIN"]]);
    expect(codes(p)).not.toContain("VARIANT_UNCONFIRMED");
  });

  it("2.5 pins resolve by id, label and label variant in any letter case", () => {
    const p = plan(
      [{ ref: "U1", part: "hc-sr04", variant: "hc-sr04-5v" }],
      [
        ["U1.vcc", "board.vin"],
        ["U1.Gnd", "board.gnd"],
        ["U1.TRIGGER", "board.d18"],
        ["U1.echo", "board.D19"],
      ],
    );
    const r = resolvePlan(p, real.library);
    expect(r.problems.filter((x) => x.code.startsWith("ENDPOINT"))).toEqual([]);
    expect(r.resolved?.connections.map((c) => c.from?.key)).toEqual([
      "part:U1.VCC",
      "part:U1.GND",
      "part:U1.Trig",
      "part:U1.Echo",
    ]);
    expect(r.resolved?.connections[0].to?.key).toBe("rail:5V");
  });
  it("2.5 a name that matches no pin does not resolve (see 2.6)", () => {
    expect(resolvePlan(plan([{ ref: "U1", part: "hc-sr04" }], [["U1.Vcc2", "board.VIN"]]), real.library).resolved?.connections[0].from).toBeNull();
  });

  it("2.6 an unknown pin or ref gives ENDPOINT_UNKNOWN listing valid pin ids", () => {
    const p = plan(
      [{ ref: "U1", part: "hc-sr04", variant: "hc-sr04-5v" }],
      [
        ["U1.SDA", "board.D18"],
        ["R9.1", "board.D19"],
      ],
    );
    const found = resolvePlan(p, real.library).problems.filter((x) => x.code === "ENDPOINT_UNKNOWN");
    expect(found.map((x) => x.endpoints[0])).toEqual(["U1.SDA", "R9.1"]);
    expect(found[0].message).toContain("VCC");
    expect(found[0].message).toContain("Echo");
  });
  it("2.6 valid endpoints give no ENDPOINT_UNKNOWN", () => {
    expect(codes(sensorOnly)).not.toContain("ENDPOINT_UNKNOWN");
  });

  it("2.7 a name shared by two pins gives ENDPOINT_AMBIGUOUS listing both ids", () => {
    const c = card("resistor");
    c.pins = c.pins.map((pin) => ({ ...pin, label_variants: ["A"] })) as IGORPartCard["pins"];
    const p = plan([{ ref: "R1", part: "resistor", value: "220R" }], [["R1.A", "board.D18"]]);
    const found = resolvePlan(p, withCards(c)).problems.find((x) => x.code === "ENDPOINT_AMBIGUOUS");
    expect(found?.severity).toBe("blocker");
    expect(found?.message).toContain("1");
    expect(found?.message).toContain("2");
  });
  it("2.7 a name that matches one pin is not ambiguous", () => {
    const p = plan([{ ref: "R1", part: "resistor", value: "220R" }], [["R1.1", "board.D18"]]);
    expect(codes(p)).not.toContain("ENDPOINT_AMBIGUOUS");
  });

  it("2.8 a variant id the card does not have gives VARIANT_UNKNOWN listing the valid ids", () => {
    const p = plan([{ ref: "U1", part: "hc-sr04", variant: "nope" }], [["U1.VCC", "board.VIN"]]);
    const found = resolvePlan(p, real.library).problems.find((x) => x.code === "VARIANT_UNKNOWN");
    expect(found?.message).toContain("hc-sr04-5v");
    expect(found?.message).toContain("hc-sr04p-3v3");
  });
  it("2.8 a real variant id gives no VARIANT_UNKNOWN", () => {
    expect(codes(sensorOnly)).not.toContain("VARIANT_UNKNOWN");
  });

  it("2.9 required pins in no connection give PIN_UNCONNECTED, with a fix for power and ground", () => {
    const p = plan(
      [{ ref: "U1", part: "hc-sr04", variant: "hc-sr04-5v" }],
      [["U1.Trig", "board.D18"]],
    );
    const found = resolvePlan(p, real.library).problems.filter((x) => x.code === "PIN_UNCONNECTED");
    const byPin = new Map(found.map((x) => [x.endpoints[0], x]));
    expect([...byPin.keys()].sort()).toEqual(["U1.Echo", "U1.GND", "U1.VCC"]);
    expect(byPin.get("U1.VCC")?.fix?.ops).toEqual([{ op: "add-connection", from: "U1.VCC", to: "board.VIN" }]);
    expect(byPin.get("U1.GND")?.fix?.ops).toEqual([{ op: "add-connection", from: "U1.GND", to: "board.GND" }]);
    expect(byPin.get("U1.Echo")?.fix).toBeNull();
  });
  it("2.9 pins marked required false may stay unwired, and wired pins give no problem", () => {
    const p = plan(
      [{ ref: "U1", part: "hx711", variant: "green-xfw" }],
      [
        ["U1.VCC", "board.3V3"],
        ["U1.GND", "board.GND"],
        ["U1.DT", "board.D18"],
        ["U1.SCK", "board.D19"],
        ["U1.E+", "board.D21"],
        ["U1.E-", "board.D22"],
        ["U1.A+", "board.D23"],
        ["U1.A-", "board.D25"],
      ],
    );
    expect(codes(p)).not.toContain("PIN_UNCONNECTED");
    expect(codes(sensorOnly)).not.toContain("PIN_UNCONNECTED");
  });

  it("2.10 a passive with no value, or a value parseValue rejects, gives VALUE_MISSING", () => {
    const missing = plan([{ ref: "R1", part: "resistor" }], [["R1.1", "board.D18"]]);
    const bad = plan([{ ref: "R1", part: "resistor", value: "lots" }], [["R1.1", "board.D18"]]);
    expect(codes(missing)).toContain("VALUE_MISSING");
    expect(codes(bad)).toContain("VALUE_MISSING");
  });
  it("2.10 a readable value gives no VALUE_MISSING", () => {
    for (const value of ["220R", "2.2k", "4k7"]) {
      const p = plan([{ ref: "R1", part: "resistor", value }], [["R1.1", "board.D18"]]);
      expect(codes(p)).not.toContain("VALUE_MISSING");
    }
  });

  it("2.11 two parts with one ref give REF_DUPLICATE", () => {
    const p = plan(
      [
        { ref: "R1", part: "resistor", value: "220R" },
        { ref: "R1", part: "resistor", value: "1k" },
      ],
      [["R1.1", "board.D18"]],
    );
    expect(codes(p)).toContain("REF_DUPLICATE");
  });
  it("2.11 distinct refs give no REF_DUPLICATE", () => {
    const p = plan(
      [
        { ref: "R1", part: "resistor", value: "220R" },
        { ref: "R2", part: "resistor", value: "1k" },
      ],
      [["R1.1", "board.D18"]],
    );
    expect(codes(p)).not.toContain("REF_DUPLICATE");
  });

  it("2.x a board pin that is not printed, or is a flash GPIO, gives PIN_NOT_ON_BOARD", () => {
    const board = structuredClone(real.boards[0]);
    board.pins.push({
      label: "SD0",
      gpio: 6,
      kind: "gpio",
      header: "left",
      position: 99,
      class: "never",
      roles: [],
    });
    const lib: Library = { ...real.library, boardProfiles: new Map([[board.id, { fileName: "b.json", board }]]) };
    const p = plan(
      [{ ref: "R1", part: "resistor", value: "220R" }],
      [
        ["R1.1", "board.D99"],
        ["R1.2", "board.SD0"],
      ],
    );
    const found = resolvePlan(p, lib).problems.filter((x) => x.code === "PIN_NOT_ON_BOARD");
    expect(found.map((x) => x.endpoints[0])).toEqual(["board.D99", "board.SD0"]);
    expect(codes(sensorOnly)).not.toContain("PIN_NOT_ON_BOARD");
  });
});

describe("Requirement 3: netlist", () => {
  function nets(p: IGORPlan) {
    const r = resolvePlan(p, real.library);
    if (r.resolved === null) throw new Error("unresolved");
    return { resolved: r.resolved, netlist: buildNetlist(r.resolved) };
  }

  it("3.6 both pins of a passive in one net give PART_BYPASSED (warning)", () => {
    const p = plan([{ ref: "R1", part: "resistor", value: "220R" }], [["R1.1", "board.D18"], ["R1.2", "board.D18"]]);
    const result = checkPlan(p, context);
    const found = result.problems.find((x) => x.code === "PART_BYPASSED");
    expect(found?.severity).toBe("warning");
    expect(found?.refs).toEqual(["R1"]);
  });
  it("3.6 a passive with its pins in different nets gives no PART_BYPASSED", () => {
    const p = plan([{ ref: "R1", part: "resistor", value: "220R" }], [["R1.1", "board.D18"], ["R1.2", "board.D19"]]);
    expect(checkPlan(p, context).problems.map((x) => x.code)).not.toContain("PART_BYPASSED");
  });

  it("3.1 a chain of connections joins endpoints, and passive pins stay apart", () => {
    const p = plan(
      [{ ref: "R1", part: "resistor", value: "220R" }],
      [["board.D18", "R1.1"], ["R1.2", "board.D19"]],
    );
    const { netlist } = nets(p);
    const holding = (key: string) => netlist.nets.find((n) => n.members.includes(key));
    expect(holding("board:D18")).toBe(holding("part:R1.1"));
    expect(holding("part:R1.1")).not.toBe(holding("part:R1.2"));
  });

  it("3.2 every ground header pin is one net and each rail is its own", () => {
    const p = plan(
      [{ ref: "R1", part: "resistor", value: "220R" }, { ref: "R2", part: "resistor", value: "220R" }],
      [["R1.1", "board.GND"], ["R2.1", "board.GND"], ["R1.2", "board.3V3"], ["R2.2", "board.VIN"]],
    );
    const { netlist } = nets(p);
    expect(netlist.nets.filter((n) => n.klass === "ground")).toHaveLength(1);
    expect(netlist.nets.find((n) => n.name === "3V3")?.klass).toBe("supply-3v3");
    expect(netlist.nets.find((n) => n.name === "5V")?.klass).toBe("supply-5v");
    expect(netlist.nets.find((n) => n.name === "GND")?.members).toEqual(["part:R1.1", "part:R2.1", "rail:GND"]);
  });

  it("3.5 net names and members do not depend on connection order or direction", () => {
    const a = plan([{ ref: "R1", part: "resistor", value: "220R" }], [["R1.1", "board.D18"], ["R1.2", "board.D19"]]);
    const b = plan([{ ref: "R1", part: "resistor", value: "220R" }], [["board.D19", "R1.2"], ["board.D18", "R1.1"]]);
    expect(nets(a).netlist).toEqual(nets(b).netlist);
  });

  it("joining two rails gives SUPPLY_SHORT; separate rails do not", () => {
    const short = plan([{ ref: "R1", part: "resistor", value: "220R" }], [["board.3V3", "board.VIN"], ["R1.1", "board.D18"]]);
    const gnd = plan([{ ref: "R1", part: "resistor", value: "220R" }], [["board.3V3", "board.GND"], ["R1.1", "board.D18"]]);
    const fine = plan([{ ref: "R1", part: "resistor", value: "220R" }], [["R1.1", "board.3V3"], ["R1.2", "board.GND"]]);
    expect(checkPlan(short, context).problems.map((x) => x.code)).toContain("SUPPLY_SHORT");
    expect(checkPlan(gnd, context).problems.map((x) => x.code)).toContain("SUPPLY_SHORT");
    expect(checkPlan(fine, context).problems.map((x) => x.code)).not.toContain("SUPPLY_SHORT");
  });
});

describe("Requirement 4: refusals", () => {
  const base = plan(
    [{ ref: "U1", part: "hc-sr04", variant: "hc-sr04-5v" }],
    [["U1.VCC", "board.VIN"], ["U1.GND", "board.GND"]],
  );
  const refusalCodes = (c: IGORPartCard, p: IGORPlan = base) =>
    refusalProblems(p, withCards(c)).map((x) => x.code);

  it("4.1 a card supply min_v above 12 gives REFUSED_VOLTAGE", () => {
    const c = card("hc-sr04");
    c.electrical.supply!.min_v = 13;
    expect(refusalCodes(c)).toEqual(["REFUSED_VOLTAGE"]);
  });
  it("4.1 power.external_v above 12 gives REFUSED_VOLTAGE (the schema stops it earlier, so the rule is called directly)", () => {
    const p = { ...base, power: { source: "external-vin", external_v: 24 } } as unknown as IGORPlan;
    expect(refusalProblems(p, real.library).map((x) => x.code)).toEqual(["REFUSED_VOLTAGE"]);
    expect(checkPlan(p, context).problems.map((x) => x.code)).toEqual(["PLAN_INVALID"]);
  });
  it("4.1 12 V exactly and the real sensor are not refused", () => {
    const p = { ...base, power: { source: "external-vin", external_v: 12 } } as unknown as IGORPlan;
    expect(refusalProblems(p, real.library)).toEqual([]);
  });

  it("4.2 current_ma.typ or .max above 1000 gives REFUSED_HIGH_POWER", () => {
    const typ = card("hc-sr04");
    typ.electrical.current_ma.typ = 1001;
    const max = card("hc-sr04");
    max.electrical.current_ma.max = 1500;
    expect(refusalCodes(typ)).toEqual(["REFUSED_HIGH_POWER"]);
    expect(refusalCodes(max)).toEqual(["REFUSED_HIGH_POWER"]);
  });
  it("4.2 a load interface current above 1000 gives REFUSED_HIGH_POWER, 1000 does not", () => {
    const led = card("led-5mm");
    if (led.interface.type !== "load") throw new Error("led card is not a load");
    const p = plan([{ ref: "LED1", part: "led-5mm" }], [["LED1.A", "board.D18"]]);
    led.interface.current_ma = 1500;
    expect(refusalProblems(p, withCards(led)).map((x) => x.code)).toEqual(["REFUSED_HIGH_POWER"]);
    led.interface.current_ma = 1000;
    expect(refusalProblems(p, withCards(led))).toEqual([]);
  });

  it("4.3 hazard mains, lithium-cell and charger give REFUSED_HAZARD", () => {
    for (const hazard of ["mains", "lithium-cell", "charger"] as const) {
      const c = card("hc-sr04");
      c.hazard = hazard;
      expect(refusalCodes(c)).toEqual(["REFUSED_HAZARD"]);
    }
  });
  it("4.3 a card with no hazard field is not refused", () => {
    expect(refusalProblems(base, real.library)).toEqual([]);
  });

  it("4.4 a refusal is one sentence, offers no fix, and is the only thing returned", () => {
    const c = card("hc-sr04");
    c.hazard = "mains";
    const result = checkPlan(base, ctx(withCards(c)));
    expect(result.buildable).toBe(false);
    expect(result.problems.map((x) => x.code)).toEqual(["REFUSED_HAZARD"]);
    expect(result.problems[0].fix).toBeNull();
    expect(result.problems[0].message.match(/[.!?]/g)).toHaveLength(1);
    expect(result.gates).toEqual([]);
  });
  it("4.4 a plan with no refusal still runs the other rules", () => {
    const result = checkPlan(sensorOnly, context);
    expect(result.problems.some((x) => x.code.startsWith("REFUSED_"))).toBe(false);
    expect(result.netlist).not.toBeNull();
  });

  it("4.5 several refusals come in the order voltage, high power, hazard", () => {
    const c = card("hc-sr04");
    c.hazard = "charger";
    c.electrical.current_ma.max = 2000;
    c.electrical.supply!.min_v = 24;
    const result = checkPlan(base, ctx(withCards(c)));
    expect(result.problems.map((x) => x.code)).toEqual(["REFUSED_VOLTAGE", "REFUSED_HIGH_POWER", "REFUSED_HAZARD"]);
  });
  it("4.5 only the refusals that apply are returned", () => {
    const c = card("hc-sr04");
    c.hazard = "charger";
    expect(refusalCodes(c)).toEqual(["REFUSED_HAZARD"]);
  });

  it("4.6 a non-passive card with no current figure gives DATA_MISSING naming the card", () => {
    const c = card("hc-sr04");
    c.electrical.current_ma = { idle: null, typ: null, max: null };
    const found = checkPlan(sensorOnly, ctx(withCards(c))).problems.find((x) => x.code === "DATA_MISSING");
    expect(found?.severity).toBe("blocker");
    expect(found?.refs).toEqual(["U1"]);
    expect(found?.message).toContain(c.identity.name);
  });
  it("4.6 a card with a current figure, and a passive with none, give no DATA_MISSING", () => {
    expect(checkPlan(sensorOnly, context).problems.map((x) => x.code)).not.toContain("DATA_MISSING");
    const r = plan([{ ref: "R1", part: "resistor", value: "220R" }], [["R1.1", "board.D18"]]);
    expect(checkPlan(r, context).problems.map((x) => x.code)).not.toContain("DATA_MISSING");
  });
});
