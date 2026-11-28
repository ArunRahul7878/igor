/**
 * Example tests for Requirements 6 (supplies) and 7 (signal levels): one passing
 * and one failing case per criterion. Real cards from data/ where they fit
 * (hc-sr04, hx711, resistor); small in-memory cards for the rest, so nothing in
 * data/ is edited and no card is marked verified.
 *
 * Rail numbers (board profile): 3V3 is 3.2 to 3.4 V, VIN is 4.3 to 5.25 V,
 * GPIO absolute maximum is 3.6 V, board output-high is at least 2.64 V.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { loadRealLibrary } from "../../tests/property/helpers/real-library";
import type { IGORPartCard, IGORPlan, Library } from "../parts";
import { checkPlan } from "./index";
import type { CheckResult, Problem } from "./types";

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

function run(p: IGORPlan, library: Library = real.library): CheckResult {
  return checkPlan(p, { library, validator: real.validator });
}

function find(result: CheckResult, code: string): Problem[] {
  return result.problems.filter((x) => x.code === code);
}

function fixOps(problem: Problem): Array<Record<string, unknown>> {
  return (problem.fix?.ops ?? []) as unknown as Array<Record<string, unknown>>;
}

interface PinSpec {
  id: string;
  role: string;
  direction: string;
}

interface DeviceOptions {
  supply?: { min_v: number; max_v: number; abs_max_v?: number | null; rail: "3V3" | "5V" } | null;
  family?: string;
  tolerant5v?: boolean | null;
  outputHighMaxV?: number | null;
  inputHighMinV?: number | null;
  iface?: Record<string, unknown>;
  extraPins?: PinSpec[];
  sig?: PinSpec;
}

/** A community-tested in-memory card: VCC, GND and one signal pin SIG. */
function device(id: string, o: DeviceOptions = {}): IGORPartCard {
  const c = realCard("hx711") as unknown as Record<string, unknown>;
  delete c.variants;
  delete c.hosts;
  delete c.recipes;
  c.id = id;
  const sig = o.sig ?? { id: "SIG", role: "digital-out", direction: "out" };
  const pins: PinSpec[] = [
    { id: "VCC", role: "power", direction: "power" },
    { id: "GND", role: "ground", direction: "power" },
    sig,
    ...(o.extraPins ?? []),
  ];
  c.pins = pins.map((p) => ({ id: p.id, label: p.id, role: p.role, direction: p.direction }));
  const s = o.supply === undefined ? { min_v: 2.6, max_v: 5.5, rail: "5V" as const } : o.supply;
  c.electrical = {
    supply:
      s === null
        ? null
        : {
            min_v: s.min_v,
            typ_v: s.max_v,
            max_v: s.max_v,
            abs_max_v: s.abs_max_v ?? null,
            recommended_rail: s.rail,
          },
    logic: {
      family: o.family ?? "5v",
      input_high_min_v: o.inputHighMinV ?? null,
      input_low_max_v: null,
      output_high_max_v: o.outputHighMaxV ?? null,
      tolerant_5v: o.tolerant5v ?? null,
    },
    current_ma: { typ: 5, max: 15 },
  };
  c.interface = o.iface ?? {
    type: "digital",
    output_type: "push-pull",
    active_level: "n/a",
  };
  const trust = c.trust as { level: string };
  trust.level = "community-tested";
  return c as unknown as IGORPartCard;
}

/** Bidirectional level-shifter module, 1 channel: LV, HV, GND, LV1, HV1. */
function shifter(): IGORPartCard {
  const c = device("ls-test", {
    extraPins: [],
    sig: { id: "LV1", role: "digital-in", direction: "bidir" },
  }) as unknown as { pins: Array<Record<string, unknown>>; identity: Record<string, unknown> };
  c.identity.name = "Two-voltage translator";
  c.identity.aliases = [];
  c.pins = [
    { id: "LV", label: "LV", role: "power", direction: "power" },
    { id: "HV", label: "HV", role: "power", direction: "power" },
    { id: "GND", label: "GND", role: "ground", direction: "power" },
    { id: "LV1", label: "LV1", role: "digital-in", direction: "bidir" },
    { id: "HV1", label: "HV1", role: "digital-in", direction: "bidir" },
  ];
  return c as unknown as IGORPartCard;
}

const power5 = (ref: string): Array<[string, string]> => [
  [`${ref}.VCC`, "board.VIN"],
  [`${ref}.GND`, "board.GND"],
];

