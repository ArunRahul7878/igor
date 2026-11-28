/**
 * Example tests for gate requirements: Requirement 16 and the gate criteria of
 * 9.7, 9.9, 10.4, 10.5, 11.2 and 12.6. One passing and one failing case each.
 * Requirement 15 gates are covered in `imported-gates.test.ts`.
 *
 * "Failing" cases either remove a gate in memory and expect `GATE_COVERAGE_GAP`,
 * or change a card in memory so the gate no longer applies. Nothing in data/ is
 * edited and no card is marked verified.
 *
 * Arithmetic for the reference values:
 *   220 ohm at 5 %      -> 209 to 231 ohm
 *   3.3 kohm at 5 %     -> 3135 to 3465 ohm (divider tap to ground)
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { loadRealLibrary } from "../../../tests/property/helpers/real-library";
import type { IGORPartCard, IGORPlan, Library } from "../../parts";
import { checkPlan } from "../index";
import { buildNetlist } from "../netlist";
import { resolvePlan } from "../resolve";
import type { ResolvedPlan } from "../resolve";
import type { GateRequirement, Problem } from "../types";
import { buildCircuit, buildFaults, checkCoverage, gateClaims } from "./coverage";
import { evaluateGate, readingDisjoint, readingMatches } from "./evaluate";
import { generateGates } from "./generate";

const real = loadRealLibrary();
const BOARD = "esp32-devkit-v1-30pin";

function realCard(id: string): IGORPartCard {
  const found = real.cards.find((c) => c.id === id);
  if (found === undefined) throw new Error(`no card ${id}`);
  return structuredClone(found);
}

function withCards(...cards: IGORPartCard[]): Library {
  const partCards = new Map(real.library.partCards);
  for (const c of cards) partCards.set(c.id, { fileName: `${c.id}.json`, card: c });
  return { ...real.library, partCards };
}

function examplePlan(name: string): IGORPlan {
  const file = join(__dirname, "..", "..", "..", "data", "plans", "examples", `${name}.igor.json`);
  return JSON.parse(readFileSync(file, "utf8")) as IGORPlan;
}

function plan(parts: Array<Record<string, unknown>>, connections: Array<[string, string]>): IGORPlan {
  return {
    igor_plan: "1.0",
    title: "t",
    board: BOARD,
    parts,
    connections: connections.map(([from, to]) => ({ from, to })),
  } as unknown as IGORPlan;
}

interface Built {
  resolved: ResolvedPlan;
  gates: GateRequirement[];
}

function build(p: IGORPlan, library: Library = real.library): Built {
  const resolved = resolvePlan(p, library).resolved;
  if (resolved === null) throw new Error("plan did not resolve");
  return { resolved, gates: generateGates(resolved, buildNetlist(resolved)) };
}

const ids = (gates: readonly GateRequirement[]): string[] => gates.map((g) => g.id);

function gate(gates: readonly GateRequirement[], id: string): GateRequirement {
  const found = gates.find((g) => g.id === id);
  if (found === undefined) throw new Error(`no gate ${id} in ${ids(gates).join(", ")}`);
  return found;
}

/** Coverage gaps when the gates whose id matches `drop` are removed. */
function gapsWithout(built: Built, drop: (id: string) => boolean): Problem[] {
  return checkCoverage(
    built.resolved,
    built.gates.filter((g) => !drop(g.id)),
  );
}

const ultrasonic = examplePlan("ultrasonic-distance");
const plantAlarm = examplePlan("plant-alarm");
const weather = examplePlan("weather-station");

