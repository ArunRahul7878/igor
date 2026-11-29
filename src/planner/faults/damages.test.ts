/**
 * `damages`: every harm of a bench in a fixed order, `damage` its first. A reversed LED is told
 * as a reversal even when another, unrelated thing on the bench moved too.
 */
import { describe, expect, it } from "vitest";
import { buildablePlan, examplePlan, realContext } from "../../../tests/property/helpers/example-plans";
import { checkPlan, resolvePlan } from "../../rules";
import { circuitOf, elementsOf, metered } from "../gates/as-built";
import { planGuideParts } from "../guide-parts";
import { damage, damages } from "./coverage";
import { applyFault } from "./enumerate";

const context = realContext();
const plan = buildablePlan(examplePlan("plant-alarm"), context);
const resolved = resolvePlan(plan, context.library).resolved!;
const r = planGuideParts(resolved, checkPlan(plan, context));
if ("blocker" in r) throw new Error(r.blocker.code);
const v = r.value;
const elements = elementsOf(resolved);
const ctx = { resolved, elements };
const end = v.timeline.end(v.timeline.stages.length - 1);
const asBuilt = v.timeline.at(end);
const fault = (id: string) => {
  const f = v.faults.find((x) => x.id === id);
  if (f === undefined) throw new Error(`no fault ${id}`);
  return f;
};
const benchWith = (...ids: string[]) => metered(circuitOf(ids.reduce((b, id) => applyFault(b, fault(id).change), v.timeline.build(end)), elements));

describe("damages", () => {
  it("a reversed LED alone: the reversal, and damage is the first harm", () => {
    const faulted = benchWith("rotate:LED1");
    const all = damages(asBuilt, faulted, ctx);
    expect(all[0]).toBe("LED1 reversed");
    expect(damage(asBuilt, faulted, ctx)).toBe(all[0]);
  });

  it("a reversed LED plus an unrelated moved wire: still the reversal first", () => {
    // A wire of another stage (the button's) one column off: nothing to do with the LED.
    const other = v.faults.find((f) => f.stage === "S3" && f.id.startsWith("off:"));
    if (other === undefined) throw new Error("no off fault in S3");
    expect(damages(asBuilt, benchWith(other.id), ctx)).not.toContain("LED1 reversed");
    const all = damages(asBuilt, benchWith("rotate:LED1", other.id), ctx);
    expect(all[0]).toBe("LED1 reversed");
    expect(damage(asBuilt, benchWith("rotate:LED1", other.id), ctx)).toBe("LED1 reversed");
  });

  it("a reversed LED with the resistor beside it moved too: the reversal, not only the resistor", () => {
    const all = damages(asBuilt, benchWith("rotate:LED1", "rotate:R1"), ctx);
    expect(all).toContain("LED1 reversed");
  });

  it("a harmless bench has no harm", () => {
    expect(damages(asBuilt, asBuilt, ctx)).toEqual([]);
    expect(damage(asBuilt, asBuilt, ctx)).toBeNull();
  });
});
