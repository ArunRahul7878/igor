/**
 * Pin legality rules (Requirement 5). Every fact about a board pin comes from
 * its entry in the board profile: class, roles, adc, input_only, internal_pull,
 * strapping, boot_behaviour, reserved_for. Nothing here names a board or a part.
 *
 * Rules work on nets: a board pin and every card pin that shares its net.
 * Fixes (moving the wire) pick their pin with the chooser in ../fixes/chooser.
 */
import { parseValue } from "../../parts";
import type { BoardPin, IGORPartCard, Pin } from "../../parts";
import { buildMoveFix, chooseBoardPin } from "../fixes/chooser";
import { netOf } from "../netlist";
import { defaultSeverity } from "../problems";
import type { ProblemCode } from "../problems";
import type { NodeKey, ResolvedPart, ResolvedPlan } from "../resolve";
import { boardNeeds, isAnalogNeed, isSharedBusRole } from "../roles";
import type { RoleNeed } from "../roles";
import type { Model, Rule } from "../runner";
import type { Fix, Net, Netlist, Problem, Severity } from "../types";

export const PINS_RULE_ID = "pins";

const BOARD_PREFIX = "board:";
const PART_PREFIX = "part:";
const RAIL_PREFIX = "rail:";

/** Schema enum values of `passive_kind` (a kind of part, not a card id) that can act as a pull-up. */
const PULL_UP_KINDS: readonly string[] = ["resistor"];

type PullKind = "low" | "high" | "drive" | "listen";

/** A path from a pin to a level: total series resistance (null when unknown) and whether an LED or diode is in it. */
interface Pull {
  ohms: number | null;
  clamped: boolean;
}

/** A hard level: no resistance in the way. */
const HARD: Pull = { ohms: 0, clamped: false };

interface PartPinRef {
  part: ResolvedPart;
  pin: Pin;
}

