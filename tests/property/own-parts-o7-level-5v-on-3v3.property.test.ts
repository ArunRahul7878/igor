// Feature: own-parts, Property 7: A 5 V-capable Own_Card into a 3.3 V board pin is always caught
// **Validates: Requirements 10.1, 10.2, 10.6**
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { checkSketch, mapSketchToCard, mergeLibrary } from "../../src/ownparts";
import type { IGORPlan } from "../../src/parts";
import { checkPlan } from "../../src/rules";
import { arbPartSketch } from "./arbitraries/own-parts";
import { fcParams } from "./helpers/fc-config";
import { loadRealLibrary } from "./helpers/real-library";

const SAFE_3V3_INPUT_PINS = ["D18", "D19", "D23", "D25", "D26", "D27", "D32", "D33"] as const;

describe("Property 7 (O7): A 5 V-capable Own_Card into a 3.3 V board pin is always caught", () => {
  const { library: baseLibrary, validator } = loadRealLibrary();
  const baseIds = new Set(baseLibrary.partCards.keys());

  function assert5vCaught(injectClaims: boolean): void {
    fc.assert(
      fc.property(
        arbPartSketch({
          shape: "digital",
          requireDigitalOut: true,
          outputLevels: ["follows_supply", "5v"],
          injectClaims,
        }),
        fc.constantFrom(...SAFE_3V3_INPUT_PINS),
        (sketch, boardPin) => {
          const checked = checkSketch(sketch, validator);
          expect(checked.ok).toBe(true);
          if (!checked.ok) return;

          const card = mapSketchToCard({
            sketch: checked.sketch,
            draftedOn: "2026-11-30",
            takenIds: baseIds,
          });
          const merged = mergeLibrary(baseLibrary, [card], validator);

          const powerPin = card.pins.find((p) => p.role === "power")!;
          const groundPin = card.pins.find((p) => p.role === "ground")!;
          const sigPin = card.pins.find((p) => p.role === "digital-out")!;

          const plan: IGORPlan = {
            igor_plan: "1.0",
            title: "5V own part test",
            board: "esp32-devkit-v1-30pin",
            power: { source: "usb" },
            wifi: false,
            parts: [{ ref: "U1", part: card.id }],
            connections: [
              { from: `U1.${powerPin.id}`, to: "board.VIN" },
              { from: `U1.${groundPin.id}`, to: "board.GND" },
              { from: `U1.${sigPin.id}`, to: `board.${boardPin}` },
            ],
          };

          const result = checkPlan(plan, { library: merged, validator });
          expect(result.buildable).toBe(false);
          const levelBlocker = result.problems.find(
            (p) => p.code === "LEVEL_5V_ON_3V3" && p.severity === "blocker",
          );
          expect(levelBlocker).toBeDefined();
        },
      ),
      fcParams(),
    );
  }

  it("always blocks with LEVEL_5V_ON_3V3 when powered from 5 V and wired straight to a 3.3 V GPIO", () => {
    assert5vCaught(false);
  });

  it("ignores 5 V tolerance claims in sketch notes and still raises LEVEL_5V_ON_3V3", () => {
    assert5vCaught(true);
  });
});
