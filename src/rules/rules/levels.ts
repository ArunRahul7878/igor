/**
 * Signal level rules (Requirement 7). Every limit comes from the board profile
 * (`gpio_electrical`, rails) or from a part card, and every card level is read
 * through the conservative view: an unknown output level means the supplying
 * rail's maximum (5 V on VIN), unknown 5 V tolerance means not tolerant, and an
 * imported card's claims are ignored.
 *
 * - LEVEL_5V_ON_3V3: a source can put more than `abs_max_v` on a board pin, directly,
 *   through a series resistor, or through a resistor divider (evaluated at every corner).
 * - OUTPUT_CONFLICT: two push-pull outputs on one net.
 * - LEVEL_TOO_LOW: the board's output-high level is below a card input's minimum.
 * - PULLUP_TO_5V: a pull-up resistor from a board pin net to a rail above `abs_max_v`.
 *
 * Fixes (a divider, a level shifter, a moved pull-up) are offered only when the
 * worst-case analyzer finds every safety constraint of the fixed circuit satisfied.
 * Fail closed: when no safe fix can be built, the blocker stays without a fix.
 */
import { formatValue, parseValue } from "../../parts";
import type { BoardPin, IGORBoardProfile, IGORPartCard, Library, Pin } from "../../parts";
import { cardView } from "../conservative";
import type { RailRange } from "../conservative";
import { FIX_DEFAULTS } from "../defaults";
import { netOf } from "../netlist";
import { defaultSeverity } from "../problems";
import type { ProblemCode } from "../problems";
import { interval, roundMaxUp, REPORT_DECIMALS } from "../interval";
import type { Interval } from "../interval";
import type { NodeKey, ResolvedConnection, ResolvedPart, ResolvedPlan } from "../resolve";
import type { Model, Rule } from "../runner";
import type { Fix, Net, PatchOp, Problem, Severity, ConstraintReport } from "../types";
import {
  assumedFieldProblems,
  evaluateConstraint,
  resistorRange,
} from "../worst-case";
import type { AssumedField, ConstraintSpec } from "../worst-case";
import type { Quantity } from "../corners";
import { railRange } from "./supply";
import type { RailName } from "./supply";

export const LEVELS_RULE_ID = "levels";

const BOARD_PREFIX = "board:";
const PART_PREFIX = "part:";
const MV_PER_V = 1000;

/** Roles of a card pin that drives a board pin with a logic level. */
const LEVEL_OUTPUT_ROLES: readonly string[] = ["digital-out", "pulse-out", "uart-tx"];
/** Roles that count for the "two outputs tied together" check. */
const CONFLICT_ROLES: readonly string[] = [...LEVEL_OUTPUT_ROLES, "analog-out"];
/** Roles of a card pin that reads a logic level. */
const LEVEL_INPUT_ROLES: readonly string[] = ["digital-in", "pwm-in", "clock-in", "uart-rx"];
/** Schema enum values of `passive_kind` (a kind of part, not a card id) that act as resistors. */
const RESISTOR_KINDS: readonly string[] = ["resistor"];
/** Output types that only pull down; the high level comes from a pull-up. */
const PULLED_TYPES: readonly string[] = ["open-collector", "switch-to-gnd"];

interface PartPinRef {
  part: ResolvedPart;
  card: IGORPartCard;
  pin: Pin;
}

interface ResistorAt {
  part: ResolvedPart;
  /** Pin of the resistor that is in the net being looked at. */
  here: Pin;
  /** The other pin and the net it is in. */
  other: Pin;
  otherNet: Net;
  ohms: number;
  tolerancePct: number | null;
}

