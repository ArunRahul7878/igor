/**
 * Where each DevKit pin lands on the breadboards. Pure.
 * Pin labels and order come from the board profile's `headers`; the placement
 * (first hole of each header) comes from the build guide.
 */
import type { IGORBoardProfile } from "../../parts";
import type { DevkitPlacement } from "../guide";
import { holeId, isRailHole, mainHole, parseHoleId } from "../../planner";

export interface PlacedPin {
  /** `header.label`, unique even though GND appears on both headers. */
  id: string;
  header: string;
  label: string;
  /** 1-based position along the header, from the antenna end. */
  position: number;
  hole: string;
}

export function placeDevkit(profile: IGORBoardProfile, placement: DevkitPlacement): PlacedPin[] {
  const pins: PlacedPin[] = [];
  for (const { header, firstHole } of placement.headers) {
    const h = profile.headers.find((x) => x.id === header);
    if (h === undefined) throw new Error(`Board ${profile.id} has no header ${header}`);
    const start = parseHoleId(firstHole);
    if (start === null || isRailHole(start)) throw new Error(`Bad header hole ${firstHole}`);
    const dir = placement.usbEnd === "bottom" ? 1 : -1;
    h.pins.forEach((label, i) => {
      pins.push({
        id: `${header}.${label}`,
        header,
        label,
        position: i + 1,
        hole: holeId(mainHole(start.breadboard, start.column + dir * i, start.row)),
      });
    });
  }
  return pins;
}

/** Net a board pin sits on: the rail it provides, or its own label. */
export function pinNet(profile: IGORBoardProfile, label: string): string {
  const rail = profile.power.rails.find((r) => r.pin === label);
  return rail !== undefined ? rail.provides : label;
}
