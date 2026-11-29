/**
 * Truth pass of 29 Nov 2026 (docs/rules-review-2026-11-29.md): each rule says only what is
 * electrically true, at the strength a competent engineer would give it. The real board
 * profile and the real cards; in-memory copies of a card where a case needs a trait that no
 * real card has. Nothing in data/ is edited.
 */
import { describe, expect, it } from "vitest";
import { loadRealLibrary } from "../../tests/property/helpers/real-library";
import type { IGORBoardProfile, IGORPartCard, IGORPlan, Library } from "../parts";
import { acceptFixes, checkPlan, harmLabel, harmRank } from "./index";
import { compareProblems } from "./runner";
import type { CheckResult, Problem } from "./types";

const real = loadRealLibrary();
const BOARD = "esp32-devkit-v1-30pin";

type Loose = { [k: string]: unknown };

function withCard(id: string, edit: (c: Loose) => void): Library {
  const found = real.cards.find((c) => c.id === id);
  if (found === undefined) throw new Error(`no card ${id}`);
  const copy = structuredClone(found) as unknown as Loose;
  edit(copy);
  const partCards = new Map(real.library.partCards);
  partCards.set(id, { fileName: `${id}.json`, card: copy as unknown as IGORPartCard });
  return { ...real.library, partCards };
}
function withBoard(edit: (b: { pins: Loose[]; gpio_electrical: Loose } & Loose) => void): Library {
  const found = real.boards.find((b) => b.id === BOARD);
  if (found === undefined) throw new Error("no board");
  const copy = structuredClone(found) as unknown as { pins: Loose[]; gpio_electrical: Loose } & Loose;
  edit(copy);
  const boardProfiles = new Map(real.library.boardProfiles);
  boardProfiles.set(BOARD, { fileName: `${BOARD}.json`, board: copy as unknown as IGORBoardProfile });
  return { ...real.library, boardProfiles };
}
function run(p: unknown, library: Library = real.library): CheckResult {
  return checkPlan(p as IGORPlan, { library, validator: real.validator });
}
function plan(parts: Loose[], connections: Array<[string, string]>, extra: Loose = {}): IGORPlan {
  return {
    igor_plan: "1.0",
    title: "t",
    board: BOARD,
    parts,
    connections: connections.map(([from, to]) => ({ from, to })),
    ...extra,
  } as unknown as IGORPlan;
}
const find = (r: CheckResult, code: string): Problem | undefined => r.problems.find((p) => p.code === code);
const codes = (r: CheckResult): string[] => r.problems.map((p) => p.code);

const servo = { ref: "M1", part: "sg90" };
const servoWires = (power: string): Array<[string, string]> => [["M1.VCC", power], ["M1.GND", "board.GND"], ["M1.SIG", "board.D13"]];
const cap = [{ ref: "C1", part: "capacitor-electrolytic", variant: "470uf-25v", value: "470uF" }];
const capWires = (): Array<[string, string]> => [["C1.+", "M1.VCC"], ["C1.-", "M1.GND"]];

describe("task 1: a load over its supply pin's budget is a blocker with a fix", () => {
  it("an SG90 on 3V3 is a blocker, and the fix moves its power wire to VIN", () => {
    const p = plan([servo, ...cap], [...servoWires("board.3V3"), ...capWires()]);
    const r = run(p);
    const over = find(r, "RAIL_OVER_BUDGET");
    expect(over?.severity).toBe("blocker");
    expect(r.buildable).toBe(false);
    expect(over?.refs).toEqual(["M1"]);
    expect(over?.fix?.ops).toEqual([{ op: "move-end", connection: 0, end: "to", to: "board.VIN" }]);
  });

  it("accepting the fix leaves the servo on VIN and the plan buildable", () => {
    const accepted = acceptFixes(plan([servo, ...cap], [...servoWires("board.3V3"), ...capWires()]), { library: real.library, validator: real.validator });
    expect(accepted.result.buildable).toBe(true);
    expect(accepted.plan.connections[0]).toMatchObject({ from: "M1.VCC", to: "board.VIN" });
  });

  it("the same servo on VIN raises no over-budget finding (its running current fits the rail)", () => {
    const r = run(plan([servo, ...cap], [...servoWires("board.VIN"), ...capWires()]));
    expect(codes(r)).not.toContain("RAIL_OVER_BUDGET");
    expect(r.buildable).toBe(true);
  });

  it("when no rail can carry it, the finding stays open, has no fix, and says an outside supply is needed", () => {
    // 12 V on VIN is above what the SG90 card takes, so VIN cannot be the way out.
    const p = plan([servo, ...cap], [...servoWires("board.3V3"), ...capWires()], { power: { source: "external-vin", external_v: 12 } });
    const over = find(run(p), "RAIL_OVER_BUDGET");
    expect(over?.severity).toBe("blocker");
    expect(over?.fix).toBeNull();
    expect(over?.message).toContain("separate supply");
  });

  it("a part that draws less than the budget raises nothing on the same rail", () => {
    const r = run(plan([{ ref: "U1", part: "soil-moisture-capacitive", variant: "v1-2" }], [["U1.VCC", "board.3V3"], ["U1.GND", "board.GND"], ["U1.AOUT", "board.D34"]]));
    expect(codes(r)).not.toContain("RAIL_OVER_BUDGET");
  });
});

