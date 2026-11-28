import fc from "fast-check";
import type { IGORBoardProfile, IGORPartCard, IGORPlan, Pin, IGORRecipe, Library, PlanPart } from "../../../src/parts";
import { formatValue, parseValue } from "../../../src/parts";
import { loadRealLibrary } from "../helpers/real-library";
import { arbTrust } from "./trust";

/**
 * Generators for the rules and recipes spec.
 * Plans are built from real cards and the real board. Every plan is schema-valid and uses
 * pins that are legal for the role they carry. Electrical problems (5 V on a 3.3 V pin and
 * so on) can still occur, because finding them is the job of `checkPlan`.
 */

type Connection = IGORPlan["connections"][number];

const MAX_PARTS = 6;

interface Choice {
  card: IGORPartCard;
  variant: string | undefined;
}
const RESISTOR_VALUES = ["220R", "330R", "1k", "2.2k", "3.3k", "4.7k", "10k"] as const;

function firstBoard(library: Library): IGORBoardProfile {
  const entry = [...library.boardProfiles.values()][0];
  if (entry === undefined) throw new Error("library has no board profile");
  return entry.board;
}

function pinsOf(card: IGORPartCard, variantId: string | undefined): readonly Pin[] {
  const variant = card.variants?.find((candidate) => candidate.id === variantId);
  return variant?.pins ?? card.pins;
}

function railOf(card: IGORPartCard, variantId: string | undefined): "3V3" | "5V" | undefined {
  const variant = card.variants?.find((candidate) => candidate.id === variantId);
  const override = (variant?.electrical as { supply?: { recommended_rail?: "3V3" | "5V" } | null } | undefined)?.supply;
  return override?.recommended_rail ?? card.electrical.supply?.recommended_rail;
}

function isResistor(card: IGORPartCard): boolean {
  return card.interface.type === "passive" && card.interface.passive_kind === "resistor";
}

function hasPin(card: IGORPartCard, role: string): boolean {
  return card.pins.some((pin) => pin.role === role);
}

function refPrefix(card: IGORPartCard): string {
  const iface = card.interface;
  if (isResistor(card)) return "R";
  if (iface.type === "load") return iface.load_kind === "led" ? "LED" : "BZ";
  if (card.kind === "component" && iface.type === "digital") return "SW";
  return "U";
}

function splitEndpoint(endpoint: string): { owner: string; pin: string } {
  const dot = endpoint.indexOf(".");
  return { owner: endpoint.slice(0, dot), pin: endpoint.slice(dot + 1) };
}

