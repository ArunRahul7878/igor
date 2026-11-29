/**
 * Load rules (Requirement 8, criteria 8.2 to 8.8).
 *
 * - SERIES_RESISTOR_MISSING: a card with `needs_series_resistor` has no resistor in
 *   series, or the resistor lets more than `design_limit_ma` through at some corner.
 *   Current is evaluated at every corner: highest driving voltage, lowest forward
 *   voltage, lowest resistor value (8.3).
 * - LED_TOO_DIM: the lowest current at any corner is below the dim threshold (8.4).
 * - LOAD_NEEDS_DRIVER: a load that needs a driver, or draws more than the per-pin
 *   design limit, sits directly on a board pin (8.5).
 * - FLYBACK_MISSING: an inductive load with no diode across it (8.6).
 * - BULK_CAP_MISSING: a card with `surge` has too little capacitance across its supply (8.7).
 * - SURGE_ABOVE_BUDGET: a surge peak above the budget of the rail that feeds the part (8.8).
 *
 * Every limit comes from the board profile or a card. Default fix values come from
 * `defaults.ts` and are offered only after the analyzer finds the fixed circuit safe.
 * A fix needs a card of the right kind in the library (found by interface, never by id);
 * without one the blocker stays without a fix. Missing data fails closed.
 */
import { formatValue, parseValue } from "../../parts";
import type { BoardPin, IGORBoardProfile, IGORPartCard, Library, Pin } from "../../parts";
import { ANALYSIS_THRESHOLDS, FIX_DEFAULTS } from "../defaults";
import { interval, REPORT_DECIMALS, roundMaxUp, roundMinDown } from "../interval";
import type { Interval } from "../interval";
import { netOf } from "../netlist";
import { defaultSeverity } from "../problems";
import type { ProblemCode } from "../problems";
import type { NodeKey, ResolvedConnection, ResolvedPart, ResolvedPlan } from "../resolve";
import type { Model, Rule } from "../runner";
import type { ConstraintReport, Fix, Net, PatchOp, Problem, Severity } from "../types";
import { assumedFieldProblems, evaluateConstraint, resistorRange } from "../worst-case";
import type { AssumedField, ConstraintSpec } from "../worst-case";
import { isResistorCard, resistorTolerance } from "./levels";
import { pinLimitPhrase, pinLimitSentence, railBudgetPhrase } from "../limits";
import { railRange } from "./supply";
import type { RailName } from "./supply";

export const LOADS_RULE_ID = "loads";

const BOARD_PREFIX = "board:";
const PART_PREFIX = "part:";
const MA_PER_A = 1000;
const MILLI = 1000;
const PCT = 100;
/** Resistor values offered by a fix are rounded up to a multiple of this many ohms. */
const FIX_ROUND_OHM = 10;

type LoadInterface = Extract<IGORPartCard["interface"], { type: "load" }>;

interface PartPinRef {
  part: ResolvedPart;
  card: IGORPartCard;
  pin: Pin;
}

interface TwoPin {
  part: ResolvedPart;
  card: IGORPartCard;
  /** Net of each of the two pins, in card pin order. */
  nets: [Net, Net];
  /** Parsed value in the base unit, or null. */
  value: number | null;
}

