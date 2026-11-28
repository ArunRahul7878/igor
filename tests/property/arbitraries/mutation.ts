import fc from "fast-check";
import type { BoardPin } from "../../../src/parts/generated/board-profile";
import type {
  IGORPartCard,
  MeterCheck,
  Pin,
  SelfTest,
  Variant,
} from "../../../src/parts/generated/part-card";
import type { Fixture } from "./fixture";

type PinRole = BoardPin["roles"][number];

/** The one issue a mutation must make its check report. */
export interface ExpectedIssue {
  file: string;
  /** JSON Pointer of the violating field. */
  path: string;
  /** The offending value. */
  value: unknown;
}

export interface Mutation {
  /** Check the mutation targets. */
  check: string;
  /** A deep copy of the input fixture with exactly one violation of `check` applied. */
  fixture: Fixture;
  expected: ExpectedIssue;
  /** True when the check must report this issue and no other. */
  exact: boolean;
}

interface Applied {
  expected: ExpectedIssue;
  exact: boolean;
}

/** Applies one violation to a private copy; `a` and `b` choose among the options. */
type Mutator = (f: Fixture, a: number, b: number) => Applied;

/** Ids and labels the generators never produce (they contain upper case or `?`). */
const MISSING = "MISSING?";

function pick<T>(items: readonly T[], n: number): T {
  const item = items[n % items.length];
  if (item === undefined) throw new Error("nothing to pick from");
  return item;
}

function ensureVariants(card: IGORPartCard): Variant[] {
  if (card.variants === undefined || card.variants.length === 0) {
    card.variants = [{ id: "base-variant", name: "Base", how_to_tell: "Default", default: true }];
  }
  return card.variants;
}

function simpleMeter(id: string): MeterCheck {
  return {
    id,
    title: "Check",
    phase: "unpowered",
    mode: "continuity",
    red: "board:GND",
    black: "board:GND",
    why: "Reason",
    expect: { state: "open" },
  };
}

function ensureMeter(card: IGORPartCard): MeterCheck[] {
  if (card.checks.meter.length === 0) card.checks.meter.push(simpleMeter("added-check"));
  return card.checks.meter;
}

function ok(file: string, path: string, value: unknown, exact = true): Applied {
  return { expected: { file, path, value }, exact };
}

function gpioIndexes(f: Fixture): number[] {
  const indexes: number[] = [];
  f.board.pins.forEach((pin, index) => {
    if (pin.kind === "gpio" && pin.gpio !== null) indexes.push(index);
  });
  return indexes;
}

function boardPin(f: Fixture, index: number): BoardPin {
  const found = f.board.pins[index];
  if (found === undefined) throw new Error("no such board pin");
  return found;
}

/** Two distinct positions `i < j` in a list of length `n >= 2`, chosen by `a` and `b`. */
function orderedPair(n: number, a: number, b: number): [number, number] {
  const j = 1 + (a % (n - 1));
  return [b % j, j];
}