describe("task 2a: a strapping pin is judged by which way the circuit pulls it", () => {
  const led = { ref: "LED1", part: "led-5mm", variant: "red" };
  const resistor = { ref: "R1", part: "resistor", value: "220R" };

  it("an LED with its resistor from D2 to GND pulls D2 low, which download mode wants: no finding", () => {
    const r = run(plan([led, resistor], [["board.D2", "R1.1"], ["R1.2", "LED1.A"], ["LED1.K", "board.GND"]]));
    expect(codes(r)).not.toContain("STRAPPING_PIN");
    expect(r.buildable).toBe(true);
  });

  it("the same LED from D5 to GND pulls D5 low against a pin that must be high; the profile says that is cosmetic, so it is info and nothing blocks", () => {
    const r = run(plan([led, resistor], [["board.D5", "R1.1"], ["R1.2", "LED1.A"], ["LED1.K", "board.GND"]]));
    const p = find(r, "STRAPPING_PIN");
    expect(p?.severity).toBe("info");
    expect(p?.message).toContain("pulls it low");
    expect(p?.message).toContain("An LED on this pin does not hold a level");
    expect(r.buildable).toBe(true);
  });

  it("an LED lit from 3V3 through D2 (cathode on the pin) pulls D2 high; the profile says that stops uploads, so a warning", () => {
    const r = run(plan([led, resistor], [["board.3V3", "R1.1"], ["R1.2", "LED1.A"], ["LED1.K", "board.D2"]]));
    const p = find(r, "STRAPPING_PIN");
    expect(p?.severity).toBe("warning");
    expect(r.buildable).toBe(true);
  });

  it("a strong pull-up on D12 (must be low, will not boot) is a blocker", () => {
    const r = run(plan([{ ref: "R1", part: "resistor", value: "10k" }], [["board.D12", "R1.1"], ["R1.2", "board.3V3"]]));
    expect(find(r, "STRAPPING_PIN")?.severity).toBe("blocker");
    expect(r.buildable).toBe(false);
  });

  it("a resistor too weak to beat the internal pull is not a finding: 1M to 3V3 on D12 leaves the pin near ground", () => {
    const r = run(plan([{ ref: "R1", part: "resistor", value: "1M" }], [["board.D12", "R1.1"], ["R1.2", "board.3V3"]]));
    expect(codes(r)).not.toContain("STRAPPING_PIN");
  });

  it("the same resistor strength against the internal pull-up on D5: 1M to GND leaves the pin high, 10k does not", () => {
    const weak = run(plan([{ ref: "R1", part: "resistor", value: "1M" }], [["board.D5", "R1.1"], ["R1.2", "board.GND"]]));
    expect(codes(weak)).not.toContain("STRAPPING_PIN");
    const strong = run(plan([{ ref: "R1", part: "resistor", value: "10k" }], [["board.D5", "R1.1"], ["R1.2", "board.GND"]]));
    expect(find(strong, "STRAPPING_PIN")?.severity).toBe("info");
  });

  it("a high-impedance input on D12 keeps a soft warning; on D2 it is info; on D5 (cosmetic) nothing", () => {
    const wire = (pin: string) =>
      run(plan([{ ref: "U1", part: "hc-sr04" }], [["U1.VCC", "board.VIN"], ["U1.GND", "board.GND"], ["U1.Trig", `board.${pin}`], ["U1.Echo", "board.D34"]]));
    expect(find(wire("D12"), "STRAPPING_PIN")?.severity).toBe("warning");
    expect(find(wire("D2"), "STRAPPING_PIN")?.severity).toBe("info");
    expect(codes(wire("D5"))).not.toContain("STRAPPING_PIN");
  });

  it("a strapping entry with no consequence recorded is a warning that says it is not confirmed", () => {
    const lib = withBoard((b) => {
      const pin = b.pins.find((x) => x.label === "D12") as Loose;
      delete (pin.strapping as Loose).consequence;
    });
    const r = run(plan([{ ref: "R1", part: "resistor", value: "10k" }], [["board.D12", "R1.1"], ["R1.2", "board.3V3"]]), lib);
    const p = find(r, "STRAPPING_PIN");
    expect(p?.severity).toBe("warning");
    expect(p?.message).toContain("not confirmed");
  });
});

