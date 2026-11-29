/**
 * Analog output rules (Requirement 10). Pin legality (an ADC-capable pin, 10.1)
 * belongs to the pin rules. Here:
 *
 * - ANALOG_OVER_RANGE: the highest output, at the rail the card is powered from and
 *   at every corner, is above the 3.3 V rail's maximum. A null `out_max_v_at_5v` on
 *   the 5 V rail means the rail maximum (10.3). A ratiometric output scales with the
 *   supply. An imported card's claims are ignored (rail maximum), as in `conservative.ts`.
 *   The fix moves the card to the 3.3 V rail when its supply range fits, otherwise it
 *   inserts a divider that the analyzer has checked at every corner. When the fix does
 *   not pass the analyzer, no fix is offered.
 * - ADC_CLIPPING: the output range reaches outside the board's usable ADC range.
 *
 * The `powered` and `self-test` gates of 10.5 and the widened expectation of 10.4
 * are produced by the gate rules.
 */
import { formatValue, parseValue } from "../../parts";
import type { BoardPin, IGORPartCard, Pin } from "../../parts";
import { cardView } from "../conservative";
import { FIX_DEFAULTS } from "../defaults";
import { buildMoveFix } from "../fixes/chooser";
import { interval, REPORT_DECIMALS, roundMaxUp, roundMinDown } from "../interval";
import type { Interval } from "../interval";
import { netOf } from "../netlist";
import { defaultSeverity } from "../problems";
import type { ProblemCode } from "../problems";
import type { NodeKey, ResolvedConnection, ResolvedPart, ResolvedPlan } from "../resolve";
import type { Model, Rule } from "../runner";
import type { ConstraintReport, Fix, Net, Problem } from "../types";
import { assumedFieldProblems, evaluateConstraint, resistorRange } from "../worst-case";
import type { AssumedField } from "../worst-case";
import { isResistorCard, resistorTolerance } from "./levels";
import { railRange } from "./supply";
import type { Range, RailName } from "./supply";

export const ANALOG_RULE_ID = "analog";

const BOARD_PREFIX = "board:";
const PART_PREFIX = "part:";
const MV_PER_V = 1000;

type AnalogInterface = Extract<IGORPartCard["interface"], { type: "analog" }>;

