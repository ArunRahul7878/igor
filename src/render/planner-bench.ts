/**
 * The virtual bench on a planner guide. Pure.
 *
 * Readings come from the Virtual Lab's reading API (src/render/lab-read.ts); this
 * file only draws an injected planner fault where it is (a wire left out, an end
 * moved, two ends swapped, a part turned round) and picks which faults may be
 * injected. Probes moved off the check are read with the lab's connectivity
 * meter on what is drawn, as exploration only.
 */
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
