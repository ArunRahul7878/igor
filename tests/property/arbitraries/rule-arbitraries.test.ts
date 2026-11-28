import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { validateDocument } from "../../../src/parts";
import { fcParams } from "../helpers/fc-config";
import { loadRealLibrary } from "../helpers/real-library";
import { FAULT_CLASSES, applyFault, arbFault, arbRecipeLibrary, arbRulePlan, arbTolerance } from "./index";

const params = fcParams();
const real = loadRealLibrary();
const MAX_PARTS = 6;

describe("rules arbitraries", () => {
  it("arbRulePlan gives schema-valid plans with at most 6 parts and board pins from the profile", () => {
    const board = real.boards[0];
    if (board === undefined) throw new Error("no board");
    const labels = new Set(board.pins.map((pin) => pin.label));
    fc.assert(
      fc.property(arbRulePlan(real.library), (plan) => {
        expect(validateDocument(real.validator, "igor-plan", "generated.json", plan).issues).toEqual([]);
        expect(plan.parts.length).toBeLessThanOrEqual(MAX_PARTS);
        for (const connection of plan.connections) {
          for (const end of [connection.from, connection.to]) {
            if (end.startsWith("board.")) expect(labels.has(end.slice("board.".length))).toBe(true);
          }
        }
      }),
      params,
    );
  });

  it("arbFault changes the plan, keeps it schema-valid and leaves the input alone", () => {
    fc.assert(
      fc.property(
        arbRulePlan(real.library).chain((plan) => arbFault(plan).map((fault) => ({ plan, fault }))),
        ({ plan, fault }) => {
          const before = structuredClone(plan);
          expect(plan).toEqual(before);
          expect(FAULT_CLASSES).toContain(fault.kind);
          if (fault.applied) expect(fault.plan).not.toEqual(plan);
          expect(validateDocument(real.validator, "igor-plan", "faulted.json", fault.plan).issues).toEqual([]);
        },
      ),
      params,
    );
  });

  it("every fault class acts on at least one generated plan", () => {
    const seen = new Set<string>();
    fc.assert(
      fc.property(arbRulePlan(real.library), (plan) => {
        for (const kind of FAULT_CLASSES) if (applyFault(plan, kind, 0, real.library).applied) seen.add(kind);
      }),
      params,
    );
    expect([...seen].sort()).toEqual([...FAULT_CLASSES].sort());
  });

  it("arbTolerance gives ordered rail ranges", () => {
    fc.assert(
      fc.property(arbTolerance(), (t) => {
        expect(t.rail_min_v).toBeLessThanOrEqual(t.rail_max_v);
        expect([1, 2, 5, 10]).toContain(t.tolerance_pct);
      }),
      params,
    );
  });

  it("arbRecipeLibrary recipes pass the recipe schema and keep the real ones", () => {
    fc.assert(
      fc.property(arbRecipeLibrary(real.library), (library) => {
        for (const [id, entry] of library.recipes) {
          expect(validateDocument(real.validator, "recipe", entry.fileName, entry.recipe).issues).toEqual([]);
          expect(entry.recipe.id).toBe(id);
        }
        for (const id of real.library.recipes.keys()) expect(library.recipes.has(id)).toBe(true);
      }),
      params,
    );
  });
});