function compareText(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

function volts(v: number): string {
  return String(roundMaxUp(v, REPORT_DECIMALS));
}

function endpointOf(pp: PartPinRef): string {
  return `${pp.part.ref}.${pp.pin.id}`;
}

function outputTypeOf(card: IGORPartCard): string | null {
  const iface = card.interface;
  return iface.type === "digital" || iface.type === "pulse" ? iface.output_type : null;
}

function railNameOf(net: Net): RailName | null {
  if (net.klass === "supply-3v3") return "3V3";
  if (net.klass === "supply-5v") return "5V";
  return null;
}

/** Tolerance of a resistor card for the chosen (or default) variant, or null when the card gives none. */
export function resistorTolerance(part: ResolvedPart): number | null {
  const card = part.card;
  if (card === null || card.interface.type !== "passive") return null;
  const variants = card.variants ?? [];
  const chosen =
    part.variantId === null
      ? variants.find((v) => v.default === true)
      : variants.find((v) => v.id === part.variantId);
  const override = (chosen?.interface as { tolerance_pct?: unknown } | undefined)?.tolerance_pct;
  if (typeof override === "number") return override;
  return card.interface.tolerance_pct ?? null;
}

export function isResistorCard(card: IGORPartCard): boolean {
  return (
    card.interface.type === "passive" &&
    RESISTOR_KINDS.includes(card.interface.passive_kind) &&
    card.interface.value_required === true
  );
}

class LevelChecker {
  readonly problems: Problem[] = [];
  readonly constraints: ConstraintReport[] = [];
  private readonly seen = new Set<string>();
  private readonly lookup: ReadonlyMap<NodeKey, Net>;
  private readonly byRef = new Map<string, ResolvedPart>();
  private readonly boardByLabel = new Map<string, BoardPin>();
  private readonly board: IGORBoardProfile;
  private readonly usedRefs = new Set<string>();

  constructor(
    private readonly resolved: ResolvedPlan,
    private readonly netlistNets: readonly Net[],
    private readonly library: Library,
  ) {
    this.board = resolved.board;
    this.lookup = netOf({ nets: [...netlistNets] });
    for (const part of resolved.parts) {
      this.byRef.set(part.ref, part);
      this.usedRefs.add(part.ref);
    }
    for (const pin of this.board.pins) this.boardByLabel.set(pin.label, pin);
  }

  run(): void {
    for (const net of this.netlistNets) this.checkNet(net);
  }

  // -------------------------------------------------------------------------
  // Lookups
  // -------------------------------------------------------------------------

  private usable(part: ResolvedPart): boolean {
    if (part.card === null) return false;
    if (part.variantId === null) return true;
    return (part.card.variants ?? []).some((v) => v.id === part.variantId);
  }

  private partPinOf(key: NodeKey): PartPinRef | null {
    if (!key.startsWith(PART_PREFIX)) return null;
    const text = key.slice(PART_PREFIX.length);
    const dot = text.indexOf(".");
    if (dot < 0) return null;
    const part = this.byRef.get(text.slice(0, dot));
    if (part === undefined || !this.usable(part) || part.card === null) return null;
    const pin = part.pins.find((p) => p.id === text.slice(dot + 1));
    return pin === undefined ? null : { part, card: part.card, pin };
  }

  private partPinsOf(net: Net): PartPinRef[] {
    const out: PartPinRef[] = [];
    for (const member of net.members) {
      const pp = this.partPinOf(member);
      if (pp !== null) out.push(pp);
    }
    return out;
  }

  private boardPinsOf(net: Net): BoardPin[] {
    const out: BoardPin[] = [];
    for (const member of net.members) {
      if (!member.startsWith(BOARD_PREFIX)) continue;
      const pin = this.boardByLabel.get(member.slice(BOARD_PREFIX.length));
      if (pin !== undefined) out.push(pin);
    }
    return out;
  }

  private boardEndpoints(pins: readonly BoardPin[]): string[] {
    return pins.map((p) => `board.${p.label}`);
  }

  private railLabel(provides: string): string | null {
    const rail = this.board.power.rails.find((r) => r.provides === provides);
    return rail === undefined ? null : rail.pin;
  }

  /** Rail (and its range) that powers a part. Unknown means the highest rail the board has. */
  private supplyOf(part: ResolvedPart): { name: RailName | null; range: RailRange } {
    let best: { name: RailName; range: RailRange } | null = null;
    for (const pin of part.pins) {
      if (pin.role !== "power" || pin.direction === "out") continue;
      const net = this.lookup.get(`${PART_PREFIX}${part.ref}.${pin.id}`);
      const name = net === undefined ? null : railNameOf(net);
      if (name === null) continue;
      const range = railRange(this.board, this.resolved.plan, name);
      if (range === null) continue;
      if (best === null || range.max_v > best.range.max_v) best = { name, range };
    }
    if (best !== null) return best;
    const names: RailName[] = ["3V3", "5V"];
    for (const name of names) {
      const range = railRange(this.board, this.resolved.plan, name);
      if (range === null) continue;
      if (best === null || range.max_v > best.range.max_v) best = { name, range };
    }
    if (best !== null) return { name: null, range: best.range };
    const usb = this.board.power.usb;
    return { name: null, range: { min_v: usb.min_v, max_v: usb.max_v } };
  }

  private resistorsAt(net: Net): ResistorAt[] {
    const out: ResistorAt[] = [];
    for (const part of this.resolved.parts) {
      const card = part.card;
      if (card === null || !this.usable(part) || !isResistorCard(card)) continue;
      if (part.pins.length !== 2) continue;
      const parsed = part.entry.value === undefined ? null : parseValue(part.entry.value);
      if (parsed === null || !parsed.ok || parsed.value.unit !== "ohm") continue;
      for (let i = 0; i < part.pins.length; i++) {
        const here = part.pins[i];
        const other = part.pins[part.pins.length - 1 - i];
        const hereNet = this.lookup.get(`${PART_PREFIX}${part.ref}.${here.id}`);
        const otherNet = this.lookup.get(`${PART_PREFIX}${part.ref}.${other.id}`);
        if (hereNet !== net || otherNet === undefined || otherNet === net) continue;
        out.push({
          part,
          here,
          other,
          otherNet,
          ohms: parsed.value.value,
          tolerancePct: resistorTolerance(part),
        });
      }
    }
    return out;
  }

  private levelSources(net: Net): PartPinRef[] {
    return this.partPinsOf(net).filter(
      (pp) =>
        (pp.pin.direction === "out" || pp.pin.direction === "bidir") &&
        LEVEL_OUTPUT_ROLES.includes(pp.pin.role),
    );
  }

  /** True when the output only pulls down and an external pull-up sets its high level. */
  private isPulledBy(src: PartPinRef, net: Net): boolean {
    const type = outputTypeOf(src.card);
    if (type === null || !PULLED_TYPES.includes(type)) return false;
    if (cardView(src.card).imported) return false;
    return this.resistorsAt(net).some((r) => railNameOf(r.otherNet) !== null);
  }

  // -------------------------------------------------------------------------
  // Problem plumbing
  // -------------------------------------------------------------------------

  private add(
    code: ProblemCode,
    parts: {
      severity?: Severity;
      refs?: string[];
      endpoints: string[];
      message: string;
      reason: string;
      fix?: Fix | null;
      dataFrom?: string[];
    },
  ): void {
    const endpoints = [...parts.endpoints].sort(compareText);
    const key = `${code}|${endpoints.join(",")}`;
    if (this.seen.has(key)) return;
    this.seen.add(key);
    const problem: Problem = {
      code,
      severity: parts.severity ?? defaultSeverity(code),
      refs: [...new Set(parts.refs ?? [])].sort(compareText),
      endpoints,
      message: parts.message,
      reason: parts.reason,
      rule: LEVELS_RULE_ID,
      fix: parts.fix ?? null,
    };
    if (parts.dataFrom !== undefined && parts.dataFrom.length > 0) {
      problem.dataFrom = [...new Set(parts.dataFrom)].sort(compareText);
    }
    this.problems.push(problem);
  }

  private dataFrom(...pps: PartPinRef[]): string[] {
    return pps.filter((pp) => cardView(pp.card).imported).map((pp) => pp.card.id);
  }

  // -------------------------------------------------------------------------
  // Checks per net
  // -------------------------------------------------------------------------

  private checkNet(net: Net): void {
    const boardPins = this.boardPinsOf(net).filter((p) => p.kind !== "ground");
    const abs = this.board.gpio_electrical.abs_max_v;

    if (net.klass === "ground") return;

    if (net.klass !== "signal") {
      // A board signal pin wired straight to a rail.
      const name = railNameOf(net);
      const range = name === null ? null : railRange(this.board, this.resolved.plan, name);
      if (boardPins.length > 0 && range !== null) {
        this.checkRailOnPin(net, boardPins, range, abs);
      }
      return;
    }

    this.checkConflict(net);
    this.checkCardInputs(net);
    if (boardPins.length === 0) return;

    const resistors = this.resistorsAt(net);
    for (const src of this.levelSources(net)) {
      if (this.isPulledBy(src, net)) continue;
      this.checkDirect(boardPins, src);
    }
    this.checkSeries(boardPins, resistors);
    this.checkPullups(net, boardPins, resistors, abs);
    this.checkTooLow(net, boardPins);
  }

  private checkRailOnPin(net: Net, boardPins: BoardPin[], range: RailRange, abs: number): void {
    const spec: ConstraintSpec = {
      id: `levels:rail:${net.name}:${boardPins.map((p) => p.label).sort(compareText).join("+")}`,
      kind: "safety",
      quantities: [{ name: "rail_v", range: interval(range.min_v, range.max_v) }],
      evaluate: (c) => c.rail_v,
      direction: "max",
      limit: abs,
      unit: "V",
      code: "LEVEL_5V_ON_3V3",
      rule: LEVELS_RULE_ID,
      what: `the voltage on ${boardPins[0].label}`,
    };
    const ev = evaluateConstraint(spec);
    this.constraints.push(ev.report);
    if (!ev.violated) return;
    this.add("LEVEL_5V_ON_3V3", {
      endpoints: this.boardEndpoints(boardPins),
      message: `${boardPins[0].label} is wired to the ${net.name} rail, which can reach ${volts(ev.report.worst)} V. 5 V on this pin can destroy the ESP32, so wire it to a signal instead.`,
      reason: `The net holds a board signal pin and the ${net.name} rail with maximum ${volts(ev.report.worst)} V, above ${volts(abs)} V.`,
    });
  }

  /** Two push-pull outputs on one net (7.7). */
  private checkConflict(net: Net): void {
    const outs = this.partPinsOf(net).filter((pp) => {
      if (pp.pin.direction !== "out" || !CONFLICT_ROLES.includes(pp.pin.role)) return false;
      const type = outputTypeOf(pp.card);
      return type === null || !PULLED_TYPES.includes(type);
    });
    if (outs.length < 2) return;
    const names = outs.map((pp) => `${pp.part.ref} pin ${pp.pin.label}`);
    this.add("OUTPUT_CONFLICT", {
      refs: outs.map((pp) => pp.part.ref),
      endpoints: outs.map(endpointOf),
      message: `${names.join(" and ")} both drive the same wire. Two outputs fighting can damage both, so keep only one of them on this wire.`,
      reason: `${String(outs.length)} push-pull outputs share one net.`,
      dataFrom: this.dataFrom(...outs),
    });
  }

  /** A card output into a card input with no 5 V tolerance (7.6). */
  private checkCardInputs(net: Net): void {
    const pins = this.partPinsOf(net);
    const sources = pins.filter(
      (pp) =>
        (pp.pin.direction === "out" || pp.pin.direction === "bidir") &&
        LEVEL_OUTPUT_ROLES.includes(pp.pin.role) &&
        !this.isPulledBy(pp, net),
    );
    for (const input of pins) {
      if (input.pin.direction !== "in" || !LEVEL_INPUT_ROLES.includes(input.pin.role)) continue;
      const inView = cardView(input.card);
      if (inView.tolerant5v()) continue;
      const inSupply = this.supplyOf(input.part);
      for (const src of sources) {
        if (src.part === input.part) continue;
        const level = this.outputLevel(src);
        if (level.range.max <= inSupply.range.max_v) continue;
        this.add("LEVEL_5V_ON_3V3", {
          refs: [src.part.ref, input.part.ref],
          endpoints: [endpointOf(src), endpointOf(input)],
          message: `${src.part.ref} pin ${src.pin.label} can send up to ${volts(level.range.max)} V into ${input.part.ref} pin ${input.pin.label}, which is only safe up to ${volts(inSupply.range.max_v)} V. That can destroy ${input.part.ref}.`,
          reason: `Output maximum ${volts(level.range.max)} V is above the ${volts(inSupply.range.max_v)} V of the input's supply, and the input is not known to tolerate 5 V.`,
          dataFrom: this.dataFrom(src, input),
        });
      }
    }
  }

  private outputLevel(src: PartPinRef): { range: Interval; assumed: AssumedField[] } {
    const supply = this.supplyOf(src.part);
    const view = cardView(src.card);
    const range = view.outputHighMaxV(supply.range) ?? interval(supply.range.min_v, supply.range.max_v);
    const assumed: AssumedField[] = view
      .assumedFields()
      .filter((f) => f.endsWith("output_high_max_v"))
      .map((field) => ({ field, value: "the supply rail maximum", ref: src.part.ref }));
    return { range, assumed };
  }

  /** A source on the same net as a board pin (7.1, 7.2, 7.3, 7.5). */
  private checkDirect(boardPins: BoardPin[], src: PartPinRef): void {
    const abs = this.board.gpio_electrical.abs_max_v;
    const level = this.outputLevel(src);
    const spec: ConstraintSpec = {
      id: `levels:direct:${endpointOf(src)}:${boardPins.map((p) => p.label).sort(compareText).join("+")}`,
      kind: "safety",
      ref: src.part.ref,
      quantities: [{ name: "out_v", range: level.range }],
      evaluate: (c) => c.out_v,
      direction: "max",
      limit: abs,
      unit: "V",
      code: "LEVEL_5V_ON_3V3",
      rule: LEVELS_RULE_ID,
      what: `the voltage on ${boardPins[0].label}`,
      assumed: level.assumed,
    };
    const ev = evaluateConstraint(spec);
    this.constraints.push(ev.report);
    this.problems.push(...assumedFieldProblems(spec));
    if (!ev.violated) return;

    const board = boardPins[0];
    const connection = this.directConnection(src, board);
    const type = outputTypeOf(src.card);
    const shifter =
      src.pin.direction === "bidir" || (type !== null && PULLED_TYPES.includes(type));
    let fix: Fix | null = null;
    if (connection !== null) {
      fix = shifter
        ? this.shifterFix(connection, src, board, this.supplyOf(src.part).name)
        : this.dividerFix(connection, src, board, level.range);
    }
    const fixText =
      fix === null
        ? "Use a level shifter or a resistor divider so the pin sees 3.3 V at most."
        : shifter
          ? "Add a level shifter between them."
          : "Add a 2.2 k and 3.3 k divider between them.";
    this.add("LEVEL_5V_ON_3V3", {
      refs: [src.part.ref],
      endpoints: [endpointOf(src), ...this.boardEndpoints(boardPins)],
      message: `${src.part.ref} pin ${src.pin.label} can send up to ${volts(ev.report.worst)} V to ${board.label}, which takes ${volts(abs)} V at most, and 5 V on this pin can destroy the ESP32. ${fixText}`,
      reason: `Highest output ${volts(ev.report.worst)} V (rail maximum when the card gives none) is above the pin's absolute maximum ${volts(abs)} V.`,
      fix,
      dataFrom: this.dataFrom(src),
    });
  }

  private directConnection(src: PartPinRef, board: BoardPin): ResolvedConnection | null {
    const a = `${PART_PREFIX}${endpointOf(src)}`;
    const b = `${BOARD_PREFIX}${board.label}`;
    for (const c of this.resolved.connections) {
      if (c.from === null || c.to === null) continue;
      if (
        (c.from.key === a && c.to.key === b) ||
        (c.from.key === b && c.to.key === a)
      ) {
        return c;
      }
    }
    return null;
  }

  /** A source reaching a board pin through a resistor: a divider, or a bare series resistor (7.4). */
  private checkSeries(boardPins: BoardPin[], resistors: ResistorAt[]): void {
    const abs = this.board.gpio_electrical.abs_max_v;
    const vih = this.board.gpio_electrical.vih_min_v;
    for (const top of resistors) {
      if (top.otherNet.klass !== "signal") continue;
      const sources = this.levelSources(top.otherNet).filter((s) => !this.isPulledBy(s, top.otherNet));
      if (sources.length === 0) continue;
      const bottom = resistors.find(
        (r) => r !== top && r.otherNet.klass === "ground" && r.part !== top.part,
      );
      for (const src of sources) {
        const level = this.outputLevel(src);
        const endpoints = [endpointOf(src), ...this.boardEndpoints(boardPins)];
        const refs = [src.part.ref, top.part.ref, ...(bottom === undefined ? [] : [bottom.part.ref])];
        if (bottom === undefined) {
          // No resistor to ground: nothing divides the level.
          const spec: ConstraintSpec = {
            id: `levels:series:${endpointOf(src)}:${top.part.ref}`,
            kind: "safety",
            ref: src.part.ref,
            quantities: [{ name: "out_v", range: level.range }],
            evaluate: (c) => c.out_v,
            direction: "max",
            limit: abs,
            unit: "V",
            code: "LEVEL_5V_ON_3V3",
            rule: LEVELS_RULE_ID,
            what: `the voltage on ${boardPins[0].label}`,
            assumed: level.assumed,
          };
          const ev = evaluateConstraint(spec);
          this.constraints.push(ev.report);
          this.problems.push(...assumedFieldProblems(spec));
          if (ev.violated) {
            this.add("LEVEL_5V_ON_3V3", {
              refs,
              endpoints,
              message: `${src.part.ref} pin ${src.pin.label} can send up to ${volts(ev.report.worst)} V to ${boardPins[0].label} through ${top.part.ref}, and a resistor alone does not lower it. 5 V on this pin can destroy the ESP32.`,
              reason: `${top.part.ref} is in series and no resistor goes to ground, so the pin can see the full output level.`,
              dataFrom: this.dataFrom(src),
            });
          }
          continue;
        }

        const rt = resistorRange(top.ohms, top.tolerancePct);
        const rb = resistorRange(bottom.ohms, bottom.tolerancePct);
        const topName = `${top.part.ref}_ohm`;
        const bottomName = `${bottom.part.ref}_ohm`;
        const quantities: Quantity[] = [
          { name: "out_v", range: level.range },
          { name: topName, range: rt.range },
          { name: bottomName, range: rb.range },
        ];
        const assumed: AssumedField[] = [...level.assumed];
        if (rt.assumed) {
          assumed.push({ field: "interface.tolerance_pct", value: "10 %", ref: top.part.ref });
        }
        if (rb.assumed) {
          assumed.push({ field: "interface.tolerance_pct", value: "10 %", ref: bottom.part.ref });
        }
        const tap = (c: { [q: string]: number }): number =>
          (c.out_v * c[bottomName]) / (c[topName] + c[bottomName]);
        const common = {
          ref: src.part.ref,
          quantities,
          evaluate: tap,
          unit: "V" as const,
          rule: LEVELS_RULE_ID,
          what: `the voltage on ${boardPins[0].label}`,
          refs,
          endpoints,
          assumed,
        };
        const safety = evaluateConstraint({
          ...common,
          id: `levels:tap:${top.part.ref}:${bottom.part.ref}:max`,
          kind: "safety",
          direction: "max",
          limit: abs,
          code: "LEVEL_5V_ON_3V3",
        });
        const function_ = evaluateConstraint({
          ...common,
          id: `levels:tap:${top.part.ref}:${bottom.part.ref}:min`,
          kind: "function",
          direction: "min",
          limit: vih,
          code: "LEVEL_TOO_LOW",
          widenHint: "Use 1 % resistors to widen it.",
        });
        this.constraints.push(safety.report, function_.report);
        this.problems.push(...assumedFieldProblems({ ...common, assumed }));
        if (safety.violated) {
          this.add("LEVEL_5V_ON_3V3", {
            refs,
            endpoints,
            message: `With ${top.part.ref} and ${bottom.part.ref} as a divider, ${boardPins[0].label} can still see ${volts(safety.report.worst)} V, above its ${volts(abs)} V limit. 5 V on this pin can destroy the ESP32, so change the resistor values.`,
            reason: `Divider tap worst case ${volts(safety.report.worst)} V at corner ${JSON.stringify(safety.report.corner)} is above ${volts(abs)} V.`,
            dataFrom: this.dataFrom(src),
          });
        }
        if (function_.violated) {
          this.add("LEVEL_TOO_LOW", {
            refs,
            endpoints,
            message: `With ${top.part.ref} and ${bottom.part.ref} as a divider, ${boardPins[0].label} can fall to ${volts(function_.report.worst)} V, short of the ${volts(vih)} V the board needs to read a high. The signal may be missed at the worst case.`,
            reason: `Divider tap minimum ${volts(function_.report.worst)} V is below ${volts(vih)} V.`,
            dataFrom: this.dataFrom(src),
          });
        } else {
          for (const p of function_.problems) {
            if (p.code !== "MARGIN_TIGHT") continue;
            this.add("MARGIN_TIGHT", {
              refs,
              endpoints,
              message: p.message,
              reason: p.reason,
              dataFrom: this.dataFrom(src),
            });
          }
        }
      }
    }
  }

  /** A pull-up from a board pin's net to a rail above the pin's maximum (7.9). */
  private checkPullups(
    net: Net,
    boardPins: BoardPin[],
    resistors: ResistorAt[],
    abs: number,
  ): void {
    for (const r of resistors) {
      const name = railNameOf(r.otherNet);
      if (name === null) continue;
      const range = railRange(this.board, this.resolved.plan, name);
      if (range === null) continue;
      const spec: ConstraintSpec = {
        id: `levels:pullup:${r.part.ref}`,
        kind: "safety",
        ref: r.part.ref,
        quantities: [{ name: "rail_v", range: interval(range.min_v, range.max_v) }],
        evaluate: (c) => c.rail_v,
        direction: "max",
        limit: abs,
        unit: "V",
        code: "PULLUP_TO_5V",
        rule: LEVELS_RULE_ID,
        what: `the voltage on ${boardPins[0].label}`,
      };
      const ev = evaluateConstraint(spec);
      this.constraints.push(ev.report);
      if (!ev.violated) continue;
      const fix = this.pullupFix(r, name, abs);
      this.add("PULLUP_TO_5V", {
        refs: [r.part.ref],
        endpoints: [`${r.part.ref}.${r.here.id}`, ...this.boardEndpoints(boardPins)],
        message: `${r.part.ref} pulls ${boardPins[0].label} up to the ${r.otherNet.name} rail, which can reach ${volts(ev.report.worst)} V, and 5 V on this pin can destroy the ESP32.${fix === null ? " Pull it up to 3.3 V instead." : ` Move it to ${this.railLabel("3V3") ?? "3.3 V"}.`}`,
        reason: `A pull-up goes to the ${r.otherNet.name} rail, maximum ${volts(ev.report.worst)} V, above ${volts(abs)} V.`,
        fix,
      });
    }
  }

  private pullupFix(r: ResistorAt, from: RailName, abs: number): Fix | null {
    const lowLabel = this.railLabel("3V3");
    if (lowLabel === null || from === "3V3") return null;
    const low = railRange(this.board, this.resolved.plan, "3V3");
    if (low === null || low.max_v > abs) return null;
    const resistorKey = `${PART_PREFIX}${r.part.ref}.${r.other.id}`;
    const ops: PatchOp[] = [];
    for (const c of this.resolved.connections) {
      if (c.from === null || c.to === null) continue;
      if (c.from.key === resistorKey && c.to.kind === "rail" && c.to.key === `rail:${from}`) {
        ops.push({ op: "move-end", connection: c.index, end: "to", to: `board.${lowLabel}` });
      } else if (c.to.key === resistorKey && c.from.kind === "rail" && c.from.key === `rail:${from}`) {
        ops.push({ op: "move-end", connection: c.index, end: "from", to: `board.${lowLabel}` });
      }
    }
    if (ops.length === 0) return null;
    return {
      id: `pullup:${r.part.ref}->${lowLabel}`,
      summary: `Move the pull-up ${r.part.ref} to ${lowLabel}.`,
      ops,
    };
  }

  /** A board pin that drives a card input too weakly (7.8). */
  private checkTooLow(net: Net, boardPins: BoardPin[]): void {
    const voh = this.board.gpio_electrical.voh_min_v;
    for (const input of this.partPinsOf(net)) {
      if (input.pin.direction !== "in" && input.pin.direction !== "bidir") continue;
      if (!LEVEL_INPUT_ROLES.includes(input.pin.role)) continue;
      const need = input.card.electrical.logic.input_high_min_v;
      if (need === null || need === undefined) continue;
      const ev = evaluateConstraint({
        id: `levels:high:${endpointOf(input)}`,
        kind: "function",
        ref: input.part.ref,
        quantities: [],
        evaluate: () => voh,
        direction: "min",
        limit: need,
        unit: "V",
        code: "LEVEL_TOO_LOW",
        rule: LEVELS_RULE_ID,
        what: `the high level at ${input.part.ref} pin ${input.pin.label}`,
      });
      this.constraints.push(ev.report);
      if (!ev.violated) continue;
      const board = boardPins[0];
      const connection = this.directConnection(input, board);
      const fix =
        connection === null
          ? null
          : this.shifterFix(connection, input, board, this.supplyOf(input.part).name);
      const shortBy = roundMaxUp(-ev.report.margin * MV_PER_V, REPORT_DECIMALS);
      this.add("LEVEL_TOO_LOW", {
        refs: [input.part.ref],
        endpoints: [endpointOf(input), ...this.boardEndpoints(boardPins)],
        message: `${board.label} gives at least ${volts(voh)} V when high, but ${input.part.ref} pin ${input.pin.label} needs ${volts(need)} V, so it can be ${String(shortBy)} mV short.${fix === null ? "" : " Add a level shifter between them."}`,
        reason: `Board output-high minimum ${volts(voh)} V is below the card's input_high_min_v ${volts(need)} V.`,
        fix,
        dataFrom: this.dataFrom(input),
      });
    }
  }

  // -------------------------------------------------------------------------
  // Fixes
  // -------------------------------------------------------------------------

  private freshRefs(prefix: string, count: number): string[] | null {
    const out: string[] = [];
    for (let n = 1; n < 100 && out.length < count; n++) {
      const ref = `${prefix}${String(n)}`;
      if (this.usedRefs.has(ref) || out.includes(ref)) continue;
      out.push(ref);
    }
    return out.length === count ? out : null;
  }

  /** The first card in the library that can stand in as a resistor, by interface and not by id. */
  private resistorCard(): IGORPartCard | null {
    const ids = [...this.library.partCards.keys()].sort(compareText);
    for (const id of ids) {
      const card = this.library.partCards.get(id)?.card;
      if (card !== undefined && isResistorCard(card) && card.pins.length === 2) return card;
    }
    return null;
  }

  private groundLabel(): string | null {
    return this.railLabel("GND");
  }

  private dividerFix(
    connection: ResolvedConnection,
    src: PartPinRef,
    board: BoardPin,
    level: Interval,
  ): Fix | null {
    const card = this.resistorCard();
    const ground = this.groundLabel();
    const refs = this.freshRefs("R", 2);
    if (card === null || ground === null || refs === null) return null;
    const topOhm = FIX_DEFAULTS.divider_top_ohm;
    const bottomOhm = FIX_DEFAULTS.divider_bottom_ohm;

    // Vet the divider with the analyzer before offering it.
    const tol = resistorRange(topOhm, card.interface.type === "passive" ? card.interface.tolerance_pct : null);
    const vetted = evaluateConstraint({
      id: "levels:vet:divider",
      kind: "safety",
      quantities: [
        { name: "out_v", range: level },
        { name: "top_ohm", range: tol.range },
        { name: "bottom_ohm", range: resistorRange(bottomOhm, card.interface.type === "passive" ? card.interface.tolerance_pct : null).range },
      ],
      evaluate: (c) => (c.out_v * c.bottom_ohm) / (c.top_ohm + c.bottom_ohm),
      direction: "max",
      limit: this.board.gpio_electrical.abs_max_v,
      unit: "V",
      code: "LEVEL_5V_ON_3V3",
      rule: LEVELS_RULE_ID,
      what: "the divider tap",
    });
    if (vetted.violated) return null;

    const [rt, rb] = refs;
    const p1 = card.pins[0].id;
    const p2 = card.pins[1].id;
    const topValue = formatValue({ value: topOhm, unit: "ohm" });
    const bottomValue = formatValue({ value: bottomOhm, unit: "ohm" });
    const boardEnd = `board.${board.label}`;
    return {
      id: `divider:${endpointOf(src)}->${board.label}`,
      summary: `Add a ${topValue} and ${bottomValue} divider between ${src.part.ref} ${src.pin.label} and ${board.label}.`,
      ops: [
        { op: "remove-connection", connection: connection.index },
        { op: "add-part", part: { ref: rt, part: card.id, value: topValue, name: "Level divider, top" } },
        { op: "add-part", part: { ref: rb, part: card.id, value: bottomValue, name: "Level divider, bottom" } },
        { op: "add-connection", from: endpointOf(src), to: `${rt}.${p1}` },
        { op: "add-connection", from: `${rt}.${p2}`, to: boardEnd },
        { op: "add-connection", from: `${rt}.${p2}`, to: `${rb}.${p1}` },
        { op: "add-connection", from: `${rb}.${p2}`, to: `board.${ground}` },
      ],
    };
  }

  /**
   * Level shifter fix. The shifter card is found by its pin structure (see
   * `shifterPins`), never by name or id. No such card: no fix.
   */
  private shifterFix(
    connection: ResolvedConnection,
    highSide: PartPinRef,
    board: BoardPin,
    highRail: RailName | null,
  ): Fix | null {
    const card = this.shifterCard();
    const refs = this.freshRefs("U", 1);
    const lowLabel = this.railLabel("3V3");
    const highLabel = this.railLabel(highRail ?? "5V");
    const ground = this.groundLabel();
    if (card === null || refs === null || lowLabel === null || highLabel === null || ground === null) {
      return null;
    }
    const sides = shifterPins(card);
    if (sides === null) return null;
    const { lv, hv, gnd, lv1, hv1 } = sides;
    const ref = refs[0];
    return {
      id: `shifter:${endpointOf(highSide)}->${board.label}`,
      summary: `Add a level shifter between ${highSide.part.ref} ${highSide.pin.label} and ${board.label}.`,
      ops: [
        { op: "remove-connection", connection: connection.index },
        { op: "add-part", part: { ref, part: card.id, name: "Level shifter" } },
        { op: "add-connection", from: endpointOf(highSide), to: `${ref}.${hv1.id}` },
        { op: "add-connection", from: `${ref}.${lv1.id}`, to: `board.${board.label}` },
        { op: "add-connection", from: `${ref}.${lv.id}`, to: `board.${lowLabel}` },
        { op: "add-connection", from: `${ref}.${hv.id}`, to: `board.${highLabel}` },
        { op: "add-connection", from: `${ref}.${gnd.id}`, to: `board.${ground}` },
      ],
    };
  }

  private shifterCard(): IGORPartCard | null {
    const ids = [...this.library.partCards.keys()].sort(compareText);
    for (const id of ids) {
      const card = this.library.partCards.get(id)?.card;
      if (card !== undefined && shifterPins(card) !== null) return card;
    }
    return null;
  }
}

/**
 * Recognises a bidirectional level-shifter card by its pins, not by name or id:
 * exactly two power inputs, one ground and exactly two bidirectional signal pins.
 * Low and high sides are told apart by the printed label prefix (LV / HV), which
 * is the marking every such module carries. Null when the card does not fit.
 */
function shifterPins(
  card: IGORPartCard,
): { lv: Pin; hv: Pin; gnd: Pin; lv1: Pin; hv1: Pin } | null {
  const powers = card.pins.filter((p) => p.role === "power" && p.direction !== "out");
  const grounds = card.pins.filter((p) => p.role === "ground");
  const signals = card.pins.filter((p) => p.direction === "bidir");
  if (powers.length !== 2 || grounds.length !== 1 || signals.length !== 2) return null;
  const side = (pins: Pin[], prefix: string): Pin | undefined =>
    pins.find((p) => p.label.toLowerCase().startsWith(prefix));
  const lv = side(powers, "lv");
  const hv = side(powers, "hv");
  const lv1 = side(signals, "lv");
  const hv1 = side(signals, "hv");
  if (lv === undefined || hv === undefined || lv1 === undefined || hv1 === undefined) return null;
  return { lv, hv, gnd: grounds[0], lv1, hv1 };
}

function runLevels(model: Model): { problems: Problem[]; constraints: ConstraintReport[] } {
  const resolved = model.resolution?.resolved ?? null;
  const netlist = model.netlist;
  if (resolved === null || netlist === null) return { problems: [], constraints: [] };
  const checker = new LevelChecker(resolved, netlist.nets, model.context.library);
  checker.run();
  return { problems: checker.problems, constraints: checker.constraints };
}

export const levelsRule: Rule = {
  id: LEVELS_RULE_ID,
  run(model: Model) {
    return runLevels(model);
  },
};
