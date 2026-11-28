/**
 * Example tests for Requirement 14 (recipes): one passing and one failing case
 * per criterion. Real cards and recipes from data/ where they fit (hx711, the
 * buzzer recipe); small in-memory recipes and cards for the rest, so nothing in
 * data/ is edited and no card is marked verified.
 *
 * The single data-driven test at the top runs `validateRecipes` and
 * `runRecipeTests` over every recipe in data/recipes (criteria 14.1, 14.13).
 */
import { describe, expect, it } from "vitest";
import { loadRealLibrary } from "../../../tests/property/helpers/real-library";
import { serializeDocument } from "../../parts";
import type { IGORPartCard, IGORPlan, IGORRecipe, Library } from "../../parts";
import { checkPlan } from "../index";
import { runRecipeTests, validateRecipes } from "../index";
import type { CheckResult, Problem } from "../types";
import { recipeApplies, sortRecipes } from "./actions";
import { evaluateCondition } from "./condition";
import { createGivenFactView } from "./facts";

const real = loadRealLibrary();
const BOARD = "esp32-devkit-v1-30pin";

type Json = Record<string, unknown>;

function realRecipe(id: string): IGORRecipe {
  const found = real.library.recipes.get(id);
  if (found === undefined) throw new Error(`no recipe ${id}`);
  return structuredClone(found.recipe);
}

/** A recipe for the hx711 card, built in memory from the real recipe's trust block. */
function recipe(id: string, patch: Json): IGORRecipe {
  const base = realRecipe("hx711") as unknown as Json;
  return {
    ...base,
    id,
    title: id,
    priority: 100,
    params: undefined,
    when: { always: true },
    actions: [{ do: "raise", severity: "info", code: "NOTE_ONLY", message: "note" }],
    tests: [{ name: "fires", given: {}, expect: { fires: true } }],
    ...patch,
  } as unknown as IGORRecipe;
}

function withRecipes(recipes: IGORRecipe[], keepReal = true): Library {
  const map = new Map(keepReal ? real.library.recipes : []);
  for (const r of recipes) map.set(r.id, { fileName: `${r.id}.json`, recipe: r });
  return { ...real.library, recipes: map };
}

function withCards(...cards: IGORPartCard[]): Library {
  const partCards = new Map(real.library.partCards);
  for (const c of cards) partCards.set(c.id, { fileName: `${c.id}.json`, card: c });
  return { ...real.library, partCards };
}

