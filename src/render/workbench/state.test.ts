import { describe, expect, it } from "vitest";
import { EXAMPLES } from "../../../app/check/examples";
import { context } from "../../../app/check/library";
import type { IGORPlan } from "../../parts";
import { planVerdict } from "../plan-verdict";
import { plannedBuild } from "../planner-guide";
import { isComplete, remaining } from "./analysis";
import { benchSpec } from "./spec";
import type { BenchSpec, Item } from "./spec";
import { emptyState, holesOf, plannedAll, reduce, stripHoles } from "./state";

function makeSpec(id: string): BenchSpec {
  const ex = EXAMPLES.find((e) => e.id === id);
  if (ex === undefined) throw new Error(`missing example ${id}`);
  const plan = planVerdict(ex.plan as IGORPlan, context).plan;
  const built = plannedBuild(id, plan, context);
  if (!built.ok) throw new Error(built.sentences.join(" "));
  const s = benchSpec(id, plan, built.build.planner, context);
  if (!s.ok) throw new Error(s.reason);
  return s.spec;
}

const BLINK = makeSpec("blink-button");
const PLANT = makeSpec("plant-alarm");

describe("workbench reducer: place-all and single-step undo", () => {
  it("places every part and wire as planned from an empty bench and reverts the whole batch on one undo", () => {
    const start = emptyState();
    const after = reduce(BLINK, start, { type: "place-all" });

    expect(remaining(BLINK, after)).toHaveLength(0);
    expect(isComplete(BLINK, after)).toBe(true);
    expect(after.placed).toEqual(plannedAll(BLINK));
    expect(after.past).toHaveLength(1);

    // Idempotent when already complete (does not push an extra undo entry).
    const again = reduce(BLINK, after, { type: "place-all" });
    expect(again).toBe(after);

    // One undo takes the whole batch back.
    const undone = reduce(BLINK, after, { type: "undo" });
    expect(undone.placed).toEqual({});
    expect(remaining(BLINK, undone)).toHaveLength(BLINK.items.length);
    expect(undone.past).toHaveLength(0);
  });

  it("places only remaining items on a partial bench and restores the partial state on one undo", () => {
    const planned = plannedAll(BLINK);
    const first = BLINK.items[0];
    const wire = BLINK.items.find(
      (i): i is Extract<Item, { kind: "wire" }> =>
        i.kind === "wire" && !/[LR][+-]/.test(i.from) && !/[LR][+-]/.test(i.to),
    )!;
    const allPlannedHoles = new Set(Object.values(planned).flatMap(holesOf));
    const altFrom =
      stripHoles(BLINK, wire.from).find((h) => h !== wire.from && !allPlannedHoles.has(h)) ?? wire.from;

    let st = emptyState();
    st = reduce(BLINK, st, { type: "place", id: first.id, at: planned[first.id] });
    st = reduce(BLINK, st, { type: "place", id: wire.id, at: { from: altFrom, to: wire.to } });
    const preBatchPlaced = st.placed;
    const preBatchPast = st.past.length;

    const filled = reduce(BLINK, st, { type: "place-all" });
    expect(remaining(BLINK, filled)).toHaveLength(0);
    expect(isComplete(BLINK, filled)).toBe(true);
    // Preserves the user's non-colliding same-strip wire placement.
    expect(filled.placed[wire.id]).toEqual({ from: altFrom, to: wire.to });
    expect(filled.past).toHaveLength(preBatchPast + 1);

    // One undo removes only the batch, leaving the two manual placements intact.
    const undone = reduce(BLINK, filled, { type: "undo" });
    expect(undone.placed).toEqual(preBatchPlaced);
    expect(undone.past).toHaveLength(preBatchPast);
  });

  it("resolves hole collisions cleanly when an earlier placement occupies another item's planned hole", () => {
    const planned = plannedAll(PLANT);
    const wires = PLANT.items.filter((i): i is Extract<Item, { kind: "wire" }> => i.kind === "wire");
    const w0 = wires[0];
    const w1 = wires[1];

    // Put w0 onto w1's planned holes (wrong placement occupying w1's planned spots).
    let st = emptyState();
    st = reduce(PLANT, st, { type: "place", id: w0.id, at: planned[w1.id] });
    expect(Object.keys(st.placed)).toEqual([w0.id]);

    const filled = reduce(PLANT, st, { type: "place-all" });
    expect(remaining(PLANT, filled)).toHaveLength(0);
    expect(isComplete(PLANT, filled)).toBe(true);

    // Every hole across the whole bench is occupied by at most one item.
    const seenHoles = new Set<string>();
    for (const at of Object.values(filled.placed)) {
      for (const h of holesOf(at)) {
        expect(seenHoles.has(h), `duplicate hole ${h}`).toBe(false);
        seenHoles.add(h);
      }
    }

    // One undo still restores the exact pre-batch state.
    const undone = reduce(PLANT, filled, { type: "undo" });
    expect(undone.placed).toEqual(st.placed);
  });

  it("marks all items done in one undoable batch in real-parts mode", () => {
    const st = reduce(BLINK, emptyState(), { type: "mode", mode: "real" });
    const filled = reduce(BLINK, st, { type: "place-all" });
    expect(filled.done).toHaveLength(BLINK.items.length);
    expect(remaining(BLINK, filled)).toHaveLength(0);

    const undone = reduce(BLINK, filled, { type: "undo" });
    expect(undone.done).toEqual([]);
  });
});