describe("power from a pin follows the numbers, and says whose limit it is", () => {
  const bme = { ref: "U1", part: "bme280", variant: "gy-6pin-3v3" };
  const bmeWires = (vcc: string): Array<[string, string]> => [["U1.VCC", vcc], ["U1.GND", "board.GND"], ["U1.SDA", "board.D21"], ["U1.SCL", "board.D22"]];
  it("a servo's power wire on a pin is a blocker that names IGOR's pin limit", () => {
    const p = find(run(plan([servo], servoWires("board.D4"))), "POWER_FROM_GPIO");
    expect(p?.severity).toBe("blocker");
    expect(p?.message).toContain("IGOR keeps each pin under 12 mA");
  });
  it("a small sensor on a pin is a warning that explains the sag, and the fix is unchanged", () => {
    const r = run(plan([bme], bmeWires("board.D4")));
    const p = find(r, "POWER_FROM_GPIO");
    expect(p?.severity).toBe("warning");
    expect(p?.message).toContain("sags");
    expect(p?.fix).not.toBeNull();
    expect(harmRank(p as Problem)).not.toBe(harmRank({ ...(p as Problem), severity: "blocker" }));
  });
  it("a datasheet origin changes the wording, not the number", () => {
    const lib = withBoard((b) => {
      const g = b.gpio_electrical as Loose;
      (g.limit_origins as Loose).design_limit_ma = { origin: "datasheet", source: "test" };
    });
    const p = find(run(plan([servo], servoWires("board.D4")), lib), "POWER_FROM_GPIO");
    expect(p?.message).toContain("the datasheet limit for a pin is 12 mA");
  });
});

describe("task 2b: a missing bulk capacitor is a strong recommendation that IGOR applies", () => {
  const p = plan([servo], servoWires("board.VIN"));
  it("is a warning and the plan is still buildable", () => {
    const r = run(p);
    expect(find(r, "BULK_CAP_MISSING")?.severity).toBe("warning");
    expect(r.buildable).toBe(true);
  });
  it("acceptFixes still adds the capacitor", () => {
    const accepted = acceptFixes(p, { library: real.library, validator: real.validator });
    expect(accepted.plan.parts.some((x) => x.part === "capacitor-electrolytic")).toBe(true);
    expect(codes(accepted.result)).not.toContain("BULK_CAP_MISSING");
  });
});

describe("task 2c: I2C pull-ups the card cannot vouch for are a check, not a mistake", () => {
  const wires: Array<[string, string]> = [["DS1.VCC", "board.3V3"], ["DS1.GND", "board.GND"], ["DS1.SDA", "board.D21"], ["DS1.SCL", "board.D22"]];
  const oled = { ref: "DS1", part: "ssd1306-oled-i2c" };
  it("`varies` gives an info 'check whether your module has pull-ups' and no fix", () => {
    const p = find(run(plan([oled], wires)), "I2C_PULLUPS_MISSING");
    expect(p?.severity).toBe("info");
    expect(p?.fix).toBeNull();
    expect(p?.message).toMatch(/^Check whether your module/);
    expect(p?.message).not.toMatch(/mistake/i);
  });
  it("a card that says it has none (present: no) still gives the blocker with a fix", () => {
    const lib = withCard("ssd1306-oled-i2c", (c) => {
      (c.interface as Loose).pullups_onboard = { present: "no" };
    });
    const r = run(plan([oled], wires), lib);
    const p = find(r, "I2C_PULLUPS_MISSING");
    expect(p?.severity).toBe("blocker");
    expect(p?.fix).not.toBeNull();
    expect(r.buildable).toBe(false);
  });
});