function hxPlan(rail: string, dt = "D19", extra: Array<[string, string]> = [], params?: Json): IGORPlan {
  return {
    igor_plan: "1.0",
    title: "hx",
    board: BOARD,
    parts: [
      { ref: "U1", part: "hx711", ...(params === undefined ? {} : { params }) },
      ...(extra.length > 0 ? [{ ref: "R1", part: "resistor", value: "10k" }] : []),
    ],
    connections: [
      { from: "U1.VCC", to: `board.${rail}` },
      { from: "U1.GND", to: "board.GND" },
      { from: "U1.DT", to: `board.${dt}` },
      { from: "U1.SCK", to: "board.D18" },
      ...extra.map(([from, to]) => ({ from, to })),
    ],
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

describe("Requirement 14: the recipes in data/recipes", () => {
  it("14.1 and 14.13 every recipe validates and passes its own tests array", () => {
    expect(real.library.recipes.size).toBeGreaterThan(0);
    expect(validateRecipes(real.library)).toEqual([]);
    expect(runRecipeTests(real.library)).toEqual([]);
  });
});

describe("Requirement 14.1: validateRecipes", () => {
  it("names the recipe for each kind of broken reference", () => {
    const broken = recipe("broken", {
      params: { rate: { type: "number", default: 1, description: "d" } },
      when: { fact: "bogus.thing", op: "exists" },
      actions: [
        { do: "constrain-pin", pin: "NOPE", code: "BAD_PIN", message: "m" },
        {
          do: "add-component",
          ref_prefix: "R",
          part: "resistor",
          value: "10k",
          between: ["new.X.1", "rail.3V3"],
          code: "BAD_NEW",
          message: "m",
        },
        { do: "set-runtime", key: "settle_ms", value: "param.missing" },
        {
          do: "add-gate",
          gate: {
            id: "g",
            title: "t",
            phase: "powered",
            mode: "dc-voltage",
            red: "pin:ZZZ",
            black: "pin:GND",
            why: "w",
          },
        },
      ],
    });
    const issues = validateRecipes(withRecipes([broken]));
    expect(issues.length).toBe(5);
    expect(issues.every((i) => i.recipe === "broken")).toBe(true);
    const at = issues.map((i) => i.path);
    expect(at).toEqual(
      expect.arrayContaining([
        "when.fact",
        "actions[0].pin",
        "actions[1].between[0]",
        "actions[2].value",
        "actions[3].gate.red",
      ]),
    );
  });

  it("reports nothing for a recipe whose references all exist", () => {
    const fine = recipe("fine", {
      actions: [
        { do: "constrain-pin", pin: "DT", code: "DT_OK", message: "m" },
        {
          do: "add-component",
          ref_prefix: "R",
          part: "resistor",
          value: "10k",
          between: ["self.DT", "rail.3V3"],
          code: "DT_PULLUP",
          message: "m",
        },
      ],
    });
    expect(validateRecipes(withRecipes([fine]))).toEqual([]);
  });
});

describe("Requirement 14.2: applicability", () => {
  const buzzer = realRecipe("buzzer-module-low-trigger");

  it("applies for the listed card and variant, and when the condition holds", () => {
    expect(recipeApplies(buzzer, "active-buzzer", "module-low-trigger")).toBe(true);
    const yes = evaluateCondition({ fact: "part.variant", op: "eq", value: "x" }, createGivenFactView({ "part.variant": "x" }));
    expect(yes.holds).toBe(true);
  });

  it("does not apply to another card, another variant, or a false condition", () => {
    expect(recipeApplies(buzzer, "hx711", null)).toBe(false);
    expect(recipeApplies(buzzer, "active-buzzer", "bare-5v")).toBe(false);
    const no = evaluateCondition({ fact: "part.variant", op: "eq", value: "x" }, createGivenFactView({ "part.variant": "y" }));
    expect(no.holds).toBe(false);
  });
});

describe("Requirement 14.3: order", () => {
  it("sorts by ascending priority, then ascending id", () => {
    const sorted = sortRecipes([
      recipe("b", { priority: 100 }),
      recipe("z", { priority: 50 }),
      recipe("a", { priority: 100 }),
    ]);
    expect(sorted.map((r) => r.id)).toEqual(["z", "a", "b"]);
  });

  it("an in-memory recipe with a higher priority number comes after the default ones", () => {
    const sorted = sortRecipes([recipe("a", { priority: 200 }), recipe("m", {})]);
    expect(sorted.map((r) => r.id)).toEqual(["m", "a"]);
  });
});

describe("Requirement 14.4: recipes only tighten", () => {
  it("keeps every problem the generic rules raised", () => {
    const p = hxPlan("VIN");
    const without = run(p, withRecipes([], false));
    const withAll = run(p);
    const kept = new Set(withAll.problems.map((x) => x.code));
    expect(without.problems.length).toBeGreaterThan(0);
    for (const problem of without.problems) expect(kept.has(problem.code)).toBe(true);
    expect(find(withAll, "HX711_SUPPLY_3V3")).toHaveLength(1);
  });

  it("raises no extra problem on a plan the recipe has nothing to say about", () => {
    const codes = run(hxPlan("3V3")).problems.filter((x) => x.rule.startsWith("recipe:") && x.severity === "blocker");
    expect(codes).toEqual([]);
  });
});

describe("Requirements 14.5 and 14.15: require-supply", () => {
  it("HX711 on VIN gives HX711_SUPPLY_3V3 as a blocker with a fix that moves it to 3V3", () => {
    const [problem] = find(run(hxPlan("VIN")), "HX711_SUPPLY_3V3");
    expect(problem.severity).toBe("blocker");
    expect(ops(problem)[0]).toMatchObject({ op: "move-end", to: "board.3V3" });
  });

  it("raises nothing on 3V3, and nothing when the recipe is not in the library", () => {
    expect(find(run(hxPlan("3V3")), "HX711_SUPPLY_3V3")).toHaveLength(0);
    expect(find(run(hxPlan("VIN"), withRecipes([], false)), "HX711_SUPPLY_3V3")).toHaveLength(0);
  });
});

describe("Requirement 14.6: constrain-pin", () => {
  it("DT on strapping pin D12 gets a blocker with a move fix", () => {
    const [problem] = find(run(hxPlan("3V3", "D12")), "HX711_DT_PIN");
    expect(problem.severity).toBe("blocker");
    expect(ops(problem)[0]).toMatchObject({ op: "move-end" });
  });

  it("DT on D19 raises nothing", () => {
    expect(find(run(hxPlan("3V3", "D19")), "HX711_DT_PIN")).toHaveLength(0);
  });
});

describe("Requirement 14.7: add-component", () => {
  const pullup = recipe("dt-pullup", {
    actions: [
      {
        do: "add-component",
        ref_prefix: "R",
        part: "resistor",
        value: "10k",
        between: ["self.DT", "rail.3V3"],
        code: "DT_PULLUP",
        message: "DT needs a pull-up.",
      },
    ],
    tests: [{ name: "adds one", given: {}, expect: { fires: true, problem_codes: ["DT_PULLUP"], adds_components: 1 } }],
  });
  const library = withRecipes([pullup]);

  it("adds a blocker with an insert fix when no equivalent component is there", () => {
    const [problem] = find(run(hxPlan("3V3"), library), "DT_PULLUP");
    expect(problem.severity).toBe("blocker");
    expect(ops(problem).map((o) => o.op)).toEqual(["add-part", "add-connection", "add-connection"]);
  });

  it("adds nothing when an equivalent resistor already joins the two nets", () => {
    const wired = hxPlan("3V3", "D19", [
      ["R1.1", "board.D19"],
      ["R1.2", "board.3V3"],
    ]);
    expect(find(run(wired, library), "DT_PULLUP")).toHaveLength(0);
  });

  it("the recipe's own test counts the added component", () => {
    expect(runRecipeTests(library)).toEqual([]);
  });
});

describe("Requirement 14.8: add-gate", () => {
  it("adds the recipe's gate for the part", () => {
    const gates = run(hxPlan("3V3")).gates.filter((g) => g.source === "recipe:hx711");
    expect(gates.map((g) => g.ref)).toEqual(["U1"]);
    expect(gates[0].phase).toBe("powered");
  });

  it("adds no gate when no recipe applies", () => {
    expect(run(hxPlan("3V3"), withRecipes([], false)).gates.filter((g) => g.source === "recipe:hx711")).toEqual([]);
  });
});

describe("Requirement 14.9: set-runtime", () => {
  it("records the key and value, resolving param.<name> from the default and from the plan", () => {
    expect(run(hxPlan("3V3")).runtime.U1).toMatchObject({ hx711_gain: 128, hx711_rate_sps: 10, settle_ms: 500 });
    expect(run(hxPlan("3V3", "D19", [], { rate_sps: 80 })).runtime.U1).toMatchObject({ hx711_rate_sps: 80 });
  });

  it("records nothing for a part no recipe applies to", () => {
    expect(run(hxPlan("3V3"), withRecipes([], false)).runtime.U1 ?? {}).toEqual({});
  });
});

describe("Requirement 14.10: ask-user", () => {
  const ask = recipe("ask-orientation", {
    actions: [
      { do: "ask-user", question: "Which way up is the board?", options: ["up", "down"], sets: "orientation" },
    ],
  });
  const library = withRecipes([ask]);

  it("blocks with the question and options until the plan has an answer", () => {
    const [problem] = find(run(hxPlan("3V3"), library), "ASK_ORIENTATION");
    expect(problem.severity).toBe("blocker");
    expect(problem.ask).toMatchObject({ question: "Which way up is the board?", options: ["up", "down"], sets: "orientation" });
  });

  it("does not block once the plan params carry the answer", () => {
    expect(find(run(hxPlan("3V3", "D19", [], { orientation: "up" }), library), "ASK_ORIENTATION")).toHaveLength(0);
  });
});

describe("Requirement 14.11: conflicts", () => {
  const wants5v = recipe("wants-5v", {
    actions: [{ do: "require-supply", rail: "5V", code: "WANTS_5V", message: "Needs 5 V." }],
  });

  it("two recipes that need different rails give RECIPE_CONFLICT, keep the blocker and offer no fix", () => {
    const result = run(hxPlan("VIN"), withRecipes([wants5v]));
    const [conflict] = find(result, "RECIPE_CONFLICT");
    expect(conflict.severity).toBe("blocker");
    expect(conflict.reason).toContain("hx711");
    expect(conflict.reason).toContain("wants-5v");
    expect(conflict.fix).toBeNull();
    const [kept] = find(result, "HX711_SUPPLY_3V3");
    expect(kept.severity).toBe("blocker");
    expect(kept.fix).toBeNull();
  });

  it("recipes that agree give no conflict", () => {
    const agrees = recipe("also-3v3", {
      actions: [{ do: "require-supply", rail: "3V3", code: "ALSO_3V3", message: "Needs 3V3." }],
    });
    expect(find(run(hxPlan("3V3"), withRecipes([agrees])), "RECIPE_CONFLICT")).toHaveLength(0);
  });
});

describe("Requirement 14.12: unresolved facts", () => {
  // part.value is not set on the HX711 in the plan, so it cannot be resolved.
  const notOne = recipe("not-one-k", {
    when: { not: { fact: "part.value", op: "eq", value: "1k" } },
  });

  it("an unresolved fact under not still applies the recipe, with RECIPE_FACT_UNKNOWN", () => {
    const result = run(hxPlan("3V3"), withRecipes([notOne]));
    expect(find(result, "NOTE_ONLY")).toHaveLength(1);
    const [warn] = find(result, "RECIPE_FACT_UNKNOWN");
    expect(warn.severity).toBe("warning");
  });

  it("a resolved fact is evaluated once and gives no warning", () => {
    const view = createGivenFactView({ "part.value": "1k" });
    const out = evaluateCondition(notOne.when, view);
    expect(out).toEqual({ holds: false, unresolved: [] });
  });
});

describe("Requirement 14.13: runRecipeTests", () => {
  it("returns no failure for a recipe whose expectations match", () => {
    expect(runRecipeTests(withRecipes([recipe("ok", {})]))).toEqual([]);
  });

  it("returns one failure naming the recipe and the test for each mismatch", () => {
    const wrong = recipe("wrong", {
      tests: [{ name: "gate count", given: {}, expect: { fires: true, adds_gates: 3 } }],
    });
    const failures = runRecipeTests(withRecipes([wrong]));
    expect(failures).toHaveLength(1);
    expect(failures[0]).toMatchObject({ recipe: "wrong", test: "gate count" });
  });
});

describe("Requirement 14.14: round trip", () => {
  it("every real recipe survives serializeDocument and a parse unchanged", () => {
    for (const { recipe: r } of real.library.recipes.values()) {
      const out = serializeDocument(r, "recipe");
      if (!out.ok) throw new Error(`serialize failed for ${r.id}`);
      expect(JSON.parse(out.text)).toEqual(r);
    }
  });

  it("a document that is not JSON cannot be serialized", () => {
    const loop: Json = {};
    loop.self = loop;
    expect(serializeDocument(loop, "recipe").ok).toBe(false);
  });
});

describe("Requirement 14.17: shared fixes", () => {
  it("keeps MOVE_TO_3V3 and HX711_SUPPLY_3V3 and gives them identical fix operations", () => {
    const result = run(hxPlan("VIN"));
    const generic = find(result, "MOVE_TO_3V3");
    const special = find(result, "HX711_SUPPLY_3V3");
    expect(generic).toHaveLength(1);
    expect(special).toHaveLength(1);
    expect(ops(generic[0])).toEqual(ops(special[0]));
    expect(ops(special[0]).length).toBeGreaterThan(0);
  });

  it("neither is raised when the part is already on 3V3", () => {
    const result = run(hxPlan("3V3"));
    expect(find(result, "MOVE_TO_3V3")).toHaveLength(0);
    expect(find(result, "HX711_SUPPLY_3V3")).toHaveLength(0);
  });
});

describe("Requirement 14.16: generic rules only, no recipe (in-memory Hall switch)", () => {
  /** A3144-style: supply 3.5 to 5.5 V (above the 3V3 rail maximum), open-collector output. */
  function hall(): IGORPartCard {
    const c = structuredClone(real.cards.find((x) => x.id === "hx711")) as unknown as Json;
    delete c.variants;
    delete c.hosts;
    delete c.recipes;
    c.id = "hall-oc";
    c.pins = [
      { id: "VCC", label: "VCC", role: "power", direction: "power" },
      { id: "GND", label: "GND", role: "ground", direction: "power" },
      { id: "SIG", label: "SIG", role: "digital-out", direction: "out" },
    ];
    c.electrical = {
      supply: { min_v: 3.5, typ_v: 5, max_v: 5.5, abs_max_v: null, recommended_rail: "5V" },
      logic: { family: "5v", input_high_min_v: null, input_low_max_v: null, output_high_max_v: null, tolerant_5v: null },
      current_ma: { typ: 5, max: 15 },
    };
    c.interface = { type: "digital", output_type: "open-collector", active_level: "low", needs_pullup: true };
    (c.trust as { level: string }).level = "community-tested";
    return c as unknown as IGORPartCard;
  }

  const wired = (pullRail: string): IGORPlan =>
    ({
      igor_plan: "1.0",
      title: "hall",
      board: BOARD,
      parts: [
        { ref: "U1", part: "hall-oc" },
        { ref: "R1", part: "resistor", value: "10k" },
      ],
      connections: [
        { from: "U1.VCC", to: "board.VIN" },
        { from: "U1.GND", to: "board.GND" },
        { from: "U1.SIG", to: "board.D19" },
        { from: "R1.1", to: "board.D19" },
        { from: "R1.2", to: `board.${pullRail}` },
      ],
    }) as unknown as IGORPlan;

  it("runs from 5 V with a 3V3 pull-up and raises no supply or level blocker, and no recipe is involved", () => {
    const library = withCards(hall());
    const result = run(wired("3V3"), library);
    for (const code of ["SUPPLY_OVERVOLTAGE", "LEVEL_5V_ON_3V3", "PULLUP_TO_5V", "MOVE_TO_3V3", "POWER_FROM_GPIO"]) {
      expect(find(result, code)).toHaveLength(0);
    }
    expect(result.problems.filter((x) => x.rule.startsWith("recipe:"))).toEqual([]);
  });

  it("the same part with its pull-up on VIN is caught by the generic rule", () => {
    expect(find(run(wired("VIN"), withCards(hall())), "PULLUP_TO_5V")).toHaveLength(1);
  });
});
