/**
 * Current and budget rules (Requirement 8, criteria 8.1, 8.9, 8.10, 8.11).
 *
 * - GPIO current (8.1): the current drawn through each board GPIO pin is summed from the
 *   cards and compared with `design_limit_ma`; the sum over all GPIO pins is compared with
 *   `total_design_limit_ma`. Both limits come from the board profile. Both report
 *   `LOAD_NEEDS_DRIVER`, because the fix for either is to drive the load from a rail
 *   through a transistor. A part that draws its supply from a pin uses its card's
 *   `electrical.current_ma.max`. A load behind a series resistor counts as its card
 *   current, capped at the per-pin design limit: the series-resistor rule already blocks
 *   any LED that can exceed that limit, so the cap never hides an over-limit current.
 * - Rail budget (8.9): the typical currents of the parts supplied from a rail are summed
 *   and compared with the rail's `external_budget_ma`. The message lists each share.
 * - Resistor power (8.10): `V^2 / R` at the highest voltage and lowest resistance, divided by
 *   the card's `power_rating_w`, must stay at or below 1 at every corner. A node that is
 *   neither a rail, ground nor a board pin is assumed to reach the highest rail voltage.
 * - Missing data (8.11): a current or rating the rule needs that is null or absent gives
 *   `DATA_MISSING` naming the card and the field. It is never read as zero.
 *
 * No part ids appear here. No fix is offered: a budget overrun has no safe automatic change.
 */
import { interval, REPORT_DECIMALS, roundMaxUp } from "../interval";
import type { Interval } from "../interval";
import { netOf } from "../netlist";
import { defaultSeverity } from "../problems";
import type { ProblemCode } from "../problems";
import type { NodeKey, ResolvedPart, ResolvedPlan } from "../resolve";
import type { Model, Rule } from "../runner";
import type { ConstraintReport, Fix, Net, Problem } from "../types";
import { assumedFieldProblems, evaluateConstraint, resistorRange } from "../worst-case";
import type { AssumedField } from "../worst-case";
import { isResistorCard, resistorTolerance } from "./levels";
import { pinLimitSentence, railBudgetPhrase, totalLimitSentence } from "../limits";
import { moveFarEnd, railRange } from "./supply";
import type { RailName } from "./supply";
import type { BoardPin, IGORBoardProfile, IGORPartCard, Pin } from "../../parts";
import { parseValue } from "../../parts";

export const BUDGET_RULE_ID = "budget";

const BOARD_PREFIX = "board:";
const PART_PREFIX = "part:";

type Card = IGORPartCard;
type LoadInterface = Extract<Card["interface"], { type: "load" }>;

interface Share {
  ref: string;
  ma: number;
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

class BudgetChecker {
  readonly problems: Problem[] = [];
  readonly constraints: ConstraintReport[] = [];
  private readonly seen = new Set<string>();
  private readonly lookup: ReadonlyMap<NodeKey, Net>;
  private readonly board: IGORBoardProfile;
  private readonly boardByLabel = new Map<string, BoardPin>();

  constructor(
    private readonly resolved: ResolvedPlan,
    nets: readonly Net[],
  ) {
    this.board = resolved.board;
    this.lookup = netOf({ nets: [...nets] });
    for (const pin of this.board.pins) this.boardByLabel.set(pin.label, pin);
  }

  run(): void {
    this.checkGpio();
    this.checkRails();
    this.checkResistors();
  }

  // -------------------------------------------------------------------------
  // Lookups
  // -------------------------------------------------------------------------

  private usable(part: ResolvedPart): part is ResolvedPart & { card: Card } {
    if (part.card === null) return false;
    if (part.variantId === null) return true;
    return (part.card.variants ?? []).some((v) => v.id === part.variantId);
  }

