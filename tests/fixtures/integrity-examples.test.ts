/**
 * Spec parts-and-schemas, task 5.10: one passing and one failing example per
 * named integrity check. Documents are real files from data/ cloned in memory
 * and edited in memory; nothing is written to data/.
 * Requirements: 13.6 (and 2, 3, 4, 10 for the individual checks).
 */
import { describe, expect, it } from "vitest";
import esp32 from "../../data/boards/esp32-devkit-v1-30pin.json";
import hxCard from "../../data/parts/hx711.json";
import hxRecipe from "../../data/recipes/hx711.json";
import type { IGORBoardProfile } from "../../src/parts/generated/board-profile";
import type { IGORPartCard } from "../../src/parts/generated/part-card";
import type { IGORRecipe } from "../../src/parts/generated/recipe";
import { INTEGRITY_CHECKS, INTEGRITY_CHECK_NAMES } from "../../src/parts/integrity";
import type { DuplicateId, Library } from "../../src/parts/load/library";

const CARD_FILE = "hx711.json";
const RECIPE_FILE = "hx711.json";
const BOARD_FILE = "esp32-devkit-v1-30pin.json";

/** The editable documents behind one Library. */
interface Docs {
  card: IGORPartCard;
  board: IGORBoardProfile;
  recipe: IGORRecipe;
  cardFile: string;
  duplicates: DuplicateId[];
}

type Edit = (docs: Docs) => void;

function freshDocs(): Docs {
  return {
    card: structuredClone(hxCard) as unknown as IGORPartCard,
    board: structuredClone(esp32) as unknown as IGORBoardProfile,
    recipe: structuredClone(hxRecipe) as unknown as IGORRecipe,
    cardFile: CARD_FILE,
    duplicates: [],
  };
}

function toLibrary(docs: Docs): Library {
  return {
    partCards: new Map([[docs.card.id, { fileName: docs.cardFile, card: docs.card }]]),
    boardProfiles: new Map([[docs.board.id, { fileName: BOARD_FILE, board: docs.board }]]),
    recipes: new Map([[docs.recipe.id, { fileName: RECIPE_FILE, recipe: docs.recipe }]]),
    duplicates: docs.duplicates,
  };
}

/** Marks the card verified in memory with every hand check answered. */
const verifyCard: Edit = ({ card }) => {
  card.trust.verified = true;
  card.trust.verified_on = "2026-01-01";
  for (const check of card.trust.hand_checks) check.result = "seen";
};

function boardPinIndex(docs: Docs, label: string): number {
  const index = docs.board.pins.findIndex((pin) => pin.label === label);
  if (index < 0) throw new Error(`no board pin ${label}`);
  return index;
}

interface Example {
  name: string;
  /** Edit that keeps the check quiet. Omitted means the real documents as they are. */
  pass?: Edit;
  /** Edit that makes the check report one issue. */
  fail: Edit;
  file: string;
  path: string;
  value: unknown;
  severity?: "error" | "warning";
}

