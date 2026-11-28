/**
 * Spec parts-and-schemas, task 5.1: card and recipe integrity checks.
 * Requirements: 2.1-2.7, 3.1-3.7, 3.9-3.11.
 */
import { describe, expect, it } from "vitest";
import common from "../../../data/schemas/common.schema.json";
import partCard from "../../../data/schemas/part-card.schema.json";
import boardProfile from "../../../data/schemas/board-profile.schema.json";
import recipe from "../../../data/schemas/recipe.schema.json";
import igorPlan from "../../../data/schemas/igor-plan.schema.json";
import ledCard from "../../../data/parts/led-5mm.json";
import hxCard from "../../../data/parts/hx711.json";
import hxRecipe from "../../../data/recipes/hx711.json";
import { loadLibrary } from "../load/loader";
import type { NamedDocument } from "../load/loader";
import { CARD_CHECKS } from "./card-checks";
import { FIRMWARE_COMMANDS } from "./firmware-commands";

const schemas = { common, partCard, boardProfile, recipe, igorPlan };

function load(partCards: NamedDocument[], recipes: NamedDocument[] = []) {
  return loadLibrary({ schemas, boardProfiles: [], partCards, recipes }).library;
}

function run(name: string, partCards: NamedDocument[], recipes: NamedDocument[] = []) {
  const check = CARD_CHECKS.find((c) => c.name === name);
  if (check === undefined) throw new Error(`no check ${name}`);
  return check.run(load(partCards, recipes));
}

const led = { fileName: "led-5mm.json", json: ledCard };

describe("card checks", () => {
  it("exports the fourteen named checks", () => {
    expect(CARD_CHECKS.map((c) => c.name)).toHaveLength(14);
    expect(FIRMWARE_COMMANDS).toContain("i2c_id");
  });

  it("reports no issue for a clean card", () => {
    const library = load([led]);
    for (const check of CARD_CHECKS) {
      if (check.name === "lookalike-parts-exist" || check.name === "card-recipes-exist") continue;
      expect(check.run(library), check.name).toEqual([]);
    }
  });

  it("card-id-matches-file-name names file, path and value", () => {
    const issues = run("card-id-matches-file-name", [{ fileName: "other.json", json: ledCard }]);
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatchObject({
      check: "card-id-matches-file-name",
      file: "other.json",
      path: "/id",
      value: ledCard.id,
    });
  });

  it("ids-unique reports the dropped duplicate", () => {
    const issues = run("ids-unique", [
      { fileName: "b.json", json: ledCard },
      { fileName: "a.json", json: ledCard },
    ]);
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatchObject({ file: "b.json", path: "/id", value: ledCard.id });
  });

  it("single-default-variant ignores cards without variants and flags two defaults", () => {
    expect(run("single-default-variant", [led])).toEqual([]);
    const variants = [
      { id: "a", name: "A", how_to_tell: "x", default: true },
      { id: "b", name: "B", how_to_tell: "y", default: true },
    ];
    const issues = run("single-default-variant", [
      { fileName: "led-5mm.json", json: { ...ledCard, variants } },
    ]);
    expect(issues).toHaveLength(1);
    expect(issues[0]?.path).toBe("/variants");
  });

  it("variant-pin-order-permutation, variant-ids-unique flag bad variants", () => {
    const variants = [
      { id: "a", name: "A", how_to_tell: "x", default: true, pin_order: ["nope", "nope"] },
      { id: "a", name: "B", how_to_tell: "y" },
    ];
    const doc = [{ fileName: "led-5mm.json", json: { ...ledCard, variants } }];
    expect(run("variant-pin-order-permutation", doc)[0]?.path).toBe("/variants/0/pin_order");
    expect(run("variant-ids-unique", doc)[0]?.path).toBe("/variants/1/id");
  });

  it("probe-point-pins-exist and self-test-command-known flag bad references", () => {
    const meter = [{ ...ledCard.checks.meter[0], red: "pin:NOPE" }];
    const selfTest = ledCard.checks.self_test === null ? null : { ...ledCard.checks.self_test, command: "bogus" };
    const doc = [
      {
        fileName: "led-5mm.json",
        json: { ...ledCard, checks: { meter, self_test: selfTest } },
      },
    ];
    expect(run("probe-point-pins-exist", doc)[0]).toMatchObject({
      path: "/checks/meter/0/red",
      value: "pin:NOPE",
    });
    expect(run("self-test-command-known", doc)[0]).toMatchObject({ value: "bogus" });
  });

  it("recipe checks resolve against the library", () => {
    const hx = { fileName: "hx711.json", json: hxCard };
    const rc = { fileName: "hx711.json", json: hxRecipe };
    expect(run("card-recipes-exist", [hx], [rc])).toEqual([]);
    expect(run("card-recipes-exist", [hx])).not.toEqual([]);
    expect(run("recipe-targets-exist", [hx], [rc])).toEqual([]);
    expect(run("recipe-targets-exist", [led], [rc])[0]?.path).toBe("/applies_to/parts/0");
  });

  it("identify-tree-reference never reports", () => {
    const doc = [{ fileName: "led-5mm.json", json: { ...ledCard, identify_tree: "no-such-tree" } }];
    expect(run("identify-tree-reference", doc)).toEqual([]);
  });
});