describe("16.1 every gate has one phase, a measurement, and hints", () => {
  const { gates } = build(ultrasonic);
  it("pass: every gate has a valid phase, mode and probe points; protection gates carry an expectation, classes and hints", () => {
    const phases = ["part-alone", "unpowered", "powered", "self-test"];
    for (const g of gates) {
      expect(phases).toContain(g.phase);
      expect(g.check.mode.length).toBeGreaterThan(0);
      expect(g.check.red.length).toBeGreaterThan(0);
      expect(g.check.black.length).toBeGreaterThan(0);
    }
    for (const g of gates.filter((x) => x.phase === "unpowered")) {
      expect(g.check.expect).toBeDefined();
      expect(g.check.protects_against?.length).toBeGreaterThan(0);
      expect(g.check.if_fail?.length).toBeGreaterThan(0);
    }
  });
  it("fail: a gate that names no fault class and has no expectation claims nothing", () => {
    const built = build(ultrasonic);
    const stripped = built.gates.map((g) => {
      const check = { ...g.check };
      delete check.protects_against;
      delete check.expect;
      return { ...g, check };
    });
    expect(checkCoverage(built.resolved, stripped).length).toBeGreaterThan(0);
  });
});

describe("16.2 powered and self-test gates are never protection", () => {
  it("pass: no powered or self-test gate names a fault class", () => {
    for (const p of [ultrasonic, plantAlarm, weather]) {
      for (const g of build(p).gates.filter((x) => x.phase === "powered" || x.phase === "self-test")) {
        expect(g.check.protects_against).toBeUndefined();
      }
    }
  });
  it("fail: a powered gate forced to name every fault class is still not counted", () => {
    const built = build(ultrasonic);
    const forged = built.gates
      .filter((g) => g.phase === "powered" || g.phase === "self-test")
      .map((g) => ({
        ...g,
        check: {
          ...g.check,
          expect: { state: "continuity" as const },
          protects_against: ["wrong-rail", "supply-short", "missing-wire", "wrong-row", "reversed-supply"] as never,
        },
      }));
    expect(checkCoverage(built.resolved, forged).length).toBeGreaterThan(0);
  });
});

describe("16.3 supply connections: continuity to the rail, none to the others", () => {
  const built = build(ultrasonic);
  it("pass: HC-SR04 VCC is checked to 5V and not to 3V3", () => {
    const cont = gate(built.gates, "rail-cont:U1.VCC:5V");
    expect(cont.phase).toBe("unpowered");
    expect(cont.check.expect).toEqual({ state: "continuity" });
    expect(cont.check.black).toBe("board:VIN");
    const none = gate(built.gates, "rail-none:U1.VCC:3V3");
    expect(none.phase).toBe("unpowered");
    expect(none.check.expect).toEqual({ state: "no-continuity" });
  });
  it("fail: without those gates a wrong-rail fault on U1.VCC is a coverage gap", () => {
    const gaps = gapsWithout(built, (id) => id.startsWith("rail-none:U1.VCC") || id.startsWith("rail-cont:U1.VCC"));
    expect(gaps.some((p) => p.code === "GATE_COVERAGE_GAP" && p.refs.includes("U1"))).toBe(true);
  });
});

describe("16.4 ground continuity and no supply-ground continuity per part", () => {
  const built = build(ultrasonic);
  it("pass: gnd-cont and supply-ground gates exist and are unpowered", () => {
    const g = gate(built.gates, "gnd-cont:U1.GND:GND");
    expect(g.phase).toBe("unpowered");
    expect(g.check.expect).toEqual({ state: "continuity" });
    const s = gate(built.gates, "supply-ground:U1.VCC");
    expect(s.phase).toBe("unpowered");
    expect(s.check.expect).toEqual({ state: "no-continuity" });
  });
  it("fail: without the ground wire gate the missing ground wire is a coverage gap", () => {
    const gaps = gapsWithout(built, (id) => id.startsWith("gnd-cont:U1.GND"));
    expect(gaps.some((p) => p.code === "GATE_COVERAGE_GAP" && p.refs.includes("U1"))).toBe(true);
  });
});

describe("16.5 no continuity between each used rail and ground at the board", () => {
  it("pass: one gate per used rail, told to repeat at every stage", () => {
    const ultra = build(ultrasonic).gates;
    const g = gate(ultra, "board-short:5V");
    expect(g.phase).toBe("unpowered");
    expect(g.check.expect).toEqual({ state: "no-continuity" });
    expect(g.check.user_action).toContain("every stage");
    expect(ids(ultra)).not.toContain("board-short:3V3");
    expect(ids(build(plantAlarm).gates)).toContain("board-short:3V3");
  });
  it("fail: without it a rail-to-ground short at the board is a coverage gap", () => {
    const built = build(ultrasonic);
    // Other gates (the part-alone supply checks) also claim supply-short, so drop all of them.
    const shorts = new Set(built.gates.filter((g) => g.check.protects_against?.includes("supply-short")).map((g) => g.id));
    expect(shorts.has("board-short:5V")).toBe(true);
    const gaps = gapsWithout(built, (id) => shorts.has(id));
    expect(gaps.some((p) => p.reason.includes("supply-short:rail:5V"))).toBe(true);
  });
});