describe("Requirement 6: supplies", () => {
  const sensor = (extra: Array<[string, string]> = []): IGORPlan =>
    plan(
      [{ ref: "U1", part: "hc-sr04", variant: "hc-sr04-5v" }],
      [...power5("U1"), ["U1.Trig", "board.D18"], ...extra],
    );

  it("6.1 passes when rails stay apart, fails when 3V3 is joined to VIN", () => {
    expect(find(run(sensor()), "SUPPLY_SHORT")).toHaveLength(0);
    const shorted = run(sensor([["board.3V3", "board.VIN"]]));
    expect(find(shorted, "SUPPLY_SHORT").length).toBeGreaterThan(0);
    expect(shorted.buildable).toBe(false);
  });

  it("6.2 passes on a rail in range, fails with a fix when the rail is too high", () => {
    const low = device("low-v", { supply: { min_v: 2.6, max_v: 3.6, rail: "3V3" }, family: "3v3" });
    const lib = withCards(low);
    const onVin = plan([{ ref: "U1", part: "low-v" }], power5("U1"));
    const on3v3 = plan([{ ref: "U1", part: "low-v" }], [["U1.VCC", "board.3V3"], ["U1.GND", "board.GND"]]);
    expect(find(run(on3v3, lib), "SUPPLY_OVERVOLTAGE")).toHaveLength(0);
    const bad = find(run(onVin, lib), "SUPPLY_OVERVOLTAGE");
    expect(bad).toHaveLength(1);
    expect(bad[0].severity).toBe("blocker");
    expect(fixOps(bad[0])[0]).toMatchObject({ op: "move-end", to: "board.3V3" });
  });

  it("6.2 offers no fix when the recommended rail is out of range too", () => {
    const tiny = device("tiny-v", { supply: { min_v: 1.0, max_v: 3.0, rail: "3V3" }, family: "3v3" });
    const bad = find(run(plan([{ ref: "U1", part: "tiny-v" }], power5("U1")), withCards(tiny)), "SUPPLY_OVERVOLTAGE");
    expect(bad).toHaveLength(1);
    expect(bad[0].fix).toBeNull();
  });

  it("6.3 warns when the rail can fall below the card minimum (VIN 4.3 V, HC-SR04 needs 4.5 V)", () => {
    const warn = find(run(sensor()), "SUPPLY_MARGINAL");
    expect(warn).toHaveLength(1);
    expect(warn[0].severity).toBe("warning");
    expect(warn[0].message).toContain("4.5");
    const fine = device("fine-v", { supply: { min_v: 3.0, max_v: 5.5, rail: "5V" } });
    expect(find(run(plan([{ ref: "U1", part: "fine-v" }], power5("U1")), withCards(fine)), "SUPPLY_MARGINAL")).toHaveLength(0);
  });

  it("6.4 power pin on a GPIO fails with a fix, on a rail passes", () => {
    const wide = device("wide-v", { supply: { min_v: 3.0, max_v: 5.5, rail: "5V" } });
    const gpio = (part: string, variant?: string): IGORPlan =>
      plan([{ ref: "U1", part, ...(variant === undefined ? {} : { variant }) }], [["U1.VCC", "board.D18"], ["U1.GND", "board.GND"]]);
    const found = find(run(gpio("wide-v"), withCards(wide)), "POWER_FROM_GPIO");
    expect(found).toHaveLength(1);
    expect(fixOps(found[0])[0]).toMatchObject({ to: "board.VIN" });
    // The HC-SR04 needs 4.5 V and VIN can drop to 4.3 V, so no safe move exists: blocker, no fix.
    const strict = find(run(gpio("hc-sr04", "hc-sr04-5v")), "POWER_FROM_GPIO");
    expect(strict).toHaveLength(1);
    expect(strict[0].fix).toBeNull();
    expect(find(run(sensor()), "POWER_FROM_GPIO")).toHaveLength(0);
  });

  it("6.5 a power output on the 3V3 rail is a backfeed; unwired it is not", () => {
    const src = device("src-out", { extraPins: [{ id: "PO", role: "power", direction: "out" }] });
    const lib = withCards(src);
    const base: Array<[string, string]> = power5("U1");
    const bad = run(plan([{ ref: "U1", part: "src-out" }], [...base, ["U1.PO", "board.3V3"]]), lib);
    expect(find(bad, "RAIL_BACKFEED")).toHaveLength(1);
    expect(find(run(plan([{ ref: "U1", part: "src-out" }], base), lib), "RAIL_BACKFEED")).toHaveLength(0);
  });

  it("6.6 a ground pin wired to a signal fails with a fix, to GND passes", () => {
    const bad = run(plan([{ ref: "U1", part: "hc-sr04", variant: "hc-sr04-5v" }], [["U1.VCC", "board.VIN"], ["U1.GND", "board.D18"]]));
    const found = find(bad, "GROUND_MISSING");
    expect(found).toHaveLength(1);
    expect(found[0].fix).not.toBeNull();
    expect(find(run(sensor()), "GROUND_MISSING")).toHaveLength(0);
  });

  it("6.7 external supply: missing voltage fails, 3 V fails, 9 V passes", () => {
    const withPower = (power: Record<string, unknown>): CheckResult =>
      run(plan([{ ref: "U1", part: "hc-sr04", variant: "hc-sr04-5v" }], power5("U1"), { power }));
    expect(find(withPower({ source: "external-vin" }), "EXTERNAL_V_MISSING")).toHaveLength(1);
    expect(find(withPower({ source: "external-vin", external_v: 3 }), "EXTERNAL_V_OUT_OF_RANGE")).toHaveLength(1);
    const ok = withPower({ source: "external-vin", external_v: 9 });
    expect(find(ok, "EXTERNAL_V_MISSING")).toHaveLength(0);
    expect(find(ok, "EXTERNAL_V_OUT_OF_RANGE")).toHaveLength(0);
  });

  it("6.7 fails closed when the 5 V rail has no as_input entry", () => {
    const entry = real.library.boardProfiles.get(BOARD);
    if (entry === undefined) throw new Error("no board");
    const board = structuredClone(entry.board);
    for (const r of board.power.rails) delete r.as_input;
    const lib: Library = {
      ...real.library,
      boardProfiles: new Map(real.library.boardProfiles).set(BOARD, { ...entry, board }),
    };
    const result = run(
      plan([{ ref: "U1", part: "hc-sr04", variant: "hc-sr04-5v" }], power5("U1"), {
        power: { source: "external-vin", external_v: 9 },
      }),
      lib,
    );
    expect(find(result, "EXTERNAL_V_OUT_OF_RANGE")).toHaveLength(1);
  });

  it("6.8 HX711 on VIN gets MOVE_TO_3V3 with a fix, on 3V3 it passes", () => {
    const hx = (rail: string): IGORPlan =>
      plan([{ ref: "U1", part: "hx711" }], [["U1.VCC", `board.${rail}`], ["U1.GND", "board.GND"]]);
    const bad = find(run(hx("VIN")), "MOVE_TO_3V3");
    expect(bad).toHaveLength(1);
    expect(fixOps(bad[0])[0]).toMatchObject({ op: "move-end", to: "board.3V3" });
    expect(find(run(hx("3V3")), "MOVE_TO_3V3")).toHaveLength(0);
  });

  it("6.9 a power pin wired to ground is a blocker; wired to a rail it is not", () => {
    const reversed = run(
      plan([{ ref: "U1", part: "hc-sr04", variant: "hc-sr04-5v" }], [["U1.VCC", "board.GND"], ["U1.GND", "board.VIN"]]),
    );
    const found = find(reversed, "SUPPLY_ON_GROUND");
    expect(found).toHaveLength(1);
    expect(found[0].severity).toBe("blocker");
    expect(found[0].endpoints).toContain("U1.VCC");
    expect(reversed.buildable).toBe(false);
    expect(find(run(sensor()), "SUPPLY_ON_GROUND")).toHaveLength(0);
  });
});

