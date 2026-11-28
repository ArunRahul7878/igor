/**
 * Spec parts-and-schemas, task 5.4: pin-labels-unique allows repeated labels
 * only when every entry sharing the label is a ground pin (Requirement 4.3).
 */
import { describe, expect, it } from "vitest";
import common from "../../../data/schemas/common.schema.json";
import partCard from "../../../data/schemas/part-card.schema.json";
import boardProfile from "../../../data/schemas/board-profile.schema.json";
import recipe from "../../../data/schemas/recipe.schema.json";
import igorPlan from "../../../data/schemas/igor-plan.schema.json";
import esp32 from "../../../data/boards/esp32-devkit-v1-30pin.json";
import { loadLibrary } from "../load/loader";
import { pinLabelsUnique } from "./board-checks";

const schemas = { common, partCard, boardProfile, recipe, igorPlan };

type Pin = (typeof esp32.pins)[number];

function run(edit: (pins: Pin[]) => Pin[]) {
  const json = { ...esp32, pins: edit(structuredClone(esp32.pins)) };
  const { library } = loadLibrary({
    schemas,
    boardProfiles: [{ fileName: "esp32-devkit-v1-30pin.json", json }],
    partCards: [],
    recipes: [],
  });
  expect(library.boardProfiles.size).toBe(1);
  return pinLabelsUnique.run(library);
}

describe("pin-labels-unique", () => {
  it("passes the real board, which prints GND on both headers", () => {
    expect(esp32.pins.filter((p) => p.label === "GND")).toHaveLength(2);
    expect(run((pins) => pins)).toEqual([]);
  });

  it("fails a repeated non-ground label", () => {
    const issues = run((pins) => {
      const index = pins.findIndex((p) => p.label === "D13");
      pins[index] = { ...pins[index], label: "D12" };
      return pins;
    });
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatchObject({ check: "pin-labels-unique", value: "D12", severity: "error" });
    expect(issues[0].path).toMatch(/^\/pins\/\d+\/label$/);
  });

  it("fails when a ground label is shared with a non-ground pin", () => {
    const issues = run((pins) => {
      const index = pins.findIndex((p) => p.label === "VIN");
      pins[index] = { ...pins[index], label: "GND" };
      return pins;
    });
    expect(issues.length).toBeGreaterThan(0);
    expect(issues.every((i) => i.value === "GND")).toBe(true);
  });
});