function compareText(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

function partPinOf(
  key: NodeKey,
  byRef: ReadonlyMap<string, ResolvedPart>,
): PartPinRef | null {
  if (!key.startsWith(PART_PREFIX)) return null;
  const text = key.slice(PART_PREFIX.length);
  const dot = text.indexOf(".");
  if (dot < 0) return null;
  const part = byRef.get(text.slice(0, dot));
  if (part === undefined) return null;
  const pin = part.pins.find((p) => p.id === text.slice(dot + 1));
  return pin === undefined ? null : { part, pin };
}

function endpointOf(pp: PartPinRef): string {
  return `${pp.part.ref}.${pp.pin.id}`;
}

function describePart(pp: PartPinRef): string {
  return `${pp.part.ref} pin ${pp.pin.label}`;
}

function isSatisfied(board: BoardPin, need: RoleNeed): boolean {
  return need.anyOf.some((role) => board.roles.includes(role));
}

function interfaceOutputType(card: IGORPartCard): string | null {
  const iface = card.interface;
  if (iface.type === "digital" || iface.type === "pulse") return iface.output_type;
  return null;
}

/** True when the pin is a signal the part itself drives low or lets float. */
function needsPullUp(pp: PartPinRef): boolean {
  if (pp.part.card === null) return false;
  const type = interfaceOutputType(pp.part.card);
  // A switch contact is a passive terminal, not a driven output, but it only pulls the line low.
  if (pp.pin.role === "terminal" && pp.pin.direction === "passive") return type === "switch-to-gnd";
  if (pp.pin.direction !== "out" && pp.pin.direction !== "bidir") return false;
  return type === "open-collector" || type === "switch-to-gnd";
}

/** Problems whose fix is "move the wire to another board pin" (Requirement 5.12). */
const MOVABLE_CODES: ReadonlySet<ProblemCode> = new Set<ProblemCode>([
  "PIN_RESERVED",
  "PIN_ROLE_UNSUPPORTED",
  "PIN_NOT_ANALOG",
  "PIN_INPUT_ONLY",
  "PULLUP_MISSING",
  "STRAPPING_PIN",
  "ADC2_WITH_WIFI",
  "ADC1_PREFERRED",
  "PIN_SHARED",
  "BOOT_PULSE_PIN",
]);

/** Another fix (add a resistor, Requirement 5.5) exists, so a full board is not a dead end. */
const HAS_OTHER_FIX: ReadonlySet<ProblemCode> = new Set<ProblemCode>(["PULLUP_MISSING"]);

type MoveDecision =
  | { kind: "fix"; fix: Fix }
  | { kind: "unavailable" }
  | { kind: "none" };

class PinChecker {
  private problems: Problem[] = [];
  private seen = new Set<string>();
  private scratch = false;
  private currentNet: Net | null = null;
  private currentBoard: BoardPin | null = null;
  /** Node key (`rail:<provides>`) when the pin being checked is a supply or ground header, else null. */
  private currentRailKey: string | null = null;
  private currentPartPins: PartPinRef[] = [];
  private readonly decisions = new Map<string, MoveDecision>();
  private readonly byRef = new Map<string, ResolvedPart>();
  private readonly lookup: ReadonlyMap<NodeKey, Net>;
  private readonly boardByLabel = new Map<string, BoardPin>();
  private readonly usedBoardLabels = new Set<string>();

  constructor(
    private readonly resolved: ResolvedPlan,
    private readonly netlist: Netlist,
  ) {
    for (const part of resolved.parts) this.byRef.set(part.ref, part);
    for (const pin of resolved.board.pins) this.boardByLabel.set(pin.label, pin);
    this.lookup = netOf(netlist);
    for (const net of netlist.nets) {
      for (const member of net.members) {
        if (member.startsWith(BOARD_PREFIX)) {
          this.usedBoardLabels.add(member.slice(BOARD_PREFIX.length));
        }
      }
    }
  }

  run(): Problem[] {
    for (const net of this.netlist.nets) this.checkNet(net);
    return this.problems;
  }

  private add(
    code: ProblemCode,
    severity: Severity | null,
    parts: {
      refs?: string[];
      endpoints: string[];
      message: string;
      reason: string;
    },
  ): void {
    const endpoints = [...parts.endpoints].sort(compareText);
    const key = `${code}|${endpoints.join(",")}`;
    if (this.seen.has(key)) return;
    this.seen.add(key);
    const finalSeverity = severity ?? defaultSeverity(code);
    const decision =
      !this.scratch && MOVABLE_CODES.has(code) ? this.decideMove() : null;
    this.problems.push({
      code,
      severity: finalSeverity,
      refs: [...(parts.refs ?? [])].sort(compareText),
      endpoints,
      message: parts.message,
      reason: parts.reason,
      rule: PINS_RULE_ID,
      fix: decision !== null && decision.kind === "fix" ? decision.fix : null,
    });
    if (
      decision !== null &&
      decision.kind === "unavailable" &&
      finalSeverity === "blocker" &&
      !HAS_OTHER_FIX.has(code) &&
      this.currentBoard !== null
    ) {
      const label = this.currentBoard.label;
      this.add("NO_PIN_AVAILABLE", null, {
        refs: parts.refs,
        endpoints: [`board.${label}`],
        message: `${label} cannot be used here, and no other pin on the board is free and safe for this wire. Remove a part or free a pin, then check again.`,
        reason: `No label in the board's planner list is unused and legal for the role of the wire on ${label}.`,
      });
    }
  }

  /** The part pins a "move the wire" fix relocates: all of them, or all but the first of an unshared set. */
  private movingSet(partPins: PartPinRef[]): PartPinRef[] {
    const signals = partPins.filter((pp) => boardNeeds(pp.pin).length > 0);
    if (signals.length < 2) return partPins;
    const first = signals[0].pin.role;
    const sameBus = isSharedBusRole(first) && signals.every((pp) => pp.pin.role === first);
    return sameBus ? partPins : signals.slice(1);
  }

  /** Chooses (once per board pin and moving set) the pin to move to and builds the fix. */
  private decideMove(): MoveDecision | null {
    const net = this.currentNet;
    const board = this.currentBoard;
    if (net === null || board === null) return null;
    const moving = this.movingSet(this.currentPartPins);
    const key = `${board.label}|${moving.map(endpointOf).join(",")}`;
    const cached = this.decisions.get(key);
    if (cached !== undefined) return cached;

    // On a rail the net also holds the supply and ground pins; only the signal pins move.
    const all = this.currentRailKey === null && moving.length === this.currentPartPins.length;
    const keys = new Set(moving.map((pp) => `${PART_PREFIX}${endpointOf(pp)}`));
    let decision: MoveDecision;
    if (moving.length === 0) {
      decision = { kind: "none" };
    } else {
      const chosen = chooseBoardPin({
        board: this.resolved.board,
        analog: moving.some((pp) => boardNeeds(pp.pin).some(isAnalogNeed)),
        isFree: (pin) => this.isFree(pin, moving),
        isLegal: (pin) => this.isLegalFor(pin, net, moving),
      });
      if (chosen === null) {
        decision = { kind: "unavailable" };
      } else {
        const fix = buildMoveFix(
          this.resolved,
          board.label,
          chosen.label,
          all ? null : keys,
          this.currentRailKey ?? undefined,
        );
        if (fix === null) {
          decision = { kind: "none" };
        } else {
          this.usedBoardLabels.add(chosen.label);
          decision = { kind: "fix", fix };
        }
      }
    }
    this.decisions.set(key, decision);
    return decision;
  }

  /** Unused, or already carrying the same shared bus the moved pins belong to. */
  private isFree(candidate: BoardPin, moving: PartPinRef[]): boolean {
    if (!this.usedBoardLabels.has(candidate.label)) return true;
    const role = moving[0].pin.role;
    if (!isSharedBusRole(role) || !moving.every((pp) => pp.pin.role === role)) return false;
    const net = this.lookup.get(`${BOARD_PREFIX}${candidate.label}`);
    if (net === undefined) return false;
    for (const member of net.members) {
      const pp = partPinOf(member, this.byRef);
      if (pp !== null && boardNeeds(pp.pin).length > 0 && pp.pin.role !== role) return false;
    }
    return true;
  }

  /**
   * Legality of `candidate` for one part pin (`<ref>.<pin id>`), as the pin chooser
   * judges it. False when the part pin is not in the netlist.
   */
  isLegalForPartPin(candidate: BoardPin, endpoint: string): boolean {
    const key = `${PART_PREFIX}${endpoint}`;
    const net = this.lookup.get(key);
    const pp = partPinOf(key, this.byRef);
    if (net === undefined || pp === null) return false;
    return this.isLegalFor(candidate, net, [pp]);
  }

  /** Runs the legality tests for a candidate pin without recording problems. */
  private isLegalFor(candidate: BoardPin, net: Net, moving: PartPinRef[]): boolean {
    if (candidate.class === "never") return false;
    if (candidate.gpio !== null && this.resolved.board.mcu.flash_gpio.includes(candidate.gpio)) {
      return false;
    }
    const savedProblems = this.problems;
    const savedSeen = this.seen;
    this.problems = [];
    this.seen = new Set<string>();
    this.scratch = true;
    try {
      this.checkRoles(candidate, moving);
      this.checkPullUp(net, candidate, moving);
      this.checkStrapping(candidate, moving, net);
      this.checkBootPulse(candidate, moving);
      return this.problems.length === 0;
    } finally {
      this.scratch = false;
      this.problems = savedProblems;
      this.seen = savedSeen;
    }
  }

  private checkNet(net: Net): void {
    const boardPins: BoardPin[] = [];
    const partPins: PartPinRef[] = [];
    for (const member of net.members) {
      if (member.startsWith(BOARD_PREFIX)) {
        const pin = this.boardByLabel.get(member.slice(BOARD_PREFIX.length));
        if (pin !== undefined) boardPins.push(pin);
      } else {
        const pp = partPinOf(member, this.byRef);
        if (pp !== null) partPins.push(pp);
      }
    }

    // A signal pin wired straight to a supply or ground header (Requirement 5.1): the header's
    // roles never include the signal role, so the wire is unsupported whatever else is on the net.
    const signalPins = partPins.filter((pp) => boardNeeds(pp.pin).length > 0);
    if (signalPins.length > 0) {
      for (const member of net.members) {
        if (!member.startsWith(RAIL_PREFIX)) continue;
        const provides = member.slice(RAIL_PREFIX.length);
        const header = this.resolved.board.power.rails.find((r) => r.provides === provides);
        const railPin = header === undefined ? undefined : this.boardByLabel.get(header.pin);
        if (railPin === undefined) continue;
        this.currentNet = net;
        this.currentPartPins = signalPins;
        this.currentBoard = railPin;
        this.currentRailKey = member;
        this.checkRoles(railPin, signalPins);
        this.currentRailKey = null;
      }
    }

    this.currentNet = net;
    this.currentPartPins = partPins;
    for (const board of boardPins) {
      this.currentBoard = board;
      const endpoint = `board.${board.label}`;
      if (board.class === "never") {
        const why = (board.reserved_for ?? "The board keeps it for itself.").replace(/\.?$/, ".");
        this.add("PIN_RESERVED", null, {
          refs: partPins.map((p) => p.part.ref),
          endpoints: [endpoint],
          message: `${board.label} cannot take a wire. ${why} Move the wire to a free pin.`,
          reason: `Board pin ${board.label} has class "never".`,
        });
        continue;
      }
      this.checkRoles(board, partPins);
      this.checkPullUp(net, board, partPins);
      this.checkStrapping(board, partPins, net);
      this.checkShared(board, partPins);
      this.checkBootPulse(board, partPins);
    }
  }

  private checkRoles(board: BoardPin, partPins: PartPinRef[]): void {
    const endpoint = `board.${board.label}`;
    for (const pp of partPins) {
      for (const need of boardNeeds(pp.pin)) {
        const refs = [pp.part.ref];
        const endpoints = [endpoint, endpointOf(pp)];
        if (isAnalogNeed(need)) {
          if (board.adc === null || board.adc === undefined) {
            this.add("PIN_NOT_ANALOG", null, {
              refs,
              endpoints,
              message: `${board.label} cannot read an analog signal, but ${describePart(pp)} gives one. Move the wire to an analog pin.`,
              reason: `Board pin ${board.label} has no ADC.`,
            });
            continue;
          }
          if (board.adc.unit === 2) {
            if (this.resolved.plan.wifi === true) {
              this.add("ADC2_WITH_WIFI", null, {
                refs,
                endpoints,
                message: `${board.label} cannot read analog values while Wi-Fi is on. Move ${describePart(pp)} to an analog pin of the first group.`,
                reason: `Board pin ${board.label} is on ADC unit 2 and the plan has wifi true.`,
              });
            } else if (this.freeAdc1Exists()) {
              this.add("ADC1_PREFERRED", null, {
                refs,
                endpoints,
                message: `${board.label} reads analog, but a pin of the first analog group is free and works with Wi-Fi later. Moving ${describePart(pp)} there is safer.`,
                reason: `Board pin ${board.label} is on ADC unit 2 and an ADC unit 1 pin is unused.`,
              });
            }
          }
        }
        if (need.boardDrives && board.input_only === true) {
          this.add("PIN_INPUT_ONLY", null, {
            refs,
            endpoints,
            message: `${board.label} can only listen, but ${describePart(pp)} needs the board to send a signal. Move the wire to a pin that can output.`,
            reason: `Board pin ${board.label} has input_only true and the card pin needs the board to drive it.`,
          });
          continue;
        }
        if (!isSatisfied(board, need)) {
          if (isAnalogNeed(need) && (board.adc === null || board.adc === undefined)) {
            continue;
          }
          this.add("PIN_ROLE_UNSUPPORTED", null, {
            refs,
            endpoints,
            message: `${board.label} cannot do the job ${describePart(pp)} needs (${need.anyOf.join(" or ")}). Move the wire to a pin that can.`,
            reason: `Board pin ${board.label} lists roles [${board.roles.join(", ")}], none of which is ${need.anyOf.join(" or ")}.`,
          });
        }
      }
    }
  }

  private freeAdc1Exists(): boolean {
    return this.resolved.board.pins.some(
      (p) =>
        p.adc !== null &&
        p.adc !== undefined &&
        p.adc.unit === 1 &&
        p.class !== "never" &&
        p.roles.includes("analog-in") &&
        !this.usedBoardLabels.has(p.label),
    );
  }

  /** An external pull-up: a two-pin resistor from this net to a 3.3 V net. */
  private hasExternalPullUp(net: Net): boolean {
    for (const member of net.members) {
      const pp = partPinOf(member, this.byRef);
      if (pp === null || pp.part.card === null) continue;
      const iface = pp.part.card.interface;
      if (iface.type !== "passive" || !PULL_UP_KINDS.includes(iface.passive_kind)) continue;
      if (pp.part.pins.length !== 2) continue;
      const other = pp.part.pins.find((p) => p.id !== pp.pin.id);
      if (other === undefined) continue;
      const otherNet = this.lookup.get(`${PART_PREFIX}${pp.part.ref}.${other.id}`);
      if (otherNet !== undefined && otherNet.klass === "supply-3v3") return true;
    }
    return false;
  }

  private checkPullUp(net: Net, board: BoardPin, partPins: PartPinRef[]): void {
    if (board.kind !== "gpio") return;
    if (board.internal_pull === true) return;
    if (this.hasExternalPullUp(net)) return;
    for (const pp of partPins) {
      if (!needsPullUp(pp)) continue;
      this.add("PULLUP_MISSING", null, {
        refs: [pp.part.ref],
        endpoints: [`board.${board.label}`, endpointOf(pp)],
        message: `${board.label} has no built-in pull-up, and ${pp.part.ref} can only pull this signal low. Add a 10k resistor from ${board.label} to 3V3, or move the wire.`,
        reason: `Board pin ${board.label} has no internal pull and the net has no resistor to the 3.3 V rail.`,
      });
    }
  }

  /**
   * What the circuit on a net does to it while the chip resets: `low` (a path to ground),
   * `high` (a path to a supply), `drive` (an output that can be at either level). A part that
   * only listens counts as `listen`. Paths are followed through two-pin parts: a resistor
   * passes either way and adds its resistance, a diode or LED only from its anode to its cathode
   * and marks the path as clamped (an LED conducts and sits near its own drop, so it does not
   * hold a level the way a resistor does), and a capacitor passes nothing. Other pins on the
   * board are inputs while the chip resets. For each kind the strongest path is kept: the
   * smallest series resistance, with a clamped path counting as the strongest.
   */
  private resetPulls(net: Net, seen: ReadonlySet<string>): Map<PullKind, Pull> {
    const out = new Map<PullKind, Pull>();
    const keep = (kind: PullKind, pull: Pull): void => {
      const had = out.get(kind);
      if (had === undefined) {
        out.set(kind, pull);
        return;
      }
      out.set(kind, {
        ohms: had.ohms === null || pull.ohms === null ? null : Math.min(had.ohms, pull.ohms),
        clamped: had.clamped || pull.clamped,
      });
    };
    // A rail is a hard level: nothing hanging on it changes it, so it is not searched further.
    if (net.klass === "ground") return out.set("low", HARD);
    if (net.klass === "supply-3v3" || net.klass === "supply-5v") return out.set("high", HARD);
    for (const member of net.members) {
      const pp = partPinOf(member, this.byRef);
      if (pp === null || pp.part.card === null || seen.has(pp.part.ref)) continue;
      if (pp.pin.role === "nc") continue;
      const outputType = interfaceOutputType(pp.part.card);
      if (pp.pin.direction === "out" || pp.pin.direction === "bidir") {
        keep(outputType === "open-collector" || outputType === "switch-to-gnd" ? "low" : "drive", HARD);
        continue;
      }
      const iface = pp.part.card.interface;
      const twoPin = pp.part.pins.length === 2 && (iface.type === "passive" || iface.type === "load");
      if (!twoPin) {
        // A switch contact pulls the line low when pressed; anything else here only listens.
        if (pp.pin.role === "terminal" && pp.pin.direction === "passive" && outputType === "switch-to-gnd") keep("low", HARD);
        else keep("listen", HARD);
        continue;
      }
      if (iface.type === "passive" && iface.passive_kind === "capacitor") continue;
      const other = pp.part.pins.find((p) => p.id !== pp.pin.id);
      const farNet = other === undefined ? undefined : this.lookup.get(`${PART_PREFIX}${pp.part.ref}.${other.id}`);
      if (farNet === undefined || farNet === net) continue;
      const far = this.resetPulls(farNet, new Set([...seen, pp.part.ref]));
      const polar = pp.pin.role === "anode" || pp.pin.role === "cathode";
      const series = iface.type === "passive" && PULL_UP_KINDS.includes(iface.passive_kind) ? this.ohmsOf(pp.part) : 0;
      const add = (kind: PullKind, f: Pull): void => {
        keep(kind, {
          ohms: f.ohms === null || series === null ? null : f.ohms + series,
          clamped: f.clamped || polar,
        });
      };
      if (polar) {
        // Current flows anode to cathode only.
        const farLow = far.get("low");
        const farHigh = far.get("high");
        const farDrive = far.get("drive");
        if (pp.pin.role === "anode" && farLow !== undefined) add("low", farLow);
        if (pp.pin.role === "cathode" && farHigh !== undefined) add("high", farHigh);
        if (farDrive !== undefined) add("drive", farDrive);
        continue;
      }
      for (const [kind, f] of far) if (kind !== "listen") add(kind, f);
    }
    return out;
  }

  /** The value of a resistor part in ohms, or null when it cannot be read (treated as strong). */
  private ohmsOf(part: ResolvedPart): number | null {
    const parsed = part.entry.value === undefined ? null : parseValue(part.entry.value);
    return parsed !== null && parsed.ok && parsed.value.unit === "ohm" ? parsed.value.value : null;
  }

  /**
   * Whether a pull overcomes the pin's own weak internal pull at reset, so the pin ends up
   * where the pull wants it. A resistor and the internal pull form a divider on the profile's
   * supply voltage and typical internal resistance; the result is read against the profile's
   * input thresholds. A clamped path (an LED) counts as holding the pin whatever its resistor.
   */
  private overcomes(kind: "low" | "high", pull: Pull, strap: NonNullable<BoardPin["strapping"]>): boolean {
    if (pull.clamped || pull.ohms === null) return true;
    const g = this.resolved.board.gpio_electrical;
    const against = strap.default_pull === "up" ? g.pullup_ohm_typ : strap.default_pull === "down" ? (g.pulldown_ohm_typ ?? g.pullup_ohm_typ) : null;
    if (against === null) return true;
    if (kind === "low") {
      // Pulled to ground through R against the internal pull-up: V = Vdd * R / (R + Rint).
      if (strap.default_pull !== "up") return true;
      const volts = (g.vdd_v * pull.ohms) / (pull.ohms + against);
      return volts < g.vih_min_v;
    }
    if (strap.default_pull !== "down") return true;
    const volts = (g.vdd_v * against) / (pull.ohms + against);
    return volts > g.vil_max_v;
  }

  private checkStrapping(board: BoardPin, partPins: PartPinRef[], net: Net): void {
    const strap = board.strapping;
    if (strap === null || strap === undefined) return;
    const pulls = this.resetPulls(net, new Set());
    // What the boot mode needs, against what the attached circuit does. A pull the pin
    // wants anyway is not a fault: an LED to ground on a pin that must be low (or left alone)
    // at start-up is fine; the same LED on a pin that must be high is not. A resistor that
    // is too weak to beat the internal pull is not a fault either.
    const need = strap.must_be_at_boot;
    const opposed: ReadonlySet<string> =
      need === "high"
        ? new Set(["low", "drive"])
        : need === "low" || need === "low-or-floating"
          ? new Set(["high", "drive"])
          : new Set(["low", "high", "drive"]);
    const conflicts: PullKind[] = [];
    for (const [kind, pull] of pulls) {
      if (!opposed.has(kind)) continue;
      if ((kind === "low" || kind === "high") && !this.overcomes(kind, pull, strap)) continue;
      conflicts.push(kind);
    }
    const needText = need === "low-or-floating" ? "low or left alone" : need;
    const wanted = need === "any" ? "" : ` and needs it ${needText} then`;
    // How bad a wrong level is comes from the profile's own consequence line for this pin.
    // A pin with no consequence recorded is not confirmed, so it gets the middle rank.
    const consequence = strap.consequence;
    const severity: Severity =
      consequence === "will-not-boot" ? "blocker" : consequence === "cannot-upload" ? "warning" : consequence === "cosmetic" ? "info" : "warning";
    const unconfirmed = consequence === undefined ? " IGOR has not confirmed how serious this is for this pin." : "";
    const through = [...conflicts].some((k) => pulls.get(k)?.clamped === true && k !== "drive")
      ? " An LED on this pin does not hold a level the way a resistor does: it conducts and pulls the pin toward its own drop, so IGOR counts it as a full pull."
      : "";
    if (conflicts.length > 0) {
      const how = conflicts.includes("drive")
        ? "something on it can drive it either way"
        : conflicts.includes("low")
          ? "something on it pulls it low"
          : "something on it pulls it high";
      this.add("STRAPPING_PIN", severity, {
        refs: partPins.map((p) => p.part.ref),
        endpoints: [`board.${board.label}`],
        message: `${board.label} is read while the board starts up${wanted}, but ${how}. ${strap.effect}${through}${unconfirmed} ${severity === "blocker" ? "Move the wire to a pin that is not read at start-up." : "A pin that is not read at start-up avoids this."}`,
        reason: `Board pin ${board.label} has a strapping entry (must be ${strap.must_be_at_boot} at boot, consequence ${consequence ?? "not confirmed"}); the attached circuit can ${conflicts.join(" and ")} it at reset, against that.`,
      });
      return;
    }
    // Aligned or too-weak pulls say nothing. Only a pin whose net is held by nothing gets the soft
    // note, and a pin where the wrong level is only cosmetic gets none.
    if (pulls.has("low") || pulls.has("high")) return;
    if (consequence === "cosmetic") return;
    this.add("STRAPPING_PIN", consequence === "will-not-boot" || consequence === undefined ? "warning" : "info", {
      refs: partPins.map((p) => p.part.ref),
      endpoints: [`board.${board.label}`],
      message: `${board.label} is read while the board starts up. ${strap.effect} Nothing here drives it, but a different pin is safer.${unconfirmed}`,
      reason: `Board pin ${board.label} has a strapping entry (must be ${strap.must_be_at_boot} at boot, consequence ${consequence ?? "not confirmed"}); the net holds only high-impedance inputs.`,
    });
  }

  private checkShared(board: BoardPin, partPins: PartPinRef[]): void {
    const signals = partPins.filter((pp) => boardNeeds(pp.pin).length > 0);
    if (signals.length < 2) return;
    const first = signals[0].pin.role;
    const sameBus =
      isSharedBusRole(first) && signals.every((pp) => pp.pin.role === first);
    if (sameBus) return;
    this.add("PIN_SHARED", null, {
      refs: signals.map((p) => p.part.ref),
      endpoints: [`board.${board.label}`, ...signals.map(endpointOf)],
      message: `${signals.map(describePart).join(" and ")} are both wired to ${board.label}, and they do not share a bus. Give each its own pin.`,
      reason: `${signals.length} signal pins that are not on one shared bus join board pin ${board.label}.`,
    });
  }

  private checkBootPulse(board: BoardPin, partPins: PartPinRef[]): void {
    const hasBootBehaviour =
      board.boot_behaviour !== null && board.boot_behaviour !== undefined;
    const hasStrapping = board.strapping !== null && board.strapping !== undefined;
    if (!hasBootBehaviour && !hasStrapping) return;
    for (const pp of partPins) {
      if (pp.part.card === null || pp.part.card.off_at_power_up !== true) continue;
      if (!boardNeeds(pp.pin).some((n) => n.boardDrives)) continue;
      this.add("BOOT_PULSE_PIN", null, {
        refs: [pp.part.ref],
        endpoints: [`board.${board.label}`, endpointOf(pp)],
        message: `${board.label} can move while the board resets, and ${pp.part.ref} must stay off at power-up. Move the wire to a calmer pin.`,
        reason: `Board pin ${board.label} has ${hasBootBehaviour ? "boot_behaviour" : "a strapping entry"} and the card has off_at_power_up true.`,
      });
    }
  }
}

/**
 * The generic pin legality test for moving one part pin (`<ref>.<pin id>`) to a board pin.
 * Recipes use it so a recipe's move never lands on a pin the generic rules reject.
 */
export function pinLegalityFor(
  resolved: ResolvedPlan,
  netlist: Netlist,
  endpoint: string,
): (candidate: BoardPin) => boolean {
  const checker = new PinChecker(resolved, netlist);
  return (candidate) => checker.isLegalForPartPin(candidate, endpoint);
}

export const pinsRule: Rule = {
  id: PINS_RULE_ID,
  run(model: Model) {
    const resolved = model.resolution?.resolved ?? null;
    if (resolved === null || model.netlist === null) return {};
    return { problems: new PinChecker(resolved, model.netlist).run() };
  },
};
