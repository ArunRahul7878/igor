/**
 * Supply rules (Requirement 6): every power pin sits on a rail the part can live
 * on, grounds are grounded, nothing feeds the 3.3 V rail, and an external supply
 * fits the board's 5 V pin. Every limit comes from the part card or the board
 * profile. Missing data fails closed: no `as_input` entry means out of range.
 *
 * Supply shorts (6.1) are reported by the netlist rule as SUPPLY_SHORT.
 */
import type { IGORBoardProfile, IGORPartCard, IGORPlan } from "../../parts";
import { pinLimitSentence } from "../limits";
import { netOf } from "../netlist";
import { defaultSeverity } from "../problems";
import type { ProblemCode } from "../problems";
import type { ResolvedPart, ResolvedPlan } from "../resolve";
import type { Model, Rule } from "../runner";
import type { Fix, Net, PatchOp, Problem, Severity, SupplyAssignment } from "../types";

export const SUPPLY_RULE_ID = "supply";

export type RailName = "3V3" | "5V";

export interface Range {
  min_v: number;
  max_v: number;
}

function compareText(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

/** Header label of the rail that provides `provides`, or null. */
function railLabel(board: IGORBoardProfile, provides: string): string | null {
  const rail = board.power.rails.find((r) => r.provides === provides);
  return rail === undefined ? null : rail.pin;
}

/**
 * Voltage range of a rail as the user's build sees it. With an external supply
 * on VIN the 5 V rail is exactly the declared voltage (a plan without a voltage
 * keeps the board range; EXTERNAL_V_MISSING is raised for it).
 */
export function railRange(board: IGORBoardProfile, plan: IGORPlan, name: RailName): Range | null {
  const rail = board.power.rails.find((r) => r.provides === name);
  if (rail === undefined) return null;
  if (
    name === "5V" &&
    plan.power?.source === "external-vin" &&
    plan.power.external_v !== undefined
  ) {
    return { min_v: plan.power.external_v, max_v: plan.power.external_v };
  }
  return { min_v: rail.min_v, max_v: rail.max_v };
}

function makeProblem(
  code: ProblemCode,
  parts: {
    refs?: string[];
    endpoints: string[];
    message: string;
    reason: string;
    fix?: Fix | null;
    severity?: Severity;
  },
): Problem {
  return {
    code,
    severity: parts.severity ?? defaultSeverity(code),
    refs: [...(parts.refs ?? [])].sort(compareText),
    endpoints: [...parts.endpoints].sort(compareText),
    message: parts.message,
    reason: parts.reason,
    rule: SUPPLY_RULE_ID,
    fix: parts.fix ?? null,
  };
}

/**
 * Moves the far end of every connection that touches `partKey` and whose far
 * end satisfies `isMovable` to the board pin `target`. Null when none does.
 */
export function moveFarEnd(
  resolved: ResolvedPlan,
  partKey: string,
  isMovable: (kind: string, key: string) => boolean,
  target: string,
  id: string,
  summary: string,
): Fix | null {
  const ops: PatchOp[] = [];
  for (const c of resolved.connections) {
    if (c.from === null || c.to === null) continue;
    if (c.from.key === partKey && isMovable(c.to.kind, c.to.key)) {
      ops.push({ op: "move-end", connection: c.index, end: "to", to: `board.${target}` });
    } else if (c.to.key === partKey && isMovable(c.from.kind, c.from.key)) {
      ops.push({ op: "move-end", connection: c.index, end: "from", to: `board.${target}` });
    }
  }
  return ops.length === 0 ? null : { id, summary, ops };
}

/** Rail name of a net, or null for ground and signal nets. */
function railOfNet(net: Net | undefined): RailName | null {
  if (net === undefined) return null;
  if (net.klass === "supply-3v3") return "3V3";
  if (net.klass === "supply-5v") return "5V";
  return null;
}

function hasBoardMember(net: Net | undefined): string | null {
  if (net === undefined) return null;
  const member = net.members.find((m) => m.startsWith("board:"));
  return member === undefined ? null : member.slice("board:".length);
}

/** The card's supply range with the lower of its two upper limits. */
function upperLimit(supply: NonNullable<IGORPartCard["electrical"]["supply"]>): number {
  return supply.abs_max_v === null ? supply.max_v : Math.min(supply.max_v, supply.abs_max_v);
}

function fitsSupply(
  supply: NonNullable<IGORPartCard["electrical"]["supply"]>,
  range: Range,
): boolean {
  return range.max_v <= upperLimit(supply) && range.min_v >= supply.min_v;
}

/** True when the card's own outputs or on-board pull-ups follow its supply. */
function followsSupply(card: IGORPartCard): boolean {
  if (card.electrical.logic.family === "follows-supply") return true;
  const iface = card.interface;
  return (
    iface.type === "i2c" &&
    iface.pullups_onboard.present !== "no" &&
    iface.pullups_onboard.to === "supply"
  );
}

function checkPowerPin(
  resolved: ResolvedPlan,
  part: ResolvedPart,
  pinId: string,
  pinLabel: string,
  net: Net | undefined,
  out: Problem[],
): void {
  const card = part.card;
  if (card === null) return;
  const supply = card.electrical.supply;
  if (supply === null) return;
  const board = resolved.board;
  const plan = resolved.plan;
  const endpoint = `${part.ref}.${pinId}`;
  const partKey = `part:${endpoint}`;
  const name = card.identity.name;

  const rail = railOfNet(net);
  const recommended = supply.recommended_rail;
  const recommendedLabel = railLabel(board, recommended);
  const recommendedRange = railRange(board, plan, recommended);

  const moveFix = (target: RailName, isMovable: (kind: string, key: string) => boolean): Fix | null => {
    const label = railLabel(board, target);
    if (label === null) return null;
    return moveFarEnd(
      resolved,
      partKey,
      isMovable,
      label,
      `move-power:${endpoint}->${label}`,
      `Move the power wire of ${part.ref} to ${label}.`,
    );
  };

  // 6.9 Power pin wired to ground (reversed supply). Fails closed.
  if (net !== undefined && net.klass === "ground" && net.members.length > 1) {
    const groundName = railLabel(board, "GND") ?? "GND";
    const label = railLabel(board, recommended);
    const fix =
      recommendedRange !== null && fitsSupply(supply, recommendedRange)
        ? moveFix(recommended, (kind) => kind === "board" || kind === "rail")
        : null;
    out.push(
      makeProblem("SUPPLY_ON_GROUND", {
        refs: [part.ref],
        endpoints: [endpoint, `board.${groundName}`],
        message: `${part.ref} pin ${pinLabel} is the power pin, but it is wired to ${groundName}, which swaps power and ground and can destroy ${name}. ${fix === null ? "Wire it to a power pin." : `Move it to ${label ?? recommended}.`}`,
        reason: `Power pin ${pinId} of ${card.id} is in the ground net.`,
        fix,
      }),
    );
    return;
  }

  // 6.4 Power pin on a GPIO.
  if (rail === null) {
    const label = hasBoardMember(net);
    if (label !== null) {
      const fix =
        recommendedRange !== null && fitsSupply(supply, recommendedRange)
          ? moveFix(recommended, (kind) => kind === "board")
          : null;
      // The part's worst-case supply current against the per-pin limit of the profile decides how
      // bad this is: over it the pin can be damaged; under it the wire is still poor practice.
      const draw = card.electrical.current_ma.max;
      const limit = board.gpio_electrical.design_limit_ma;
      const over = typeof draw !== "number" || draw > limit;
      const how = fix === null ? "Wire it to a power pin." : `Move it to ${recommendedLabel ?? recommended}.`;
      out.push(
        makeProblem("POWER_FROM_GPIO", {
          refs: [part.ref],
          endpoints: [endpoint, `board.${label}`],
          severity: over ? "blocker" : "warning",
          message: over
            ? `${part.ref} pin ${pinLabel} is wired to ${label}, a signal pin, and ${typeof draw === "number" ? `${name} can draw up to ${String(draw)} mA and ${pinLimitSentence(board)}` : `IGOR does not know how much ${name} draws, so it cannot say a pin is enough`}. ${how}`
            : `${part.ref} pin ${pinLabel} is wired to ${label}, a signal pin. ${name} draws only up to ${String(draw)} mA, under what a pin can give (${pinLimitSentence(board)}), so it may run, but a pin's voltage sags under load and the part can reset or misread. ${how}`,
          reason: over
            ? `Power pin ${pinId} of ${card.id} is on a net with board pin ${label}, which is not a rail, and its worst-case current is ${typeof draw === "number" ? `${String(draw)} mA, above the ${String(limit)} mA per-pin design limit` : "not on the card"}.`
            : `Power pin ${pinId} of ${card.id} is on a net with board pin ${label}, which is not a rail; its worst-case current ${String(draw)} mA is within the ${String(limit)} mA per-pin design limit.`,
          fix,
        }),
      );
    }
    return;
  }

  const range = railRange(board, plan, rail);
  if (range === null) return;
  const railName = railLabel(board, rail) ?? rail;

  // 6.2 Over-voltage.
  if (range.max_v > upperLimit(supply)) {
    const fix =
      recommended !== rail && recommendedRange !== null && fitsSupply(supply, recommendedRange)
        ? moveFix(recommended, (kind) => kind === "rail")
        : null;
    out.push(
      makeProblem("SUPPLY_OVERVOLTAGE", {
        refs: [part.ref],
        endpoints: [endpoint, `board.${railName}`],
        message: `${name} takes at most ${String(upperLimit(supply))} V, but ${railName} can reach ${String(range.max_v)} V, which can destroy it. ${fix === null ? "Use a supply it can live on." : `Move the power wire to ${recommendedLabel ?? recommended}.`}`,
        reason: `Rail ${rail} maximum ${String(range.max_v)} V is above the card's upper supply limit ${String(upperLimit(supply))} V.`,
        fix,
      }),
    );
  } else if (range.max_v < supply.min_v) {
    // 6.3a The rail never reaches what the card needs: the part will not work from it.
    const fix =
      recommended !== rail &&
      recommendedRange !== null &&
      recommendedRange.max_v >= supply.min_v &&
      recommendedRange.max_v <= upperLimit(supply)
        ? moveFix(recommended, (kind) => kind === "rail")
        : null;
    out.push(
      makeProblem("SUPPLY_MARGINAL", {
        refs: [part.ref],
        endpoints: [endpoint, `board.${railName}`],
        message: `${name} needs at least ${String(supply.min_v)} V, but ${railName} never gives more than ${String(range.max_v)} V, so it will not work from there. ${fix === null ? "Use a supply that reaches that voltage." : `Move the power wire to ${recommendedLabel ?? recommended}.`}`,
        reason: `Rail ${rail} maximum ${String(range.max_v)} V is below the card's supply minimum ${String(supply.min_v)} V.`,
        fix,
        severity: "blocker",
      }),
    );
  } else if (range.min_v < supply.min_v && supply.regulates_own_supply !== "yes") {
    // 6.3 Marginal: the card's stated minimum is above the rail's stated minimum. A module
    // whose card says it regulates its own supply is not raised (the chip does not see the
    // rail); one that only sometimes has a regulator gets a note, not a warning.
    const maybeRegulated = supply.regulates_own_supply === "varies";
    out.push(
      makeProblem("SUPPLY_MARGINAL", {
        refs: [part.ref],
        endpoints: [endpoint, `board.${railName}`],
        message: maybeRegulated
          ? `${name} is listed as needing at least ${String(supply.min_v)} V and ${railName} can drop to ${String(range.min_v)} V. Many boards of this kind have their own regulator and do not mind, so check yours if it misbehaves.`
          : `${name} needs at least ${String(supply.min_v)} V, but ${railName} can drop to ${String(range.min_v)} V. It may misbehave.`,
        reason: `Rail ${rail} minimum ${String(range.min_v)} V is below the card's supply minimum ${String(supply.min_v)} V.${maybeRegulated ? " The card says some boards have an on-board regulator and some do not." : ""}`,
        severity: maybeRegulated ? "info" : "warning",
      }),
    );
  }

  // 6.8 Outputs or pull-ups that follow the supply, on 5 V, although 3.3 V is allowed.
  if (rail === "5V" && followsSupply(card)) {
    const low = railRange(board, plan, "3V3");
    const label = railLabel(board, "3V3");
    if (low !== null && label !== null && fitsSupply(supply, low)) {
      out.push(
        makeProblem("MOVE_TO_3V3", {
          refs: [part.ref],
          endpoints: [endpoint, `board.${railName}`],
          message: `${name} sends signals at the voltage it is powered with, and it also works on 3.3 V. Power it from ${label} so its signals are safe for the board.`,
          reason: `The card's outputs or on-board pull-ups follow its supply, its supply range includes the 3V3 rail, and it is on the 5V rail.`,
          fix: moveFix("3V3", (kind) => kind === "rail"),
        }),
      );
    }
  }
}

function runSupply(model: Model): Problem[] {
  const resolved = model.resolution?.resolved ?? null;
  const netlist = model.netlist;
  if (resolved === null || netlist === null) return [];
  const lookup = netOf(netlist);
  const problems: Problem[] = [];
  const board = resolved.board;
  const groundLabel = railLabel(board, "GND");

  for (const part of resolved.parts) {
    const card = part.card;
    if (card === null) continue;
    if (
      part.variantId !== null &&
      !(card.variants ?? []).some((v) => v.id === part.variantId)
    ) {
      continue;
    }
    for (const pin of part.pins) {
      const net = lookup.get(`part:${part.ref}.${pin.id}`);
      if (pin.role === "power" && pin.direction !== "out") {
        checkPowerPin(resolved, part, pin.id, pin.label, net, problems);
      }

      // 6.5 A supply output joined to the 3.3 V rail.
      if (pin.role === "power" && pin.direction === "out" && railOfNet(net) === "3V3") {
        problems.push(
          makeProblem("RAIL_BACKFEED", {
            refs: [part.ref],
            endpoints: [`${part.ref}.${pin.id}`],
            message: `${part.ref} pin ${pin.label} is a power output and it is wired to the 3.3 V rail, and the 3.3 V pin must never be fed from outside. Remove that wire.`,
            reason: `A power output pin of ${card.id} is in the 3V3 net.`,
          }),
        );
      }

      // 6.6 Ground pin that is wired, but not to ground.
      if (
        pin.role === "ground" &&
        net !== undefined &&
        net.klass !== "ground" &&
        net.members.length > 1
      ) {
        const endpoint = `${part.ref}.${pin.id}`;
        const ops: PatchOp[] = [];
        for (const c of resolved.connections) {
          const touches =
            (c.from !== null && c.from.key === `part:${endpoint}`) ||
            (c.to !== null && c.to.key === `part:${endpoint}`);
          if (touches) ops.push({ op: "remove-connection", connection: c.index });
        }
        const fix: Fix | null =
          groundLabel === null || ops.length === 0
            ? null
            : {
                id: `ground:${endpoint}->${groundLabel}`,
                summary: `Connect ${endpoint} to ${groundLabel}.`,
                ops: [
                  ...ops,
                  { op: "add-connection", from: endpoint, to: `board.${groundLabel}` },
                ],
              };
        problems.push(
          makeProblem("GROUND_MISSING", {
            refs: [part.ref],
            endpoints: [endpoint],
            message: `${part.ref} pin ${pin.label} must go to ground, but it is wired somewhere else. ${fix === null ? "Wire it to a GND pin." : `Connect it to ${groundLabel ?? "GND"}.`}`,
            reason: `Ground pin ${pin.id} of ${card.id} is in net ${net.name}, which is not ground.`,
            fix,
          }),
        );
      }
    }
  }

  // 6.7 External supply on VIN.
  const plan = resolved.plan;
  if (plan.power?.source === "external-vin") {
    const rail5 = board.power.rails.find((r) => r.provides === "5V");
    const pinLabel = rail5 === undefined ? "5V" : rail5.pin;
    if (plan.power.external_v === undefined) {
      problems.push(
        makeProblem("EXTERNAL_V_MISSING", {
          endpoints: [`board.${pinLabel}`],
          message: `The plan uses an outside supply on ${pinLabel} but does not say its voltage. Add the voltage so IGOR can check it.`,
          reason: "power.source is external-vin and power.external_v is absent.",
        }),
      );
    } else {
      const limits = rail5?.as_input;
      const volts = plan.power.external_v;
      if (limits === undefined || volts < limits.min_v || volts > limits.max_v) {
        problems.push(
          makeProblem("EXTERNAL_V_OUT_OF_RANGE", {
            endpoints: [`board.${pinLabel}`],
            message:
              limits === undefined
                ? `The board does not list a safe outside supply for ${pinLabel}, so ${String(volts)} V cannot be accepted.`
                : `${String(volts)} V is outside what ${pinLabel} accepts (${String(limits.min_v)} to ${String(limits.max_v)} V). Use a supply inside that range.`,
            reason:
              limits === undefined
                ? "The 5V rail has no as_input entry."
                : `external_v ${String(volts)} is outside as_input ${String(limits.min_v)}..${String(limits.max_v)}.`,
          }),
        );
      }
    }
  }

  return problems;
}

/** Which rail each powered part sits on, and its voltage range there. */
function supplyAssignments(model: Model): SupplyAssignment[] {
  const resolved = model.resolution?.resolved ?? null;
  const netlist = model.netlist;
  if (resolved === null || netlist === null) return [];
  const lookup = netOf(netlist);
  const result: SupplyAssignment[] = [];
  for (const part of resolved.parts) {
    const card = part.card;
    if (card === null || card.electrical.supply === null) continue;
    let chosen: { rail: RailName; range: Range } | null = null;
    for (const pin of part.pins) {
      if (pin.role !== "power" || pin.direction === "out") continue;
      const rail = railOfNet(lookup.get(`part:${part.ref}.${pin.id}`));
      if (rail === null) continue;
      const range = railRange(resolved.board, resolved.plan, rail);
      if (range === null) continue;
      if (chosen === null || range.max_v > chosen.range.max_v) chosen = { rail, range };
    }
    result.push(
      chosen === null
        ? { ref: part.ref, rail: "none", min_v: 0, max_v: 0 }
        : { ref: part.ref, rail: chosen.rail, min_v: chosen.range.min_v, max_v: chosen.range.max_v },
    );
  }
  return result;
}

export const supplyRule: Rule = {
  id: SUPPLY_RULE_ID,
  run(model: Model) {
    return { problems: runSupply(model), supply: supplyAssignments(model) };
  },
};
