/**
 * Which card pin plays which run-mode pin key (contract section 10: `signal`,
 * `trig`, `echo`, `dout`, `sck`, `sda`, `scl`). The card has no field for this
 * (planner gap 6), so it is derived from pin role and direction through one table
 * keyed by driver, never by part id. A key that does not come out as exactly one
 * pin is `RUNTIME_PIN_KEY_AMBIGUOUS`, naming the card. Pure.
 *
 * `onGpio` (additive to the design's signature): the card pins the build puts on
 * a board GPIO. It only narrows a key whose card-level candidates are
 * interchangeable, such as the two terminals of a push button or an LED whose
 * cathode goes to ground; it never adds a candidate.
 */
import type { IGORPartCard, Pin } from "../parts";
import type { BridgeProblem } from "./problems";
import { problem } from "./problems";
import { DRIVER_PIN_KEYS } from "./protocol";
import type { DriverName } from "./protocol";

type PinTest = (p: Pin) => boolean;

/** Roles that never carry a run-mode signal. */
const NOT_SIGNAL = new Set<Pin["role"]>(["power", "ground", "nc", "config", "bridge-exc+", "bridge-exc-", "bridge-sig+", "bridge-sig-"]);
const signal: PinTest = (p) => !NOT_SIGNAL.has(p.role) && p.direction !== "power";

/** Per driver and key, which card pins may play that key. */
export const DRIVER_KEY_TABLE: Record<DriverName, Record<string, PinTest>> = {
  adc: { signal: (p) => p.role === "analog-out" },
  "digital-in": { signal },
  "digital-out": { signal },
  "pwm-servo": { signal: (p) => p.role === "pwm-in" },
  "pulse-count": { signal: (p) => signal(p) && p.direction !== "in" },
  "pulse-echo": { trig: (p) => signal(p) && p.direction === "in", echo: (p) => signal(p) && p.direction === "out" },
  hx711: { dout: (p) => signal(p) && p.direction === "out", sck: (p) => signal(p) && p.direction === "in" },
  "i2c-generic": { sda: (p) => p.role === "i2c-sda", scl: (p) => p.role === "i2c-scl" },
  bme280: { sda: (p) => p.role === "i2c-sda", scl: (p) => p.role === "i2c-scl" },
  ssd1306: { sda: (p) => p.role === "i2c-sda", scl: (p) => p.role === "i2c-scl" },
};

export type RuntimePinKeysResult = { ok: true; keys: Record<string, string> } | { ok: false; problems: BridgeProblem[] };

/** `card.pins` must be the pins of the variant the plan uses. */
export function runtimePinKeys(card: { id: string; pins: readonly Pin[]; runtime: IGORPartCard["runtime"] }, onGpio?: ReadonlySet<string>): RuntimePinKeysResult {
  const driver = card.runtime.driver;
  if (driver === "none") return { ok: true, keys: {} };
  const table = DRIVER_KEY_TABLE[driver];
  const keys: Record<string, string> = {};
  const problems: BridgeProblem[] = [];
  for (const key of DRIVER_PIN_KEYS[driver]) {
    let candidates = card.pins.filter(table[key]!);
    if (candidates.length > 1 && onGpio !== undefined) candidates = candidates.filter((p) => onGpio.has(p.id));
    if (candidates.length === 1) keys[key] = candidates[0]!.id;
    else
      problems.push(
        problem(
          "RUNTIME_PIN_KEY_AMBIGUOUS",
          candidates.length === 0
            ? `IGOR cannot tell which pin of ${card.id} is its ${key} pin, so it cannot set up this part on the board.`
            : `IGOR cannot tell which pin of ${card.id} is its ${key} pin (it could be ${candidates.map((p) => p.label).join(" or ")}), so it cannot set up this part on the board.`,
          { card: card.id, field: key },
        ),
      );
  }
  return problems.length > 0 ? { ok: false, problems } : { ok: true, keys };
}
