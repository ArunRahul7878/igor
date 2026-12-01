/**
 * Property test for FIX-ROUND-3 item 1:
 * Replacing an unknown part with any single-signal Own_Card remaps power, ground,
 * and the single signal pin by role so checkPlan never reports a missing-pin finding
 * and single-reading behaviour carries over cleanly.
 */
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { replaceUnknownWithRemap } from "../../app/check/replace-unknown";
import { mapSketchToCard, mergeLibrary } from "../../src/ownparts";
import type { PartSketch } from "../../src/ownparts";
import type { IGORPlan } from "../../src/parts";
import { checkPlan } from "../../src/rules";
import { fcParams } from "./helpers/fc-config";
import { loadRealLibrary } from "./helpers/real-library";

const { library: baseLibrary, validator } = loadRealLibrary();
const baseTaken = new Set(baseLibrary.partCards.keys());

const arbPowerLabel = fc.constantFrom("+", "VCC", "VDD", "VIN", "3V3", "V+", "PWR");
const arbGroundLabel = fc.constantFrom("-", "GND", "VSS", "0V", "V-", "COM");
const arbSignalLabel = fc.constantFrom("S", "SIG", "OUT", "DO", "AO", "DATA", "SENS", "IO", "IN");
const arbSignalRole = fc.constantFrom<"analog_out" | "digital_out" | "digital_in">(
  "analog_out",
  "digital_out",
  "digital_in",
);
const arbOldPower = fc.constantFrom("VCC", "VDD", "PWR", "+", "V_IN", "SUPPLY");
const arbOldGround = fc.constantFrom("GND", "VSS", "-", "GROUND", "NEG");
const arbOldSignal = fc.constantFrom("SIG", "S", "SIGNAL", "OUT", "DATA", "PIN3", "SENSOR_OUT", "LINE");
const arbOldReading = fc.constantFrom("level", "water_level", "triggered", "value", "raw_signal");
const arbPinOrder = fc.constantFrom<readonly [number, number, number]>(
  [0, 1, 2],
  [0, 2, 1],
  [1, 0, 2],
  [2, 0, 1],
  [2, 1, 0],
);

describe("replaceUnknownWithRemap over single-signal own parts (FIX-ROUND-3 item 1)", () => {
  it("never leaves a missing-pin finding and always carries single-reading behaviour over", () => {
    fc.assert(
      fc.property(
        arbPowerLabel,
        arbGroundLabel,
        arbSignalLabel,
        arbSignalRole,
        arbOldPower,
        arbOldGround,
        arbOldSignal,
        arbOldReading,
        arbPinOrder,
        (
          ownPwr,
          ownGnd,
          ownSig,
          sigRole,
          oldPwr,
          oldGnd,
          oldSig,
          oldReading,
          order,
        ) => {
          const rawPins: [
            PartSketch["pins"][number],
            PartSketch["pins"][number],
            PartSketch["pins"][number],
          ] = [
            { label: ownPwr, role: "power" },
            { label: ownGnd, role: "ground" },
            { label: ownSig, role: sigRole },
          ];
          const orderedPins: [
            PartSketch["pins"][number],
            PartSketch["pins"][number],
            PartSketch["pins"][number],
          ] = [rawPins[order[0]], rawPins[order[1]], rawPins[order[2]]];
          const sketch: PartSketch = {
            igor_part: "1.0",
            name: "Custom single signal part",
            printed: [orderedPins.map((p) => p.label).join(" ")],
            body_colour: "#1f4fa3",
            size_mm: { w: 20, h: 30 },
            pins: orderedPins,
            supply: { min_v: 3.3, max_v: 5 },
            output_level: "follows_supply",
            current_ma: 15,
            i2c_address: null,
            notes: [],
          };
          const ownCard = mapSketchToCard({
            sketch,
            draftedOn: "2026-12-01",
            takenIds: baseTaken,
          });
          const merged = mergeLibrary(baseLibrary, [ownCard], validator);
          const gpioPin = sigRole === "analog_out" ? "board.D34" : "board.D27";

          const plan: IGORPlan = {
            igor_plan: "1.0",
            title: "Own single-signal test",
            board: "esp32-devkit-v1-30pin",
            power: { source: "usb" },
            wifi: false,
            parts: [
              {
                ref: "U1",
                part: "unknown",
                name: "Unknown module",
                unknown: {
                  description: "3-pin custom module",
                  pins: [oldPwr, oldGnd, oldSig],
                },
              },
              { ref: "LED1", part: "led-5mm", variant: "red" },
              { ref: "R1", part: "resistor", value: "220R" },
            ],
            connections: [
              { from: `U1.${oldPwr}`, to: "board.3V3" },
              { from: `U1.${oldGnd}`, to: "board.GND" },
              { from: `U1.${oldSig}`, to: gpioPin },
              { from: "board.D26", to: "R1.1" },
              { from: "R1.2", to: "LED1.A" },
              { from: "LED1.K", to: "board.GND" },
            ],
            ...(ownCard.runtime.readings.length === 1
              ? {
                  behavior: {
                    summary: "Light LED when sensor triggers.",
                    rules: [
                      {
                        when: { reading: `U1.${oldReading}`, op: "gt", value: 0 },
                        then: [{ target: "LED1", action: "on" }],
                        otherwise: [{ target: "LED1", action: "off" }],
                      },
                    ],
                  },
                }
              : {}),
          };

          const res = replaceUnknownWithRemap(plan, "U1", ownCard.id, { library: merged });
          expect(res.unmapped).toEqual([]);

          const checked = checkPlan(res.plan, { library: merged, validator });
          const missingPinProblems = checked.problems.filter(
            (p) =>
              p.code === "ENDPOINT_UNKNOWN" ||
              p.code === "ENDPOINT_AMBIGUOUS" ||
              p.code === "PART_NEEDS_IDENTIFY",
          );
          expect(missingPinProblems).toEqual([]);
          expect(checked.buildable).toBe(true);

          if (ownCard.runtime.readings.length === 1) {
            const cond = res.plan.behavior?.rules?.[0]?.when;
            expect(cond && "reading" in cond ? cond.reading : "").toBe(
              `U1.${ownCard.runtime.readings[0].id}`,
            );
          }
        },
      ),
      fcParams(),
    );
  });
});