  private variantOf(part: ResolvedPart & { card: Card }): { [k: string]: unknown } {
    const variants = part.card.variants ?? [];
    const chosen =
      part.variantId === null
        ? variants.find((v) => v.default === true)
        : variants.find((v) => v.id === part.variantId);
    return (chosen ?? {}) as { [k: string]: unknown };
  }

  private netOfPin(part: ResolvedPart, pin: Pin): Net | null {
    return this.lookup.get(`${PART_PREFIX}${part.ref}.${pin.id}`) ?? null;
  }

  private gpioPinsOf(net: Net): BoardPin[] {
    const out: BoardPin[] = [];
    for (const member of net.members) {
      if (!member.startsWith(BOARD_PREFIX)) continue;
      const pin = this.boardByLabel.get(member.slice(BOARD_PREFIX.length));
      if (pin !== undefined && pin.kind === "gpio") out.push(pin);
    }
    return out;
  }

  private hasBoardPin(net: Net): boolean {
    return net.members.some((m) => m.startsWith(BOARD_PREFIX));
  }

  private importedFrom(card: Card): string[] {
    return card.trust.level === "imported" ? [card.id] : [];
  }

  private add(
    code: ProblemCode,
    p: { refs: string[]; endpoints: string[]; message: string; reason: string; fix?: Fix | null; dataFrom?: string[] },
  ): void {
    const endpoints = [...p.endpoints].sort(compareText);
    const key = `${code}|${p.refs.join(",")}|${endpoints.join(",")}|${p.reason}`;
    if (this.seen.has(key)) return;
    this.seen.add(key);
    const problem: Problem = {
      code,
      severity: defaultSeverity(code),
      refs: [...new Set(p.refs)].sort(compareText),
      endpoints,
      message: p.message,
      reason: p.reason,
      rule: BUDGET_RULE_ID,
      fix: p.fix ?? null,
    };
    if (p.dataFrom !== undefined && p.dataFrom.length > 0) problem.dataFrom = p.dataFrom;
    this.problems.push(problem);
  }

  private missing(part: ResolvedPart & { card: Card }, field: string, why: string): void {
    this.add("DATA_MISSING", {
      refs: [part.ref],
      endpoints: [],
      message: `${part.card.identity.name} has no ${field} value on its card, so IGOR cannot ${why} for ${part.ref}. Add ${field} to the card.`,
      reason: `Card ${part.card.id} field ${field} is null or missing.`,
      dataFrom: this.importedFrom(part.card),
    });
  }

  /** `electrical.current_ma.<which>` with the chosen variant's override applied. Null (and DATA_MISSING) when unknown. */
  private currentOf(part: ResolvedPart & { card: Card }, which: "typ" | "max"): number | null {
    const override = (
      this.variantOf(part).electrical as { current_ma?: { [k: string]: unknown } } | undefined
    )?.current_ma?.[which];
    const value = override === undefined ? part.card.electrical.current_ma[which] : override;
    if (typeof value === "number") return value;
    this.missing(part, `electrical.current_ma.${which}`, "check the current");
    return null;
  }

  private loadOf(part: ResolvedPart & { card: Card }): LoadInterface | null {
    if (part.card.interface.type !== "load") return null;
    const override = (this.variantOf(part).interface ?? {}) as Partial<LoadInterface>;
    return { ...part.card.interface, ...override, type: "load" };
  }

  private highestRailMax(): number {
    let max = this.board.gpio_electrical.vdd_v;
    for (const name of ["3V3", "5V"] as const) {
      const range = railRange(this.board, this.resolved.plan, name);
      if (range !== null && range.max_v > max) max = range.max_v;
    }
    return max;
  }

  // -------------------------------------------------------------------------
  // 8.1: current through GPIO pins
  // -------------------------------------------------------------------------

