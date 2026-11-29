/**
 * Integrity checks for part cards and recipes (Requirements 2.1-2.7, 3.1-3.7,
 * 3.9-3.11). Each check is `{ name, run(library) }`; registration happens in
 * integrity/index.ts.
 */
import type { IGORPartCard, Pin } from "../generated/part-card";
import type { Library } from "../load/library";
import type { IntegrityIssue } from "../schema/issues";
import type { IntegrityCheck } from "./index";
import { FIRMWARE_COMMANDS } from "./firmware-commands";

/** Escapes one JSON Pointer segment. */
function seg(key: string | number): string {
  return String(key).replace(/~/g, "~0").replace(/\//g, "~1");
}

function issue(
  check: string,
  file: string,
  path: string,
  message: string,
  value: unknown,
): IntegrityIssue {
  return { check, file, path, message, value, severity: "error" };
}

function pinIds(pins: readonly Pin[]): string[] {
  return pins.map((pin) => pin.id);
}

function cards(library: Library): { fileName: string; card: IGORPartCard }[] {
  return [...library.partCards.values()];
}

const cardIdMatchesFileName: IntegrityCheck = {
  name: "card-id-matches-file-name",
  run(library) {
    const issues: IntegrityIssue[] = [];
    for (const { fileName, card } of cards(library)) {
      const expected = fileName.endsWith(".json") ? fileName.slice(0, -5) : fileName;
      if (card.id !== expected) {
        issues.push(
          issue(
            "card-id-matches-file-name",
            fileName,
            "/id",
            `Card id "${card.id}" does not equal the file name "${expected}".`,
            card.id,
          ),
        );
      }
    }
    return issues;
  },
};

const idsUnique: IntegrityCheck = {
  name: "ids-unique",
  run(library) {
    return library.duplicates.map((dup) => {
      const kept =
        dup.kind === "part-card"
          ? library.partCards.get(dup.id)?.fileName
          : dup.kind === "board-profile"
            ? library.boardProfiles.get(dup.id)?.fileName
            : library.recipes.get(dup.id)?.fileName;
      return issue(
        "ids-unique",
        dup.file,
        "/id",
        `The ${dup.kind} id "${dup.id}" is already used by ${kept ?? "another file"}.`,
        dup.id,
      );
    });
  },
};

const singleDefaultVariant: IntegrityCheck = {
  name: "single-default-variant",
  run(library) {
    const issues: IntegrityIssue[] = [];
    for (const { fileName, card } of cards(library)) {
      const variants = card.variants ?? [];
      if (variants.length === 0) continue;
      const defaults = variants.filter((variant) => variant.default === true).length;
      if (defaults !== 1) {
        issues.push(
          issue(
            "single-default-variant",
            fileName,
            "/variants",
            `Exactly one variant must have default: true, found ${defaults}.`,
            defaults,
          ),
        );
      }
    }
    return issues;
  },
};

const variantPinOrderPermutation: IntegrityCheck = {
  name: "variant-pin-order-permutation",
  run(library) {
    const issues: IntegrityIssue[] = [];
    for (const { fileName, card } of cards(library)) {
      const expected = [...pinIds(card.pins)].sort();
      (card.variants ?? []).forEach((variant, index) => {
        if (variant.pin_order === undefined) return;
        const actual = [...variant.pin_order].sort();
        const same =
          actual.length === expected.length && actual.every((id, i) => id === expected[i]);
        if (!same) {
          issues.push(
            issue(
              "variant-pin-order-permutation",
              fileName,
              `/variants/${index}/pin_order`,
              `pin_order of variant "${variant.id}" must list every card pin id exactly once and no other id.`,
              variant.pin_order,
            ),
          );
        }
      });
    }
    return issues;
  },
};

const variantIdsUnique: IntegrityCheck = {
  name: "variant-ids-unique",
  run(library) {
    const issues: IntegrityIssue[] = [];
    for (const { fileName, card } of cards(library)) {
      const seen = new Set<string>();
      (card.variants ?? []).forEach((variant, index) => {
        if (seen.has(variant.id)) {
          issues.push(
            issue(
              "variant-ids-unique",
              fileName,
              `/variants/${index}/id`,
              `Variant id "${variant.id}" is used more than once.`,
              variant.id,
            ),
          );
        }
        seen.add(variant.id);
      });
    }
    return issues;
  },
};

const pinIdsUnique: IntegrityCheck = {
  name: "pin-ids-unique",
  run(library) {
    const issues: IntegrityIssue[] = [];
    const checkList = (fileName: string, base: string, pins: readonly Pin[]): void => {
      const seen = new Set<string>();
      pins.forEach((pin, index) => {
        if (seen.has(pin.id)) {
          issues.push(
            issue(
              "pin-ids-unique",
              fileName,
              `${base}/${index}/id`,
              `Pin id "${pin.id}" is used more than once in this pin list.`,
              pin.id,
            ),
          );
        }
        seen.add(pin.id);
      });
    };
    for (const { fileName, card } of cards(library)) {
      checkList(fileName, "/pins", card.pins);
      (card.variants ?? []).forEach((variant, index) => {
        if (variant.pins !== undefined) checkList(fileName, `/variants/${index}/pins`, variant.pins);
      });
    }
    return issues;
  },
};

const probePointPinsExist: IntegrityCheck = {
  name: "probe-point-pins-exist",
  run(library) {
    const issues: IntegrityIssue[] = [];
    for (const { fileName, card } of cards(library)) {
      const known = new Set<string>(pinIds(card.pins));
      for (const variant of card.variants ?? []) {
        for (const id of pinIds(variant.pins ?? [])) known.add(id);
      }
      card.checks.meter.forEach((meter, index) => {
        for (const side of ["red", "black"] as const) {
          const point = meter[side];
          if (!point.startsWith("pin:")) continue;
          const id = point.slice(4);
          if (!known.has(id)) {
            issues.push(
              issue(
                "probe-point-pins-exist",
                fileName,
                `/checks/meter/${index}/${side}`,
                `Probe point "${point}" names a pin that no pin list of this card has.`,
                point,
              ),
            );
          }
        }
      });
    }
    return issues;
  },
};

const expectByVariantKeysExist: IntegrityCheck = {
  name: "expect-by-variant-keys-exist",
  run(library) {
    const issues: IntegrityIssue[] = [];
    for (const { fileName, card } of cards(library)) {
      const variantIds = new Set((card.variants ?? []).map((variant) => variant.id));
      card.checks.meter.forEach((meter, index) => {
        for (const key of [...Object.keys(meter.expect_by_variant ?? {}), ...(meter.variants ?? [])]) {
          if (!variantIds.has(key)) {
            issues.push(
              issue(
                "expect-by-variant-keys-exist",
                fileName,
                `/checks/meter/${index}/expect_by_variant/${seg(key)}`,
                `Variant "${key}" named by a meter check (expect_by_variant or variants) is not a variant id of this card.`,
                key,
              ),
            );
          }
        }
      });
    }
    return issues;
  },
};

const cardRecipesExist: IntegrityCheck = {
  name: "card-recipes-exist",
  run(library) {
    const issues: IntegrityIssue[] = [];
    const checkList = (
      fileName: string,
      base: string,
      ids: readonly string[] | undefined,
    ): void => {
      (ids ?? []).forEach((id, index) => {
        if (!library.recipes.has(id)) {
          issues.push(
            issue(
              "card-recipes-exist",
              fileName,
              `${base}/${index}`,
              `Recipe "${id}" is not in the library.`,
              id,
            ),
          );
        }
      });
    };
    for (const { fileName, card } of cards(library)) {
      checkList(fileName, "/recipes", card.recipes);
      (card.variants ?? []).forEach((variant, index) => {
        checkList(fileName, `/variants/${index}/recipes`, variant.recipes);
      });
    }
    return issues;
  },
};

const recipeTargetsExist: IntegrityCheck = {
  name: "recipe-targets-exist",
  run(library) {
    const issues: IntegrityIssue[] = [];
    for (const { fileName, recipe } of library.recipes.values()) {
      const targets: IGORPartCard[] = [];
      recipe.applies_to.parts.forEach((partId, index) => {
        const entry = library.partCards.get(partId);
        if (entry === undefined) {
          issues.push(
            issue(
              "recipe-targets-exist",
              fileName,
              `/applies_to/parts/${index}`,
              `Part "${partId}" is not in the library.`,
              partId,
            ),
          );
        } else {
          targets.push(entry.card);
        }
      });
      (recipe.applies_to.variants ?? []).forEach((variantId, index) => {
        const found = targets.some((card) =>
          (card.variants ?? []).some((variant) => variant.id === variantId),
        );
        if (!found) {
          issues.push(
            issue(
              "recipe-targets-exist",
              fileName,
              `/applies_to/variants/${index}`,
              `Variant "${variantId}" is not a variant of any part in applies_to.parts.`,
              variantId,
            ),
          );
        }
      });
    }
    return issues;
  },
};

const hostsPinMapValid: IntegrityCheck = {
  name: "hosts-pin-map-valid",
  run(library) {
    const issues: IntegrityIssue[] = [];
    for (const { fileName, card } of cards(library)) {
      const known = new Set(pinIds(card.pins));
      (card.hosts ?? []).forEach((host, index) => {
        for (const [role, pinId] of Object.entries(host.pin_map)) {
          if (!known.has(pinId)) {
            issues.push(
              issue(
                "hosts-pin-map-valid",
                fileName,
                `/hosts/${index}/pin_map/${seg(role)}`,
                `pin_map maps "${role}" to "${pinId}", which is not a pin id of this card.`,
                pinId,
              ),
            );
          }
        }
      });
    }
    return issues;
  },
};

const selfTestCommandKnown: IntegrityCheck = {
  name: "self-test-command-known",
  run(library) {
    const issues: IntegrityIssue[] = [];
    for (const { fileName, card } of cards(library)) {
      const selfTest = card.checks.self_test;
      if (selfTest === null) continue;
      if (!FIRMWARE_COMMANDS.includes(selfTest.command)) {
        issues.push(
          issue(
            "self-test-command-known",
            fileName,
            "/checks/self_test/command",
            `Self-test command "${selfTest.command}" is not a firmware command.`,
            selfTest.command,
          ),
        );
      }
    }
    return issues;
  },
};

/** Identification trees are loaded by a later spec, so this check never reports. */
const identifyTreeReference: IntegrityCheck = {
  name: "identify-tree-reference",
  run() {
    return [];
  },
};

const lookalikePartsExist: IntegrityCheck = {
  name: "lookalike-parts-exist",
  run(library) {
    const issues: IntegrityIssue[] = [];
    for (const { fileName, card } of cards(library)) {
      (card.identity.lookalikes ?? []).forEach((lookalike, index) => {
        if (lookalike.part !== undefined && !library.partCards.has(lookalike.part)) {
          issues.push(
            issue(
              "lookalike-parts-exist",
              fileName,
              `/identity/lookalikes/${index}/part`,
              `Lookalike part "${lookalike.part}" is not in the library.`,
              lookalike.part,
            ),
          );
        }
      });
    }
    return issues;
  },
};

export const CARD_CHECKS: readonly IntegrityCheck[] = [
  cardIdMatchesFileName,
  idsUnique,
  singleDefaultVariant,
  variantPinOrderPermutation,
  variantIdsUnique,
  pinIdsUnique,
  probePointPinsExist,
  expectByVariantKeysExist,
  cardRecipesExist,
  recipeTargetsExist,
  hostsPinMapValid,
  selfTestCommandKnown,
  identifyTreeReference,
  lookalikePartsExist,
];

export {
  cardIdMatchesFileName,
  idsUnique,
  singleDefaultVariant,
  variantPinOrderPermutation,
  variantIdsUnique,
  pinIdsUnique,
  probePointPinsExist,
  expectByVariantKeysExist,
  cardRecipesExist,
  recipeTargetsExist,
  hostsPinMapValid,
  selfTestCommandKnown,
  identifyTreeReference,
  lookalikePartsExist,
};
