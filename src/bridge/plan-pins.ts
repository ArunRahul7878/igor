/**
 * Reads the GPIO numbers of an LED and a button out of a plan and the board
 * profile, so a page never types a pin. Follows the LED through its series
 * resistor. Pure.
 */
import type { IGORPlan } from "../parts";
import type { PolicyProfileLike } from "./pin-policy";

export interface LabelledPin {
  label: string;
  gpio: number;
}
export interface BlinkPins {
  led: LabelledPin;
  button: LabelledPin;
}

type ProfileWithLabels = PolicyProfileLike;

export function blinkPins(plan: IGORPlan, profile: ProfileWithLabels, ledRef: string, buttonRef: string): BlinkPins | null {
  const gpioOf = (endpoint: string): LabelledPin | null => {
    const [owner, label] = endpoint.split(".");
    if (owner !== "board" || label === undefined) return null;
    const pin = profile.pins.find((p) => p.label === label);
    return pin !== undefined && pin.gpio !== null ? { label, gpio: pin.gpio } : null;
  };
  const resistors = new Set(plan.parts.filter((p) => p.part === "resistor").map((p) => p.ref));
  const neighbours = (endpoint: string): string[] =>
    plan.connections.flatMap((c) => (c.from === endpoint ? [c.to] : c.to === endpoint ? [c.from] : []));

  const find = (start: string, seen = new Set<string>()): LabelledPin | null => {
    for (const next of neighbours(start)) {
      if (seen.has(next)) continue;
      seen.add(next);
      const direct = gpioOf(next);
      if (direct !== null) return direct;
      const [ref, pin] = next.split(".");
      if (ref !== undefined && resistors.has(ref)) {
        const other = pin === "1" ? "2" : "1";
        const through = find(`${ref}.${other}`, seen);
        if (through !== null) return through;
      }
    }
    return null;
  };

  const ledPin = find(`${ledRef}.A`);
  if (ledPin === null) return null;
  const buttonPartPins = plan.connections.flatMap((c) => [c.from, c.to]).filter((e) => e.startsWith(`${buttonRef}.`));
  for (const ep of new Set(buttonPartPins)) {
    const p = find(ep);
    if (p !== null) return { led: ledPin, button: p };
  }
  return null;
}