  /** GPIO nets a load's current flows through: its own pin nets, or one resistor away. */
  private gpioNetsOf(part: ResolvedPart): Net[] {
    const found: Net[] = [];
    for (const pin of part.pins) {
      if (pin.role === "ground") continue;
      const net = this.netOfPin(part, pin);
      if (net === null) continue;
      if (this.gpioPinsOf(net).length > 0) {
        found.push(net);
        continue;
      }
      if (net.klass !== "signal" || this.hasBoardPin(net)) continue;
      for (const other of this.resolved.parts) {
        const card = other.card;
        if (card === null || !this.usable(other) || other.pins.length !== 2) continue;
        if (!isResistorCard(card)) continue;
        const a = this.netOfPin(other, other.pins[0]);
        const b = this.netOfPin(other, other.pins[1]);
        if (a === null || b === null) continue;
        const far: Net | null = a === net ? b : b === net ? a : null;
        if (far !== null && far !== net && this.gpioPinsOf(far).length > 0) found.push(far);
      }
    }
    return found;
  }

  private checkGpio(): void {
    const g = this.board.gpio_electrical;
    const perNet = new Map<Net, { shares: Share[]; direct: boolean; from: string[] }>();
    const book = (net: Net, ref: string, ma: number, fromLoad: boolean, from: string[]): void => {
      const entry = perNet.get(net) ?? { shares: [], direct: true, from: [] };
      entry.shares.push({ ref, ma });
      // A single directly wired load is reported by LOAD_NEEDS_DRIVER in the loads rule.
      if (!fromLoad) entry.direct = false;
      entry.from.push(...from);
      perNet.set(net, entry);
    };

    for (const part of this.resolved.parts) {
      if (!this.usable(part) || part.card.interface.type === "passive") continue;
      const card = part.card;
      const from = this.importedFrom(card);
      const load = this.loadOf(part);

      // Parts that take their supply from a pin.
      const supplyPin = part.pins.find((p) => p.role === "power" && p.direction !== "out");
      if (supplyPin !== undefined) {
        const net = this.netOfPin(part, supplyPin);
        if (net !== null && this.gpioPinsOf(net).length > 0) {
          const ma = this.currentOf(part, "max");
          if (ma !== null) book(net, part.ref, ma, false, from);
        }
        continue;
      }
      if (load === null || load.drive === "module-has-driver") continue;
      const nets = this.gpioNetsOf(part);
      if (nets.length === 0) continue;
      const ma = load.needs_series_resistor ? Math.min(load.current_ma, g.design_limit_ma) : load.current_ma;
      book(nets[0], part.ref, ma, !load.needs_series_resistor, from);
    }

    const ordered = [...perNet.entries()]
      .map(([net, entry]) => ({ net, ...entry, pins: this.gpioPinsOf(net).map((p) => p.label).sort(compareText) }))
      .sort((a, b) => compareText(a.pins.join(","), b.pins.join(",")));

    let total = 0;
    const totalShares: Share[] = [];
    const totalFrom: string[] = [];
    for (const entry of ordered) {
      const sum = entry.shares.reduce((acc, s) => acc + s.ma, 0);
      total += sum;
      totalShares.push(...entry.shares);
      totalFrom.push(...entry.from);
      const single = entry.shares.length === 1 && entry.direct;
      if (sum > g.design_limit_ma && !single) {
        const label = entry.pins[0];
        this.add("LOAD_NEEDS_DRIVER", {
          refs: entry.shares.map((s) => s.ref),
          endpoints: [`board.${label}`],
          message: `${label} would have to give ${num(sum)} mA (${this.shareText(entry.shares)}), but ${pinLimitSentence(this.board)}. Power these from a rail through a transistor instead of from the pin.`,
          reason: `Summed current ${num(sum)} mA on ${label} is above the ${num(g.design_limit_ma)} mA design limit.`,
          dataFrom: entry.from,
        });
      }
    }
    if (total > g.total_design_limit_ma) {
      this.add("LOAD_NEEDS_DRIVER", {
        refs: totalShares.map((s) => s.ref),
        endpoints: ordered.flatMap((e) => e.pins.map((l) => `board.${l}`)),
        message: `The pins would have to give ${num(total)} mA together (${this.shareText(totalShares)}), but ${totalLimitSentence(this.board)}. Power some of these from a rail through a transistor.`,
        reason: `Summed GPIO current ${num(total)} mA is above the ${num(g.total_design_limit_ma)} mA total design limit.`,
        dataFrom: totalFrom,
      });
    }
  }