/** Valid plans from real cards and the real board: at most 6 parts, legal pins, random passives. */
export function arbRulePlan(library: Library, maxExtraParts = 4): fc.Arbitrary<IGORPlan> {
  const board = firstBoard(library);
  const cards = [...library.partCards.values()].map((entry) => entry.card);
  const resistorCard = cards.find(isResistor);
  const mains = cards.filter((card) => card.interface.type !== "passive");
  const powered = mains.filter((card) => hasPin(card, "power"));
  if (resistorCard === undefined || powered.length === 0) {
    throw new Error("library needs a resistor card and a card with a power pin");
  }
  const railLabel = (provides: "3V3" | "5V" | "GND"): string => {
    const rail = board.power.rails.find((candidate) => candidate.provides === provides);
    if (rail === undefined) throw new Error(`board has no ${provides} rail`);
    return rail.pin;
  };
  const gpioPool = board.planner.assignment_order;
  const analogPool = board.planner.analog_pins;

  const arbChoice = (pool: IGORPartCard[]): fc.Arbitrary<Choice> =>
    fc.constantFrom(...pool).chain((card) =>
      (card.variants ?? []).length > 0
        ? fc.constantFrom(...(card.variants ?? []).map((variant) => variant.id)).map((variant): Choice => ({ card, variant }))
        : fc.constant<Choice>({ card, variant: undefined }),
    );

  return fc
    .tuple(
      arbChoice(powered),
      fc.array(arbChoice(mains), { maxLength: maxExtraParts }),
      fc.array(
        fc.record({ value: fc.constantFrom(...RESISTOR_VALUES), toRail: fc.constantFrom("3V3", "GND") }),
        { maxLength: 2 },
      ),
      fc.shuffledSubarray(gpioPool, { minLength: gpioPool.length, maxLength: gpioPool.length }),
      fc.shuffledSubarray(analogPool, { minLength: analogPool.length, maxLength: analogPool.length }),
      fc.boolean(),
      fc.array(fc.constantFrom(...RESISTOR_VALUES), { minLength: 6, maxLength: 6 }),
    )
    .map(([first, rest, extras, gpioOrder, analogOrder, wifi, ledValues]) => {
      const parts: PlanPart[] = [];
      const connections: Connection[] = [];
      const used = new Set<string>();
      const counters = new Map<string, number>();
      const nextRef = (prefix: string): string => {
        const n = (counters.get(prefix) ?? 0) + 1;
        counters.set(prefix, n);
        return `${prefix}${n}`;
      };
      const takePin = (order: readonly string[]): string | undefined => {
        const label = order.find((candidate) => !used.has(candidate));
        if (label !== undefined) used.add(label);
        return label;
      };
      const connect = (from: string, to: string): void => {
        connections.push({ from, to });
      };

      for (const { card, variant } of [first, ...rest]) {
        const pins = pinsOf(card, variant);
        const needsResistor = card.interface.type === "load" && card.interface.needs_series_resistor;
        if (parts.length + 1 + (needsResistor ? 1 : 0) > MAX_PARTS - extras.length) continue;
        const ref = nextRef(refPrefix(card));
        parts.push({ ref, part: card.id, ...(variant !== undefined ? { variant } : {}), name: card.identity.name.slice(0, 40) });
        const rail = railOf(card, variant);
        let terminals = 0;
        for (const pin of pins) {
          const here = `${ref}.${pin.id}`;
          const free = (order: readonly string[]): string | undefined => takePin(order);
          switch (pin.role) {
            case "power":
              connect(here, `board.${railLabel(rail ?? "3V3")}`);
              break;
            case "ground":
            case "cathode":
              connect(here, `board.${railLabel("GND")}`);
              break;
            case "i2c-sda":
              connect(here, `board.${board.buses.i2c.sda}`);
              break;
            case "i2c-scl":
              connect(here, `board.${board.buses.i2c.scl}`);
              break;
            case "analog-out": {
              const label = free(analogOrder);
              if (label !== undefined) connect(here, `board.${label}`);
              break;
            }
            case "terminal": {
              terminals += 1;
              if (terminals === 1) {
                const label = free(gpioOrder);
                if (label !== undefined) connect(here, `board.${label}`);
              } else connect(here, `board.${railLabel("GND")}`);
              break;
            }
            case "anode": {
              const label = free(gpioOrder);
              if (label === undefined) break;
              if (needsResistor) {
                const resistorRef = nextRef("R");
                parts.push({ ref: resistorRef, part: resistorCard.id, value: ledValues[parts.length - 1] ?? "220R", name: "Series resistor" });
                connect(`board.${label}`, `${resistorRef}.1`);
                connect(`${resistorRef}.2`, here);
              } else connect(here, `board.${label}`);
              break;
            }
            case "digital-in":
            case "digital-out":
            case "pulse-out":
            case "pwm-in":
            case "clock-in": {
              const label = free(gpioOrder);
              if (label !== undefined) connect(here, `board.${label}`);
              break;
            }
            default:
              // config, nc, bridge pins and the like stay unconnected.
              break;
          }
        }
      }
      for (const extra of extras) {
        const label = takePin(gpioOrder);
        if (label === undefined || parts.length >= MAX_PARTS) break;
        const ref = nextRef("R");
        parts.push({ ref, part: resistorCard.id, value: extra.value, name: "Extra resistor" });
        connect(`board.${label}`, `${ref}.1`);
        connect(`${ref}.2`, `board.${railLabel(extra.toRail as "3V3" | "GND")}`);
      }

      const [head, ...tail] = parts;
      const [firstConnection, ...otherConnections] = connections;
      if (head === undefined || firstConnection === undefined) throw new Error("generated plan is empty");
      return {
        igor_plan: "1.0",
        title: "Generated rule plan",
        board: board.id,
        power: { source: "usb" },
        wifi,
        parts: [head, ...tail],
        connections: [firstConnection, ...otherConnections],
        source: { kind: "human" },
      } as IGORPlan;
    });
}

export const FAULT_CLASSES = [
  "wrong-rail",
  "swapped-supply",
  "wire-one-off",
  "missing-resistor",
  "resistor-x10",
  "resistor-div10",
  "reversed-polarity",
  "outputs-tied",
  "rail-on-gpio",
] as const;

export type FaultClass = (typeof FAULT_CLASSES)[number];

export interface Fault {
  kind: FaultClass;
  /** The plan with one mutation applied. A copy; the input plan is never changed. */
  plan: IGORPlan;
  /** False when the plan has nothing this fault class can act on. The plan is then an unchanged copy. */
  applied: boolean;
}