describe("Requirement 7: signal levels", () => {
  const echo = (): IGORPlan =>
    plan(
      [{ ref: "U1", part: "hc-sr04", variant: "hc-sr04-5v" }],
      [...power5("U1"), ["U1.Echo", "board.D19"]],
    );

  it("7.1 and 7.2 a 5 V echo straight onto a GPIO fails, with a 2.2k and 3.3k divider fix", () => {
    const bad = find(run(echo()), "LEVEL_5V_ON_3V3");
    expect(bad).toHaveLength(1);
    expect(bad[0].severity).toBe("blocker");
    const parts = fixOps(bad[0])
      .filter((o) => o.op === "add-part")
      .map((o) => (o.part as { value: string }).value)
      .sort();
    expect(parts).toEqual(["2k2", "3k3"]);
  });

  it("7.1 the ultrasonic example, already fixed by the divider, has no level blocker", () => {
    const example = JSON.parse(
      readFileSync(join(__dirname, "..", "..", "data", "plans", "examples", "ultrasonic-distance.igor.json"), "utf8"),
    ) as IGORPlan;
    const result = run(example);
    expect(find(result, "LEVEL_5V_ON_3V3")).toHaveLength(0);
    expect(find(result, "LEVEL_TOO_LOW")).toHaveLength(0);
  });

  it("7.3 a bidirectional output gets a level shifter and no divider; a push-pull one gets the divider", () => {
    const bidir = device("bidir-5v", { sig: { id: "SIG", role: "digital-out", direction: "bidir" } });
    const lib = withCards(bidir, shifter());
    const p = plan([{ ref: "U1", part: "bidir-5v" }], [...power5("U1"), ["U1.SIG", "board.D19"]]);
    const found = find(run(p, lib), "LEVEL_5V_ON_3V3");
    expect(found).toHaveLength(1);
    const added = fixOps(found[0]).filter((o) => o.op === "add-part").map((o) => (o.part as { part: string }).part);
    expect(added).toEqual(["ls-test"]);

    const pushPull = find(run(echo(), lib), "LEVEL_5V_ON_3V3");
    const pushAdded = fixOps(pushPull[0]).filter((o) => o.op === "add-part").map((o) => (o.part as { part: string }).part);
    expect(pushAdded).not.toContain("ls-test");
  });

  it("7.3 the shifter is found by its pins, not by its name", () => {
    const bidir = device("bidir-5v", { sig: { id: "SIG", role: "digital-out", direction: "bidir" } });
    const p = plan([{ ref: "U1", part: "bidir-5v" }], [...power5("U1"), ["U1.SIG", "board.D19"]]);
    const renamed = shifter();
    renamed.identity.name = "Level shifter";
    renamed.identity.aliases = ["level converter"];
    // A card named like a shifter but with the wrong pins is not used.
    const fake = device("fake-ls");
    fake.identity.name = "Level shifter";
    expect(find(run(p, withCards(bidir, fake)), "LEVEL_5V_ON_3V3")[0].fix).toBeNull();
    expect(find(run(p, withCards(bidir, shifter())), "LEVEL_5V_ON_3V3")[0].fix).not.toBeNull();
  });

  it("7.4 an existing weak divider is evaluated: no second divider, blocker without fix", () => {
    const dividerPlan = (top: string): IGORPlan =>
      plan(
        [
          { ref: "U1", part: "hc-sr04", variant: "hc-sr04-5v" },
          { ref: "R1", part: "resistor", value: top },
          { ref: "R2", part: "resistor", value: "3k3" },
        ],
        [
          ...power5("U1"),
          ["U1.Echo", "R1.1"],
          ["R1.2", "board.D19"],
          ["R1.2", "R2.1"],
          ["R2.2", "board.GND"],
        ],
      );
    // 100R over 3.3k at 5.25 V and 5 % resistors: tap is about 5.0 V, above 3.6 V.
    const bad = find(run(dividerPlan("100R")), "LEVEL_5V_ON_3V3");
    expect(bad).toHaveLength(1);
    expect(bad[0].fix).toBeNull();
    // 2.2k over 3.3k: worst tap 3.275 V, safe, and nothing new is added.
    const good = run(dividerPlan("2.2k"));
    expect(find(good, "LEVEL_5V_ON_3V3")).toHaveLength(0);
    expect(good.problems.every((x) => x.fix === null || !fixOps(x).some((o) => o.op === "add-part"))).toBe(true);
  });

  it("7.5 a null output_high_max_v means the rail maximum; a claimed 3.0 V is believed on a trusted card", () => {
    const hit = (claim: number | null): Problem[] => {
      const c = device("out-5v", { outputHighMaxV: claim });
      const p = plan([{ ref: "U1", part: "out-5v" }], [...power5("U1"), ["U1.SIG", "board.D19"]]);
      return find(run(p, withCards(c)), "LEVEL_5V_ON_3V3");
    };
    expect(hit(null)).toHaveLength(1);
    expect(hit(3.0)).toHaveLength(0);
  });

  it("7.6 a card input with null tolerant_5v is treated as not tolerant; tolerant true passes", () => {
    const inputCard = (tol: boolean | null): IGORPartCard =>
      device("in-3v3", {
        supply: { min_v: 2.6, max_v: 3.6, rail: "3V3" },
        family: "3v3",
        tolerant5v: tol,
        sig: { id: "SIG", role: "digital-in", direction: "in" },
      });
    const wired = plan(
      [
        { ref: "U1", part: "hc-sr04", variant: "hc-sr04-5v" },
        { ref: "U2", part: "in-3v3" },
      ],
      [...power5("U1"), ["U2.VCC", "board.3V3"], ["U2.GND", "board.GND"], ["U1.Echo", "U2.SIG"]],
    );
    expect(find(run(wired, withCards(inputCard(null))), "LEVEL_5V_ON_3V3")).toHaveLength(1);
    expect(find(run(wired, withCards(inputCard(true))), "LEVEL_5V_ON_3V3")).toHaveLength(0);
  });

  it("7.7 two push-pull outputs on one wire conflict; separate wires do not", () => {
    const two = (second: string): IGORPlan =>
      plan(
        [
          { ref: "U1", part: "hc-sr04", variant: "hc-sr04-5v" },
          { ref: "U2", part: "hc-sr04", variant: "hc-sr04-5v" },
        ],
        [...power5("U1"), ...power5("U2"), ["U1.Echo", "board.D19"], ["U2.Echo", second]],
      );
    expect(find(run(two("U1.Echo")), "OUTPUT_CONFLICT")).toHaveLength(1);
    expect(find(run(two("board.D18")), "OUTPUT_CONFLICT")).toHaveLength(0);
  });

  it("7.8 a board pin that is too weak for a card input warns with a shifter fix; a lower threshold passes", () => {
    const target = (need: number): IGORPartCard =>
      device("needy", {
        supply: { min_v: 2.6, max_v: 5.5, rail: "5V" },
        inputHighMinV: need,
        sig: { id: "SIG", role: "digital-in", direction: "in" },
      });
    const p = plan([{ ref: "U1", part: "needy" }], [...power5("U1"), ["board.D18", "U1.SIG"]]);
    // Board output-high is at least 2.64 V. A part that needs 3.5 V can be short by 860 mV.
    const weak = find(run(p, withCards(target(3.5), shifter())), "LEVEL_TOO_LOW");
    expect(weak).toHaveLength(1);
    expect(weak[0].severity).toBe("warning");
    expect(weak[0].fix).not.toBeNull();
    expect(find(run(p, withCards(target(2.0), shifter())), "LEVEL_TOO_LOW")).toHaveLength(0);
  });

  it("7.9 a pull-up to VIN on a GPIO net fails with a fix to 3V3; a pull-up to 3V3 passes", () => {
    const pull = (rail: string): IGORPlan =>
      plan(
        [
          { ref: "U1", part: "hc-sr04", variant: "hc-sr04-5v" },
          { ref: "R1", part: "resistor", value: "10k" },
        ],
        [...power5("U1"), ["U1.Echo", "board.D19"], ["R1.1", "board.D19"], ["R1.2", `board.${rail}`]],
      );
    const bad = find(run(pull("VIN")), "PULLUP_TO_5V");
    expect(bad).toHaveLength(1);
    expect(fixOps(bad[0])[0]).toMatchObject({ op: "move-end", to: "board.3V3" });
    expect(find(run(pull("3V3")), "PULLUP_TO_5V")).toHaveLength(0);
  });

  it("14.16 an A3144-style card (supply minimum above 3V3, open collector) runs from 5 V with a 3V3 pull-up and raises no level or supply blocker", () => {
    const hall = device("hall-oc", {
      supply: { min_v: 3.5, max_v: 5.5, rail: "5V" },
      iface: { type: "digital", output_type: "open-collector", active_level: "low", needs_pullup: true },
    });
    const wired = (pullRail: string): IGORPlan =>
      plan(
        [
          { ref: "U1", part: "hall-oc" },
          { ref: "R1", part: "resistor", value: "10k" },
        ],
        [...power5("U1"), ["U1.SIG", "board.D19"], ["R1.1", "board.D19"], ["R1.2", `board.${pullRail}`]],
      );
    const good = run(wired("3V3"), withCards(hall));
    for (const code of ["SUPPLY_OVERVOLTAGE", "LEVEL_5V_ON_3V3", "PULLUP_TO_5V", "MOVE_TO_3V3", "POWER_FROM_GPIO"]) {
      expect(find(good, code)).toHaveLength(0);
    }
    // Its supply minimum is above the 3V3 rail's maximum, so 3V3 cannot power it.
    const on3v3 = plan([{ ref: "U1", part: "hall-oc" }], [["U1.VCC", "board.3V3"], ["U1.GND", "board.GND"]]);
    expect(find(run(on3v3, withCards(hall)), "SUPPLY_MARGINAL").length).toBeGreaterThan(0);
    // The same part with its pull-up on VIN is caught.
    expect(find(run(wired("VIN"), withCards(hall)), "PULLUP_TO_5V")).toHaveLength(1);
  });
});