  private shareText(shares: readonly Share[]): string {
    return [...shares]
      .sort((a, b) => compareText(a.ref, b.ref))
      .map((s) => `${s.ref} ${num(s.ma)} mA`)
      .join(", ");
  }

  // -------------------------------------------------------------------------
  // 8.9: rail budgets
  // -------------------------------------------------------------------------

  /** The rail a part's power pin sits on, with the pin, or null. */
  private supplyOf(part: ResolvedPart): { pin: Pin; rail: RailName } | null {
    for (const pin of part.pins) {
      if (pin.role !== "power" || pin.direction === "out") continue;
      const net = this.netOfPin(part, pin);
      const rail = net === null ? null : railNameOf(net);
      if (rail !== null) return { pin, rail };
    }
    return null;
  }

  /** Typical current already taken from `rail` by parts other than `except`. */
  private typicalOthers(rail: RailName, except: ResolvedPart): number {
    let sum = 0;
    for (const other of this.resolved.parts) {
      if (other === except || !this.usable(other) || other.card.interface.type === "passive") continue;
      const sup = this.supplyOf(other);
      if (sup === null || sup.rail !== rail) continue;
      const typ = (this.variantOf(other).electrical as { current_ma?: { typ?: unknown } } | undefined)?.current_ma?.typ;
      const value = typeof typ === "number" ? typ : other.card.electrical.current_ma.typ;
      if (typeof value === "number") sum += value;
    }
    return sum;
  }

  /**
   * One load that, at its worst case, takes more than the pin it is wired to can give.
   * Worst case here is the card's `current_ma.max` (sustained, running), compared with the
   * rail's `external_budget_ma` from the board profile. The brief startup surge is a
   * separate finding (SURGE_ABOVE_BUDGET). The fix moves the power wire to a rail that can
   * carry the part (the card's recommended rail first, never a rail above the card's top
   * voltage); when no rail can, the finding stays open and says an outside supply is needed.
   */
  private checkLoadAgainstSupply(): void {
    for (const part of this.resolved.parts) {
      if (!this.usable(part) || part.card.interface.type === "passive") continue;
      const supply = part.card.electrical.supply;
      if (supply === null) continue;
      const on = this.supplyOf(part);
      if (on === null) continue;
      const override = (this.variantOf(part).electrical as { current_ma?: { max?: unknown } } | undefined)?.current_ma?.max;
      const max = typeof override === "number" ? override : part.card.electrical.current_ma.max;
      if (typeof max !== "number") continue;
      const typOverride = (this.variantOf(part).electrical as { current_ma?: { typ?: unknown } } | undefined)?.current_ma?.typ;
      const typ = typeof typOverride === "number" ? typOverride : (part.card.electrical.current_ma.typ ?? max);
      const rail = this.board.power.rails.find((r) => r.provides === on.rail);
      const budget = rail?.external_budget_ma;
      if (rail === undefined || budget === null || budget === undefined || max <= budget) continue;

      // A rail that can carry it: its budget covers this part's worst case and, with the others' typical currents, the sum (the same test RAIL_OVER_BUDGET applies after the move), and no voltage above what the card takes.
      const upper = supply.abs_max_v === null ? supply.max_v : Math.min(supply.max_v, supply.abs_max_v);
      const candidates = this.board.power.rails
        .filter((r) => (r.provides === "3V3" || r.provides === "5V") && r.provides !== on.rail)
        .map((r) => ({ r, name: r.provides as RailName, range: railRange(this.board, this.resolved.plan, r.provides as RailName) }))
        .filter(
          (c) =>
            c.range !== null &&
            c.r.external_budget_ma !== null &&
            c.r.external_budget_ma !== undefined &&
            c.range.max_v <= upper &&
            c.range.max_v >= supply.min_v &&
            max <= c.r.external_budget_ma &&
            typ + this.typicalOthers(c.name, part) <= c.r.external_budget_ma,
        )
        .sort((a, b) => Number(b.name === supply.recommended_rail) - Number(a.name === supply.recommended_rail));
      const target = candidates[0];
      const endpoint = `${part.ref}.${on.pin.id}`;
      const fix: Fix | null =
        target === undefined
          ? null
          : moveFarEnd(
              this.resolved,
              `${PART_PREFIX}${endpoint}`,
              (kind) => kind === "rail",
              target.r.pin,
              `move-power:${endpoint}->${target.r.pin}`,
              `Move the power wire of ${part.ref} to ${target.r.pin}.`,
            );
      this.add("RAIL_OVER_BUDGET", {
        refs: [part.ref],
        endpoints: [endpoint, `board.${rail.pin}`],
        message: `${part.card.identity.name} can draw up to ${num(max)} mA, but ${railBudgetPhrase(rail, budget)} is lower, so the board can brown out or reset. ${
          fix === null || target === undefined
            ? "No pin on this board can carry it: power it from a separate supply that shares ground with the board."
            : `Power it from ${target.r.pin} instead.`
        }`,
        reason: `Card current_ma.max ${num(max)} mA is above the ${num(budget)} mA external budget of the ${on.rail} rail.`,
        fix,
        dataFrom: this.importedFrom(part.card),
      });
    }
  }

