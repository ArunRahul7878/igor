/**
 * The Workbench's as-built state and its reducer (brief workbench). Pure.
 *
 * The state holds what the person has put on the bench: each part's legs and
 * each wire's two ends, exactly where they were tapped, right or wrong. It never
 * corrects a placement; the selectors in `analysis.ts` say what it does.
 *
 * A part lands with its footprint: the planned legs moved so that the first leg
 * sits in the tapped hole, in drawing space, so a part that straddles the gap
 * keeps straddling it. A footprint that would leave a leg off the breadboards,
 * or in a hole something else already holds, is refused with a reason.
 */
import { holeId, holeOf, holesOfStrip, stripOfId } from "../../planner";
import { holeXY, nearestHole, PITCH } from "../breadboard/geometry";
import type { BenchSpec, Item, PartItem } from "./spec";
import { itemOf } from "./spec";

export type Leg = { readonly pin: string; readonly hole: string };
export type PartPlaced = { readonly legs: readonly Leg[] };
export type WirePlaced = { readonly from: string; readonly to: string };
export type Placed = PartPlaced | WirePlaced;

export interface Snapshot {
  readonly placed: Readonly<Record<string, Placed>>;
  readonly done: readonly string[];
}

export interface BenchState extends Snapshot {
  /** `virtual`: place parts on the drawing. `real`: the person builds with real parts and marks each one done. */
  readonly mode: "virtual" | "real";
  /** "Show me where" (ghosts, the list) or "Let me try" (no ghosts). */
  readonly hints: boolean;
  readonly past: readonly Snapshot[];
}

export type Action =
  | { readonly type: "place"; readonly id: string; readonly at: Placed }
  | { readonly type: "place-all" }
  | { readonly type: "remove"; readonly id: string }
  | { readonly type: "undo" }
  | { readonly type: "reset" }
  | { readonly type: "mark"; readonly id: string; readonly done: boolean }
  | { readonly type: "mode"; readonly mode: BenchState["mode"] }
  | { readonly type: "hints"; readonly on: boolean };

export const UNDO_DEPTH = 60;

export function emptyState(): BenchState {
  return { mode: "virtual", hints: true, placed: {}, done: [], past: [] };
}

export const isWirePlaced = (p: Placed): p is WirePlaced => "from" in p;

/** Holes a placement fills. */
export function holesOf(p: Placed): string[] {
  return isWirePlaced(p) ? [p.from, p.to] : p.legs.map((l) => l.hole);
}

/** Every item at its planned holes. */
export function plannedPlacement(item: Item): Placed {
  return item.kind === "wire" ? { from: item.from, to: item.to } : { legs: item.legs.map((l) => ({ ...l })) };
}

export function plannedAll(spec: BenchSpec): Record<string, Placed> {
  return Object.fromEntries(spec.items.map((i) => [i.id, plannedPlacement(i)]));
}

/** What holds a hole on the bench: a board pin, a placed item, or nothing. */
export function occupant(spec: BenchSpec, placed: Readonly<Record<string, Placed>>, hole: string): { kind: "pin"; label: string } | { kind: "item"; id: string } | null {
  const pin = spec.boardPins.find((p) => p.hole === hole);
  if (pin !== undefined) return { kind: "pin", label: pin.label };
  for (const [id, p] of Object.entries(placed)) if (holesOf(p).includes(hole)) return { kind: "item", id };
  return null;
}

/** The hole at a drawing point, when one sits there (half a pitch tolerance is far tighter than a pitch). */
function holeAt(spec: BenchSpec, p: { x: number; y: number }): string | null {
  return nearestHole(spec.grid, p, 0.3 * PITCH);
}