interface FaultContext {
  plan: IGORPlan;
  library: Library;
  board: IGORBoardProfile;
  pinRole: (endpoint: string) => string | undefined;
  pinIds: (ref: string) => string[];
}

function makeContext(plan: IGORPlan, library: Library): FaultContext {
  const board = library.boardProfiles.get(plan.board)?.board ?? firstBoard(library);
  const pinsFor = (ref: string): readonly Pin[] => {
    const part = plan.parts.find((candidate) => candidate.ref === ref);
    const card = part === undefined ? undefined : library.partCards.get(part.part)?.card;
    return card === undefined ? [] : pinsOf(card, part?.variant);
  };
  return {
    plan,
    library,
    board,
    pinRole: (endpoint) => {
      const { owner, pin } = splitEndpoint(endpoint);
      return pinsFor(owner).find((candidate) => candidate.id === pin)?.role;
    },
    pinIds: (ref) => pinsFor(ref).map((pin) => pin.id),
  };
}

type Mutator = (context: FaultContext, draft: IGORPlan, pick: number) => boolean;

const pickFrom = <T>(items: readonly T[], pick: number): T | undefined => items[pick % Math.max(items.length, 1)];

const MUTATORS: Record<FaultClass, Mutator> = {
  "wrong-rail": ({ board }, draft, pick) => {
    const rail3 = board.power.rails.find((rail) => rail.provides === "3V3")?.pin;
    const rail5 = board.power.rails.find((rail) => rail.provides === "5V")?.pin;
    if (rail3 === undefined || rail5 === undefined) return false;
    const hits: Array<{ index: number; side: "from" | "to" }> = [];
    draft.connections.forEach((connection, index) => {
      for (const side of ["from", "to"] as const) {
        if (connection[side] === `board.${rail3}` || connection[side] === `board.${rail5}`) hits.push({ index, side });
      }
    });
    const hit = pickFrom(hits, pick);
    const connection = hit === undefined ? undefined : draft.connections[hit.index];
    if (hit === undefined || connection === undefined) return false;
    connection[hit.side] = connection[hit.side] === `board.${rail3}` ? `board.${rail5}` : `board.${rail3}`;
    return true;
  },
  "swapped-supply": (context, draft, pick) => {
    const pairs: Array<[Connection, Connection]> = [];
    for (const part of draft.parts) {
      const mine = draft.connections.filter((c) => c.from.startsWith(`${part.ref}.`) || c.to.startsWith(`${part.ref}.`));
      const partSide = (c: Connection): string => (c.from.startsWith(`${part.ref}.`) ? c.from : c.to);
      const power = mine.find((c) => context.pinRole(partSide(c)) === "power");
      const ground = mine.find((c) => context.pinRole(partSide(c)) === "ground");
      if (power !== undefined && ground !== undefined) pairs.push([power, ground]);
    }
    const pair = pickFrom(pairs, pick);
    if (pair === undefined) return false;
    const [power, ground] = pair;
    const boardEnd = (c: Connection): "from" | "to" => (c.from.startsWith("board.") ? "from" : "to");
    const powerSide = boardEnd(power);
    const groundSide = boardEnd(ground);
    const powerBoard = power[powerSide];
    power[powerSide] = ground[groundSide];
    ground[groundSide] = powerBoard;
    return true;
  },
  "wire-one-off": (context, draft, pick) => {
    const hits: Array<{ connection: Connection; side: "from" | "to" }> = [];
    for (const connection of draft.connections) {
      for (const side of ["from", "to"] as const) {
        const { owner } = splitEndpoint(connection[side]);
        if (owner !== "board" && context.pinIds(owner).length > 1) hits.push({ connection, side });
      }
    }
    const hit = pickFrom(hits, pick);
    if (hit === undefined) return false;
    const { owner, pin } = splitEndpoint(hit.connection[hit.side]);
    const ids = context.pinIds(owner);
    const at = ids.indexOf(pin);
    const next = ids[(at + 1) % ids.length];
    if (at < 0 || next === undefined || next === pin) return false;
    hit.connection[hit.side] = `${owner}.${next}`;
    return true;
  },
  "missing-resistor": (context, draft, pick) => {
    const resistors = draft.parts.filter((part) => {
      const card = context.library.partCards.get(part.part)?.card;
      return card !== undefined && isResistor(card);
    });
    const resistor = pickFrom(resistors, pick);
    if (resistor === undefined) return false;
    const other = (pin: string): string | undefined => {
      const connection = draft.connections.find((c) => c.from === `${resistor.ref}.${pin}` || c.to === `${resistor.ref}.${pin}`);
      if (connection === undefined) return undefined;
      return connection.from === `${resistor.ref}.${pin}` ? connection.to : connection.from;
    };
    const a = other("1");
    const b = other("2");
    if (a === undefined || b === undefined || a === b) return false;
    draft.connections = draft.connections.filter((c) => !c.from.startsWith(`${resistor.ref}.`) && !c.to.startsWith(`${resistor.ref}.`)) as IGORPlan["connections"];
    draft.connections.push({ from: a, to: b });
    draft.parts = draft.parts.filter((part) => part.ref !== resistor.ref) as IGORPlan["parts"];
    return true;
  },
  "resistor-x10": (_context, draft, pick) => scaleResistor(draft, pick, 10),
  "resistor-div10": (_context, draft, pick) => scaleResistor(draft, pick, 0.1),
  "reversed-polarity": (context, draft, pick) => {
    const candidates = draft.parts.filter((part) => {
      const roles = draft.connections
        .flatMap((c) => [c.from, c.to])
        .filter((endpoint) => endpoint.startsWith(`${part.ref}.`))
        .map((endpoint) => context.pinRole(endpoint));
      return roles.includes("anode") && roles.includes("cathode");
    });
    const part = pickFrom(candidates, pick);
    if (part === undefined) return false;
    const pins = context.pinIds(part.ref);
    const idOf = (role: string): string | undefined => pins.find((id) => context.pinRole(`${part.ref}.${id}`) === role);
    const anode = idOf("anode");
    const cathode = idOf("cathode");
    if (anode === undefined || cathode === undefined) return false;
    const swap = (endpoint: string): string =>
      endpoint === `${part.ref}.${anode}` ? `${part.ref}.${cathode}` : endpoint === `${part.ref}.${cathode}` ? `${part.ref}.${anode}` : endpoint;
    for (const connection of draft.connections) {
      connection.from = swap(connection.from);
      connection.to = swap(connection.to);
    }
    return true;
  },
  "outputs-tied": (context, draft, pick) => {
    const outputs = new Map<string, string>();
    for (const endpoint of draft.connections.flatMap((c) => [c.from, c.to])) {
      const { owner } = splitEndpoint(endpoint);
      const role = context.pinRole(endpoint);
      if (owner !== "board" && (role === "digital-out" || role === "pulse-out" || role === "analog-out") && !outputs.has(owner)) {
        outputs.set(owner, endpoint);
      }
    }
    const ends = [...outputs.values()];
    if (ends.length < 2) return false;
    const a = ends[pick % ends.length];
    const b = ends[(pick + 1) % ends.length];
    if (a === undefined || b === undefined || a === b) return false;
    draft.connections.push({ from: a, to: b });
    return true;
  },
  "rail-on-gpio": ({ board }, draft, pick) => {
    const rail5 = board.power.rails.find((rail) => rail.provides === "5V")?.pin;
    const gpio = new Set(board.pins.filter((pin) => pin.kind === "gpio").map((pin) => `board.${pin.label}`));
    const targets = draft.connections.flatMap((c) => [c.from, c.to]).filter((endpoint) => gpio.has(endpoint));
    const target = pickFrom(targets, pick);
    if (rail5 === undefined || target === undefined) return false;
    draft.connections.push({ from: `board.${rail5}`, to: target });
    return true;
  },
};