function compareText(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

function num(v: number): string {
  return String(roundMaxUp(v, REPORT_DECIMALS));
}

function railNameOf(net: Net): RailName | null {
  if (net.klass === "supply-3v3") return "3V3";
  if (net.klass === "supply-5v") return "5V";
  return null;
}

function passiveKind(card: IGORPartCard): string | null {
  return card.interface.type === "passive" ? card.interface.passive_kind : null;
}

class LoadChecker {
  readonly problems: Problem[] = [];
  readonly constraints: ConstraintReport[] = [];
  private readonly seen = new Set<string>();
  private readonly lookup: ReadonlyMap<NodeKey, Net>;
  private readonly board: IGORBoardProfile;
  private readonly boardByLabel = new Map<string, BoardPin>();
  private readonly usedRefs = new Set<string>();

  constructor(
    private readonly resolved: ResolvedPlan,
    private readonly nets: readonly Net[],
    private readonly library: Library,
  ) {
    this.board = resolved.board;
    this.lookup = netOf({ nets: [...nets] });
    for (const pin of this.board.pins) this.boardByLabel.set(pin.label, pin);
    for (const part of resolved.parts) this.usedRefs.add(part.ref);
  }

  run(): void {
    // Sorted by ref so fresh refs in fixes (C1, C2) do not depend on the order of the plan.
    const parts = [...this.resolved.parts].sort((a, b) => compareText(a.ref, b.ref));
    for (const part of parts) {
      if (!this.usable(part) || part.card === null) continue;
      const load = this.loadOf(part);
      if (load !== null) {
        if (load.needs_series_resistor) this.checkSeriesResistor(part, part.card, load);
        this.checkNeedsDriver(part, part.card, load);
        if (load.inductive) this.checkFlyback(part, part.card, load);
      }
      const surge = part.card.electrical.surge;
      if (surge !== undefined) {
        this.checkBulkCap(part, part.card, surge);
        this.checkSurgeBudget(part, part.card, surge);
      }
    }
  }

  // -------------------------------------------------------------------------
  // Lookups
  // -------------------------------------------------------------------------

  private usable(part: ResolvedPart): boolean {
    if (part.card === null) return false;
    if (part.variantId === null) return true;
    return (part.card.variants ?? []).some((v) => v.id === part.variantId);
  }

  /** The card's load interface with the chosen variant's overrides applied. */
  private loadOf(part: ResolvedPart): LoadInterface | null {
    const card = part.card;
    if (card === null || card.interface.type !== "load") return null;
    const variants = card.variants ?? [];
    const chosen =
      part.variantId === null
        ? variants.find((v) => v.default === true)
        : variants.find((v) => v.id === part.variantId);
    const override = (chosen?.interface ?? {}) as Partial<LoadInterface>;
    return { ...card.interface, ...override, type: "load" };
  }

  private netOfPin(part: ResolvedPart, pin: Pin): Net | null {
    return this.lookup.get(`${PART_PREFIX}${part.ref}.${pin.id}`) ?? null;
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

  private partPinsOf(net: Net): PartPinRef[] {
    const out: PartPinRef[] = [];
    for (const member of net.members) {
      if (!member.startsWith(PART_PREFIX)) continue;
      const text = member.slice(PART_PREFIX.length);
      const dot = text.indexOf(".");
      if (dot < 0) continue;
      const part = this.resolved.parts.find((p) => p.ref === text.slice(0, dot));
      if (part === undefined || !this.usable(part) || part.card === null) continue;
      const pin = part.pins.find((p) => p.id === text.slice(dot + 1));
      if (pin !== undefined) out.push({ part, card: part.card, pin });
    }
    return out;
  }

  private railLabel(provides: string): string | null {
    const rail = this.board.power.rails.find((r) => r.provides === provides);
    return rail === undefined ? null : rail.pin;
  }

  private highestRailMax(): number {
    let max = this.board.gpio_electrical.vdd_v;
    for (const name of ["3V3", "5V"] as const) {
      const range = railRange(this.board, this.resolved.plan, name);
      if (range !== null && range.max_v > max) max = range.max_v;
    }
    return max;
  }

  /** Voltage a net can have as the driving (high) side. Null when nothing drives it. */
  private highSide(net: Net): Interval | null {
    const name = railNameOf(net);
    if (name !== null) {
      const range = railRange(this.board, this.resolved.plan, name);
      return range === null ? null : interval(range.min_v, range.max_v);
    }
    if (net.klass !== "signal") return null;
    const gpio = this.boardPinsOf(net).some((p) => p.kind === "gpio");
    const g = this.board.gpio_electrical;
    if (gpio) {
      const rail = railRange(this.board, this.resolved.plan, "3V3");
      return interval(g.voh_min_v, Math.max(g.vdd_v, rail === null ? g.vdd_v : rail.max_v));
    }
    const driven = this.partPinsOf(net).some(
      (pp) => pp.pin.direction === "out" || pp.pin.direction === "bidir",
    );
    return driven ? interval(g.voh_min_v, this.highestRailMax()) : null;
  }

  /** Voltage a net can have as the return (low) side. Ground and floating nets are 0 V. */
  private lowSide(net: Net): Interval {
    const name = railNameOf(net);
    if (name !== null) {
      const range = railRange(this.board, this.resolved.plan, name);
      if (range !== null) return interval(range.min_v, range.max_v);
    }
    if (net.klass === "signal") {
      const gpio = this.boardPinsOf(net).some((p) => p.kind === "gpio");
      const driven = this.partPinsOf(net).some(
        (pp) => pp.pin.direction === "out" || pp.pin.direction === "bidir",
      );
      if (gpio || driven) return interval(0, this.board.gpio_electrical.vol_max_v);
    }
    return interval(0, 0);
  }

  /** Two-pin parts of one passive kind, with the nets of their pins. */
  private twoPins(kind: string): TwoPin[] {
    const out: TwoPin[] = [];
    for (const part of this.resolved.parts) {
      const card = part.card;
      if (card === null || !this.usable(part) || passiveKind(card) !== kind) continue;
      if (part.pins.length !== 2) continue;
      const a = this.netOfPin(part, part.pins[0]);
      const b = this.netOfPin(part, part.pins[1]);
      if (a === null || b === null) continue;
      const parsed = part.entry.value === undefined ? null : parseValue(part.entry.value);
      out.push({
        part,
        card,
        nets: [a, b],
        value: parsed !== null && parsed.ok ? parsed.value.value : null,
      });
    }
    return out;
  }

  /** First two-pin card (by id order) that satisfies `test`. Found by interface, never by id. */
  private firstCard(test: (card: IGORPartCard) => boolean): IGORPartCard | null {
    const ids = [...this.library.partCards.keys()].sort(compareText);
    for (const id of ids) {
      const card = this.library.partCards.get(id)?.card;
      if (card !== undefined && card.pins.length === 2 && test(card)) return card;
    }
    return null;
  }

  private cardOfKind(kind: "diode" | "capacitor"): IGORPartCard | null {
    return this.firstCard((card) => passiveKind(card) === kind);
  }

  private freshRef(prefix: string): string | null {
    for (let n = 1; n < 100; n++) {
      const ref = `${prefix}${String(n)}`;
      if (!this.usedRefs.has(ref)) {
        this.usedRefs.add(ref);
        return ref;
      }
    }
    return null;
  }

  private add(
    code: ProblemCode,
    p: {
      severity?: Severity;
      refs: string[];
      endpoints: string[];
      message: string;
      reason: string;
      fix?: Fix | null;
      dataFrom?: string[];
    },
  ): void {
    const endpoints = [...p.endpoints].sort(compareText);
    const key = `${code}|${p.refs.join(",")}|${endpoints.join(",")}`;
    if (this.seen.has(key)) return;
    this.seen.add(key);
    const problem: Problem = {
      code,
      severity: p.severity ?? defaultSeverity(code),
      refs: [...new Set(p.refs)].sort(compareText),
      endpoints,
      message: p.message,
      reason: p.reason,
      rule: LOADS_RULE_ID,
      fix: p.fix ?? null,
    };
    if (p.dataFrom !== undefined && p.dataFrom.length > 0) problem.dataFrom = p.dataFrom;
    this.problems.push(problem);
  }

  private importedFrom(card: IGORPartCard): string[] {
    return card.trust.level === "imported" ? [card.id] : [];
  }

  // -------------------------------------------------------------------------
  // 8.2, 8.3, 8.4: LED and series resistor
  // -------------------------------------------------------------------------

  private checkSeriesResistor(part: ResolvedPart, card: IGORPartCard, load: LoadInterface): void {
    const anode = part.pins.find((p) => p.role === "anode") ?? part.pins[0];
    const cathode = part.pins.find((p) => p.role === "cathode") ?? part.pins[1];
    if (anode === undefined || cathode === undefined) return;
    const anodeNet = this.netOfPin(part, anode);
    const cathodeNet = this.netOfPin(part, cathode);
    if (anodeNet === null || cathodeNet === null || anodeNet === cathodeNet) return;
    const endpoints = [`${part.ref}.${anode.id}`, `${part.ref}.${cathode.id}`];
    const vf = load.forward_voltage_v;
    if (vf === null || vf === undefined) {
      this.add("DATA_MISSING", {
        refs: [part.ref],
        endpoints,
        message: `${card.id} has no forward voltage on its card, so IGOR cannot size the resistor for ${part.ref}. Add interface.forward_voltage_v to the card.`,
        reason: `Card ${card.id} field interface.forward_voltage_v is null.`,
        dataFrom: this.importedFrom(card),
      });
      return;
    }

    const resistors = this.twoPins("resistor");
    const sideOf = (here: Net, other: Net): { list: TwoPin[]; far: Net[] } => {
      const list: TwoPin[] = [];
      const far: Net[] = [];
      // Only a private node (no rail, no board pin) can hold a series resistor.
      if (here.klass !== "signal" || this.boardPinsOf(here).length > 0) return { list, far };
      for (const r of resistors) {
        const [a, b] = r.nets;
        const farNet = a === here ? b : b === here ? a : null;
        if (farNet === null || farNet === here || farNet === other) continue;
        list.push(r);
        far.push(farNet);
      }
      return { list, far };
    };
    const aSide = sideOf(anodeNet, cathodeNet);
    const cSide = sideOf(cathodeNet, anodeNet);

    // Driving voltage: the highest high side on the anode side. Return: the lowest low side on the cathode side.
    const highs = [anodeNet, ...aSide.far]
      .map((n) => this.highSide(n))
      .filter((r): r is Interval => r !== null);
    const lows = [cathodeNet, ...cSide.far].map((n) => this.lowSide(n));
    const present = aSide.list.length + cSide.list.length > 0;
    const dataFrom = this.importedFrom(card);
    if (highs.length === 0) return;
    const src = interval(
      Math.max(...highs.map((h) => h.min)),
      Math.max(...highs.map((h) => h.max)),
    );
    const sink = interval(
      Math.min(...lows.map((l) => l.min)),
      Math.max(...lows.map((l) => l.max)),
    );
    const vfRange = interval(vf.min, vf.max);
    const limit = this.board.gpio_electrical.design_limit_ma;

    if (!present) {
      const fix = this.resistorFix(part, card, anode, src, sink, vfRange, interval(0, 0), limit);
      this.add("SERIES_RESISTOR_MISSING", {
        refs: [part.ref],
        endpoints,
        message: `${part.ref} has no resistor in series, so it can draw far more than ${pinLimitPhrase(this.board)} and burn out, or damage the pin. ${fix === null ? "Add a resistor in series with it." : fix.summary}`,
        reason: `No resistor joins ${part.ref} to a rail or board pin.`,
        fix,
        dataFrom,
      });
      return;
    }

    const assumed: AssumedField[] = [];
    const parallel = (list: TwoPin[]): Interval => {
      if (list.length === 0) return interval(0, 0);
      let gLow = 0;
      let gHigh = 0;
      for (const r of list) {
        const value = r.value;
        if (value === null) return interval(0, Infinity);
        const tol = resistorTolerance(r.part);
        const range = resistorRange(value, tol);
        if (range.assumed) {
          assumed.push({ field: "interface.tolerance_pct", value: "10 %", ref: r.part.ref });
        }
        gLow += 1 / range.range.max;
        gHigh += 1 / range.range.min;
      }
      return interval(1 / gHigh, 1 / gLow);
    };
    const ra = parallel(aSide.list);
    const rc = parallel(cSide.list);
    const rTotal = interval(ra.min + rc.min, ra.max + rc.max);
    const common = {
      ref: part.ref,
      quantities: [
        { name: "src_v", range: src },
        { name: "sink_v", range: sink },
        { name: "vf_v", range: vfRange },
        { name: "r_ohm", range: rTotal },
      ],
      evaluate: (c: { [q: string]: number }): number =>
        ((c.src_v - c.sink_v - c.vf_v) * MA_PER_A) / c.r_ohm,
      unit: "mA" as const,
      rule: LOADS_RULE_ID,
      refs: [part.ref],
      endpoints,
      assumed,
    };
    const high = evaluateConstraint({
      ...common,
      id: `loads:led-current-max:${part.ref}`,
      kind: "safety",
      direction: "max",
      limit,
      code: "SERIES_RESISTOR_MISSING",
      what: `the current through ${part.ref}`,
    } satisfies ConstraintSpec);
    const low = evaluateConstraint({
      ...common,
      id: `loads:led-current-min:${part.ref}`,
      kind: "function",
      direction: "min",
      limit: ANALYSIS_THRESHOLDS.led_dim_ma,
      code: "LED_TOO_DIM",
      what: `the current through ${part.ref}`,
    } satisfies ConstraintSpec);
    this.constraints.push(high.report, low.report);
    this.problems.push(...assumedFieldProblems({ ...common, assumed }));

    if (high.violated) {
      let fix: Fix | null = null;
      const all = [...aSide.list, ...cSide.list];
      if (all.length === 1 && all[0].value !== null) {
        const only = all[0];
        const side = aSide.list.length === 1 ? rc : ra;
        fix = this.valueFix(only, src, sink, vfRange, side, limit);
      }
      this.add("SERIES_RESISTOR_MISSING", {
        refs: [part.ref, ...[...aSide.list, ...cSide.list].map((r) => r.part.ref)],
        endpoints,
        message: `With its resistor at the lowest tolerance, ${part.ref} can draw ${num(high.report.worst)} mA, above ${pinLimitPhrase(this.board)}, which can damage the pin and the part over time.${fix === null ? " Use a larger resistor." : ` ${fix.summary}`}`,
        reason: `Worst corner ${JSON.stringify(high.report.corner)}: highest drive voltage, lowest forward voltage, lowest resistor.`,
        fix,
        dataFrom,
      });
    }
    if (low.violated && load.load_kind === "led") {
      const bare = src.min - sink.max - vfRange.max;
      const cause =
        bare <= 0
          ? `its forward voltage can reach ${num(vfRange.max)} V, which is as much as the ${num(src.min)} V it gets. Use a red, yellow or green LED, or a higher supply.`
          : `its resistor is too large. Use a smaller resistor.`;
      this.add("LED_TOO_DIM", {
        refs: [part.ref],
        endpoints,
        message: `${part.ref} can be too dim: at the worst case only ${num(Math.max(low.report.worst, 0))} mA flows, because ${cause}`,
        reason: `Lowest current ${num(low.report.worst)} mA is below ${num(ANALYSIS_THRESHOLDS.led_dim_ma)} mA at corner ${JSON.stringify(low.report.corner)}.`,
        dataFrom,
      });
    }
  }

  /** Smallest safe resistor: the default if every corner stays within the limit, else the computed value. */
  private safeResistor(
    card: IGORPartCard,
    src: Interval,
    sink: Interval,
    vf: Interval,
    others: Interval,
    limit: number,
  ): number | null {
    const tol = card.interface.type === "passive" ? (card.interface.tolerance_pct ?? null) : null;
    const vet = (ohm: number): boolean => {
      const r = resistorRange(ohm, tol).range;
      const total = interval(r.min + others.min, r.max + others.max);
      const ev = evaluateConstraint({
        id: "loads:vet:led-resistor",
        kind: "safety",
        quantities: [
          { name: "src_v", range: src },
          { name: "sink_v", range: sink },
          { name: "vf_v", range: vf },
          { name: "r_ohm", range: total },
        ],
        evaluate: (c) => ((c.src_v - c.sink_v - c.vf_v) * MA_PER_A) / c.r_ohm,
        direction: "max",
        limit,
        unit: "mA",
        code: "SERIES_RESISTOR_MISSING",
        rule: LOADS_RULE_ID,
        what: "the LED current",
      });
      return !ev.violated;
    };
    if (vet(FIX_DEFAULTS.led_resistor_ohm)) return FIX_DEFAULTS.led_resistor_ohm;
    const tolFrac = (tol ?? ANALYSIS_THRESHOLDS.assumed_resistor_tolerance_pct) / PCT;
    const drop = src.max - sink.min - vf.min;
    if (!(drop > 0) || tolFrac >= 1) return null;
    const needed = ((drop * MA_PER_A) / limit - others.min) / (1 - tolFrac);
    const rounded = Math.ceil(needed / FIX_ROUND_OHM) * FIX_ROUND_OHM;
    return vet(rounded) ? rounded : null;
  }

  private resistorFix(
    part: ResolvedPart,
    _card: IGORPartCard,
    anode: Pin,
    src: Interval,
    sink: Interval,
    vf: Interval,
    others: Interval,
    limit: number,
  ): Fix | null {
    const card = this.firstCard(isResistorCard);
    const ref = this.freshRef("R");
    if (card === null || ref === null) return null;
    const ohm = this.safeResistor(card, src, sink, vf, others, limit);
    if (ohm === null) return null;
    const anodeKey = `${PART_PREFIX}${part.ref}.${anode.id}`;
    const ops: PatchOp[] = [];
    for (const c of this.resolved.connections) {
      const op = this.moveEndAt(c, anodeKey, `${ref}.${card.pins[0].id}`);
      if (op !== null) ops.push(op);
    }
    if (ops.length === 0) return null;
    const value = formatValue({ value: ohm, unit: "ohm" });
    ops.push({ op: "add-part", part: { ref, part: card.id, value, name: "LED resistor" } });
    ops.push({
      op: "add-connection",
      from: `${ref}.${card.pins[1].id}`,
      to: `${part.ref}.${anode.id}`,
    });
    return {
      id: `led-resistor:${part.ref}`,
      summary: `Add a ${value} resistor in series with ${part.ref}.`,
      ops,
    };
  }

  private valueFix(
    only: TwoPin,
    src: Interval,
    sink: Interval,
    vf: Interval,
    others: Interval,
    limit: number,
  ): Fix | null {
    const ohm = this.safeResistor(only.card, src, sink, vf, others, limit);
    if (ohm === null) return null;
    const value = formatValue({ value: ohm, unit: "ohm" });
    return {
      id: `led-resistor-value:${only.part.ref}`,
      summary: `Change ${only.part.ref} to ${value}.`,
      ops: [{ op: "set-value", ref: only.part.ref, value }],
    };
  }

  private moveEndAt(c: ResolvedConnection, key: string, to: string): PatchOp | null {
    if (c.from === null || c.to === null) return null;
    if (c.from.key === key) return { op: "move-end", connection: c.index, end: "from", to };
    if (c.to.key === key) return { op: "move-end", connection: c.index, end: "to", to };
    return null;
  }

  // -------------------------------------------------------------------------
  // 8.5: load straight on a board pin
  // -------------------------------------------------------------------------

  private checkNeedsDriver(part: ResolvedPart, card: IGORPartCard, load: LoadInterface): void {
    if (load.drive === "module-has-driver") return;
    const limit = this.board.gpio_electrical.design_limit_ma;
    const heavy = !load.needs_series_resistor && load.current_ma > limit;
    if (load.drive !== "needs-driver" && !heavy) return;
    for (const pin of part.pins) {
      const net = this.netOfPin(part, pin);
      if (net === null) continue;
      const gpio = this.boardPinsOf(net).filter((p) => p.kind === "gpio");
      if (gpio.length === 0) continue;
      const board = gpio[0];
      const fix = this.driverFix(part, card, load, pin);
      this.add("LOAD_NEEDS_DRIVER", {
        refs: [part.ref],
        endpoints: [`${part.ref}.${pin.id}`, `board.${board.label}`],
        message: `${part.ref} can draw ${num(load.current_ma)} mA, but ${pinLimitSentence(this.board)}. ${fix === null ? `Drive ${part.ref} through a transistor and a base resistor instead of straight from the pin.` : fix.summary}`,
        reason: `Card ${card.id} needs a driver or draws ${num(load.current_ma)} mA, above the ${num(limit)} mA design limit, and is wired directly to a board pin.`,
        fix,
        dataFrom: this.importedFrom(card),
      });
      return;
    }
  }

  /**
   * A switching transistor card, found by shape and never by id: three pins, one
   * `digital-in` (base or gate) and two `terminal` pins, listed switched-side first
   * (collector or drain) and return side second (emitter or source).
   */
  private switchCard(): IGORPartCard | null {
    const ids = [...this.library.partCards.keys()].sort(compareText);
    for (const id of ids) {
      const card = this.library.partCards.get(id)?.card;
      if (card === undefined) continue;
      const inputs = card.pins.filter((p) => p.role === "digital-in" && p.direction === "in");
      const terminals = card.pins.filter((p) => p.role === "terminal");
      if (inputs.length === 1 && terminals.length === 2 && card.pins.length === inputs.length + terminals.length) return card;
    }
    return null;
  }

  private diodeCard(): IGORPartCard | null {
    const wanted = FIX_DEFAULTS.flyback_diode_part.toLowerCase();
    const byDefault = this.library.partCards.get(wanted)?.card;
    return byDefault !== undefined && byDefault.pins.length === 2 && passiveKind(byDefault) === "diode"
      ? byDefault
      : this.cardOfKind("diode");
  }

  /**
   * Low-side switch: the board pin drives the transistor base through a resistor, the load
   * goes between a rail and the collector, the emitter goes to ground, and an inductive
   * load gets a flyback diode. Offered only when the cards and a rail the load can live on
   * exist; otherwise the blocker stays without a fix.
   */
  private driverFix(
    part: ResolvedPart,
    card: IGORPartCard,
    load: LoadInterface,
    gpioPin: Pin,
  ): Fix | null {
    if (part.pins.length !== 2 || gpioPin.role === "cathode") return null;
    const negative = part.pins.find((p) => p !== gpioPin);
    const transistor = this.switchCard();
    const resistor = this.firstCard(isResistorCard);
    const ground = this.board.pins.find((p) => p.kind === "ground");
    if (negative === undefined || transistor === null || resistor === null || ground === undefined) {
      return null;
    }
    const supply = card.electrical.supply;
    if (supply === null) return null;
    const order = supply.recommended_rail === "5V" ? (["5V", "3V3"] as const) : (["3V3", "5V"] as const);
    let railPin: string | null = null;
    for (const name of order) {
      const range = railRange(this.board, this.resolved.plan, name);
      if (range !== null && range.min_v >= supply.min_v && range.max_v <= supply.max_v) {
        railPin = this.railLabel(name);
        break;
      }
    }
    if (railPin === null) return null;
    const diode = load.inductive ? this.diodeCard() : null;
    if (load.inductive && (diode === null || diode.pins.length !== 2)) return null;
    if (diode?.interface.type === "passive" && diode.interface.value_required === true) return null;
    const base = transistor.pins.find((p) => p.role === "digital-in");
    const terminals = transistor.pins.filter((p) => p.role === "terminal");
    if (base === undefined) return null;
    const qRef = this.freshRef("Q");
    const rRef = this.freshRef("R");
    const dRef = diode === null ? null : this.freshRef("D");
    if (qRef === null || rRef === null || (diode !== null && dRef === null)) return null;

    const gpioKey = `${PART_PREFIX}${part.ref}.${gpioPin.id}`;
    const negKey = `${PART_PREFIX}${part.ref}.${negative.id}`;
    const ops: PatchOp[] = [];
    const moved = (key: string, to: string): boolean => {
      let any = false;
      for (const c of this.resolved.connections) {
        const op = this.moveEndAt(c, key, to);
        if (op !== null) {
          ops.push(op);
          any = true;
        }
      }
      return any;
    };
    const value = formatValue({ value: FIX_DEFAULTS.base_resistor_ohm, unit: "ohm" });
    ops.push({ op: "add-part", part: { ref: rRef, part: resistor.id, value, name: "Base resistor" } });
    ops.push({ op: "add-part", part: { ref: qRef, part: transistor.id, name: "Driver transistor" } });
    // The board pin now feeds the base resistor, not the load.
    if (!moved(gpioKey, `${rRef}.${resistor.pins[0].id}`)) return null;
    ops.push({
      op: "add-connection",
      from: `${rRef}.${resistor.pins[1].id}`,
      to: `${qRef}.${base.id}`,
    });
    ops.push({ op: "add-connection", from: `${part.ref}.${gpioPin.id}`, to: `board.${railPin}` });
    // The emitter takes over whatever the load's return leg was wired to (ground, normally),
    // and the return leg goes to the collector.
    if (!moved(negKey, `${qRef}.${terminals[1].id}`)) {
      ops.push({ op: "add-connection", from: `${qRef}.${terminals[1].id}`, to: `board.${ground.label}` });
    }
    ops.push({
      op: "add-connection",
      from: `${part.ref}.${negative.id}`,
      to: `${qRef}.${terminals[0].id}`,
    });
    if (diode !== null && dRef !== null) {
      const cathode = diode.pins.find((p) => p.role === "cathode");
      const anode = diode.pins.find((p) => p.role === "anode");
      if (cathode === undefined || anode === undefined) return null;
      ops.push({ op: "add-part", part: { ref: dRef, part: diode.id, name: "Flyback diode" } });
      ops.push({ op: "add-connection", from: `${dRef}.${cathode.id}`, to: `${part.ref}.${gpioPin.id}` });
      ops.push({ op: "add-connection", from: `${dRef}.${anode.id}`, to: `${part.ref}.${negative.id}` });
    }
    return {
      id: `driver:${part.ref}`,
      summary: `Switch ${part.ref} with a transistor and a ${value} base resistor${dRef === null ? "" : `, plus a diode across ${part.ref}`}.`,
      ops,
    };
  }

  // -------------------------------------------------------------------------
  // 8.6: flyback diode
  // -------------------------------------------------------------------------

  private checkFlyback(part: ResolvedPart, card: IGORPartCard, load: LoadInterface): void {
    if (load.drive === "module-has-driver") return;
    const pins = part.pins.filter((p) => p.role !== "ground");
    if (pins.length < 2) return;
    const nets = pins
      .map((p) => ({ pin: p, net: this.netOfPin(part, p) }))
      .filter((x): x is { pin: Pin; net: Net } => x.net !== null);
    if (nets.length < 2 || nets[0].net === nets[1].net) return;
    // Wired straight to a board pin: LOAD_NEEDS_DRIVER comes first; the driver fix carries the diode.
    if (nets.some((x) => this.boardPinsOf(x.net).some((p) => p.kind === "gpio"))) return;
    const positive = nets.find((x) => railNameOf(x.net) !== null);
    const covered =
      positive !== undefined &&
      this.twoPins("diode").some((d) => {
        const cathode = d.part.pins.findIndex((p) => p.role === "cathode");
        const anodeIndex = d.part.pins.findIndex((p) => p.role === "anode");
        if (cathode < 0 || anodeIndex < 0) return false;
        const other = nets.find((x) => x !== positive);
        return (
          d.nets[cathode] === positive.net && other !== undefined && d.nets[anodeIndex] === other.net
        );
      });
    if (covered) return;
    const fix = positive === undefined ? null : this.flybackFix(part, nets, positive.pin);
    this.add("FLYBACK_MISSING", {
      refs: [part.ref],
      endpoints: nets.map((x) => `${part.ref}.${x.pin.id}`),
      message: `${part.ref} is a coil-type load. When it switches off it can send a spike that damages the transistor or the board. ${fix === null ? "Put a diode across it, stripe toward the supply." : fix.summary}`,
      reason: `Card ${card.id} is inductive and no diode joins its supply side (cathode) to its switched side (anode).`,
      fix,
      dataFrom: this.importedFrom(card),
    });
  }

  private flybackFix(
    part: ResolvedPart,
    nets: { pin: Pin; net: Net }[],
    positive: Pin,
  ): Fix | null {
    const card = this.diodeCard();
    const ref = this.freshRef("D");
    if (card === null || ref === null) return null;
    const cathode = card.pins.find((p) => p.role === "cathode");
    const anode = card.pins.find((p) => p.role === "anode");
    const negative = nets.find((x) => x.pin !== positive);
    if (cathode === undefined || anode === undefined || negative === undefined) return null;
    // A diode card that needs a value in the plan cannot be added without choosing one.
    if (card.interface.type === "passive" && card.interface.value_required === true) return null;
    return {
      id: `flyback:${part.ref}`,
      summary: `Add a diode across ${part.ref}, stripe toward the supply.`,
      ops: [
        { op: "add-part", part: { ref, part: card.id, name: "Flyback diode" } },
        { op: "add-connection", from: `${ref}.${cathode.id}`, to: `${part.ref}.${positive.id}` },
        { op: "add-connection", from: `${ref}.${anode.id}`, to: `${part.ref}.${negative.pin.id}` },
      ],
    };
  }

  // -------------------------------------------------------------------------
  // 8.7, 8.8: surge
  // -------------------------------------------------------------------------

  private supplyPins(part: ResolvedPart): { supply: Pin; ground: Pin } | null {
    const supply = part.pins.find((p) => p.role === "power" && p.direction !== "out");
    const ground = part.pins.find((p) => p.role === "ground");
    return supply === undefined || ground === undefined ? null : { supply, ground };
  }

  private checkBulkCap(
    part: ResolvedPart,
    card: IGORPartCard,
    surge: NonNullable<IGORPartCard["electrical"]["surge"]>,
  ): void {
    const pins = this.supplyPins(part);
    if (pins === null) return;
    const sNet = this.netOfPin(part, pins.supply);
    const gNet = this.netOfPin(part, pins.ground);
    if (sNet === null || gNet === null || sNet === gNet) return;
    let microfarad = 0;
    for (const cap of this.twoPins("capacitor")) {
      const [a, b] = cap.nets;
      const across = (a === sNet && b === gNet) || (a === gNet && b === sNet);
      if (!across || cap.value === null) continue;
      // The card's recommendation is nominal, so the plan's nominal value is compared with it.
      microfarad += roundMinDown(cap.value * MILLI * MILLI, REPORT_DECIMALS);
    }
    if (microfarad >= surge.bulk_cap_uf_min) return;
    const fix = this.capFix(part, pins, sNet, Math.max(FIX_DEFAULTS.servo_cap_uf, surge.bulk_cap_uf_min));
    this.add("BULK_CAP_MISSING", {
      refs: [part.ref],
      endpoints: [`${part.ref}.${pins.supply.id}`, `${part.ref}.${pins.ground.id}`],
      message: `${part.ref} needs at least ${num(surge.bulk_cap_uf_min)} µF across its supply and ground, or the board can reset when it starts. ${fix === null ? "Add a capacitor close to the part." : fix.summary}`,
      reason: `${surge.reason} Capacitance found: ${num(microfarad)} µF.`,
      fix,
      dataFrom: this.importedFrom(card),
    });
  }

  private capFix(
    part: ResolvedPart,
    pins: { supply: Pin; ground: Pin },
    _supplyNet: Net,
    microfarad: number,
  ): Fix | null {
    const card = this.cardOfKind("capacitor");
    if (card === null) return null;
    // The smallest real variant of the capacitor card whose nominal value meets the recommendation.
    let chosen: { id: string; value: string; uf: number } | null = null;
    for (const v of card.variants ?? []) {
      const nominal = (v.interface as { nominal_value?: unknown } | undefined)?.nominal_value;
      const text = typeof nominal === "string" ? nominal : null;
      const parsed = text === null ? null : parseValue(text);
      if (text === null || parsed === null || !parsed.ok || parsed.value.unit !== "farad") continue;
      const uf = parsed.value.value * MILLI * MILLI;
      if (uf < microfarad) continue;
      if (chosen === null || uf < chosen.uf) chosen = { id: v.id, value: text, uf };
    }
    if (chosen === null) return null;
    const ref = this.freshRef("C");
    if (ref === null) return null;
    const plus = card.pins.find((p) => p.role === "anode") ?? card.pins[0];
    const minus = card.pins.find((p) => p.role === "cathode") ?? card.pins[1];
    const value = chosen.value;
    return {
      id: `bulk-cap:${part.ref}`,
      summary: `Add a ${value} capacitor across ${part.ref}'s supply and ground, stripe side to ground.`,
      ops: [
        { op: "add-part", part: { ref, part: card.id, variant: chosen.id, value, name: "Bulk capacitor" } },
        { op: "add-connection", from: `${ref}.${plus.id}`, to: `${part.ref}.${pins.supply.id}` },
        { op: "add-connection", from: `${ref}.${minus.id}`, to: `${part.ref}.${pins.ground.id}` },
      ],
    };
  }

  private checkSurgeBudget(
    part: ResolvedPart,
    card: IGORPartCard,
    surge: NonNullable<IGORPartCard["electrical"]["surge"]>,
  ): void {
    const pins = this.supplyPins(part);
    if (pins === null) return;
    const net = this.netOfPin(part, pins.supply);
    const name = net === null ? null : railNameOf(net);
    if (name === null) return;
    const rail = this.board.power.rails.find((r) => r.provides === name);
    const budget = rail?.external_budget_ma;
    if (rail === undefined || budget === null || budget === undefined) return;
    if (surge.peak_ma <= budget) return;
    this.add("SURGE_ABOVE_BUDGET", {
      refs: [part.ref],
      endpoints: [`${part.ref}.${pins.supply.id}`],
      message: `${part.ref} can pull ${num(surge.peak_ma)} mA for a moment, more than ${railBudgetPhrase(rail, budget)}. Keep its load light, or power it from a separate supply that shares ground.`,
      reason: `Surge peak ${num(surge.peak_ma)} mA is above the rail's external budget of ${num(budget)} mA.`,
      dataFrom: this.importedFrom(card),
    });
  }
}

export const loadsRule: Rule = {
  id: LOADS_RULE_ID,
  run(model: Model) {
    const resolved = model.resolution?.resolved ?? null;
    const netlist = model.netlist;
    if (resolved === null || netlist === null) return { problems: [], constraints: [] };
    const checker = new LoadChecker(resolved, netlist.nets, model.context.library);
    checker.run();
    return { problems: checker.problems, constraints: checker.constraints };
  },
};