/** The part's planned footprint moved so that its first leg sits in `anchor`. */
export function footprintAt(spec: BenchSpec, item: PartItem, anchor: string): { ok: true; legs: Leg[] } | { ok: false; reason: string } {
  if (holeOf(spec.grid, anchor) === null) return { ok: false, reason: "That is not a hole on the breadboards." };
  const first = holeXY(item.legs[0].hole);
  const at = holeXY(anchor);
  const legs: Leg[] = [];
  for (const l of item.legs) {
    const q = holeXY(l.hole);
    const h = holeAt(spec, { x: q.x - first.x + at.x, y: q.y - first.y + at.y });
    if (h === null) return { ok: false, reason: `The ${item.name} does not fit there: a leg would miss the breadboard.` };
    legs.push({ pin: l.pin, hole: h });
  }
  return { ok: true, legs };
}

/** The same legs turned end for end (half a turn about the footprint's middle), or null when they would miss the holes. */
export function turnedRound(spec: BenchSpec, legs: readonly Leg[]): Leg[] | null {
  const pts = legs.map((l) => holeXY(l.hole));
  const cx = pts.reduce((s, p) => s + p.x, 0) / pts.length;
  const cy = pts.reduce((s, p) => s + p.y, 0) / pts.length;
  const out: Leg[] = [];
  for (let i = 0; i < legs.length; i++) {
    const h = holeAt(spec, { x: 2 * cx - pts[i].x, y: 2 * cy - pts[i].y });
    if (h === null) return null;
    out.push({ pin: legs[i].pin, hole: h });
  }
  return out;
}

/** Why `at` cannot be put on the bench for `id`, or null when it can. */
export function placementProblem(spec: BenchSpec, state: Pick<BenchState, "placed">, id: string, at: Placed): string | null {
  const item = itemOf(spec, id);
  if (item === undefined) return "That is not part of this build.";
  if (isWirePlaced(at) !== (item.kind === "wire")) return "That placement does not fit this item.";
  if (!isWirePlaced(at) && item.kind === "part") {
    if (at.legs.length !== item.legs.length) return `The ${item.name} has ${item.legs.length} legs.`;
    const pins = new Set(item.legs.map((l, i) => `${l.pin}#${i}`));
    if (!at.legs.every((l, i) => pins.has(`${l.pin}#${i}`))) return "Those are not this part's legs.";
  }
  const holes = holesOf(at);
  if (holes.some((h) => holeOf(spec.grid, h) === null)) return "That is not a hole on the breadboards.";
  if (new Set(holes).size !== holes.length) return isWirePlaced(at) ? "Both ends of a wire cannot share one hole." : "Two legs cannot share one hole.";
  const others = Object.fromEntries(Object.entries(state.placed).filter(([k]) => k !== id));
  for (const h of holes) {
    const o = occupant(spec, others, h);
    if (o === null) continue;
    if (o.kind === "pin") return `That hole holds the board's ${o.label} pin.`;
    const what = itemOf(spec, o.id);
    return `That hole is taken by ${what === undefined ? "something" : itemWords(spec, what)}.`;
  }
  return null;
}

/** "the LED", "the green wire". */
export function itemWords(spec: BenchSpec, item: Item): string {
  return item.kind === "part" ? spec.words.part(item.ref) : `the ${item.colour} wire`;
}

function snapshot(s: BenchState): Snapshot {
  return { placed: s.placed, done: s.done };
}

function push(s: BenchState): readonly Snapshot[] {
  return [...s.past, snapshot(s)].slice(-UNDO_DEPTH);
}

