/**
 * Single-fault model for the Virtual Bench. Pure.
 *
 * One fault is one mistake a person makes on a real bench:
 *   - a wire end one column or one row position off (into a free hole);
 *   - a part leg one column or one row position off (into a free hole);
 *   - a wire left out;
 *   - a polarised two-pin part put in the wrong way round (the card says
 *     `interface.polarized: true`, an LED).
 * DevKit pins are never moved: the DevKit is placed against printed rows.
 *
 * `faultMatters` uses `terminalSignature` from `connectivity.ts`: a fault that
 * leaves every part pin and DevKit pin joined to the same things is harmless
 * before power (for example a wire end moved along its own strip).
 */
import type { Library } from "../parts";
import { neighbourHoles } from "./breadboard";
import type { Direction } from "./breadboard";
import type { Bench } from "./connectivity";
import { terminalSignature } from "./connectivity";

export type Fault =
  | { id: string; kind: "wire-end-moved"; wire: string; end: "from" | "to"; from: string; to: string; direction: Direction }
  | { id: string; kind: "leg-moved"; ref: string; leg: number; pin: string; from: string; to: string; direction: Direction }
  | { id: string; kind: "wire-missing"; wire: string }
  | { id: string; kind: "part-reversed"; ref: string };

/** What a fault touches: one wire or one part. */
export type FaultTarget = { kind: "wire"; id: string } | { kind: "part"; ref: string };

export function faultTarget(f: Fault): FaultTarget {
  return f.kind === "wire-end-moved" || f.kind === "wire-missing" ? { kind: "wire", id: f.wire } : { kind: "part", ref: f.ref };
}

function occupied(bench: Bench): Set<string> {
  return new Set([
    ...bench.pins.map((p) => p.hole),
    ...bench.parts.flatMap((p) => p.legs.map((l) => l.hole)),
    ...bench.wires.flatMap((w) => [w.from, w.to]),
  ]);
}

/** Every single fault of the four kinds on this bench, in a fixed order. */
export function enumerateFaults(bench: Bench, library: Library): Fault[] {
  const used = occupied(bench);
  const out: Fault[] = [];
  for (const w of bench.wires) {
    for (const end of ["from", "to"] as const) {
      for (const n of neighbourHoles(bench.grid, w[end])) {
        if (used.has(n.hole)) continue;
        out.push({ id: `wire:${w.id}:${end}:${n.hole}`, kind: "wire-end-moved", wire: w.id, end, from: w[end], to: n.hole, direction: n.direction });
      }
    }
    out.push({ id: `wire:${w.id}:missing`, kind: "wire-missing", wire: w.id });
  }
  for (const part of bench.parts) {
    part.legs.forEach((leg, i) => {
      for (const n of neighbourHoles(bench.grid, leg.hole)) {
        if (used.has(n.hole)) continue;
        out.push({ id: `leg:${part.ref}:${i}:${n.hole}`, kind: "leg-moved", ref: part.ref, leg: i, pin: leg.pin, from: leg.hole, to: n.hole, direction: n.direction });
      }
    });
    const card = library.partCards.get(part.part)?.card;
    const polarized = (card?.interface as { polarized?: boolean } | undefined)?.polarized === true;
    const pins = new Set(part.legs.map((l) => l.pin));
    if (polarized && part.legs.length === 2 && pins.size === 2) {
      out.push({ id: `part:${part.ref}:reversed`, kind: "part-reversed", ref: part.ref });
    }
  }
  return out;
}

/** The bench with one fault applied. Never mutates the input. A fault whose target is absent changes nothing. */
export function applyFault(bench: Bench, f: Fault): Bench {
  switch (f.kind) {
    case "wire-end-moved":
      return { ...bench, wires: bench.wires.map((w) => (w.id === f.wire && w[f.end] === f.from ? { ...w, [f.end]: f.to } : w)) };
    case "wire-missing":
      return { ...bench, wires: bench.wires.filter((w) => w.id !== f.wire) };
    case "leg-moved":
      return {
        ...bench,
        parts: bench.parts.map((p) =>
          p.ref !== f.ref
            ? p
            : { ...p, legs: p.legs.map((l, i) => (i === f.leg && l.hole === f.from ? { ...l, hole: f.to } : l)) },
        ),
      };
    case "part-reversed":
      return {
        ...bench,
        parts: bench.parts.map((p) => {
          if (p.ref !== f.ref || p.legs.length !== 2) return p;
          const [a, b] = p.legs;
          return { ...p, legs: [{ ...a, hole: b.hole }, { ...b, hole: a.hole }] };
        }),
      };
  }
}

/** True when the fault's wire or part is on the bench. */
export function faultApplies(bench: Bench, f: Fault): boolean {
  const t = faultTarget(f);
  return t.kind === "wire" ? bench.wires.some((w) => w.id === t.id) : bench.parts.some((p) => p.ref === t.ref);
}

/** True when the fault changes which pins are joined: it could matter electrically before power. */
export function faultMatters(bench: Bench, f: Fault, library: Library): boolean {
  return terminalSignature(applyFault(bench, f), { library }) !== terminalSignature(bench, { library });
}

/** Words for a fault, for reports and tests. Not shown before the person finds it. */
export function faultWords(f: Fault): string {
  switch (f.kind) {
    case "wire-end-moved":
      return `${f.wire} ${f.end} end in ${f.to} instead of ${f.from}`;
    case "wire-missing":
      return `${f.wire} missing`;
    case "leg-moved":
      return `${f.ref} leg ${f.pin} in ${f.to} instead of ${f.from}`;
    case "part-reversed":
      return `${f.ref} reversed`;
  }
}