function scaleResistor(draft: IGORPlan, pick: number, factor: number): boolean {
  const valued = draft.parts.filter((part) => part.value !== undefined && parseValue(part.value).ok);
  const part = pickFrom(valued, pick);
  const parsed = part?.value === undefined ? undefined : parseValue(part.value);
  if (part === undefined || parsed === undefined || !parsed.ok || parsed.value.unit !== "ohm") return false;
  part.value = formatValue({ value: Math.round(parsed.value.value * factor * 1000) / 1000, unit: "ohm" });
  return true;
}

/** Applies one fault class to a copy of the plan. Pure. */
export function applyFault(plan: IGORPlan, kind: FaultClass, pick: number, library: Library): Fault {
  const draft = structuredClone(plan);
  const applied = MUTATORS[kind](makeContext(plan, library), draft, pick);
  return { kind, plan: applied ? draft : structuredClone(plan), applied };
}

/** One mutation per fault class, chosen among the classes the plan can take. */
export function arbFault(plan: IGORPlan, library: Library = loadRealLibrary().library): fc.Arbitrary<Fault> {
  const kinds = FAULT_CLASSES.filter((kind) => applyFault(plan, kind, 0, library).applied);
  const choices = kinds.length > 0 ? kinds : FAULT_CLASSES;
  return fc
    .tuple(fc.constantFrom(...choices), fc.nat(1000))
    .map(([kind, pick]) => applyFault(plan, kind, pick, library));
}