/** The reducer. Invalid actions return the state unchanged. Never mutates its input. */
export function reduce(spec: BenchSpec, state: BenchState, action: Action): BenchState {
  switch (action.type) {
    case "place": {
      if (placementProblem(spec, state, action.id, action.at) !== null) return state;
      return { ...state, past: push(state), placed: { ...state.placed, [action.id]: action.at } };
    }
    case "place-all": {
      if (state.mode === "real") {
        const allIds = spec.items.map((i) => i.id);
        if (allIds.every((id) => state.done.includes(id))) return state;
        return { ...state, past: push(state), done: allIds };
      }
      const missing = spec.items.filter((i) => state.placed[i.id] === undefined);
      if (missing.length === 0) return state;
      const planned = plannedAll(spec);
      const nextPlaced: Record<string, Placed> = { ...state.placed };
      const neededHoles = new Set(missing.flatMap((i) => holesOf(planned[i.id])));
      let changed = true;
      while (changed) {
        changed = false;
        for (const [id, at] of Object.entries(nextPlaced)) {
          if (holesOf(at).some((h) => neededHoles.has(h))) {
            const target = planned[id];
            if (target !== undefined) {
              nextPlaced[id] = target;
              for (const h of holesOf(target)) {
                if (!neededHoles.has(h)) {
                  neededHoles.add(h);
                  changed = true;
                }
              }
            }
          }
        }
      }
      for (const item of missing) {
        nextPlaced[item.id] = planned[item.id];
      }
      return { ...state, past: push(state), placed: nextPlaced };
    }
    case "remove": {
      if (state.placed[action.id] === undefined) return state;
      const placed = { ...state.placed };
      delete placed[action.id];
      return { ...state, past: push(state), placed };
    }
    case "undo": {
      const last = state.past[state.past.length - 1];
      if (last === undefined) return state;
      return { ...state, placed: last.placed, done: last.done, past: state.past.slice(0, -1) };
    }
    case "reset":
      if (Object.keys(state.placed).length === 0 && state.done.length === 0) return state;
      return { ...state, past: push(state), placed: {}, done: [] };
    case "mark": {
      if (itemOf(spec, action.id) === undefined) return state;
      const has = state.done.includes(action.id);
      if (has === action.done) return state;
      const done = action.done ? [...state.done, action.id] : state.done.filter((d) => d !== action.id);
      return { ...state, past: push(state), done };
    }
    case "mode":
      return state.mode === action.mode ? state : { ...state, mode: action.mode };
    case "hints":
      return state.hints === action.on ? state : { ...state, hints: action.on };
  }
}

/** Holes of the strip a hole is in. */
export function stripHoles(spec: BenchSpec, hole: string): string[] {
  const strip = stripOfId(spec.grid, hole);
  return holesOfStrip(spec.grid, strip).map(holeId);
}

// ---------------------------------------------------------------------------
// Encoding (localStorage and the `?s=` URL parameter)
// ---------------------------------------------------------------------------

interface Wire1 {
  m: "v" | "r";
  h: 0 | 1;
  p: Record<string, string[]>;
  d: string[];
}

function b64urlEncode(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function b64urlDecode(text: string): string {
  const bin = atob(text.replace(/-/g, "+").replace(/_/g, "/"));
  const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

/** The state as a short URL-safe string (no undo history). */
export function encodeState(state: BenchState): string {
  const w: Wire1 = {
    m: state.mode === "real" ? "r" : "v",
    h: state.hints ? 1 : 0,
    p: Object.fromEntries(Object.entries(state.placed).map(([id, p]) => [id, holesOf(p)])),
    d: [...state.done],
  };
  return b64urlEncode(JSON.stringify(w));
}

/** A state decoded and checked against the spec; anything that does not fit is dropped. Never throws. */
export function decodeState(spec: BenchSpec, text: string | null | undefined): BenchState | null {
  if (text === null || text === undefined || text === "") return null;
  let w: Partial<Wire1>;
  try {
    w = JSON.parse(b64urlDecode(text)) as Partial<Wire1>;
  } catch {
    return null;
  }
  if (typeof w !== "object" || w === null) return null;
  let state: BenchState = { ...emptyState(), mode: w.m === "r" ? "real" : "virtual", hints: w.h !== 0 };
  for (const [id, holes] of Object.entries(w.p ?? {})) {
    const item = itemOf(spec, id);
    if (item === undefined || !Array.isArray(holes) || !holes.every((h) => typeof h === "string")) continue;
    const at: Placed =
      item.kind === "wire" ? { from: holes[0] ?? "", to: holes[1] ?? "" } : { legs: item.legs.map((l, i) => ({ pin: l.pin, hole: holes[i] ?? "" })) };
    state = reduce(spec, state, { type: "place", id, at });
  }
  for (const id of Array.isArray(w.d) ? w.d : []) if (typeof id === "string") state = reduce(spec, state, { type: "mark", id, done: true });
  return { ...state, past: [] };
}
