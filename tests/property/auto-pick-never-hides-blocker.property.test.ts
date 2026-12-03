/**
 * Property test for FIX-ROUND-3 item 2:
 * Auto-picking a buildable part version in `resolveDefaultVariants` NEVER hides a
 * blocker that every version of the card has.
 */
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { IGORPlan } from "../../src/parts";
import { planVerdict } from "../../src/render/plan-verdict";
import { resolveDefaultVariants, withVariant } from "../../src/render/variant-choice";
import { fcParams } from "./helpers/fc-config";
import { loadRealLibrary } from "./helpers/real-library";

const { library, validator } = loadRealLibrary();
const context = { library, validator };

function remainingBlockerCodes(plan: IGORPlan): Set<string> {
  const v = planVerdict(plan, context);
  const probs = (v.accepted?.result ?? v.check).problems;
  return new Set(probs.filter((p) => p.severity === "blocker").map((p) => p.code));
}

const multiVariantCards = [...library.partCards.values()]
  .map((e) => e.card)
  .filter((c) => (c.variants?.length ?? 0) >= 2 && c.interface.type !== "passive");

type FaultKind =
  | "supply-short"
  | "missing-pin-wire"
  | "external-over-12v"
  | "unknown-companion";

function buildPlanWithSharedBlocker(
  cardId: string,
  variantId: string | undefined,
  fault: FaultKind,
): IGORPlan {
  const card = library.partCards.get(cardId)!.card;
  const variant =
    variantId === undefined
      ? card.variants?.find((v) => v.default === true) ?? card.variants?.[0]
      : card.variants?.find((v) => v.id === variantId);
  const pins = variant?.pins ?? card.pins;

  const conns: Array<{ from: string; to: string }> = [];
  const gpios = ["board.D25", "board.D26", "board.D27", "board.D18", "board.D19", "board.D21", "board.D22"];
  let gIdx = 0;
  for (const p of pins) {
    if (p.role === "power") {
      const rail = card.electrical.supply?.recommended_rail === "5V" ? "board.VIN" : "board.3V3";
      conns.push({ from: `P1.${p.id}`, to: rail });
    } else if (p.role === "ground" || p.role === "cathode") {
      conns.push({ from: `P1.${p.id}`, to: "board.GND" });
    } else if (p.role === "i2c-sda") {
      conns.push({ from: `P1.${p.id}`, to: "board.D21" });
    } else if (p.role === "i2c-scl") {
      conns.push({ from: `P1.${p.id}`, to: "board.D22" });
    } else {
      conns.push({ from: `P1.${p.id}`, to: gpios[gIdx++ % gpios.length] });
    }
  }

  const parts: IGORPlan["parts"] = [
    {
      ref: "P1",
      part: cardId,
      ...(variantId !== undefined ? { variant: variantId } : {}),
      name: card.identity.name,
    },
  ];

  let power: IGORPlan["power"] = { source: "usb" };
  if (fault === "supply-short") {
    conns.push({ from: "board.3V3", to: "board.GND" });
  } else if (fault === "missing-pin-wire") {
    conns.push({ from: "P1.NO_SUCH_PIN_999", to: "board.D13" });
  } else if (fault === "external-over-12v") {
    power = { source: "external-vin", external_v: 15 };
  } else if (fault === "unknown-companion") {
    parts.push({
      ref: "U9",
      part: "unknown",
      unknown: { description: "Mystery companion part" },
    });
    conns.push({ from: "U9.VCC", to: "board.3V3" }, { from: "U9.GND", to: "board.GND" });
  }

  return {
    igor_plan: "1.0",
    title: `Shared blocker ${cardId} ${fault}`,
    board: "esp32-devkit-v1-30pin",
    power,
    wifi: false,
    parts,
    connections: conns as IGORPlan["connections"],
  };
}

describe("resolveDefaultVariants auto-pick never hides a blocker shared by every version (FIX-ROUND-3 item 2)", () => {
  it("preserves every blocker code present across all variants of a multi-variant part", () => {
    const arbCard = fc.constantFrom(...multiVariantCards);
    const arbFault = fc.constantFrom<FaultKind>(
      "supply-short",
      "missing-pin-wire",
      "external-over-12v",
      "unknown-companion",
    );
    const arbExplicit = fc.boolean();
    const arbVariantIndex = fc.nat(10);

    fc.assert(
      fc.property(arbCard, arbFault, arbExplicit, arbVariantIndex, (card, fault, explicit, vIdx) => {
        const variants = card.variants ?? [];
        const pickedVariant = explicit ? variants[vIdx % variants.length].id : undefined;
        const plan = buildPlanWithSharedBlocker(card.id, pickedVariant, fault);

        // Compute blocker codes that appear on EVERY version of `card`.
        const perVersionCodes = variants.map((v) =>
          remainingBlockerCodes(withVariant(plan, "P1", v.id, library)),
        );
        const sharedByAll = [...perVersionCodes[0]].filter((code) =>
          perVersionCodes.every((set) => set.has(code)),
        );

        const resolved = resolveDefaultVariants(plan, context);
        const afterVerdict = planVerdict(resolved.plan, context);
        const afterCodes = remainingBlockerCodes(resolved.plan);

        // Every blocker shared by all versions MUST still be present (never hidden).
        for (const code of sharedByAll) {
          expect(afterCodes.has(code), `${card.id}/${fault}: hid shared blocker ${code}`).toBe(true);
        }
        if (sharedByAll.length > 0) {
          expect(afterVerdict.open > 0 || afterVerdict.tone === "refused").toBe(true);
        }
      }),
      fcParams(),
    );
  });
});
