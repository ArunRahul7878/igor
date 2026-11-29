/**
 * The As_Built_Circuit (spec planner, Glossary) in breadboard terms. Pure.
 *
 * The rules' naive meter (`Circuit`, `Nets`, `readProbes`) is reused unchanged;
 * only its nodes are richer here. A node is a netlist node key (`rail:<provides>`,
 * `board:<label>`, `part:<ref>.<pin>`) or a Strip (`strip:<strip key>`). Header
 * pins join their header hole's Strip, every leg of a placed part joins its pin
 * to the leg's Strip, and every placed wire joins the Strips of its two ends. Two
 * header pins with one label share one node key, which is the board's internal
 * tie (Requirement 13.2). Resistors and polarised parts come from the rules'
 * `buildCircuit`, and only once their part is placed.
 *
 * A gate's probe touches the pin it names (a part's leg, a header pin); its Hole
 * (Requirement 8.2) is where that leg belongs. On the unfaulted build a Strip and
 * the pins in it are one net, so the reading is the same at the pin or the Hole.
 *
 * Faults (Requirement 10.3) change a copy of a `Build`, never the original.
 */
import type { Hole, Placement, Wire } from "../../parts";
import { Nets, buildCircuit } from "../../rules";
import type { Circuit, CircuitDiode, CircuitResistor, ResolvedPlan } from "../../rules";
import { stripOf } from "../layout/breadboard-model";

/** Node of a Strip in the As_Built_Circuit. */
export function stripNode(hole: Hole): string {
  return `strip:${stripOf(hole)}`;
}

export interface PlacedLeg {
  pin: string;
  hole: Hole;
}

/** What sits on the breadboards at one moment of the build. */
export interface Build {
  /** Header pins: netlist node key and the Strip of its hole. Always present (the board goes in first). */
  headers: readonly { node: string; strip: string }[];
  /** Placed parts by ref. */
  parts: ReadonlyMap<string, readonly PlacedLeg[]>;
  /** Placed wires by id. */
  wires: ReadonlyMap<string, { from: Hole; to: Hole }>;
}

/** The two-pin elements of the plan the naive meter knows (resistors, polarised parts). */
export interface Elements {
  resistors: readonly CircuitResistor[];
  diodes: readonly CircuitDiode[];
}

export function elementsOf(resolved: ResolvedPlan): Elements {
  const c = buildCircuit(resolved);
  return { resistors: c.resistors, diodes: c.diodes };
}

/** Header-pin nodes from the board placement (`pin_id` is `<header>.<label>`). */
export function headerNodes(placements: readonly Placement[], nodeOfLabel: (label: string) => string): Build["headers"] {
  const board = placements.find((p) => p.ref === null);
  if (board === undefined) return [];
  return board.holes.map((h) => ({ node: nodeOfLabel(h.pin_id.slice(h.pin_id.indexOf(".") + 1)), strip: stripNode(h.hole) }));
}

/**
 * The naive-meter circuit of a build. `held` adds the joins of a part held by the
 * person (a pressed button): pairs of node keys.
 */
export function circuitOf(build: Build, elements: Elements, held: readonly [string, string][] = []): Circuit {
  const edges: Circuit["edges"] = [];
  let i = 0;
  for (const h of build.headers) edges.push({ a: h.node, b: h.strip, index: i++ });
  for (const [ref, legs] of build.parts) {
    for (const l of legs) edges.push({ a: `part:${ref}.${l.pin}`, b: stripNode(l.hole), index: i++ });
  }
  for (const w of build.wires.values()) edges.push({ a: stripNode(w.from), b: stripNode(w.to), index: i++ });
  for (const [a, b] of held) edges.push({ a, b, index: i++ });
  const placed = build.parts;
  return {
    edges,
    resistors: elements.resistors.filter((r) => placed.has(r.ref)),
    diodes: elements.diodes.filter((d) => placed.has(d.ref)),
  };
}

/** A circuit with its nets, built once and shared by every gate read on it. */
export interface MeteredCircuit {
  circuit: Circuit;
  nets: Nets;
}

export function metered(circuit: Circuit): MeteredCircuit {
  return { circuit, nets: new Nets(circuit) };
}

/** The build after the board, every placement of `refs` and every wire of `wireIds`, in order. */
export function buildOf(
  headers: Build["headers"],
  placements: readonly Placement[],
  wires: readonly Wire[],
  refs: readonly string[],
  wireIds: readonly string[],
): Build {
  const parts = new Map<string, PlacedLeg[]>();
  for (const ref of refs) {
    const p = placements.find((x) => x.ref === ref);
    if (p !== undefined) parts.set(ref, p.holes.map((h) => ({ pin: h.pin_id, hole: h.hole })));
  }
  const byId = new Map(wires.map((w) => [w.id, w] as const));
  const placedWires = new Map<string, { from: Hole; to: Hole }>();
  for (const id of wireIds) {
    const w = byId.get(id);
    if (w !== undefined) placedWires.set(id, { from: w.from, to: w.to });
  }
  return { headers, parts, wires: placedWires };
}
