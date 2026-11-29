/**
 * Stage pages (guide-quality work, product owner's verdict): the default view
 * of a guided build is one page per stage, not one screen per wire. Pure.
 *
 * A page shows everything a stage adds, at once: its parts, its wires (each
 * numbered on the drawing and listed in a table) and its checks as one
 * checklist, each check with its own answer. The screens of `screens.ts` stay
 * as the "wire by wire" drill-down of a page. Nothing of the planner's guide is
 * dropped: every planner step, gate and check is on exactly one page.
 *
 * Order within a page: the checks before power come after the wires (the
 * planner reads every unpowered check on the stage's finished wiring or
 * earlier, and a reading taken later is the same: P9); a check the rules order
 * before a wire (`beforeWire`) says so on its line; the checks with power come
 * after "Plug in USB".
 */
import type { BuildGuide, CheckLine, Gate, PartPlacement, Stage, Step, UsbBanner, WirePlacement } from "./guide";
import { gateMembers } from "./guide";

export type PageCheck =
  | { kind: "meter"; gate: Gate; beforeWire: number | null; screen: string }
  | { kind: "check"; line: CheckLine; phase: "part-alone" | "powered" | "self-test"; ref: string | null; beforeWire: number | null; screen: string }
  | { kind: "labels"; ref: string; name: string; gates: string[]; screen: string };

export interface StagePage {
  stageId: string;
  index: number;
  name: string;
  /** Screen ids (items of the screen guide) on this page, in order. */
  screens: string[];
  /** Every planner step id on this page. */
  plannerSteps: string[];
  boardStep: Step | null;
  parts: { part: PartPlacement; screen: string }[];
  /** Wires in build order; the number on the drawing is the position + 1. */
  wires: { wire: WirePlacement; screen: string }[];
  /** Checks before power: on the part alone, labels, then the meter checks of the wiring. */
  before: PageCheck[];
  /** Checks with USB plugged in (and the board's self-tests). */
  powered: PageCheck[];
  /** The stage opens with USB out (an "unplug" or "stage done" step rides on it). */
  unplugFirst: boolean;
  /** The stage plugs in USB for its checks with power. */
  plugIn: boolean;
  alive: Step | null;
}

function bannerOf(x: Step | Gate): UsbBanner | undefined {
  return x.banner;
}

/** One page per stage of the screen guide. */
export function stagePages(guide: BuildGuide): StagePage[] {
  return guide.stages.map((stage: Stage, index) => {
    const page: StagePage = {
      stageId: stage.id,
      index,
      name: stage.name,
      screens: [],
      plannerSteps: [],
      boardStep: null,
      parts: [],
      wires: [],
      before: [],
      powered: [],
      unplugFirst: false,
      plugIn: false,
      alive: null,
    };
    for (const item of stage.items) {
      page.screens.push(item.id);
      page.plannerSteps.push(...(item.plannerSteps ?? []));
      const banner = bannerOf(item);
      if (banner?.usb === "unplugged" && page.wires.length === 0 && page.parts.length === 0) page.unplugFirst = true;
      if (banner?.usb === "plugged") page.plugIn = true;
      if (item.type === "gate") {
        const powered = item.phase !== "unpowered";
        for (const g of gateMembers(item)) (powered ? page.powered : page.before).push({ kind: "meter", gate: g, beforeWire: null, screen: item.id });
        continue;
      }
      const a = item.action;
      switch (a.kind) {
        case "devkit":
          page.boardStep = item;
          break;
        case "part":
          if (item.labels !== undefined) page.before.push({ kind: "labels", ref: a.part.ref, name: a.part.name ?? a.part.ref, gates: item.labels.gates, screen: item.id });
          page.parts.push({ part: a.part, screen: item.id });
          break;
        case "wire":
          page.wires.push({ wire: a.wire, screen: item.id });
          break;
        case "check": {
          const list = (a.checks ?? []).map((line) => ({ kind: "check" as const, line, phase: a.phase, ref: a.ref ?? null, beforeWire: null, screen: item.id }));
          if (a.phase === "part-alone") page.before.push(...list);
          else page.powered.push(...list);
          break;
        }
        case "plug-usb":
          page.plugIn = true;
          break;
        case "alive":
          page.alive = item;
          break;
        default:
          break;
      }
    }
    // A check the planner placed before a later wire of this stage keeps that order on the page.
    const order = new Map(page.screens.map((id, i) => [id, i]));
    const wirePos = page.wires.map((w) => order.get(w.screen) ?? 0);
    for (const c of page.before) {
      if (c.kind !== "meter") continue;
      const at = order.get(c.screen) ?? 0;
      const next = wirePos.findIndex((p) => p > at);
      if (next >= 0) c.beforeWire = next + 1;
    }
    return page;
  });
}

/** Every planner gate id a page asks about (meter checks, checks and label checks). */
export function pageGates(page: StagePage): string[] {
  return [...page.before, ...page.powered].flatMap((c) => (c.kind === "meter" ? [c.gate.plannerGate ?? c.gate.id] : c.kind === "check" ? [c.line.gate] : c.gates));
}

/** A stable key for one check line on a page (its answer is kept under it). */
export function checkKey(c: PageCheck): string {
  return c.kind === "meter" ? (c.gate.plannerGate ?? c.gate.id) : c.kind === "check" ? c.line.gate : `labels:${c.ref}`;
}
