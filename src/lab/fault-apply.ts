/**
 * Applying one of the planner's single faults to a lab circuit (spec 5, task 5.1). Pure.
 *
 * The planner's `Fault.change` says what moved: a wire left out, a wire end moved,
 * two ends exchanged, a part turned round. Here the same change is made on a copy
 * of the circuit's elements (wires by id, part legs by `leg:<ref>.<pin>#<i>`), so
 * the lab and the planner can never mean different things by one fault id.
 * A fault whose wire or part is not in the circuit yet changes nothing.
 */
import type { Fault as PlannerFault } from "../planner";
import { stripOf } from "../planner";
import { nodesOf } from "./circuit";
import type { Circuit, Element } from "./circuit";

export type { PlannerFault };

type Wire = Extract<Element, { kind: "wire" }>;

const isWire = (e: Element, id: string): e is Wire => e.kind === "wire" && e.id === id;

function withEnd(w: Wire, end: "from" | "to", strip: string): Wire {
  return end === "from" ? { ...w, a: strip } : { ...w, b: strip };
}

function endOf(w: Wire, end: "from" | "to"): string {
  return end === "from" ? w.a : w.b;
}

/** A changed copy of the circuit with the fault in it; the input is untouched. */
export function applyPlannerFault(circuit: Circuit, fault: PlannerFault): Circuit {
  const c = fault.change;
  let elements: Element[] = [...circuit.elements];
  switch (c.type) {
    case "remove-wire":
      elements = elements.filter((e) => !isWire(e, c.wire));
      break;
    case "move-end": {
      const to = stripOf(c.to);
      elements = elements.map((e) => (isWire(e, c.wire) ? withEnd(e, c.end, to) : e));
      break;
    }
    case "swap-ends": {
      const a = elements.find((e): e is Wire => isWire(e, c.a.wire));
      const b = elements.find((e): e is Wire => isWire(e, c.b.wire));
      if (a !== undefined && b !== undefined) {
        const sa = endOf(a, c.a.end);
        const sb = endOf(b, c.b.end);
        elements = elements.map((e) => {
          let out = e;
          if (isWire(out, c.a.wire)) out = withEnd(out, c.a.end, sb);
          if (isWire(out, c.b.wire)) out = withEnd(out, c.b.end, sa);
          return out;
        });
      }
      break;
    }
    case "rotate": {
      const prefix = `leg:${c.ref}.`;
      const has = elements.some((e) => e.kind === "wire" && e.id.startsWith(prefix));
      if (has) {
        elements = elements.map((e) => {
          if (e.kind !== "wire" || !e.id.startsWith(prefix)) return e;
          const i = Number(e.id.slice(e.id.lastIndexOf("#") + 1));
          const leg = c.legs[i];
          return leg === undefined ? e : { ...e, b: stripOf(leg.hole) };
        });
      }
      break;
    }
  }
  return { ...circuit, elements, nodes: nodesOf(elements), fault: fault.id };
}