describe("16.6 resistor value gates", () => {
  const built = build(ultrasonic);
  it("pass: the LED resistor is checked to 209 to 231 ohm", () => {
    const g = gate(built.gates, "resistor:R3");
    expect(g.phase).toBe("unpowered");
    expect(g.check.mode).toBe("resistance");
    expect(g.check.expect).toEqual({ min: 209, max: 231, unit: "ohm" });
  });
  it("fail: with the resistor gate removed, a wrong or missing R3 is a coverage gap", () => {
    const gaps = gapsWithout(built, (id) => id === "resistor:R3");
    expect(gaps.some((p) => p.code === "GATE_COVERAGE_GAP" && p.refs.includes("R3"))).toBe(true);
  });
  it("fail: an LED with its resistor gate removed is a blocker naming the resistor", () => {
    const alarm = build(plantAlarm);
    const gaps = gapsWithout(alarm, (id) => id === "resistor:R1");
    const gap = gaps.find((p) => p.code === "GATE_COVERAGE_GAP" && p.refs.includes("R1"));
    expect(gap?.severity).toBe("blocker");
    expect(gap?.fix).toBeNull();
  });
});

describe("16.7 divider tap to ground", () => {
  const built = build(ultrasonic);
  it("pass: tap gate expects 3135 to 3465 ohm and comes before the signal wire", () => {
    const g = gate(built.gates, "divider-tap:R2");
    expect(g.phase).toBe("unpowered");
    expect(g.check.expect).toEqual({ min: 3135, max: 3465, unit: "ohm" });
    expect(g.order_before).toBe("sig-cont:R1.2:D19");
    expect(ids(built.gates)).toContain(g.order_before);
  });
  it("fail: a plan without a divider has no tap gate", () => {
    expect(ids(build(weather).gates).some((id) => id.startsWith("divider-tap:"))).toBe(false);
  });
});

describe("16.8 polarity", () => {
  const built = build(ultrasonic);
  it("pass: the LED gets an unpowered polarity gate", () => {
    const g = gate(built.gates, "polarity:LED1");
    expect(g.phase).toBe("unpowered");
    expect(g.check.protects_against).toContain("reversed-polarity");
  });
  it("fail: a resistor is not polarised and gets none; removing the LED's gate leaves a gap", () => {
    expect(ids(built.gates)).not.toContain("polarity:R1");
    const gaps = gapsWithout(built, (id) => id === "polarity:LED1");
    expect(gaps.some((p) => p.code === "GATE_COVERAGE_GAP" && p.refs.includes("LED1"))).toBe(true);
  });
});

describe("16.9 signal connections to a board pin", () => {
  const built = build(ultrasonic);
  it("pass: continuity end to end and no continuity to each rail", () => {
    const cont = gate(built.gates, "sig-cont:U1.Trig:D18");
    expect(cont.check.expect).toEqual({ state: "continuity" });
    expect(gate(built.gates, "sig-none:U1.Trig:D18:3V3").check.expect).toEqual({ state: "no-continuity" });
    expect(gate(built.gates, "sig-none:U1.Trig:D18:5V").check.expect).toEqual({ state: "no-continuity" });
  });
  it("fail: without the none-to-rail gates a signal wire one row off onto a rail is a gap", () => {
    // The continuity gate also claims wrong-row, so drop both gates of the wire.
    const gaps = gapsWithout(built, (id) => id.startsWith("sig-none:U1.Trig") || id.startsWith("sig-cont:U1.Trig"));
    expect(gaps.some((p) => p.code === "GATE_COVERAGE_GAP" && p.refs.includes("U1"))).toBe(true);
  });
});