const MUTATORS: Readonly<Record<string, Mutator>> = {
  // ---- card and recipe checks ----
  "card-id-matches-file-name": (f) => {
    f.cardFile = `${f.card.id}-copy.json`;
    return ok(f.cardFile, "/id", f.card.id);
  },
  "ids-unique": (f, a) => {
    const kinds = [
      { kind: "part-card", id: f.card.id },
      { kind: "board-profile", id: f.board.id },
      { kind: "recipe", id: f.recipe.id },
    ] as const;
    const chosen = pick(kinds, a);
    const file = `duplicate-of-${chosen.id}.json`;
    f.duplicates.push({ file, id: chosen.id, kind: chosen.kind });
    return ok(file, "/id", chosen.id);
  },
  "single-default-variant": (f, a) => {
    const variants = ensureVariants(f.card);
    if (a % 2 === 0) {
      for (const variant of variants) variant.default = false;
      return ok(f.cardFile, "/variants", 0);
    }
    const defaults = variants.filter((variant) => variant.default === true).length;
    variants.push({ id: "EXTRA", name: "Extra", how_to_tell: "Extra", default: true });
    return ok(f.cardFile, "/variants", defaults + 1);
  },
  "variant-pin-order-permutation": (f, a, b) => {
    const variants = ensureVariants(f.card);
    const index = b % variants.length;
    const ids = f.card.pins.map((pin) => pin.id);
    const first = pick(ids, 0);
    const bad =
      a % 3 === 0
        ? ids.slice(1)
        : a % 3 === 1
          ? [...ids, MISSING]
          : ids.map((id, i) => (i === 1 ? first : id));
    const variant = pick(variants, index);
    variant.pin_order = bad;
    return ok(f.cardFile, `/variants/${index}/pin_order`, bad);
  },
  "variant-ids-unique": (f, a) => {
    const variants = ensureVariants(f.card);
    const source = pick(variants, a);
    variants.push({ id: source.id, name: "Copy", how_to_tell: "Copy" });
    return ok(f.cardFile, `/variants/${variants.length - 1}/id`, source.id);
  },
  "pin-ids-unique": (f, a, b) => {
    const source: Pin = pick(f.card.pins, b);
    if (a % 2 === 0) {
      f.card.pins.push({ ...source });
      return ok(f.cardFile, `/pins/${f.card.pins.length - 1}/id`, source.id);
    }
    const variants = ensureVariants(f.card);
    variants.push({
      id: "WITH-PINS",
      name: "With pins",
      how_to_tell: "Pins",
      pins: [{ ...source }, { ...source }],
    });
    return ok(f.cardFile, `/variants/${variants.length - 1}/pins/1/id`, source.id);
  },
  "probe-point-pins-exist": (f, a, b) => {
    const meter = ensureMeter(f.card);
    const index = a % meter.length;
    const side = b % 2 === 0 ? "red" : "black";
    const point = `pin:${MISSING}`;
    pick(meter, index)[side] = point;
    return ok(f.cardFile, `/checks/meter/${index}/${side}`, point);
  },
  "expect-by-variant-keys-exist": (f, a) => {
    const meter = ensureMeter(f.card);
    const index = a % meter.length;
    const target = pick(meter, index);
    target.expect_by_variant = { ...target.expect_by_variant, [MISSING]: { state: "open" } };
    return ok(f.cardFile, `/checks/meter/${index}/expect_by_variant/${MISSING}`, MISSING);
  },
  "card-recipes-exist": (f, a) => {
    if (a % 2 === 0) {
      const list = f.card.recipes ?? [];
      list.push(MISSING);
      f.card.recipes = list;
      return ok(f.cardFile, `/recipes/${list.length - 1}`, MISSING);
    }
    const variants = ensureVariants(f.card);
    const variant = pick(variants, 0);
    variant.recipes = [MISSING];
    return ok(f.cardFile, "/variants/0/recipes/0", MISSING);
  },
  "recipe-targets-exist": (f, a) => {
    if (a % 2 === 0) {
      f.recipe.applies_to.parts.push(MISSING);
      return ok(f.recipeFile, `/applies_to/parts/${f.recipe.applies_to.parts.length - 1}`, MISSING);
    }
    const list = f.recipe.applies_to.variants ?? [];
    list.push(MISSING);
    f.recipe.applies_to.variants = list;
    return ok(f.recipeFile, `/applies_to/variants/${list.length - 1}`, MISSING);
  },
  "hosts-pin-map-valid": (f, a, b) => {
    const role = pick(["terminal", "a/b", "x~y"], a);
    const hosts = f.card.hosts ?? [];
    hosts.push({ passive_kind: pick(["resistor", "diode", "bridge"] as const, b), pin_map: { [role]: MISSING } });
    f.card.hosts = hosts;
    const escaped = role.replace(/~/g, "~0").replace(/\//g, "~1");
    return ok(f.cardFile, `/hosts/${hosts.length - 1}/pin_map/${escaped}`, MISSING);
  },
  "self-test-command-known": (f) => {
    const existing: SelfTest = f.card.checks.self_test ?? {
      method: "i2c-id",
      command: "i2c_id",
      params: {},
      pass: {},
      needs_user: false,
      if_fail: [],
    };
    existing.command = "not_a_command";
    f.card.checks.self_test = existing;
    return ok(f.cardFile, "/checks/self_test/command", "not_a_command");
  },
  "lookalike-parts-exist": (f) => {
    const list = f.card.identity.lookalikes ?? [];
    list.push({ name: "Twin", how_to_tell: "Look closely", part: MISSING });
    f.card.identity.lookalikes = list;
    return ok(f.cardFile, `/identity/lookalikes/${list.length - 1}/part`, MISSING);
  },

  // ---- board checks ----
  "headers-match-pin-table": (f, a, b) => {
    const h = b % f.board.headers.length;
    const header = pick(f.board.headers, h);
    if (a % 3 === 0) {
      header.pins = [...header.pins, MISSING];
      return ok(f.boardFile, `/headers/${h}/pins`, header.pins);
    }
    if (a % 3 === 1) {
      // The pin with the highest position keeps its order, so only its position is wrong.
      let last = -1;
      f.board.pins.forEach((pin, index) => {
        if (pin.header === header.id && (last < 0 || pin.position > boardPin(f, last).position)) {
          last = index;
        }
      });
      const target = boardPin(f, last);
      target.position += 5;
      return ok(f.boardFile, `/pins/${last}/position`, target.position);
    }
    const index = b % f.board.pins.length;
    const target = boardPin(f, index);
    const unknown = MISSING as unknown as BoardPin["header"];
    target.header = unknown;
    // The old header now has a gap and a label mismatch too, so other issues are expected.
    return ok(f.boardFile, `/pins/${index}/header`, unknown, false);
  },
  "gpio-unique": (f, a, b) => {
    const indexes = gpioIndexes(f);
    const [i, j] = orderedPair(indexes.length, a, b);
    const source = boardPin(f, pick(indexes, i));
    const jIndex = pick(indexes, j);
    boardPin(f, jIndex).gpio = source.gpio;
    return ok(f.boardFile, `/pins/${jIndex}/gpio`, source.gpio);
  },
  "pin-labels-unique": (f, a, b) => {
    const indexes: number[] = [];
    f.board.pins.forEach((pin, index) => {
      if (pin.kind !== "ground") indexes.push(index);
    });
    const [i, j] = orderedPair(indexes.length, a, b);
    const label = boardPin(f, pick(indexes, i)).label;
    const jIndex = pick(indexes, j);
    boardPin(f, jIndex).label = label;
    return ok(f.boardFile, `/pins/${jIndex}/label`, label);
  },
  "flash-gpio-not-on-header": (f, a, b) => {
    const index = pick(gpioIndexes(f), a);
    const flash = pick([6, 7, 8, 9, 10, 11], b);
    boardPin(f, index).gpio = flash;
    if (!f.board.mcu.flash_gpio.includes(flash)) f.board.mcu.flash_gpio.push(flash);
    return ok(f.boardFile, `/pins/${index}/gpio`, flash);
  },
  "strapping-never-safe": (f, a) => {
    const index = pick(gpioIndexes(f), a);
    const target = boardPin(f, index);
    if (target.gpio !== null && !f.board.mcu.strapping_gpio.includes(target.gpio)) {
      f.board.mcu.strapping_gpio.push(target.gpio);
    }
    target.class = "safe";
    return ok(f.boardFile, `/pins/${index}/class`, "safe");
  },
  "input-only-roles": (f, a, b) => {
    const index = pick(gpioIndexes(f), a);
    const role: PinRole = pick(
      [
        "digital-out",
        "pwm-out",
        "clock-out",
        "i2c-sda",
        "i2c-scl",
        "uart-tx",
        "onewire",
        "digital-in-pullup",
      ] as const,
      b,
    );
    const target = boardPin(f, index);
    target.input_only = true;
    target.roles = ["digital-in", role];
    return ok(f.boardFile, `/pins/${index}/roles/1`, role);
  },
  "assignment-order-safe": (f, a) => {
    const label = a % 2 === 0 ? "3V3" : MISSING;
    f.board.planner.assignment_order.push(label);
    return ok(f.boardFile, `/planner/assignment_order/${f.board.planner.assignment_order.length - 1}`, label);
  },
  "analog-pins-adc1": (f, a, b) => {
    let label: string;
    if (a % 3 === 0) label = "3V3";
    else if (a % 3 === 1) label = MISSING;
    else {
      const index = pick(gpioIndexes(f), b);
      const target = boardPin(f, index);
      target.adc = { unit: 2, channel: 0 };
      label = target.label;
    }
    const kept = f.board.planner.analog_pins.filter((existing) => existing !== label);
    f.board.planner.analog_pins = [...kept, label];
    return ok(f.boardFile, `/planner/analog_pins/${kept.length}`, label);
  },
  "board-references-exist": (f, a) => {
    switch (a % 4) {
      case 0:
        f.board.buses.i2c.sda = MISSING;
        return ok(f.boardFile, "/buses/i2c/sda", MISSING);
      case 1:
        f.board.buses.i2c.scl = MISSING;
        return ok(f.boardFile, "/buses/i2c/scl", MISSING);
      case 2:
        f.board.onboard.push({ what: "Extra", pin: MISSING });
        return ok(f.boardFile, `/onboard/${f.board.onboard.length - 1}/pin`, MISSING);
      default:
        f.board.planner.rules.push({ id: "extra-rule", text: "Extra", pins: [MISSING] });
        return ok(f.boardFile, `/planner/rules/${f.board.planner.rules.length - 1}/pins/0`, MISSING);
    }
  },
};

/** Names of the checks `arbMutation` can target. */
export const MUTATED_CHECKS: readonly string[] = Object.keys(MUTATORS);

/**
 * Single-field violations of one named integrity check. The result is a deep
 * copy of `fixture` with the violation applied, and the issue the check must report.
 */
export function arbMutation(fixture: Fixture, check: string): fc.Arbitrary<Mutation> {
  const mutator = MUTATORS[check];
  if (mutator === undefined) throw new Error(`no mutation for check "${check}"`);
  return fc.tuple(fc.nat(), fc.nat()).map(([a, b]): Mutation => {
    const copy = structuredClone(fixture);
    const applied = mutator(copy, a, b);
    return { check, fixture: copy, expected: applied.expected, exact: applied.exact };
  });
}
