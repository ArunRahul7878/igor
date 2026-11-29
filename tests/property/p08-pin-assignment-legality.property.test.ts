import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { BoardPin, IGORPlan, Pin } from "../../src/parts";
import { assignPins, planBuild } from "../../src/planner";
import { acceptFixes, buildNetlist, checkPlan, resolvePlan } from "../../src/rules";
import type { Netlist, ResolvedPlan } from "../../src/rules";
import { arbRulePlan } from "./arbitraries/rule-plan";
import { fcParams } from "./helpers/fc-config";
import { loadRealLibrary } from "./helpers/real-library";

// Feature: planner, Property 8: Pin assignment is always legal (re-asserted on the final assignment)
// **Validates: Requirements 2.4, 2.5, 2.7**
/**
 * Oracle: the four clauses of Requirement 2.7 written as plain checks against the
 * board profile's own pin table (`class`, `input_only`, `adc`, `strapping`,
 * `mcu.flash_gpio`) and the card pins on the assigned net. It never calls
 * `pinLegalityFor`, which is the code the planner reuses.
 *
 * Source of assignments: `assignPins` on plans the rule check passes (after
 * accepting its fixes); and (planner-3, task 6) the final `planBuild` guide as a
 * second source, on smaller plans: every header pin the guide's board placement
 * puts on a net, other than a supply or ground pin, is a GPIO assignment. The
 * oracle is the same.
 */

const real = loadRealLibrary();
const context = { library: real.library, validator: real.validator };

interface NetPin {
  ref: string;
  pin: Pin;
}

function partPinsOn(resolved: ResolvedPlan, netlist: Netlist, node: string): { pins: NetPin[]; railOf: (key: string) => boolean } {
  const net = netlist.nets.find((n) => n.members.includes(node));
  const pins: NetPin[] = [];
  for (const m of net?.members ?? []) {
    if (!m.startsWith("part:")) continue;
    const [ref, pinId] = m.slice(5).split(".");
    const part = resolved.parts.find((p) => p.ref === ref);
    const pin = part?.pins.find((p) => p.id === pinId);
    if (pin !== undefined) pins.push({ ref, pin });
  }
  const railOf = (key: string): boolean => {
    const other = netlist.nets.find((n) => n.members.includes(key));
    return other !== undefined && other.klass !== "signal";
  };
  return { pins, railOf };
}

/** True when a part on the net can drive the pin, or pull it through a two-pin passive to a rail. */
function drivesOrPulls(resolved: ResolvedPlan, onNet: NetPin[], railOf: (key: string) => boolean): boolean {
  for (const { ref, pin } of onNet) {
    if (pin.direction === "out" || pin.direction === "bidir") return true;
    const part = resolved.parts.find((p) => p.ref === ref);
    const iface = part?.card?.interface;
    if (part === undefined || iface?.type !== "passive" || iface.passive_kind !== "resistor" || part.pins.length !== 2) continue;
    const other = part.pins.find((p) => p.id !== pin.id);
    if (other !== undefined && railOf(`part:${ref}.${other.id}`)) return true;
  }
  return false;
}

function violations(plan: IGORPlan, resolved: ResolvedPlan, netlist: Netlist, label: string, node: string): string[] {
  const board = resolved.board;
  const entry: BoardPin | undefined = board.pins.find((p) => p.label === label);
  if (entry === undefined) return ["not on board"];
  const out: string[] = [];
  if (["TX0", "RX0", "EN"].includes(entry.label) || entry.class === "never") out.push("reserved pin");
  if (entry.gpio !== null && board.mcu.flash_gpio.includes(entry.gpio)) out.push("flash pin");
  const { pins, railOf } = partPinsOn(resolved, netlist, node);
  if (entry.input_only === true && pins.some((p) => p.pin.direction === "in")) {
    out.push("input-only pin driven as an output");
  }
  if (plan.wifi && entry.adc?.unit === 2 && pins.some((p) => p.pin.role === "analog-out")) out.push("ADC2 analog with Wi-Fi");
  if (entry.strapping !== null && entry.strapping !== undefined && drivesOrPulls(resolved, pins, railOf)) {
    out.push("strapping pin driven or pulled");
  }
  return out;
}

describe("planner P8: pin assignment legality on the final assignment", () => {
  it("every GPIO assignment of a checked plan is legal by the board table, or the planner blocks", () => {
    let assigned = 0;
    fc.assert(
      fc.property(arbRulePlan(real.library), (generated) => {
        let plan = generated;
        if (!checkPlan(plan, context).buildable) {
          const accepted = acceptFixes(plan, context);
          if (!accepted.result.buildable) return;
          plan = accepted.plan;
        }
        const resolved = resolvePlan(plan, real.library).resolved;
        if (resolved === null) return;
        const netlist = buildNetlist(resolved);
        const result = assignPins(resolved, netlist);
        if ("blocker" in result) {
          expect(result.blocker.code).toBe("PIN_ASSIGNMENT_ILLEGAL");
          return;
        }
        for (const a of result.assignments) {
          if (a.kind !== "gpio") continue;
          assigned++;
          expect(a.candidates).toHaveLength(1);
          expect(violations(plan, resolved, netlist, a.candidates[0].label, a.node), `${a.endpoint} in "${plan.title}"`).toEqual([]);
        }
      }),
      fcParams(),
    );
    expect(assigned).toBeGreaterThan(0);
  }, 60000);

  it("every board pin the final planBuild guide uses is legal by the board table (second source, smaller plans)", () => {
    let assigned = 0;
    fc.assert(
      fc.property(arbRulePlan(real.library, 1), (generated) => {
        let plan = generated;
        if (!checkPlan(plan, context).buildable) {
          const accepted = acceptFixes(plan, context);
          if (!accepted.result.buildable) return;
          plan = accepted.plan;
        }
        const r = planBuild(plan, context);
        if (!r.ok) return;
        const resolved = resolvePlan(plan, real.library).resolved;
        if (resolved === null) throw new Error("a guide for a plan that does not resolve");
        const netlist = buildNetlist(resolved);
        const rails = new Set(resolved.board.power.rails.map((x) => x.pin));
        const board = r.guide.placements.find((p) => p.ref === null);
        expect(board, "the guide places the board").toBeDefined();
        for (const h of board?.holes ?? []) {
          const label = h.pin_id.slice(h.pin_id.indexOf(".") + 1);
          if (h.net === null || rails.has(label)) continue;
          assigned++;
          expect(violations(plan, resolved, netlist, label, `board:${label}`), `${label} in "${plan.title}" (planBuild)`).toEqual([]);
        }
      }),
      fcParams(),
    );
    expect(assigned).toBeGreaterThan(0);
  }, 60000);
});