describe("16.10 a gate claims a fault class only when the faulted reading is disjoint", () => {
  const built = build(ultrasonic);
  const base = buildCircuit(built.resolved);
  const faults = buildFaults(built.resolved, base);
  it("pass: the 220 ohm gate claims a wrong-value fault on R3", () => {
    const g = gate(built.gates, "resistor:R3");
    const wrong = faults.filter((f) => f.klass === "wrong-value" && f.refs.includes("R3"));
    expect(wrong.length).toBeGreaterThan(0);
    expect(wrong.every((f) => gateClaims(g, base, f, built.resolved))).toBe(true);
  });
  it("fail: the part-alone card check (0 to 100 Mohm) overlaps every reading, so it claims nothing", () => {
    const g = gate(built.gates, "card:R3:value");
    expect(faults.some((f) => gateClaims(g, base, f, built.resolved))).toBe(false);
  });
});

describe("16.11 coverage gaps", () => {
  it("pass: the three example plans have no GATE_COVERAGE_GAP", () => {
    for (const p of [ultrasonic, plantAlarm, weather]) {
      const result = checkPlan(p, { library: real.library, validator: real.validator });
      expect(result.problems.filter((x) => x.code === "GATE_COVERAGE_GAP")).toEqual([]);
    }
  });
  it("fail: with every protection gate removed, each fault gives a blocker that names the fault", () => {
    const built = build(ultrasonic);
    const gaps = gapsWithout(built, () => true);
    expect(gaps.length).toBeGreaterThan(0);
    for (const g of gaps) {
      expect(g.code).toBe("GATE_COVERAGE_GAP");
      expect(g.severity).toBe("blocker");
      expect(g.reason).toMatch(/fault/);
    }
  });
});

describe("16.12 self-test gates", () => {
  it("pass: HX711 self-test carries the card's command, params and pass criteria, in phase self-test", () => {
    const card = realCard("hx711");
    const g = gate(build(hxPlan()).gates, "selftest:U1");
    expect(g.phase).toBe("self-test");
    expect(g.selfTest?.command).toBe(card.checks.self_test?.command);
    expect(g.selfTest?.params).toEqual(card.checks.self_test?.params);
    expect(g.selfTest?.pass).toEqual(card.checks.self_test?.pass);
    expect(g.check.protects_against).toBeUndefined();
  });
  it("fail: a card with no self_test and no I2C interface gets no self-test gate", () => {
    const card = realCard("hc-sr04");
    card.checks.self_test = null;
    const built = build(ultrasonic, withCards(card));
    expect(ids(built.gates)).not.toContain("selftest:U1");
  });
});

describe("16.13 via_host attaches the self-test to the host's pins", () => {
  const built = build(hxPlan());
  it("pass: the load cell self-test attaches to the HX711", () => {
    const g = gate(built.gates, "selftest:LC1");
    expect(g.ref).toBe("U1");
    expect(g.selfTest?.via_host).toBe(true);
    expect(g.check.red).toMatch(/^ref:U1\./);
  });
  it("fail: a self-test without via_host stays on its own part", () => {
    const g = gate(built.gates, "selftest:U1");
    expect(g.ref).toBe("U1");
    expect(g.selfTest?.via_host).toBe(false);
    const alarm = gate(build(plantAlarm).gates, "selftest:U1");
    expect(alarm.ref).toBe("U1");
  });
});

describe("9.7 part-alone pull-up check when onboard pull-ups vary", () => {
  it("pass: the SSD1306 card (`varies`) gets a part-alone pull-up gate with no fixed range", () => {
    const g = gate(build(weather).gates, "i2c-pullup:DS1");
    expect(g.phase).toBe("part-alone");
    expect(g.check.mode).toBe("resistance");
    expect(g.check.expect).toBeUndefined();
  });
  it("fail: the same card with pull-ups known to be absent gets no such gate", () => {
    const card = realCard("ssd1306-oled-i2c");
    if (card.interface.type !== "i2c") throw new Error("not i2c");
    card.interface.pullups_onboard = { present: "no", ohms: null, to: "unknown" } as never;
    expect(ids(build(weather, withCards(card)).gates)).not.toContain("i2c-pullup:DS1");
  });
});

