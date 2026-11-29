/**
 * The virtual bench on a planner guide. Pure.
 *
 * What the virtual meter shows at a meter check comes from the planner itself:
 * the gate's expected reading when the build is as planned, and the reading the
 * planner recorded in the gate's fault signature (`faulted_reading`) when an
 * injected fault is one the gate catches. An injected fault is one of the
 * planner's own faults, drawn where it is (a wire left out, an end moved, two
 * ends swapped, a part turned round). Probes moved off the check are read with
 * the lab's connectivity meter on what is drawn, as exploration only.
 */
import type { FaultEntry } from "../parts";
import { holeId } from "../planner";
import type { GuideFault } from "../planner";
import type { SceneState, Screen } from "./breadboard/scene";
import { gateMembers } from "./guide";
import type { Gate } from "./guide";

/** The drawn scene with one planner fault applied; a fault whose wire or part is not in yet changes nothing. */
export function applyPlannerFault(scene: SceneState, fault: GuideFault | null): SceneState {
  if (fault === null) return scene;
  const c = fault.change;
  switch (c.type) {
    case "remove-wire":
      return { ...scene, wires: scene.wires.filter((w) => w.id !== c.wire) };
    case "move-end":
      return { ...scene, wires: scene.wires.map((w) => (w.id === c.wire ? { ...w, [c.end]: holeId(c.to) } : w)) };
    case "swap-ends": {
      const a = scene.wires.find((w) => w.id === c.a.wire);
      const b = scene.wires.find((w) => w.id === c.b.wire);
      if (a === undefined || b === undefined) return scene;
      const ha = a[c.a.end];
      const hb = b[c.b.end];
      return {
        ...scene,
        wires: scene.wires.map((w) => {
          let out = w;
          if (w.id === a.id) out = { ...out, [c.a.end]: hb };
          if (w.id === b.id) out = { ...out, [c.b.end]: ha };
          return out;
        }),
      };
    }
    case "rotate":
      return {
        ...scene,
        parts: scene.parts.map((p) =>
          p.ref !== c.ref || c.legs.length !== p.legs.length ? p : { ...p, legs: p.legs.map((l, i) => ({ ...l, pin: c.legs[i].pin, hole: holeId(c.legs[i].hole) })) },
        ),
      };
  }
}

/** True when the fault's wire or part is already on the drawing. */
export function faultPlaced(scene: SceneState, fault: GuideFault): boolean {
  const c = fault.change;
  switch (c.type) {
    case "remove-wire":
    case "move-end":
      return scene.wires.some((w) => w.id === c.wire);
    case "swap-ends":
      return scene.wires.some((w) => w.id === c.a.wire) && scene.wires.some((w) => w.id === c.b.wire);
    case "rotate":
      return scene.parts.some((p) => p.ref === c.ref);
  }
}

export interface MeterFace {
  /** What the display shows: `0.0 Ω`, `OL`, `220 Ω`, `1.9 V`. */
  text: string;
  beep: boolean;
}

function ohms(v: number): string {
  return v >= 1000 ? `${Number((v / 1000).toFixed(2))} kΩ` : `${Number(v.toFixed(1))} Ω`;
}

/** A diode reading's display: the forward voltage band a part-alone check of the same part gives, else "▶ on". */
function diodeFace(conducts: boolean, forward: { min: number; max: number } | null): MeterFace {
  if (!conducts) return { text: "OL", beep: false };
  return { text: forward === null ? "▶ on" : `${Number(((forward.min + forward.max) / 2).toFixed(2))} V`, beep: false };
}

/** The display for a planner gate's expected reading. */
export function expectedFace(gate: Gate, forward: { min: number; max: number } | null = null): MeterFace | null {
  if (!("planner" in gate.expectFrom)) return null;
  const e = gate.expectFrom.planner;
  if ("state" in e) {
    if (gate.mode === "diode") return diodeFace(e.state === "continuity", forward);
    return e.state === "continuity" ? { text: "0.0 Ω", beep: true } : { text: "OL", beep: false };
  }
  return { text: ohms((e.min + e.max) / 2), beep: false };
}

/** The display for a faulted reading the planner recorded. */
export function faultedFace(gate: Gate, r: FaultEntry["faulted_reading"], forward: { min: number; max: number } | null = null): MeterFace {
  if (r === undefined) return { text: "?", beep: false };
  switch (r.kind) {
    case "continuity":
      return r.value ? { text: "0.0 Ω", beep: gate.mode === "continuity" } : { text: "OL", beep: false };
    case "diode":
      return diodeFace(r.conducts, forward);
    case "open":
      return { text: "OL", beep: false };
    case "resistance":
      return { text: ohms((r.min + r.max) / 2), beep: gate.mode === "continuity" && r.max === 0 };
  }
}

export interface PlannerRead {
  face: MeterFace;
  pass: boolean;
}

/**
 * The virtual meter at a planner gate with the probes where the check puts them:
 * the expected reading, or the faulted reading when the injected fault is in the
 * gate's signature and its wire or part is in the planned build (`scene` is the build as planned, before the fault).
 */
export function plannerRead(
  gate: Gate,
  fault: GuideFault | null,
  scene: SceneState,
  signature: readonly FaultEntry[],
  forward: { min: number; max: number } | null = null,
): PlannerRead | null {
  const ok = expectedFace(gate, forward);
  if (ok === null) return null;
  if (fault === null || !faultPlaced(scene, fault)) return { face: ok, pass: true };
  const hit = signature.find((e) => e.id === fault.id);
  if (hit === undefined) return { face: ok, pass: true };
  return { face: faultedFace(gate, hit.faulted_reading, forward), pass: false };
}

/** Index of the cause that names this fault, or -1. */
export function plannerCauseIndex(gate: Gate, faultId: string | null): number {
  if (faultId === null) return -1;
  return gate.faults.findIndex((f) => f.id === faultId);
}

/**
 * Faults the "Inject a fault" button may pick on screen `at`: on the drawing by
 * then, caught by a bench gate of this stage at or after `at` and before its
 * plug-in, and caught by no bench gate already behind the person in this stage.
 */
export function injectablePlannerFaults(
  screens: readonly Screen[],
  scenes: readonly SceneState[],
  at: number,
  faults: ReadonlyMap<string, GuideFault>,
): GuideFault[] {
  const here = screens[at];
  if (here === undefined || !here.usbUnplugged) return [];
  const stage = screens.filter((s) => s.stageIndex === here.stageIndex);
  const plug = stage.find((s) => s.item.type === "step" && s.item.action.kind === "plug-usb")?.index ?? Infinity;
  const ahead = new Set<string>();
  const behind = new Set<string>();
  for (const s of stage) {
    if (s.item.type !== "gate" || s.index >= plug) continue;
    for (const f of gateMembers(s.item).flatMap((m) => m.faults)) (s.index >= at ? ahead : behind).add(f.id);
  }
  return [...faults.values()].filter((f) => ahead.has(f.id) && !behind.has(f.id) && faultPlaced(scenes[at], f));
}