  private checkRails(): void {
    this.checkLoadAgainstSupply();
    const byRail = new Map<RailName, { shares: Share[]; from: string[] }>();
    for (const part of this.resolved.parts) {
      if (!this.usable(part) || part.card.interface.type === "passive") continue;
      const rails = new Set<RailName>();
      for (const pin of part.pins) {
        if (pin.role !== "power" || pin.direction === "out") continue;
        const net = this.netOfPin(part, pin);
        const name = net === null ? null : railNameOf(net);
        if (name !== null) rails.add(name);
      }
      if (rails.size === 0) continue;
      const ma = this.currentOf(part, "typ");
      if (ma === null) continue;
      for (const name of rails) {
        const entry = byRail.get(name) ?? { shares: [], from: [] };
        entry.shares.push({ ref: part.ref, ma });
        entry.from.push(...this.importedFrom(part.card));
        byRail.set(name, entry);
      }
    }
    for (const name of [...byRail.keys()].sort(compareText)) {
      const entry = byRail.get(name);
      const rail = this.board.power.rails.find((r) => r.provides === name);
      if (entry === undefined || rail === undefined) continue;
      const budget = rail.external_budget_ma;
      if (budget === null) {
        this.add("DATA_MISSING", {
          refs: entry.shares.map((s) => s.ref),
          endpoints: [`board.${rail.pin}`],
          message: `The board profile gives no current budget for the ${name} rail, so IGOR cannot check what is connected to it.`,
          reason: `Board ${this.board.id} field power.rails[${name}].external_budget_ma is null.`,
        });
        continue;
      }
      const sum = entry.shares.reduce((acc, s) => acc + s.ma, 0);
      if (sum <= budget) continue;
      this.add("RAIL_OVER_BUDGET", {
        refs: entry.shares.map((s) => s.ref),
        endpoints: [`board.${rail.pin}`],
        message: `Together these parts take ${num(sum)} mA (${this.shareText(entry.shares)}), more than ${railBudgetPhrase(rail, budget)}. Power the largest one from a separate supply that shares ground.`,
        reason: `Summed typical current ${num(sum)} mA is above the ${num(budget)} mA budget of the ${name} rail.`,
        dataFrom: entry.from,
      });
    }
  }

