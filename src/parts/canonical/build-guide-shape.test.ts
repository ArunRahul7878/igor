/**
 * Spec planner task 1.2. Validates: Requirements 15.1, 15.2, 15.3.
 * A small hand-built build guide serializes canonically, validates against the
 * schema, and keeps the schema's key order at the top level and inside a gate.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { loadRealLibrary } from "../../../tests/property/helpers/real-library";
import { parseOrdered, rootKeys } from "../../../tests/property/helpers/ordered-json";
import type { OrderedJson } from "../../../tests/property/helpers/ordered-json";
import type { IGORBuildGuide } from "../index";
import { validateDocument } from "../index";
import { serializeDocument } from "./serialize";

const SCHEMA = JSON.parse(
  readFileSync(join(__dirname, "..", "..", "..", "data", "schemas", "build-guide.schema.json"), "utf8"),
) as { properties: Record<string, unknown>; $defs: Record<string, { properties?: Record<string, unknown> }> };

const hole = { breadboard: "A", column: 20, half: "t", row: "c" } as const;
const rail = { breadboard: "A", rail: "L-", index: 21 } as const;

// Keys deliberately written out of schema order.
const guide: IGORBuildGuide = {
  notes: [],
  unverified_facts: [{ hand_check_ids: ["footprint-holes"], source_id: "led-5mm" }],
  omitted_gates: [],
  gates: [
    {
      troubleshoot: [],
      purpose: "essential",
      required: true,
      self_test: null,
      fault_signature: [
        { fix: "Unplug USB. Move W01 back.", sentence: "W01 is missing.", id: "missing:W01", rank: 0, kind: "missing-wire", suspect: { wire: "W01" } },
      ],
      if_fail: [],
      protects_against: null,
      requires_reading: true,
      why: "The LED's current returns through ground.",
      user_action: null,
      expect: { state: "continuity" },
      black_node: "rail:GND",
      red_node: "part:LED1.K",
      black_probe: "board:GND",
      red_probe: "pin:K",
      black: rail,
      red: hole,
      text: "Set the meter to beep and touch the red probe to the LED's short leg (-) and the black probe to the board's GND pin: it should beep.",
      title: "LED1 K to GND",
      source: "generic",
      kind: "continuity",
      phase: "unpowered",
      ref: "LED1",
      id: "gnd-cont:LED1.K:GND",
    },
  ],
  stages: [
    {
      steps: [
        { text: "Unplug USB.", kind: "unplug", id: "S1.1" },
        { gate_id: "gnd-cont:LED1.K:GND", kind: "gate", id: "S1.2" },
      ],
      parent: null,
      title: "STEP 1/1 — LED",
      kind: "module",
      id: "S1",
    },
  ],
  wires: [{ net: "GND", stage_id: "S1", connection_index: 0, length_class: "short", colour: "black", to: rail, from: hole, id: "W01" }],
  placements: [{ holes: [{ net: "GND", hole, pin_id: "K" }], rotation: 0, breadboard: "A", kind: "footprint", ref: "LED1" }],
  breadboards: [{ rails: [{ holes: 50, name: "L-" }], columns: 63, id: "A" }],
  board: "esp32-devkit-v1-30pin",
  revision: null,
  plan_title: "Shape test",
  schema_version: "1.0",
};

function keysOf(node: OrderedJson): string[] {
  if (node === null || typeof node !== "object" || Array.isArray(node)) throw new Error("not an object");
  return node.entries.map(([k]) => k);
}

function child(node: OrderedJson, key: string): OrderedJson {
  if (node === null || typeof node !== "object" || Array.isArray(node)) throw new Error("not an object");
  const entry = node.entries.find(([k]) => k === key);
  if (entry === undefined) throw new Error(`no key ${key}`);
  return entry[1];
}

describe("build-guide canonical shape", () => {
  it("validates against build-guide.schema.json", () => {
    const { validator } = loadRealLibrary();
    expect(validateDocument(validator, "build-guide", "guide.json", guide).issues).toEqual([]);
  });

  it("serializes with the schema's key order at the top level and inside a gate", () => {
    const result = serializeDocument(guide, "build-guide");
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const tree = parseOrdered(result.text);
    expect(rootKeys(tree)).toEqual(Object.keys(SCHEMA.properties));
    const gates = child(tree, "gates");
    if (!Array.isArray(gates)) throw new Error("gates is not an array");
    expect(keysOf(gates[0])).toEqual(Object.keys(SCHEMA.$defs.gate.properties ?? {}));
    const wires = child(tree, "wires");
    if (!Array.isArray(wires)) throw new Error("wires is not an array");
    expect(keysOf(child(wires[0], "from"))).toEqual(["breadboard", "column", "half", "row"]);
    expect(keysOf(child(wires[0], "to"))).toEqual(["breadboard", "rail", "index"]);
  });
});