describe("task 2d: 'needs at least X V but the rail can drop to Y V' fires only when it is true", () => {
  const mpu = { ref: "U1", part: "mpu6050-gy521" };
  const mpuWires: Array<[string, string]> = [["U1.VCC", "board.3V3"], ["U1.GND", "board.GND"], ["U1.SDA", "board.D21"], ["U1.SCL", "board.D22"]];
  it("a part whose card says it regulates its own supply raises nothing", () => {
    expect(codes(run(plan([mpu], mpuWires)))).not.toContain("SUPPLY_MARGINAL");
  });
  it("the same part with the statement removed and a minimum above the rail's minimum raises the warning", () => {
    const lib = withCard("mpu6050-gy521", (c) => {
      delete ((c.electrical as Loose).supply as Loose).regulates_own_supply;
    });
    expect(find(run(plan([mpu], mpuWires), lib), "SUPPLY_MARGINAL")?.severity).toBe("warning");
  });
  it("a part whose card minimum is at or below the rail's minimum raises nothing, whatever it says", () => {
    const lib = withCard("mpu6050-gy521", (c) => {
      const s = (c.electrical as Loose).supply as Loose;
      delete s.regulates_own_supply;
      s.min_v = 3.2;
    });
    expect(codes(run(plan([mpu], mpuWires), lib))).not.toContain("SUPPLY_MARGINAL");
  });
  it("`varies` is a note, not a warning", () => {
    const soil = { ref: "U1", part: "soil-moisture-capacitive", variant: "v1-2" };
    const p = find(run(plan([soil], [["U1.VCC", "board.3V3"], ["U1.GND", "board.GND"], ["U1.AOUT", "board.D34"]])), "SUPPLY_MARGINAL");
    expect(p?.severity).toBe("info");
  });
  it("a rail that never reaches the card's minimum is a blocker with a move to the rail that does", () => {
    // Power the SG90 from 3V3 with its draw out of the picture: a card copy with a tiny current.
    const lib = withCard("sg90", (c) => {
      ((c.electrical as Loose).current_ma as Loose).max = 10;
      ((c.electrical as Loose).current_ma as Loose).typ = 5;
    });
    const p = find(run(plan([servo, ...cap], [...servoWires("board.3V3"), ...capWires()]), lib), "SUPPLY_MARGINAL");
    expect(p?.severity).toBe("blocker");
    expect(p?.fix?.ops).toEqual([{ op: "move-end", connection: 0, end: "to", to: "board.VIN" }]);
  });
  it("a part that really needs more than the rail's low end keeps the warning (HC-SR04 on VIN)", () => {
    const sonar = { ref: "U1", part: "hc-sr04" };
    const p = find(run(plan([sonar], [["U1.VCC", "board.VIN"], ["U1.GND", "board.GND"], ["U1.Trig", "board.D23"], ["U1.Echo", "board.D34"]])), "SUPPLY_MARGINAL");
    expect(p?.severity).toBe("warning");
  });
});

describe("task 3: findings come out in the order of harm", () => {
  it("ranks run from damage now to advice, and info is always advice", () => {
    expect(harmRank({ code: "SUPPLY_SHORT", severity: "blocker" })).toBe(0);
    expect(harmRank({ code: "RAIL_OVER_BUDGET", severity: "blocker" })).toBe(1);
    expect(harmRank({ code: "PIN_RESERVED", severity: "blocker" })).toBe(2);
    expect(harmRank({ code: "SUPPLY_MARGINAL", severity: "info" })).toBe(3);
    expect(harmRank({ code: "SOME_RECIPE_CODE", severity: "warning" })).toBe(2);
    expect(harmLabel(0)).toMatch(/damage/);
  });

  it("the parking-sensor plan lists a part-damaging fault before the capacitor and the servo supply", () => {
    const p = plan(
      [{ ref: "U1", part: "hc-sr04" }, servo, { ref: "LED1", part: "led-5mm", variant: "red" }],
      [
        ["U1.VCC", "board.VIN"],
        ["U1.GND", "board.GND"],
        ["U1.Trig", "board.D23"],
        ["U1.Echo", "board.D18"],
        ...servoWires("board.3V3"),
        ["board.D2", "LED1.A"],
        ["LED1.K", "board.GND"],
      ],
    );
    const r = run(p);
    const ranks = r.problems.map((x) => harmRank(x));
    expect(ranks).toEqual([...ranks].sort((a, b) => a - b));
    expect(r.problems[0].severity).toBe("blocker");
    expect(harmRank(r.problems[0])).toBe(0);
    expect(r.problems.findIndex((x) => x.code === "BULK_CAP_MISSING")).toBeGreaterThan(r.problems.findIndex((x) => x.code === "RAIL_OVER_BUDGET"));
  });

  it("the order is a total order: sorting any shuffle gives the same list", () => {
    const r = run(plan([servo], servoWires("board.3V3")));
    const shuffled = [...r.problems].reverse().sort(compareProblems);
    expect(shuffled).toEqual(r.problems);
  });
});

describe("task 4: fix sentences do not print the name of a part that does not exist yet", () => {
  it("the capacitor fix names no new reference", () => {
    const fix = find(run(plan([servo], servoWires("board.VIN"))), "BULK_CAP_MISSING")?.fix;
    expect(fix?.summary).toBe("Add a 470uF capacitor across M1's supply and ground, stripe side to ground.");
    expect(fix?.ops.find((o) => o.op === "add-part")).toMatchObject({ part: { value: "470uF" } });
  });
});