function compareText(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

function volts(v: number): string {
  return String(roundMaxUp(v, REPORT_DECIMALS));
}

function fitsSupply(
  supply: NonNullable<IGORPartCard["electrical"]["supply"]>,
  range: Range,
): boolean {
  const upper = supply.abs_max_v === null ? supply.max_v : Math.min(supply.max_v, supply.abs_max_v);
  return range.max_v <= upper && range.min_v >= supply.min_v;
}

class AnalogChecker {
  readonly problems: Problem[] = [];
  readonly constraints: ConstraintReport[] = [];
  private readonly lookup: ReadonlyMap<NodeKey, Net>;
  private readonly boardByLabel = new Map<string, BoardPin>();
  private readonly usedRefs = new Set<string>();

  constructor(
    private readonly resolved: ResolvedPlan,
    nets: readonly Net[],
    private readonly model: Model,
  ) {
    this.lookup = netOf({ nets: [...nets] });
    for (const pin of resolved.board.pins) this.boardByLabel.set(pin.label, pin);
    for (const part of resolved.parts) this.usedRefs.add(part.ref);
  }

  run(): void {
    for (const part of this.resolved.parts) {
      const card = part.card;
      if (card === null || !this.usable(part)) continue;
      if (card.interface.type === "passive") {
        for (const pin of part.pins) {
          if (pin.role === "analog-out") this.checkPassiveDivider(part, card, pin);
        }
        continue;
      }
      if (card.interface.type !== "analog") continue;
      for (const pin of part.pins) {
        if (pin.role === "analog-out") this.checkPin(part, card, card.interface, pin);
      }
    }
  }

  /**
   * A passive card (a potentiometer) whose pin with role analog-out is a divider tap. The tap
   * cannot go above the highest rail on the card's terminal pins, so the worst case is that
   * rail's maximum from the board profile. The fix moves a terminal from a rail above the limit
   * to the 3.3 V rail.
   */
  private checkPassiveDivider(part: ResolvedPart, card: IGORPartCard, pin: Pin): void {
    const net = this.lookup.get(`${PART_PREFIX}${part.ref}.${pin.id}`);
    if (net === undefined) return;
    const board = this.resolved.board;
    const pins = this.boardPinsOf(net);
    if (pins.length === 0) return;
    const rail3 = railRange(board, this.resolved.plan, "3V3");
    const limit = rail3 === null ? board.gpio_electrical.abs_max_v : rail3.max_v;
    let high = 0;
    let top: { key: string; name: RailName } | null = null;
    for (const t of part.pins) {
      if (t.role !== "terminal") continue;
      const key = `${PART_PREFIX}${part.ref}.${t.id}`;
      const tnet = this.lookup.get(key);
      const name: RailName | null =
        tnet?.klass === "supply-3v3" ? "3V3" : tnet?.klass === "supply-5v" ? "5V" : null;
      if (name === null) continue;
      const range = railRange(board, this.resolved.plan, name);
      if (range === null) continue;
      if (range.max_v > high) {
        high = range.max_v;
        top = { key, name };
      }
    }
    if (top === null) return;
    const spec = {
      id: `analog:range:${part.ref}.${pin.id}`,
      kind: "safety" as const,
      ref: part.ref,
      quantities: [{ name: "out_v", range: interval(0, high) }],
      evaluate: (c: { [q: string]: number }): number => c.out_v,
      direction: "max" as const,
      limit,
      unit: "V" as const,
      code: "ANALOG_OVER_RANGE",
      rule: ANALOG_RULE_ID,
      what: `the voltage on ${pins[0].label}`,
      assumed: [],
    };
    const ev = evaluateConstraint(spec);
    this.constraints.push(ev.report);
    if (!ev.violated) return;
    const lowLabel = this.railLabel("3V3");
    const highLabel = this.railLabel(top.name);
    let fix: Fix | null = null;
    if (lowLabel !== null && highLabel !== null && rail3 !== null && rail3.max_v <= limit) {
      const move = buildMoveFix(this.resolved, highLabel, lowLabel, new Set([top.key]), `rail:${top.name}`);
      if (move !== null) {
        fix = { ...move, id: `analog-3v3:${part.ref}`, summary: `Wire the high end of ${part.ref} to ${lowLabel}.` };
      }
    }
    this.add("ANALOG_OVER_RANGE", {
      refs: [part.ref],
      endpoints: [`${part.ref}.${pin.id}`, ...pins.map((p) => `board.${p.label}`)],
      message: `${part.ref} can send up to ${volts(ev.report.worst)} V to ${pins[0].label}, above the ${volts(limit)} V that this board's 3.3 V rail can reach, and 5 V on this pin can destroy the ESP32.${fix === null ? " Put its high end on 3.3 V." : " Wire its high end to 3.3 V instead."}`,
      reason: `The wiper can reach the highest rail on its ends, ${volts(ev.report.worst)} V, above ${volts(limit)} V.`,
      fix,
      dataFrom: cardView(card).imported ? [card.id] : undefined,
    });
  }

  private usable(part: ResolvedPart): boolean {
    if (part.card === null) return false;
    if (part.variantId === null) return true;
    return (part.card.variants ?? []).some((v) => v.id === part.variantId);
  }

  private boardPinsOf(net: Net): BoardPin[] {
    const out: BoardPin[] = [];
    for (const member of net.members) {
      if (!member.startsWith(BOARD_PREFIX)) continue;
      const pin = this.boardByLabel.get(member.slice(BOARD_PREFIX.length));
      if (pin !== undefined && pin.kind !== "ground") out.push(pin);
    }
    return out;
  }

  private railLabel(provides: string): string | null {
    const rail = this.resolved.board.power.rails.find((r) => r.provides === provides);
    return rail === undefined ? null : rail.pin;
  }

  private supplyOf(part: ResolvedPart): { name: RailName; known: boolean; keys: string[] } {
    const keys: string[] = [];
    let name: RailName | null = null;
    for (const pin of part.pins) {
      if (pin.role !== "power" || pin.direction === "out") continue;
      const net = this.lookup.get(`${PART_PREFIX}${part.ref}.${pin.id}`);
      const found: RailName | null =
        net?.klass === "supply-3v3" ? "3V3" : net?.klass === "supply-5v" ? "5V" : null;
      if (found === null) continue;
      keys.push(`${PART_PREFIX}${part.ref}.${pin.id}`);
      if (name === null || found === "5V") name = found;
    }
    // Fail closed: a part with no known rail is treated as powered from the highest one.
    return { name: name ?? "5V", known: name !== null, keys };
  }

  private highestOutput(
    card: IGORPartCard,
    iface: AnalogInterface,
    rail: RailName,
    range: Range,
  ): { high: number; assumed: string | null } {
    if (cardView(card).imported) return { high: range.max_v, assumed: null };
    if (rail === "5V") {
      const claim = iface.out_max_v_at_5v;
      return claim === null || claim === undefined
        ? { high: range.max_v, assumed: "interface.out_max_v_at_5v" }
        : { high: claim, assumed: null };
    }
    const supply = card.electrical.supply;
    if (iface.ratiometric === true && supply !== null && supply.typ_v > 0) {
      return { high: (iface.out_max_v * range.max_v) / supply.typ_v, assumed: null };
    }
    return { high: iface.out_max_v, assumed: null };
  }

  private connection(a: string, b: string): ResolvedConnection | null {
    for (const c of this.resolved.connections) {
      if (c.from === null || c.to === null) continue;
      if ((c.from.key === a && c.to.key === b) || (c.from.key === b && c.to.key === a)) return c;
    }
    return null;
  }

  private checkPin(part: ResolvedPart, card: IGORPartCard, iface: AnalogInterface, pin: Pin): void {
    const key = `${PART_PREFIX}${part.ref}.${pin.id}`;
    const net = this.lookup.get(key);
    if (net === undefined) return;
    const board = this.resolved.board;
    const supply = this.supplyOf(part);
    const range = railRange(board, this.resolved.plan, supply.name);
    if (range === null) return;
    const out = this.highestOutput(card, iface, supply.name, range);
    const level: Interval = interval(Math.min(iface.out_min_v, out.high), Math.max(iface.out_min_v, out.high));
    const assumed: AssumedField[] =
      out.assumed === null ? [] : [{ field: out.assumed, value: "the supply rail maximum", ref: part.ref }];

    // Where the signal reaches a board pin: directly, or through a resistor (divider).
    let boardPins = this.boardPinsOf(net);
    let ratio: ReturnType<AnalogChecker["dividerOnLine"]> = null;
    if (boardPins.length === 0) {
      ratio = this.dividerOnLine(net);
      if (ratio === null) return;
      boardPins = ratio.boardPins;
    }
    const pins = boardPins;
    const rail3 = railRange(board, this.resolved.plan, "3V3");
    const limit = rail3 === null ? board.gpio_electrical.abs_max_v : rail3.max_v;
    const endpoints = [`${part.ref}.${pin.id}`, ...pins.map((p) => `board.${p.label}`)];
    const refs = [part.ref, ...(ratio?.refs ?? [])];
    const quantities = [{ name: "out_v", range: level }];
    const allAssumed = [...assumed, ...(ratio?.assumed ?? [])];
    let evaluate = (c: { [q: string]: number }): number => c.out_v;
    if (ratio !== null) {
      quantities.push({ name: "top_ohm", range: ratio.top }, { name: "bottom_ohm", range: ratio.bottom });
      evaluate = (c) => (c.out_v * c.bottom_ohm) / (c.top_ohm + c.bottom_ohm);
    }
    const spec = {
      id: `analog:range:${part.ref}.${pin.id}`,
      kind: "safety" as const,
      ref: part.ref,
      quantities,
      evaluate,
      direction: "max" as const,
      limit,
      unit: "V" as const,
      code: "ANALOG_OVER_RANGE",
      rule: ANALOG_RULE_ID,
      what: `the voltage on ${pins[0].label}`,
      assumed: allAssumed,
    };
    const ev = evaluateConstraint(spec);
    this.constraints.push(ev.report);
    this.problems.push(...assumedFieldProblems(spec));

    if (ev.violated) {
      const fix = ratio === null ? this.overRangeFix(part, card, pin, pins[0], level, supply) : null;
      const how =
        fix === null
          ? " Use a 3.3 V supply for it, or add a resistor divider."
          : fix.ops[0].op === "move-end"
            ? " Power it from 3.3 V instead."
            : " Add a divider between them.";
      this.add("ANALOG_OVER_RANGE", {
        refs,
        endpoints,
        message: `${part.ref} can send up to ${volts(ev.report.worst)} V to ${pins[0].label}, above the ${volts(limit)} V that this board's 3.3 V rail can reach, and 5 V on this pin can destroy the ESP32.${how}`,
        reason: `Highest analog output ${volts(ev.report.worst)} V at corner ${JSON.stringify(ev.report.corner)} is above ${volts(limit)} V.`,
        fix,
        dataFrom: cardView(card).imported ? [card.id] : undefined,
      });
    }

    // 10.4: the range reaches outside what the ADC can read.
    const adc = board.gpio_electrical.adc;
    const lowUsable = adc.usable_min_mv / MV_PER_V;
    const highUsable = adc.usable_max_mv / MV_PER_V;
    const lowest = ratio === null ? level.min : (level.min * ratio.bottom.min) / (ratio.top.max + ratio.bottom.min);
    const highest = ratio === null ? level.max : ev.report.worst;
    if (lowest < lowUsable || highest > highUsable) {
      this.add("ADC_CLIPPING", {
        refs,
        endpoints,
        message: `${part.ref} can swing from ${volts(roundMinDown(lowest, REPORT_DECIMALS))} V to ${volts(highest)} V, but the board only reads ${volts(lowUsable)} to ${volts(highUsable)} V well. Readings near the ends will flatten.`,
        reason: `Output interval [${volts(lowest)}, ${volts(highest)}] V extends outside the usable ADC range [${volts(lowUsable)}, ${volts(highUsable)}] V.`,
      });
    }
  }

  /** A resistor that links the signal net to a net with a board pin, and the resistor from there to ground. */
  dividerOnLine(net: Net):
    | {
        top: Interval;
        bottom: Interval;
        refs: string[];
        assumed: AssumedField[];
        boardPins: BoardPin[];
      }
    | null {
    interface R {
      part: ResolvedPart;
      other: Net;
      ohms: number;
      tol: number | null;
    }
    const resistorsAt = (here: Net): R[] => {
      const found: R[] = [];
      for (const part of this.resolved.parts) {
        const card = part.card;
        if (card === null || !this.usable(part) || !isResistorCard(card) || part.pins.length !== 2) continue;
        const parsed = part.entry.value === undefined ? null : parseValue(part.entry.value);
        if (parsed === null || !parsed.ok || parsed.value.unit !== "ohm") continue;
        const a = this.lookup.get(`${PART_PREFIX}${part.ref}.${part.pins[0].id}`);
        const b = this.lookup.get(`${PART_PREFIX}${part.ref}.${part.pins[1].id}`);
        if (a === undefined || b === undefined || a === b) continue;
        if (a === here) found.push({ part, other: b, ohms: parsed.value.value, tol: resistorTolerance(part) });
        else if (b === here) found.push({ part, other: a, ohms: parsed.value.value, tol: resistorTolerance(part) });
      }
      return found;
    };
    for (const top of resistorsAt(net)) {
      const boardPins = this.boardPinsOf(top.other);
      if (boardPins.length === 0) continue;
      const bottom = resistorsAt(top.other).find((r) => r.part !== top.part && r.other.klass === "ground");
      if (bottom === undefined) continue;
      const rt = resistorRange(top.ohms, top.tol);
      const rb = resistorRange(bottom.ohms, bottom.tol);
      const assumed: AssumedField[] = [];
      if (rt.assumed) assumed.push({ field: "interface.tolerance_pct", value: "10 %", ref: top.part.ref });
      if (rb.assumed) assumed.push({ field: "interface.tolerance_pct", value: "10 %", ref: bottom.part.ref });
      return {
        top: rt.range,
        bottom: rb.range,
        refs: [top.part.ref, bottom.part.ref],
        assumed,
        boardPins,
      };
    }
    return null;
  }

  private overRangeFix(
    part: ResolvedPart,
    card: IGORPartCard,
    pin: Pin,
    board: BoardPin,
    level: Interval,
    supply: { name: RailName; known: boolean; keys: string[] },
  ): Fix | null {
    // 1. Power the card from 3.3 V when its supply range fits and its output then stays in range.
    const low = railRange(this.resolved.board, this.resolved.plan, "3V3");
    const lowLabel = this.railLabel("3V3");
    const highLabel = this.railLabel(supply.name);
    const cardSupply = card.electrical.supply;
    const iface = card.interface as AnalogInterface;
    if (
      supply.known &&
      supply.name !== "3V3" &&
      low !== null &&
      lowLabel !== null &&
      highLabel !== null &&
      cardSupply !== null &&
      fitsSupply(cardSupply, low)
    ) {
      const after = this.highestOutput(card, iface, "3V3", low).high;
      if (after <= low.max_v) {
        const move = buildMoveFix(this.resolved, highLabel, lowLabel, new Set(supply.keys), `rail:${supply.name}`);
        if (move !== null) {
          return { ...move, id: `analog-3v3:${part.ref}`, summary: `Power ${part.ref} from ${lowLabel}.` };
        }
      }
    }

    // 2. A divider, checked at every corner before it is offered.
    const resistor = this.resistorCard();
    const ground = this.railLabel("GND");
    const refs = this.freshRefs(2);
    const connection = this.connection(`${PART_PREFIX}${part.ref}.${pin.id}`, `${BOARD_PREFIX}${board.label}`);
    if (resistor === null || ground === null || refs === null || connection === null) return null;
    const tol = resistor.interface.type === "passive" ? (resistor.interface.tolerance_pct ?? null) : null;
    const vetted = evaluateConstraint({
      id: "analog:vet:divider",
      kind: "safety",
      quantities: [
        { name: "out_v", range: level },
        { name: "top_ohm", range: resistorRange(FIX_DEFAULTS.divider_top_ohm, tol).range },
        { name: "bottom_ohm", range: resistorRange(FIX_DEFAULTS.divider_bottom_ohm, tol).range },
      ],
      evaluate: (c) => (c.out_v * c.bottom_ohm) / (c.top_ohm + c.bottom_ohm),
      direction: "max",
      limit: low === null ? this.resolved.board.gpio_electrical.abs_max_v : low.max_v,
      unit: "V",
      code: "ANALOG_OVER_RANGE",
      rule: ANALOG_RULE_ID,
      what: "the divider tap",
    });
    if (vetted.violated) return null;
    const [rt, rb] = refs;
    const topValue = formatValue({ value: FIX_DEFAULTS.divider_top_ohm, unit: "ohm" });
    const bottomValue = formatValue({ value: FIX_DEFAULTS.divider_bottom_ohm, unit: "ohm" });
    const p1 = resistor.pins[0].id;
    const p2 = resistor.pins[1].id;
    return {
      id: `analog-divider:${part.ref}.${pin.id}->${board.label}`,
      summary: `Add a ${topValue} and ${bottomValue} divider between ${part.ref} ${pin.label} and ${board.label}.`,
      ops: [
        { op: "remove-connection", connection: connection.index },
        { op: "add-part", part: { ref: rt, part: resistor.id, value: topValue, name: "Analog divider, top" } },
        { op: "add-part", part: { ref: rb, part: resistor.id, value: bottomValue, name: "Analog divider, bottom" } },
        { op: "add-connection", from: `${part.ref}.${pin.id}`, to: `${rt}.${p1}` },
        { op: "add-connection", from: `${rt}.${p2}`, to: `board.${board.label}` },
        { op: "add-connection", from: `${rt}.${p2}`, to: `${rb}.${p1}` },
        { op: "add-connection", from: `${rb}.${p2}`, to: `board.${ground}` },
      ],
    };
  }

  private freshRefs(count: number): string[] | null {
    const out: string[] = [];
    for (let n = 1; n < 100 && out.length < count; n++) {
      const ref = `R${String(n)}`;
      if (!this.usedRefs.has(ref)) out.push(ref);
    }
    return out.length === count ? out : null;
  }

  private resistorCard(): IGORPartCard | null {
    const library = this.model.context.library;
    for (const id of [...library.partCards.keys()].sort(compareText)) {
      const card = library.partCards.get(id)?.card;
      if (card !== undefined && isResistorCard(card) && card.pins.length === 2) return card;
    }
    return null;
  }

  private add(
    code: ProblemCode,
    parts: {
      refs: string[];
      endpoints: string[];
      message: string;
      reason: string;
      fix?: Fix | null;
      dataFrom?: string[];
    },
  ): void {
    const problem: Problem = {
      code,
      severity: defaultSeverity(code),
      refs: [...new Set(parts.refs)].sort(compareText),
      endpoints: [...new Set(parts.endpoints)].sort(compareText),
      message: parts.message,
      reason: parts.reason,
      rule: ANALOG_RULE_ID,
      fix: parts.fix ?? null,
    };
    if (parts.dataFrom !== undefined) problem.dataFrom = parts.dataFrom;
    this.problems.push(problem);
  }
}

export const analogRule: Rule = {
  id: ANALOG_RULE_ID,
  run(model: Model) {
    const resolved = model.resolution?.resolved ?? null;
    const netlist = model.netlist;
    if (resolved === null || netlist === null) return {};
    const checker = new AnalogChecker(resolved, netlist.nets, model);
    checker.run();
    return { problems: checker.problems, constraints: checker.constraints };
  },
};