describe("9.9 I2C self-test: scan, plus ID read where the card has an ID register", () => {
  it("pass: a card with an ID register is read for its ID", () => {
    const card = realCard("bme280");
    card.checks.self_test = null;
    if (card.interface.type !== "i2c" || card.interface.id_register === null) throw new Error("bme280 needs an id register");
    const g = gate(build(weather, withCards(card)).gates, "selftest:U1");
    expect(g.phase).toBe("self-test");
    expect(g.selfTest?.command).toBe("i2c_id");
    expect(g.selfTest?.pass).toHaveProperty("id_one_of");
  });
  it("fail: a card without an ID register is scanned only, with no ID expectation", () => {
    const card = realCard("ssd1306-oled-i2c");
    card.checks.self_test = null;
    const g = gate(build(weather, withCards(card)).gates, "selftest:DS1");
    expect(g.selfTest?.command).toBe("i2c_scan");
    expect(g.selfTest?.pass).not.toHaveProperty("id_one_of");
  });
});

describe("10.4 ADC clipping widens the expected interval of an analog gate", () => {
  function soilWith(expect: { min: number; max: number }, outMin: number, outMax: number): Library {
    const card = realCard("soil-moisture-capacitive");
    if (card.interface.type !== "analog") throw new Error("not analog");
    card.interface.out_min_v = outMin;
    card.interface.out_max_v = outMax;
    const meter = card.checks.meter.find((m) => m.id === "output-in-air");
    if (meter === undefined) throw new Error("no meter check");
    meter.expect = { min: expect.min, max: expect.max, unit: "V" };
    return withCards(card);
  }
  // Usable ADC range is 0.15 to 2.45 V.
  it("pass: an output that can fall to 0 V widens an expectation that starts at 0.1 V", () => {
    const g = gate(build(plantAlarm, soilWith({ min: 0.1, max: 2.4 }, 0, 3)).gates, "card:U1:output-in-air");
    expect(g.check.expect).toEqual({ min: 0, max: 2.4, unit: "V" });
  });
  it("fail: an output inside the usable range leaves the expectation alone", () => {
    const g = gate(build(plantAlarm, soilWith({ min: 0.5, max: 2.4 }, 0.2, 2.4)).gates, "card:U1:output-in-air");
    expect(g.check.expect).toEqual({ min: 0.5, max: 2.4, unit: "V" });
  });
});

describe("10.5 analog output gets a powered gate and a self-test", () => {
  it("pass: the soil sensor has both", () => {
    const gates = build(plantAlarm).gates;
    expect(gate(gates, "card:U1:output-in-air").phase).toBe("powered");
    expect(gate(gates, "selftest:U1").phase).toBe("self-test");
  });
  it("fail: a plan with no analog part has no powered card gate for one", () => {
    const gates = build(ultrasonic).gates;
    expect(gates.some((g) => g.id === "card:U1:output-in-air")).toBe(false);
  });
});

describe("11.2 pulse interface gets its self-test as a self-test gate", () => {
  it("pass: HC-SR04 self-test is in phase self-test with the card's command", () => {
    const card = realCard("hc-sr04");
    const g = gate(build(ultrasonic).gates, "selftest:U1");
    expect(g.phase).toBe("self-test");
    expect(g.selfTest?.command).toBe(card.checks.self_test?.command);
  });
  it("fail: with the card's self_test removed there is nothing to add", () => {
    const card = realCard("hc-sr04");
    card.checks.self_test = null;
    expect(ids(build(ultrasonic, withCards(card)).gates)).not.toContain("selftest:U1");
  });
});

describe("12.6 hosted part-alone checks come before the hosted part is wired", () => {
  const built = build(hxPlan());
  it("pass: the load cell's part-alone checks are ordered before its first wire to the HX711", () => {
    const alone = built.gates.filter((g) => g.id.startsWith("card:LC1:") && g.phase === "part-alone");
    expect(alone.length).toBeGreaterThan(0);
    for (const g of alone) {
      expect(g.order_before).toMatch(/^wire-cont:/);
      expect(ids(built.gates)).toContain(g.order_before);
    }
  });
  it("fail: a part-alone check on a part that is not hosted has no wire to precede", () => {
    const g = gate(build(plantAlarm).gates, "card:R1:value");
    expect(g.order_before).toBeUndefined();
  });
});

