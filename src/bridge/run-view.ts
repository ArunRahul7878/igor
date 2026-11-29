/**
 * The live run screen's state, folded from run-mode events (spec
 * firmware-and-bridge task 5.2). Pure.
 *
 * - "It's alive!" (`alive`) only after the first `reading` that arrives while pin
 *   sync holds, and only while no part has an active `E_DEVICE_SILENT` or
 *   `E_DEVICE_ID` fault; per part in `partAlive`.
 * - Such a fault carries one sentence built from the card's name and the code.
 * - A reading of a driver the simulator does not model is shown as "not
 *   simulated", never as a number, when the source is the simulator.
 */
import { boardErrorText } from "./messages";
import type { BoardEvent, DriverName } from "./protocol";

/** Drivers whose readings the simulator reports as null (see `RUN_MODE_NOTE`: "Other drivers read null"). */
export const SIM_NULL_READING_DRIVERS: readonly DriverName[] = ["pwm-servo", "pulse-echo", "pulse-count", "hx711", "bme280", "ssd1306"];

export interface RunPart {
  ref: string;
  name: string;
  driver: DriverName;
}

export type ShownValue = { kind: "number"; value: number } | { kind: "unknown" } | { kind: "not_simulated" };

export interface RunViewState {
  source: "board" | "simulator";
  parts: readonly RunPart[];
  /** A reading arrived while pin sync held. */
  readingInSync: boolean;
  alive: boolean;
  partAlive: Record<string, boolean>;
  values: Record<string, ShownValue>;
  /** Rule index to its state; `null` while unknown. */
  rules: Record<number, boolean | null>;
  faults: Record<string, { code: string; sentence: string }>;
}

export function initialRunView(source: RunViewState["source"], parts: readonly RunPart[]): RunViewState {
  return { source, parts, readingInSync: false, alive: false, partAlive: Object.fromEntries(parts.map((p) => [p.ref, false])), values: {}, rules: {}, faults: {} };
}

const LIVENESS_FAULTS = new Set(["E_DEVICE_SILENT", "E_DEVICE_ID"]);

function withAlive(s: RunViewState): RunViewState {
  const partAlive: Record<string, boolean> = {};
  for (const p of s.parts) partAlive[p.ref] = s.readingInSync && s.faults[p.ref] === undefined;
  const anyFault = Object.values(s.faults).some((f) => LIVENESS_FAULTS.has(f.code));
  return { ...s, partAlive, alive: s.readingInSync && !anyFault };
}

export function reduceRunEvents(state: RunViewState, ev: BoardEvent, sync: boolean): RunViewState {
  if (ev.evt === "reading") {
    const values: Record<string, ShownValue> = { ...state.values };
    const raw = (ev as { values?: Record<string, number | null> }).values ?? {};
    const faults = { ...state.faults };
    for (const [key, v] of Object.entries(raw)) {
      const ref = key.split(".")[0]!;
      const part = state.parts.find((p) => p.ref === ref);
      if (v === null) {
        values[key] = state.source === "simulator" && part !== undefined && SIM_NULL_READING_DRIVERS.includes(part.driver) ? { kind: "not_simulated" } : { kind: "unknown" };
      } else {
        values[key] = { kind: "number", value: v };
        // A part that answers again is no longer silent.
        if (faults[ref] !== undefined) delete faults[ref];
      }
    }
    return withAlive({ ...state, values, faults, readingInSync: state.readingInSync || sync });
  }
  if (ev.evt === "rule") {
    const r = ev as { index?: number; state?: boolean; unknown?: boolean };
    if (typeof r.index !== "number") return state;
    return { ...state, rules: { ...state.rules, [r.index]: r.unknown === true ? null : r.state === true } };
  }
  if (ev.evt === "fault") {
    const f = ev as { ref?: string; code?: string };
    if (typeof f.ref !== "string" || typeof f.code !== "string") return state;
    const name = state.parts.find((p) => p.ref === f.ref)?.name ?? f.ref;
    const sentence = `${name} (${f.ref}): ${boardErrorText({ code: f.code })}`;
    return withAlive({ ...state, faults: { ...state.faults, [f.ref]: { code: f.code, sentence } } });
  }
  return state;
}
