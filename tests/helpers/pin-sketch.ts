/**
 * Test-local stand-in for spec 6's `sketchFor` and run-config generator, which are not
 * exported yet (TODO: replace with the real exports when spec 6 lands, and make them
 * use the constant names `<REF>_<PIN>_PIN`). The oracle reads the plan's own pin
 * assignment directly from its connections and the board profile, not through the
 * parser under test.
 */
import type { IGORBoardProfile, IGORPlan } from "../../src/parts";

export interface OracleSignal {
  /** `<ref>.<pin>` of the first part end by sort order. */
  pin: string;
  ref: string;
  partPin: string;
  label: string;
  gpio: number;
}

const upper = (s: string): string => s.toUpperCase().replace(/[^A-Z0-9]+/g, "_").replace(/^_+|_+$/g, "");

export function oracleSignals(plan: IGORPlan, board: IGORBoardProfile): OracleSignal[] {
  const gpio = new Map(board.pins.filter((p) => p.gpio !== null).map((p) => [p.label, p.gpio as number]));
  const ends = new Map<string, string[]>();
  for (const c of plan.connections) {
    for (const [a, b] of [[c.from, c.to], [c.to, c.from]]) {
      if (!a.startsWith("board.") || b.startsWith("board.")) continue;
      const label = a.slice(6);
      if (!gpio.has(label)) continue;
      ends.set(label, [...(ends.get(label) ?? []), b]);
    }
  }
  return [...ends.entries()]
    .map(([label, list]) => {
      const first = [...list].sort()[0];
      const dot = first.indexOf(".");
      return { pin: first, ref: first.slice(0, dot), partPin: first.slice(dot + 1), label, gpio: gpio.get(label) as number };
    })
    .sort((a, b) => (a.pin < b.pin ? -1 : 1));
}

export const constantName = (s: OracleSignal): string => `${upper(`${s.ref}_${s.partPin}`)}_PIN`;

/** Plans whose signal names would collide are not well-formed for this convention. */
export function namesAreUnique(signals: OracleSignal[]): boolean {
  const names = signals.map(constantName);
  return new Set(names).size === names.length;
}

export function arduinoSketch(signals: OracleSignal[], overrides: Map<string, number> = new Map()): string {
  const lines = ["// Generated test sketch", '#include <Arduino.h>', ""];
  for (const s of signals) lines.push(`const int ${constantName(s)} = ${overrides.get(s.pin) ?? s.gpio};`);
  lines.push("", "void setup() {}", "void loop() {}", "");
  return lines.join("\n");
}

export function pythonSource(signals: OracleSignal[], overrides: Map<string, number> = new Map()): string {
  return ["# Generated test config", ...signals.map((s) => `${constantName(s)} = ${overrides.get(s.pin) ?? s.gpio}`), ""].join("\n");
}

export function runConfig(signals: OracleSignal[], overrides: Map<string, number> = new Map()): object {
  const byRef = new Map<string, Record<string, number>>();
  for (const s of signals) byRef.set(s.ref, { ...(byRef.get(s.ref) ?? {}), [s.partPin]: overrides.get(s.pin) ?? s.gpio });
  return {
    plan_hash: "test",
    devices: [...byRef.entries()].map(([ref, pins]) => ({ ref, driver: "digital-out", pins })),
  };
}