  // -------------------------------------------------------------------------
  // 8.10: resistor power
  // -------------------------------------------------------------------------

  private voltsOf(net: Net): Interval {
    const name = railNameOf(net);
    if (name !== null) {
      const range = railRange(this.board, this.resolved.plan, name);
      if (range !== null) return interval(range.min_v, range.max_v);
    }
    if (net.klass === "ground") return interval(0, 0);
    if (net.klass === "signal" && this.gpioPinsOf(net).length > 0) {
      const rail = railRange(this.board, this.resolved.plan, "3V3");
      const g = this.board.gpio_electrical;
      return interval(0, Math.max(g.vdd_v, rail === null ? g.vdd_v : rail.max_v));
    }
    return interval(0, this.highestRailMax());
  }

  private checkResistors(): void {
    for (const part of this.resolved.parts) {
      if (!this.usable(part)) continue;
      const card = part.card;
      if (card.interface.type !== "passive" || !isResistorCard(card)) continue;
      if (part.pins.length !== 2 || part.entry.value === undefined) continue;
      const parsed = parseValue(part.entry.value);
      if (!parsed.ok) continue;
      const a = this.netOfPin(part, part.pins[0]);
      const b = this.netOfPin(part, part.pins[1]);
      if (a === null || b === null || a === b) continue;

      const override = (this.variantOf(part).interface as { power_rating_w?: unknown } | undefined)
        ?.power_rating_w;
      const rating = typeof override === "number" ? override : card.interface.power_rating_w;
      if (typeof rating !== "number") {
        this.missing(part, "interface.power_rating_w", "check the heat in the resistor");
        continue;
      }
      const va = this.voltsOf(a);
      const vb = this.voltsOf(b);
      const volts = interval(0, Math.max(va.max - vb.min, vb.max - va.min, 0));
      const tol = resistorTolerance(part);
      const r = resistorRange(parsed.value.value, tol);
      const assumed: AssumedField[] = r.assumed
        ? [{ field: "interface.tolerance_pct", value: "10 %", ref: part.ref }]
        : [];
      const endpoints = part.pins.map((p) => `${part.ref}.${p.id}`);
      const result = evaluateConstraint({
        id: `budget:resistor-power:${part.ref}`,
        kind: "safety",
        ref: part.ref,
        quantities: [
          { name: "v_v", range: volts },
          { name: "r_ohm", range: r.range },
        ],
        evaluate: (c) => (c.v_v * c.v_v) / c.r_ohm / rating,
        direction: "max",
        limit: 1,
        unit: "ratio",
        code: "RESISTOR_OVERPOWER",
        rule: BUDGET_RULE_ID,
        refs: [part.ref],
        endpoints,
        what: `the heat in ${part.ref} as a share of its ${num(rating)} W rating`,
        assumed,
      });
      this.constraints.push(result.report);
      this.problems.push(...assumedFieldProblems({ assumed, rule: BUDGET_RULE_ID, ref: part.ref }));
      if (!result.violated) continue;
      this.add("RESISTOR_OVERPOWER", {
        refs: [part.ref],
        endpoints,
        message: `${part.ref} could get too hot: up to ${num(result.report.worst * rating)} W in a ${num(rating)} W part. Use a larger resistor value or one with a higher power rating.`,
        reason: `Worst corner ${JSON.stringify(result.report.corner)}: highest voltage, lowest resistance. Power is ${num(result.report.worst)} times the rating.`,
        dataFrom: this.importedFrom(card),
      });
    }
  }
}

export const budgetRule: Rule = {
  id: BUDGET_RULE_ID,
  run(model: Model) {
    const resolved = model.resolution?.resolved ?? null;
    const netlist = model.netlist;
    if (resolved === null || netlist === null) return { problems: [], constraints: [] };
    const checker = new BudgetChecker(resolved, netlist.nets);
    checker.run();
    return { problems: checker.problems, constraints: checker.constraints };
  },
};