export interface Tolerance {
  r_top_ohm: number;
  r_bottom_ohm: number;
  tolerance_pct: 1 | 2 | 5 | 10;
  rail_min_v: number;
  rail_max_v: number;
  limit_v: number;
}

/** Resistor values, tolerances and rail ranges for the worst-case properties. */
export function arbTolerance(): fc.Arbitrary<Tolerance> {
  return fc
    .record({
      r_top_ohm: fc.integer({ min: 100, max: 100000 }),
      r_bottom_ohm: fc.integer({ min: 100, max: 100000 }),
      tolerance_pct: fc.constantFrom(1 as const, 2 as const, 5 as const, 10 as const),
      rail_min_tenths: fc.integer({ min: 30, max: 50 }),
      rail_span_tenths: fc.integer({ min: 0, max: 10 }),
      limit_tenths: fc.integer({ min: 30, max: 40 }),
    })
    .map(({ rail_min_tenths, rail_span_tenths, limit_tenths, ...rest }) => ({
      ...rest,
      rail_min_v: rail_min_tenths / 10,
      rail_max_v: (rail_min_tenths + rail_span_tenths) / 10,
      limit_v: limit_tenths / 10,
    }));
}

const CODES = ["GEN_A", "GEN_B", "GEN_C"] as const;

/** Small libraries: the real data plus generated recipes with overlapping targets, priorities and facts. */
export function arbRecipeLibrary(base: Library = loadRealLibrary().library): fc.Arbitrary<Library> {
  const cardIds = [...base.partCards.keys()];
  const arbWhen: fc.Arbitrary<IGORRecipe["when"]> = fc.oneof(
    fc.constant<IGORRecipe["when"]>({ always: true }),
    fc.constantFrom("i2c", "digital", "analog", "load", "pulse").map((type): IGORRecipe["when"] => ({ fact: "card.interface.type", op: "eq", value: type })),
    fc.boolean().map((value): IGORRecipe["when"] => ({ fact: "plan.wifi", op: "eq", value })),
    fc.constantFrom("3V3", "5V", "none").map((value): IGORRecipe["when"] => ({ fact: "part.supply_rail", op: "eq", value })),
    fc.constantFrom("3V3", "5V").map((value): IGORRecipe["when"] => ({ not: { fact: "part.supply_rail", op: "eq", value } })),
  );
  const arbAction: fc.Arbitrary<IGORRecipe["actions"][number]> = fc.oneof(
    fc
      .tuple(fc.constantFrom("blocker", "warning", "info"), fc.constantFrom(...CODES))
      .map(([severity, code]) => ({ do: "raise" as const, severity, code, message: `Generated ${code}.` })),
    fc
      .tuple(fc.constantFrom("3V3", "5V"), fc.constantFrom(...CODES))
      .map(([rail, code]) => ({ do: "require-supply" as const, rail, code, message: `Generated supply ${code}.` })),
  );
  const arbGenerated = (index: number): fc.Arbitrary<IGORRecipe> =>
    fc
      .record({
        parts: fc.uniqueArray(fc.constantFrom(...cardIds), { minLength: 1, maxLength: 3 }),
        priority: fc.constantFrom(50, 100, 100, 200),
        when: arbWhen,
        actions: fc.array(arbAction, { minLength: 1, maxLength: 3 }),
        trust: arbTrust,
      })
      .map(({ parts, priority, when, actions, trust }) => {
        const [part, ...otherParts] = parts;
        const [action, ...otherActions] = actions;
        if (part === undefined || action === undefined) throw new Error("empty generated recipe");
        return {
          schema_version: "1.0",
          id: `generated-${index}`,
          title: `Generated recipe ${index}`,
          applies_to: { parts: [part, ...otherParts] },
          priority,
          when,
          actions: [action, ...otherActions],
          explain: { why: "Generated for a property test.", source: "none" },
          tests: [{ name: "generated", given: {}, expect: {} }],
          trust,
        } as IGORRecipe;
      });
  return fc.integer({ min: 0, max: 4 }).chain((count) =>
    fc.tuple(...Array.from({ length: count }, (_, index) => arbGenerated(index))).map((generated) => {
      const recipes = new Map(base.recipes);
      for (const recipe of generated) recipes.set(recipe.id, { fileName: `${recipe.id}.json`, recipe });
      return { ...base, recipes } as Library;
    }),
  );
}