describe("example plans", () => {
  it("ultrasonic, plant alarm and weather station have no GATE_COVERAGE_GAP", () => {
    for (const p of [ultrasonic, plantAlarm, weather]) {
      const codes = checkPlan(p, { library: real.library, validator: real.validator }).problems.map((x) => x.code);
      expect(codes).not.toContain("GATE_COVERAGE_GAP");
    }
  });
});

function hxPlan(): IGORPlan {
  return plan(
    [
      { ref: "U1", part: "hx711" },
      { ref: "LC1", part: "load-cell-4wire" },
    ],
    [
      ["U1.VCC", "board.3V3"],
      ["U1.GND", "board.GND"],
      ["U1.DT", "board.D16"],
      ["U1.SCK", "board.D17"],
      ["LC1.E+", "U1.E+"],
      ["LC1.E-", "U1.E-"],
      ["LC1.A+", "U1.A+"],
      ["LC1.A-", "U1.A-"],
    ],
  );
}

describe("16.10 wrong-row claim through a rail-none gate (neighbour on a rail, and not)", () => {
  // R1 pins 1 and 2 are neighbours. R1.1 is wired to 3V3.
  // (a) R1.2 is wired to VIN (5V): moving that wire one row off, onto R1.1, puts 5V on R1.1's net.
  // (b) R1.2 is wired to D26: moving it onto R1.1 puts a signal pin, not a rail, on R1.1's net.
  const partsList = [{ ref: "R1", part: "resistor", value: "220R" }];
  const rowFault = (built: Built, a: string, b: string, target: string) => {
    const base = buildCircuit(built.resolved);
    const fault = buildFaults(built.resolved, base).find(
      (f) => f.klass === "wrong-row" && f.endpoints.includes(a) && f.endpoints.includes(b) && f.id.endsWith(`:${target}`),
    );
    return { base, fault };
  };

  it("pass: the 5V wire one row off onto the 3V3 pin is claimed by rail-none:R1.1:5V", () => {
    const built = build(plan(partsList, [["R1.1", "board.3V3"], ["R1.2", "board.VIN"]]));
    const g = gate(built.gates, "rail-none:R1.1:5V");
    const { base, fault } = rowFault(built, "R1.2", "board.VIN", "part:R1.1");
    expect(fault).toBeDefined();
    if (fault === undefined) return;
    const normal = evaluateGate(g.check, g.ref, base, built.resolved.board);
    const faulted = evaluateGate(g.check, g.ref, fault.circuit, built.resolved.board);
    const want = g.check.expect as NonNullable<GateRequirement["check"]["expect"]>;
    expect(readingMatches(normal, want)).toBe(true);
    expect(readingDisjoint(faulted, want)).toBe(true);
    expect(gateClaims(g, base, fault, built.resolved)).toBe(true);
  });

  it("fail: a signal wire one row off onto the 3V3 pin is not claimed by rail-none:R1.1:5V", () => {
    const built = build(plan(partsList, [["R1.1", "board.3V3"], ["R1.2", "board.D26"]]));
    const g = gate(built.gates, "rail-none:R1.1:5V");
    const { base, fault } = rowFault(built, "R1.2", "board.D26", "part:R1.1");
    expect(fault).toBeDefined();
    if (fault === undefined) return;
    const normal = evaluateGate(g.check, g.ref, base, built.resolved.board);
    const faulted = evaluateGate(g.check, g.ref, fault.circuit, built.resolved.board);
    const want = g.check.expect as NonNullable<GateRequirement["check"]["expect"]>;
    expect(readingMatches(normal, want)).toBe(true);
    expect(readingMatches(faulted, want)).toBe(true);
    expect(gateClaims(g, base, fault, built.resolved)).toBe(false);
  });
});
