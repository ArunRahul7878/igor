/**
 * Recipe facts (Requirement 14.2, 14.12).
 *
 * A `FactView` answers "what is the value of this fact?" for one part
 * instance. Two implementations exist, so a recipe test runs exactly the code a
 * real check runs:
 *  - `createModelFactView`: facts read from the resolved plan, netlist and board;
 *  - `createGivenFactView`: facts read from a recipe test's `given` map.
 *
 * A fact that cannot be resolved is reported as `{ known: false }`. It is never
 * guessed. Pure: no I/O, no clock, no randomness.
 */
import type { Model } from "../runner";

export type FactResult = { known: true; value: unknown } | { known: false };

export interface FactView {
  get(name: string): FactResult;
}

const UNKNOWN: FactResult = { known: false };

function known(value: unknown): FactResult {
  return { known: true, value };
}

// ---------------------------------------------------------------------------
// Vocabulary
// ---------------------------------------------------------------------------

/** The fixed facts about the part instance, the plan and the board. */
export const FIXED_FACTS: readonly string[] = [
  "part.ref",
  "part.variant",
  "part.value",
  "part.supply_rail",
  "card.trust_level",
  "plan.wifi",
  "plan.power.source",
  "board.id",
];

// \w is letters, digits and underscore (no digit literals, which the boundary scan reads as numbers).
const CARD_PATH = /^card\.[\w+-]+(?:\.[\w+-]+)*$/;
const PARAM_NAME = /^param\.[\w+-]+$/;
const PIN_FACT = /^pin\.([\w+-]+)\.(board_pin|board_class|strapping|connected)$/;

/** True when `name` is inside the fact vocabulary of the design. */
export function isKnownFact(name: string): boolean {
  return (
    FIXED_FACTS.includes(name) ||
    CARD_PATH.test(name) ||
    PARAM_NAME.test(name) ||
    PIN_FACT.test(name)
  );
}

/** The `<name>` of a `param.<name>` fact, or null. */
export function paramNameOf(fact: string): string | null {
  return PARAM_NAME.test(fact) ? fact.slice("param.".length) : null;
}

/** The pin id of a `pin.<ID>.<what>` fact, or null. */
export function pinIdOf(fact: string): string | null {
  const m = PIN_FACT.exec(fact);
  return m === null ? null : m[1];
}

// ---------------------------------------------------------------------------
// Implementation from a recipe test's `given` map
// ---------------------------------------------------------------------------

/**
 * Facts from a test's `given` map, keyed by the full dotted fact name.
 * `paramDefaults` fills `param.<name>` when `given` does not set it.
 */
export function createGivenFactView(
  given: { readonly [fact: string]: unknown },
  paramDefaults: { readonly [name: string]: unknown } = {},
): FactView {
  return {
    get(name: string): FactResult {
      if (Object.prototype.hasOwnProperty.call(given, name)) return known(given[name]);
      const param = paramNameOf(name);
      if (param !== null && Object.prototype.hasOwnProperty.call(paramDefaults, param)) {
        return known(paramDefaults[param]);
      }
      return UNKNOWN;
    },
  };
}

// ---------------------------------------------------------------------------
// Implementation from a model
// ---------------------------------------------------------------------------

function fold(text: string): string {
  return text.toLowerCase();
}

function lookupPath(root: unknown, segments: readonly string[]): FactResult {
  let at: unknown = root;
  for (const segment of segments) {
    if (
      typeof at !== "object" ||
      at === null ||
      !Object.prototype.hasOwnProperty.call(at, segment)
    ) {
      return UNKNOWN;
    }
    at = (at as { [key: string]: unknown })[segment];
  }
  return known(at);
}

/**
 * Facts for the part `ref` in `model`. `paramDefaults` are the recipe's
 * declared defaults; the plan's `params` for the part win over them.
 *
 * Returns an all-unknown view when the plan did not resolve (no board, or no
 * such part): the engine never runs recipes then, but the view stays total.
 */
export function createModelFactView(
  model: Model,
  ref: string,
  paramDefaults: { readonly [name: string]: unknown } = {},
): FactView {
  const resolved = model.resolution?.resolved ?? null;
  const part = resolved?.parts.find((p) => p.ref === ref) ?? null;
  if (resolved === null || part === null) {
    return { get: () => UNKNOWN };
  }
  const { plan, board } = resolved;
  const nets = model.netlist?.nets ?? [];

  const netOf = (key: string) => nets.find((n) => n.members.includes(key)) ?? null;
  const partKey = (pinId: string) => `part:${ref}.${pinId}`;
  const hasPin = (pinId: string) => part.pins.some((p) => p.id === pinId);

  const supplyRail = (): FactResult => {
    for (const pin of part.pins) {
      if (pin.role !== "power") continue;
      const klass = netOf(partKey(pin.id))?.klass;
      if (klass === "supply-3v3") return known("3V3");
      if (klass === "supply-5v") return known("5V");
    }
    return known("none");
  };

  const boardLabel = (pinId: string): string | null => {
    const net = netOf(partKey(pinId));
    if (net === null) return null;
    const member = net.members.find((m) => m.startsWith("board:"));
    return member === undefined ? null : member.slice("board:".length);
  };

  const pinFact = (pinId: string, what: string): FactResult => {
    if (!hasPin(pinId)) return UNKNOWN;
    if (what === "connected") {
      return known(
        resolved.connections.some((c) =>
          [c.from, c.to].some((e) => e !== null && e.ref === ref && e.pinId === pinId),
        ),
      );
    }
    const label = boardLabel(pinId);
    if (what === "board_pin") return known(label ?? "none");
    if (label === null) return known(what === "strapping" ? false : "none");
    const boardPin = board.pins.find((p) => fold(p.label) === fold(label));
    if (boardPin === undefined) return UNKNOWN;
    if (what === "board_class") return known(boardPin.class);
    return known(boardPin.strapping !== undefined && boardPin.strapping !== null);
  };

  const get = (name: string): FactResult => {
    switch (name) {
      case "part.ref":
        return known(ref);
      case "part.variant": {
        if (part.variantId !== null) return known(part.variantId);
        const dflt = part.card?.variants?.find((v) => v.default === true);
        return dflt === undefined ? UNKNOWN : known(dflt.id);
      }
      case "part.value":
        return part.entry.value === undefined ? UNKNOWN : known(part.entry.value);
      case "part.supply_rail":
        return supplyRail();
      case "card.trust_level":
        return part.card === null ? UNKNOWN : known(part.card.trust.level);
      case "plan.wifi":
        return known(plan.wifi === true);
      case "plan.power.source":
        return plan.power === undefined ? UNKNOWN : known(plan.power.source);
      case "board.id":
        return known(board.id);
      default:
        break;
    }
    const param = paramNameOf(name);
    if (param !== null) {
      const set = part.entry.params;
      if (set !== undefined && Object.prototype.hasOwnProperty.call(set, param)) {
        return known((set as { [key: string]: unknown })[param]);
      }
      return Object.prototype.hasOwnProperty.call(paramDefaults, param)
        ? known(paramDefaults[param])
        : UNKNOWN;
    }
    const pinId = pinIdOf(name);
    if (pinId !== null) return pinFact(pinId, name.slice(name.lastIndexOf(".") + 1));
    if (CARD_PATH.test(name) && part.card !== null) {
      return lookupPath(part.card, name.split(".").slice(1));
    }
    return UNKNOWN;
  };

  return { get };
}
