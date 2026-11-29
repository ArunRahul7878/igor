/**
 * Example tests for Requirement 5 (pin legality): one passing and one failing
 * case per acceptance criterion, on the real ESP32 DevKit V1 profile. Cards are
 * the real hc-sr04 and soil-moisture-capacitive cards; in-memory variants stand
 * in where a criterion needs a trait no real card has (open-collector output,
 * off_at_power_up on a driven input). Nothing in data/ is edited.
 */
import { describe, expect, it } from "vitest";
import { loadRealLibrary } from "../../tests/property/helpers/real-library";
import type { IGORPartCard, IGORPlan, Library } from "../parts";
import { checkPlan } from "./index";
import type { CheckResult, Problem, RuleContext } from "./types";

const real = loadRealLibrary();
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

function withOrder(order: string[]): Library {
  const board = structuredClone(real.boards.find((b) => b.id === BOARD)!);
  board.planner.assignment_order = order;
  const boardProfiles = new Map(real.library.boardProfiles);
  boardProfiles.set(BOARD, { fileName: `${BOARD}.json`, board });
  return { ...real.library, boardProfiles };
}

function run(p: IGORPlan, library: Library = real.library): CheckResult {
  const context: RuleContext = { library, validator: real.validator };
  return checkPlan(p, context);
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

const sonar = (ref: string) => ({ ref, part: "hc-sr04", variant: "hc-sr04-5v" });
const soil = { ref: "U1", part: "soil-moisture-capacitive", variant: "v1-2" };

/** An HC-SR04 with only the Trig wire (a pin the board must drive) on `pin`. */
function trigOn(pin: string, ref = "U1", extra: Record<string, unknown> = {}): IGORPlan {
  return plan([sonar(ref)], [[`${ref}.Trig`, `board.${pin}`]], extra);
}
/** An HC-SR04 with only the Echo wire (a pulse output) on `pin`. */
function echoOn(pin: string): IGORPlan {
  return plan([sonar("U1")], [["U1.Echo", `board.${pin}`]]);
}
function soilOn(pin: string, wifi: boolean): IGORPlan {
  return plan([soil], [["U1.AOUT", `board.${pin}`]], { wifi });
}

function find(r: CheckResult, code: string): Problem | undefined {
  return r.problems.find((p) => p.code === code);
}
function codes(r: CheckResult): string[] {
  return r.problems.map((p) => p.code);
}
function movesTo(p: Problem): string[] {
  return (p.fix?.ops ?? []).flatMap((o) => (o.op === "move-end" ? [o.to] : []));
}

describe("Requirement 5: pin legality", () => {
  it("5.1 a pulse output on a pin with no pulse-in role gives a PIN_ROLE_UNSUPPORTED blocker with a move fix", () => {
    // D12 lists only digital-out; Echo needs pulse-in.
    const p = find(run(echoOn("D12")), "PIN_ROLE_UNSUPPORTED");
    expect(p?.severity).toBe("blocker");
    expect(p?.fix).not.toBeNull();
    expect(movesTo(p!)).toHaveLength(1);
  });
  it("5.1 the same output on a pin with the role gives none", () => {
    expect(codes(run(echoOn("D19")))).not.toContain("PIN_ROLE_UNSUPPORTED");
  });

  it("5.2 TX0 gives a PIN_RESERVED blocker that says what it is reserved for, with a fix", () => {
    const p = find(run(trigOn("TX0")), "PIN_RESERVED");
    expect(p?.severity).toBe("blocker");
    expect(p?.message).toMatch(/serial|USB/i);
    expect(p?.fix).not.toBeNull();
  });
  it("5.2 an ordinary pin gives no PIN_RESERVED", () => {
    expect(codes(run(trigOn("D18")))).not.toContain("PIN_RESERVED");
  });

  it("5.3 GPIO 6 (a flash pin, not a label on the board) gives PIN_NOT_ON_BOARD", () => {
    const p = find(run(trigOn("D6")), "PIN_NOT_ON_BOARD");
    expect(p?.severity).toBe("blocker");
  });
  it("5.3 a label the board has gives no PIN_NOT_ON_BOARD", () => {
    expect(codes(run(trigOn("D18")))).not.toContain("PIN_NOT_ON_BOARD");
  });

  it("5.4 a pin the board must drive on input-only D34 gives a PIN_INPUT_ONLY blocker with a fix", () => {
    const p = find(run(trigOn("D34")), "PIN_INPUT_ONLY");
    expect(p?.severity).toBe("blocker");
    expect(p?.fix).not.toBeNull();
  });
  it("5.4 the same pin on an output-capable pin gives none", () => {
    expect(codes(run(trigOn("D18")))).not.toContain("PIN_INPUT_ONLY");
  });

  describe("5.5 pull-up", () => {
    const oc = card("hc-sr04");
    oc.id = "hc-sr04-open-collector";
    if (oc.interface.type !== "pulse") throw new Error("expected a pulse card");
    oc.interface.output_type = "open-collector";
    const lib = withCards(oc);
    const part = { ref: "U1", part: oc.id, variant: "hc-sr04-5v" };

    it("5.5 an open-collector output on input-only D34 with no pull-up gives a PULLUP_MISSING blocker with a fix", () => {
      const p = find(run(plan([part], [["U1.Echo", "board.D34"]]), lib), "PULLUP_MISSING");
      expect(p?.severity).toBe("blocker");
      expect(p?.fix).not.toBeNull();
    });
    it("5.5 an external pull-up to 3V3 on the net removes it", () => {
      const withPullUp = plan(
        [part, { ref: "R1", part: "resistor", value: "10k" }],
        [
          ["U1.Echo", "board.D34"],
          ["R1.1", "board.D34"],
          ["R1.2", "board.3V3"],
        ],
      );
      expect(codes(run(withPullUp, lib))).not.toContain("PULLUP_MISSING");
    });
    it("5.5 a pin with an internal pull-up needs no resistor", () => {
      expect(codes(run(plan([part], [["U1.Echo", "board.D32"]]), lib))).not.toContain("PULLUP_MISSING");
    });
  });

  describe("5.6 strapping", () => {
    const loaded = plan(
      [sonar("U1"), { ref: "R1", part: "resistor", value: "10k" }],
      [
        ["U1.Trig", "board.D12"],
        ["R1.1", "board.D12"],
        ["R1.2", "board.GND"],
      ],
    );
    // A strapping pin is judged by which way the attached circuit pulls it against what the boot
    // mode needs. D12 must be low at reset, so a pull-down is what it wants (an earlier version of
    // this test called that a blocker, which was wrong), and a pull-up is what breaks it.
    it("5.6 D12 with a pull-down on the net is what the boot mode wants: no finding", () => {
      expect(codes(run(loaded))).not.toContain("STRAPPING_PIN");
    });
    it("5.6 D12 with a pull-up on the net gives a STRAPPING_PIN blocker that states the boot effect, with a fix", () => {
      const pulledUp = plan(
        [sonar("U1"), { ref: "R1", part: "resistor", value: "10k" }],
        [
          ["U1.Trig", "board.D12"],
          ["R1.1", "board.D12"],
          ["R1.2", "board.3V3"],
        ],
      );
      const p = find(run(pulledUp), "STRAPPING_PIN");
      expect(p?.severity).toBe("blocker");
      expect(p?.message).toMatch(/start|boot|reset/i);
      expect(p?.message).toMatch(/pulls it high/);
      expect(p?.fix).not.toBeNull();
    });
    it("5.6 D12 that only feeds a high-impedance input gives a warning", () => {
      expect(find(run(trigOn("D12")), "STRAPPING_PIN")?.severity).toBe("warning");
    });
    it("5.6 a non-strapping pin gives none", () => {
      expect(codes(run(trigOn("D18")))).not.toContain("STRAPPING_PIN");
    });
  });

  it("5.7 analog on ADC2 pin D13 with wifi true gives an ADC2_WITH_WIFI blocker moved to ADC unit 1", () => {
    const p = find(run(soilOn("D13", true)), "ADC2_WITH_WIFI");
    expect(p?.severity).toBe("blocker");
    const adc1 = ["D34", "D35", "VP", "VN", "D32", "D33"];
    expect(movesTo(p!).every((t) => adc1.some((l) => t.endsWith(l)))).toBe(true);
    expect(movesTo(p!)).toHaveLength(1);
  });
  it("5.7 analog on ADC1 pin D32 with wifi true gives none", () => {
    expect(codes(run(soilOn("D32", true)))).not.toContain("ADC2_WITH_WIFI");
  });

  it("5.8 analog on ADC2 pin D13 with wifi false and ADC1 free gives an ADC1_PREFERRED warning with a fix", () => {
    const r = run(soilOn("D13", false));
    const p = find(r, "ADC1_PREFERRED");
    expect(p?.severity).toBe("warning");
    expect(p?.fix).not.toBeNull();
    expect(codes(r)).not.toContain("ADC2_WITH_WIFI");
  });
  it("5.8 analog on ADC1 pin D32 with wifi false gives none", () => {
    expect(codes(run(soilOn("D32", false)))).not.toContain("ADC1_PREFERRED");
  });

  it("5.9 analog on D23, which has no ADC, gives a PIN_NOT_ANALOG blocker with a fix", () => {
    const p = find(run(soilOn("D23", false)), "PIN_NOT_ANALOG");
    expect(p?.severity).toBe("blocker");
    expect(p?.fix).not.toBeNull();
  });
  it("5.9 analog on D34 gives none", () => {
    expect(codes(run(soilOn("D34", false)))).not.toContain("PIN_NOT_ANALOG");
  });

  it("5.10 two non-bus signal pins on D18 give a PIN_SHARED blocker", () => {
    const shared = plan(
      [sonar("U1"), sonar("U2")],
      [
        ["U1.Trig", "board.D18"],
        ["U2.Trig", "board.D18"],
      ],
    );
    expect(find(run(shared), "PIN_SHARED")?.severity).toBe("blocker");
  });
  it("5.10 each on its own pin gives none", () => {
    const apart = plan(
      [sonar("U1"), sonar("U2")],
      [
        ["U1.Trig", "board.D18"],
        ["U2.Trig", "board.D19"],
      ],
    );
    expect(codes(run(apart))).not.toContain("PIN_SHARED");
  });

  describe("5.11 boot pulse", () => {
    const off = card("hc-sr04");
    off.id = "hc-sr04-off-at-power-up";
    off.off_at_power_up = true;
    const lib = withCards(off);
    const part = { ref: "U1", part: off.id, variant: "hc-sr04-5v" };
    it("5.11 an off-at-power-up load on D14 (boot_behaviour) gives a BOOT_PULSE_PIN warning with a fix", () => {
      const p = find(run(plan([part], [["U1.Trig", "board.D14"]]), lib), "BOOT_PULSE_PIN");
      expect(p?.severity).toBe("warning");
      expect(p?.fix).not.toBeNull();
    });
    it("5.11 the same part on D18 gives none, and D14 without the flag gives none", () => {
      expect(codes(run(plan([part], [["U1.Trig", "board.D18"]]), lib))).not.toContain("BOOT_PULSE_PIN");
      expect(codes(run(trigOn("D14")))).not.toContain("BOOT_PULSE_PIN");
    });
  });

  describe("5.12 chosen pin", () => {
    const order = real.boards.find((b) => b.id === BOARD)!.planner.assignment_order;
    it("5.12 the fix moves to the first unused pin in assignment_order", () => {
      const moved = find(run(trigOn("D34")), "PIN_INPUT_ONLY");
      expect(movesTo(moved!)).toEqual([`board.${order[0]}`]);
    });
    it("5.12 a pin that is already used is skipped", () => {
      const busy = plan(
        [sonar("U1"), sonar("U2")],
        [
          ["U1.Trig", "board.D34"],
          ["U2.Trig", `board.${order[0]}`],
        ],
      );
      const moved = find(run(busy), "PIN_INPUT_ONLY");
      expect(movesTo(moved!)).toEqual([`board.${order[1]}`]);
    });
  });

  describe("5.13 no legal pin free", () => {
    const busy = plan(
      [sonar("U1"), sonar("U2")],
      [
        ["U1.Trig", "board.D34"],
        ["U2.Trig", "board.D18"],
      ],
    );
    it("5.13 when every listed pin is used, the problem has no fix and NO_PIN_AVAILABLE is a blocker", () => {
      const r = run(busy, withOrder(["D18"]));
      expect(find(r, "NO_PIN_AVAILABLE")?.severity).toBe("blocker");
      expect(find(r, "PIN_INPUT_ONLY")?.fix).toBeNull();
    });
    it("5.13 when a legal pin is free, there is a fix and no NO_PIN_AVAILABLE", () => {
      const r = run(busy, withOrder(["D18", "D19"]));
      expect(codes(r)).not.toContain("NO_PIN_AVAILABLE");
      expect(find(r, "PIN_INPUT_ONLY")?.fix).not.toBeNull();
    });
  });
});