const EXAMPLES: Example[] = [
  {
    name: "card-id-matches-file-name",
    fail: (d) => {
      d.cardFile = "other.json";
    },
    file: "other.json",
    path: "/id",
    value: "hx711",
  },
  {
    name: "ids-unique",
    fail: (d) => {
      d.duplicates.push({ file: "dup.json", id: "hx711", kind: "part-card" });
    },
    file: "dup.json",
    path: "/id",
    value: "hx711",
  },
  {
    name: "single-default-variant",
    fail: ({ card }) => {
      (card.variants ?? [])[0].default = false;
    },
    file: CARD_FILE,
    path: "/variants",
    value: 0,
  },
  {
    name: "variant-pin-order-permutation",
    fail: ({ card }) => {
      (card.variants ?? [])[0].pin_order = ["GND"];
    },
    file: CARD_FILE,
    path: "/variants/0/pin_order",
    value: ["GND"],
  },
  {
    name: "variant-ids-unique",
    fail: ({ card }) => {
      (card.variants ?? [])[1].id = "green-xfw";
    },
    file: CARD_FILE,
    path: "/variants/1/id",
    value: "green-xfw",
  },
  {
    name: "pin-ids-unique",
    fail: ({ card }) => {
      card.pins[1].id = "GND";
    },
    file: CARD_FILE,
    path: "/pins/1/id",
    value: "GND",
  },
  {
    name: "probe-point-pins-exist",
    fail: ({ card }) => {
      card.checks.meter[0].red = "pin:NOPE";
    },
    file: CARD_FILE,
    path: "/checks/meter/0/red",
    value: "pin:NOPE",
  },
  {
    name: "expect-by-variant-keys-exist",
    fail: ({ card }) => {
      card.checks.meter[0].expect_by_variant = { ghost: { min: 1, max: 2, unit: "ohm" } };
    },
    file: CARD_FILE,
    path: "/checks/meter/0/expect_by_variant/ghost",
    value: "ghost",
  },
  {
    name: "card-recipes-exist",
    fail: ({ card }) => {
      card.recipes = ["hx711", "ghost"];
    },
    file: CARD_FILE,
    path: "/recipes/1",
    value: "ghost",
  },
  {
    name: "recipe-targets-exist",
    fail: ({ recipe }) => {
      recipe.applies_to.parts = ["hx711", "ghost"];
    },
    file: RECIPE_FILE,
    path: "/applies_to/parts/1",
    value: "ghost",
  },
  {
    name: "hosts-pin-map-valid",
    fail: ({ card }) => {
      (card.hosts ?? [])[0].pin_map["bridge-exc+"] = "NOPE";
    },
    file: CARD_FILE,
    path: "/hosts/0/pin_map/bridge-exc+",
    value: "NOPE",
  },
  {
    name: "self-test-command-known",
    fail: ({ card }) => {
      if (card.checks.self_test === null) throw new Error("card has no self test");
      card.checks.self_test.command = "bogus";
    },
    file: CARD_FILE,
    path: "/checks/self_test/command",
    value: "bogus",
  },
  {
    // Req 3.9: identification trees are loaded by a later spec, so even a bad
    // reference reports nothing. The "failing" example is "still no issue".
    name: "identify-tree-reference",
    fail: ({ card }) => {
      card.identify_tree = "no-such-tree";
    },
    file: CARD_FILE,
    path: "/identify_tree",
    value: "no-such-tree",
  },
  {
    name: "lookalike-parts-exist",
    fail: ({ card }) => {
      (card.identity.lookalikes ?? [])[0].part = "ghost";
    },
    file: CARD_FILE,
    path: "/identity/lookalikes/0/part",
    value: "ghost",
  },
  {
    name: "headers-match-pin-table",
    fail: ({ board }) => {
      board.headers[0].pins = ["EN"];
    },
    file: BOARD_FILE,
    path: "/headers/0/pins",
    value: ["EN"],
  },
  {
    name: "gpio-unique",
    fail: (d) => {
      d.board.pins[boardPinIndex(d, "D33")].gpio = 32;
    },
    file: BOARD_FILE,
    path: "/pins/6/gpio",
    value: 32,
  },
  {
    name: "pin-labels-unique",
    fail: (d) => {
      d.board.pins[boardPinIndex(d, "D33")].label = "D32";
    },
    file: BOARD_FILE,
    path: "/pins/6/label",
    value: "D32",
  },
  {
    name: "flash-gpio-not-on-header",
    fail: (d) => {
      d.board.pins[boardPinIndex(d, "D33")].gpio = 6;
    },
    file: BOARD_FILE,
    path: "/pins/6/gpio",
    value: 6,
  },
  {
    name: "strapping-never-safe",
    fail: (d) => {
      d.board.pins[boardPinIndex(d, "D32")].gpio = 12;
    },
    file: BOARD_FILE,
    path: "/pins/5/class",
    value: "safe",
  },
  {
    name: "input-only-roles",
    fail: (d) => {
      d.board.pins[boardPinIndex(d, "VP")].roles.push("digital-out");
    },
    file: BOARD_FILE,
    path: "/pins/1/roles/3",
    value: "digital-out",
  },
  {
    name: "assignment-order-safe",
    fail: ({ board }) => {
      board.planner.assignment_order[0] = "EN";
    },
    file: BOARD_FILE,
    path: "/planner/assignment_order/0",
    value: "EN",
  },
  {
    name: "analog-pins-adc1",
    fail: ({ board }) => {
      board.planner.analog_pins[0] = "D25";
    },
    file: BOARD_FILE,
    path: "/planner/analog_pins/0",
    value: "D25",
  },
  {
    name: "board-references-exist",
    fail: ({ board }) => {
      board.buses.i2c.sda = "NOPE";
    },
    file: BOARD_FILE,
    path: "/buses/i2c/sda",
    value: "NOPE",
  },
  {
    name: "verified-has-results",
    pass: verifyCard,
    fail: (d) => {
      verifyCard(d);
      d.card.trust.hand_checks[0].result = null;
    },
    file: CARD_FILE,
    path: "/trust/hand_checks/0/result",
    value: null,
  },
  {
    name: "verified-has-date",
    pass: verifyCard,
    fail: (d) => {
      verifyCard(d);
      d.card.trust.verified_on = null;
    },
    file: CARD_FILE,
    path: "/trust/verified_on",
    value: null,
  },
  {
    name: "unverified-hand-checks-open",
    pass: ({ card }) => {
      card.trust.hand_checks[0].done = true;
      card.trust.hand_checks[0].result = "seen";
    },
    fail: ({ card }) => {
      card.trust.hand_checks[0].done = true;
      card.trust.hand_checks[0].result = null;
    },
    file: CARD_FILE,
    path: "/trust/hand_checks/0",
    value: null,
    severity: "warning",
  },
];

function runCheck(name: string, edit?: Edit) {
  const check = INTEGRITY_CHECKS.find((c) => c.name === name);
  if (check === undefined) throw new Error(`no check named ${name}`);
  const docs = freshDocs();
  edit?.(docs);
  return check.run(toLibrary(docs));
}

describe("integrity check examples", () => {
  it("covers exactly the registered checks, once each", () => {
    expect(INTEGRITY_CHECK_NAMES).toHaveLength(26);
    expect(EXAMPLES.map((e) => e.name).sort()).toEqual([...INTEGRITY_CHECK_NAMES].sort());
  });

  it("starts from documents that pass every check", () => {
    for (const check of INTEGRITY_CHECKS) {
      expect(check.run(toLibrary(freshDocs())), check.name).toEqual([]);
    }
  });

  describe.each(EXAMPLES)("$name", (example) => {
    it("passes the passing example", () => {
      expect(runCheck(example.name, example.pass)).toEqual([]);
    });

    if (example.name === "identify-tree-reference") {
      it("still reports no issue for a dangling reference (Req 3.9)", () => {
        expect(runCheck(example.name, example.fail)).toEqual([]);
      });
    } else {
      it("reports the failing example with check, file, path and value", () => {
        const issues = runCheck(example.name, example.fail);
        expect(issues).toHaveLength(1);
        expect(issues[0]).toMatchObject({
          check: example.name,
          file: example.file,
          path: example.path,
          value: example.value,
          severity: example.severity ?? "error",
        });
      });
    }
  });
});
