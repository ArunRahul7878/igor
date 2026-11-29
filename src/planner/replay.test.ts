/**
 * Spec planner task 6.5: replay folds header pins that provide one rail into
 * one net (Requirement 13.2) and rebuilds nets from holes alone (13.1).
 */
import { describe, expect, it } from "vitest";
import { realContext } from "../../tests/property/helpers/example-plans";
import type { IGORBuildGuide } from "../parts";
import { netMembers, replayGuide } from "./replay";

const context = realContext();

describe("replayGuide", () => {
  it("folds the two GND header pins into one net and joins strips through wires", () => {
    const guide: IGORBuildGuide = {
      schema_version: "1.0",
      plan_title: "fragment",
      revision: null,
      board: "esp32-devkit-v1-30pin",
      breadboards: [],
      placements: [
        {
          ref: null,
          kind: "board",
          breadboard: "A",
          rotation: 0,
          holes: [
            { pin_id: "left.GND", hole: { breadboard: "A", column: 14, half: "b", row: "j" }, net: "GND" },
            { pin_id: "right.GND", hole: { breadboard: "B", column: 14, half: "t", row: "a" }, net: "GND" },
            { pin_id: "left.D26", hole: { breadboard: "A", column: 9, half: "b", row: "j" }, net: null },
          ],
        },
        {
          ref: "R1",
          kind: "footprint",
          breadboard: "A",
          rotation: 0,
          holes: [
            { pin_id: "1", hole: { breadboard: "A", column: 20, half: "t", row: "e" }, net: null },
            { pin_id: "2", hole: { breadboard: "A", column: 24, half: "t", row: "e" }, net: null },
          ],
        },
      ],
      wires: [
        { id: "W01", from: { breadboard: "B", column: 14, half: "t", row: "b" }, to: { breadboard: "A", column: 20, half: "t", row: "a" }, colour: "black", length_class: "long", connection_index: 0, stage_id: "S1", net: "GND" },
      ],
      stages: [
        {
          id: "S0",
          kind: "power",
          title: "Power rails",
          parent: null,
          steps: [
            { id: "S0.1", kind: "place-board", text: "Press the board in." },
            { id: "S0.2", kind: "place-part", ref: "R1", text: "Push the resistor in." },
            { id: "S0.3", kind: "place-wire", wire_id: "W01", text: "Wire." },
          ],
        },
      ],
      gates: [],
      omitted_gates: [],
      unverified_facts: [],
      notes: [],
    };
    const nets = netMembers(replayGuide(guide, context.library));
    // The GND pin on the right header reaches R1.1 by the wire; the left GND pin is the same node.
    expect(nets).toEqual(["part:R1.1 rail:GND", "part:R1.2"]);
  });
});
