/**
 * Gate generation (Requirements 16 and the gate parts of 9, 10, 11 and 12).
 *
 * A gate is a meter check (or a board self-test) that the build must contain.
 * Everything here is data driven: probe points come from the plan, the card and
 * the board profile; expected intervals come from component values and
 * tolerances. Nothing is decided by part id.
 *
 * Phases, in order: part-alone < unpowered < powered < self-test.
 * - Wiring protection (16.3 to 16.9) is always `part-alone` or `unpowered`.
 * - `powered` and `self-test` gates never carry `protects_against`, so they never
 *   count as protection against a damage fault (16.2, 16.12).
 * - Every gate needs a recorded reading (fail closed).
 *
 * Imported-card gates (15.3 to 15.8) and coverage (16.10, 16.11) are separate.
 * Pure: no I/O, no clock, no randomness. The result depends on the plan's
 * content, not on the order of its arrays.
 */
import { parseValue } from "../../parts";
import type { IGORPartCard } from "../../parts";
import { cardView } from "../conservative";
import { roundOutward, REPORT_DECIMALS } from "../interval";
import { netOf } from "../netlist";
import type { NodeKey, ResolvedEndpoint, ResolvedPart, ResolvedPlan } from "../resolve";
import type { Model, Rule } from "../runner";
import { isResistorCard, resistorTolerance } from "../rules/levels";
import type { FaultClass, GateCheck, GatePhase, GateRequirement, JsonValue, Net, Netlist } from "../types";
import { resistorRange } from "../worst-case";

export const GATES_RULE_ID = "gates";

const SUPPLY_RAILS = ["3V3", "5V"] as const;
const GROUND = "GND";
const MV_PER_V = 1000;

type Expect = NonNullable<GateCheck["expect"]>;

function compareText(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

/** Only wiring-protection phases may name the faults they protect against. */
function countsAsProtection(phase: GatePhase): boolean {
  return phase === "part-alone" || phase === "unpowered";
}

/**
 * Returns a copy of `check` that obeys the phase invariant (16.2, 16.12):
 * only part-alone and unpowered gates may carry `protects_against`.
 * Shared by the generic generator and by recipe gates.
 */
export function withPhaseProtection(phase: GatePhase, check: GateCheck): GateCheck {
  const kept: GateCheck = { ...check };
  if (!countsAsProtection(phase)) delete kept.protects_against;
  return kept;
}

function jsonObject(value: unknown): { [key: string]: JsonValue } {
  return value === null || typeof value !== "object" ? {} : (value as { [key: string]: JsonValue });
}

export function isPolarisedCard(card: IGORPartCard): boolean {
  const hasAnodeCathode =
    card.pins.some((p) => p.role === "anode") && card.pins.some((p) => p.role === "cathode");
  if (!hasAnodeCathode) return false;
  const iface = card.interface;
  if (iface.type === "load") return iface.polarized;
  if (iface.type === "passive") return iface.passive_kind === "diode" || iface.passive_kind === "capacitor";
  return false;
}

class GateGenerator {
  private readonly gates = new Map<string, GateRequirement>();
  private readonly lookup: ReadonlyMap<NodeKey, Net>;
  private readonly partByRef = new Map<string, ResolvedPart>();
  /** guest ref -> host ref, for passives that sit on another part's pins (12.6, 16.13). */
  private readonly hostOf = new Map<string, string>();

  constructor(
    private readonly resolved: ResolvedPlan,
    netlist: Netlist,
  ) {
    this.lookup = netOf(netlist);
    for (const part of resolved.parts) this.partByRef.set(part.ref, part);
    this.findHosts();
  }

  run(): GateRequirement[] {
    this.connectionGates();
    this.boardGates();
    for (const part of [...this.resolved.parts].sort((a, b) => compareText(a.ref, b.ref))) {
      if (part.card === null) continue;
      this.supplyGroundGate(part, part.card);
      this.resistorGate(part, part.card);
      this.polarityGate(part, part.card);
      this.i2cPullupGate(part, part.card);
      this.cardMeterGates(part, part.card);
      this.selfTestGate(part, part.card);
      this.unverifiedGates(part, part.card);
    }
    this.dividerGates();
    return [...this.gates.values()];
  }

  // -------------------------------------------------------------------------
  // helpers
  // -------------------------------------------------------------------------

  private add(
    id: string,
    ref: string | null,
    phase: GatePhase,
    check: GateCheck,
    extra: { order_before?: string; selfTest?: GateRequirement["selfTest"] } = {},
  ): void {
    if (this.gates.has(id)) return;
    // Phase invariant: only part-alone and unpowered gates count as protection.
    const kept = withPhaseProtection(phase, check);
    const gate: GateRequirement = {
      id,
      ref,
      source: GATES_RULE_ID,
      phase,
      check: kept,
      requires_reading: true,
    };
    if (extra.order_before !== undefined) gate.order_before = extra.order_before;
    if (extra.selfTest !== undefined) gate.selfTest = extra.selfTest;
    this.gates.set(id, gate);
  }

  private pinLabel(ref: string, pinId: string): string {
    const pin = this.partByRef.get(ref)?.pins.find((p) => p.id === pinId);
    return pin === undefined ? pinId : pin.label;
  }

  private pinProbe(ref: string, pinId: string): string {
    return `ref:${ref}.${pinId}`;
  }

  /** Header label of the first board pin that provides `provides`. */
  private railLabel(provides: string): string | null {
    const rail = this.resolved.board.power.rails.find((r) => r.provides === provides);
    return rail === undefined ? null : rail.pin;
  }

  private railProbe(provides: string): string {
    return `board:${this.railLabel(provides) ?? provides}`;
  }

  private findHosts(): void {
    const parts = [...this.resolved.parts].sort((a, b) => compareText(a.ref, b.ref));
    for (const c of this.resolved.connections) {
      if (c.from === null || c.to === null) continue;
      for (const [a, b] of [
        [c.from, c.to],
        [c.to, c.from],
      ] as const) {
        if (a.kind !== "part" || b.kind !== "part" || a.ref === undefined || b.ref === undefined) continue;
        if (a.ref === b.ref) continue;
        const host = parts.find((p) => p.ref === a.ref);
        const guest = parts.find((p) => p.ref === b.ref);
        if (host?.card == null || guest?.card == null || a.pinId === undefined) continue;
        const kind = guest.card.interface.type === "passive" ? guest.card.interface.passive_kind : null;
        if (kind === null) continue;
        const pinId = a.pinId;
        const hosts = (host.card.hosts ?? []).some(
          (h) => h.passive_kind === kind && Object.values(h.pin_map).includes(pinId),
        );
        const known = this.hostOf.get(guest.ref);
        if (hosts && (known === undefined || compareText(host.ref, known) < 0)) {
          this.hostOf.set(guest.ref, host.ref);
        }
      }
    }
  }

  // -------------------------------------------------------------------------
  // 16.3, 16.9 and wires between parts: per connection
  // -------------------------------------------------------------------------

  private connectionGates(): void {
    for (const c of this.resolved.connections) {
      if (c.from === null || c.to === null) continue;
      const ends = [c.from, c.to];
      const parts = ends.filter((e) => e.kind === "part");
      if (parts.length === 2) this.wireGate(parts[0], parts[1]);
      else if (parts.length === 1) {
        const other = ends.find((e) => e.kind !== "part");
        if (other !== undefined) this.partToBoardGates(parts[0], other);
      }
    }
  }

  private wireGate(a: ResolvedEndpoint, b: ResolvedEndpoint): void {
    if (a.ref === undefined || a.pinId === undefined || b.ref === undefined || b.pinId === undefined) return;
    const first = `${a.ref}.${a.pinId}`;
    const second = `${b.ref}.${b.pinId}`;
    const [x, y] = [first, second].sort(compareText);
    const xRef = x.slice(0, x.indexOf("."));
    this.add(wireId(x, y), xRef, "unpowered", {
      title: `Wire ${x} to ${y}`,
      mode: "continuity",
      red: `ref:${x}`,
      black: `ref:${y}`,
      expect: { state: "continuity" },
      user_action: "USB unplugged.",
      why: "Shows the wire joins the two pins end to end.",
      protects_against: ["missing-wire", "wrong-row"],
      if_fail: [
        {
          reading: "No beep",
          likely: "The wire is missing, loose, or one row off.",
          fix: "Unplug USB. Check both ends of this wire against the step.",
        },
      ],
    });
  }

  private partToBoardGates(part: ResolvedEndpoint, other: ResolvedEndpoint): void {
    if (part.ref === undefined || part.pinId === undefined || other.label === undefined) return;
    const ref = part.ref;
    const pinId = part.pinId;
    const label = other.label;
    const pinText = this.pinLabel(ref, pinId);
    const here = `${ref}.${pinId}`;

    if (other.kind === "rail") {
      const rail = other.key.slice("rail:".length);
      if (rail === GROUND) {
        this.add(`gnd-cont:${here}:${label}`, ref, "unpowered", {
          title: `${ref} ${pinText} to ${label}`,
          mode: "continuity",
          red: this.pinProbe(ref, pinId),
          black: `board:${label}`,
          expect: { state: "continuity" },
          user_action: "USB unplugged.",
          why: `Shows ${ref} ${pinText} reaches ground.`,
          protects_against: ["reversed-supply", "missing-wire", "wrong-row"],
          if_fail: [
            {
              reading: "No beep",
              likely: "The ground wire is missing, loose, or one row off.",
              fix: `Unplug USB. Check the wire from ${ref} ${pinText} to ${label}.`,
            },
          ],
        });
        return;
      }
      this.add(`rail-cont:${here}:${rail}`, ref, "unpowered", {
        title: `${ref} ${pinText} to ${label}`,
        mode: "continuity",
        red: this.pinProbe(ref, pinId),
        black: `board:${label}`,
        expect: { state: "continuity" },
        user_action: "USB unplugged.",
        why: `Shows ${ref} ${pinText} is on the ${rail} rail it should be on.`,
        protects_against: ["wrong-rail", "missing-wire"],
        if_fail: [
          {
            reading: "No beep",
            likely: `The wire to ${label} is missing, loose, or one row off.`,
            fix: `Unplug USB. Check the wire from ${ref} ${pinText} to ${label}.`,
          },
        ],
      });
      for (const wrong of SUPPLY_RAILS) {
        if (wrong === rail || this.railLabel(wrong) === null) continue;
        this.add(`rail-none:${here}:${wrong}`, ref, "unpowered", {
          title: `${ref} ${pinText} is not on ${wrong}`,
          mode: "continuity",
          red: this.pinProbe(ref, pinId),
          black: this.railProbe(wrong),
          expect: { state: "no-continuity" },
          user_action: "USB unplugged.",
          why: `Shows ${ref} ${pinText} is not also joined to the ${wrong} rail.`,
          // Also catches a neighbouring supply wire one row off onto this pin (coverage
          // still claims a fault only when the faulted reading differs from the expected one).
          protects_against: ["wrong-rail", "wrong-row"],
          if_fail: [
            {
              reading: "Beep",
              likely: `${ref} ${pinText} is joined to ${wrong}.`,
              fix: `Unplug USB. Move the wire so ${ref} ${pinText} goes only to ${label}.`,
            },
          ],
        });
      }
      return;
    }

    // A signal wire to a board pin (16.9).
    this.add(`sig-cont:${here}:${label}`, ref, "unpowered", {
      title: `${ref} ${pinText} to ${label}`,
      mode: "continuity",
      red: this.pinProbe(ref, pinId),
      black: `board:${label}`,
      expect: { state: "continuity" },
      user_action: "USB unplugged.",
      why: `Shows the signal wire from ${ref} ${pinText} reaches ${label}.`,
      protects_against: ["missing-wire", "wrong-row"],
      if_fail: [
        {
          reading: "No beep",
          likely: "The wire is missing, loose, or in the wrong row.",
          fix: `Unplug USB. Check the wire from ${ref} ${pinText} to ${label}.`,
        },
      ],
    });
    for (const rail of SUPPLY_RAILS) {
      if (this.railLabel(rail) === null) continue;
      this.add(`sig-none:${here}:${label}:${rail}`, ref, "unpowered", {
        title: `${label} is not on ${rail}`,
        mode: "continuity",
        red: `board:${label}`,
        black: this.railProbe(rail),
        expect: { state: "no-continuity" },
        user_action: "USB unplugged.",
        why: `Shows ${label} is not joined to the ${rail} rail. A signal wire on a supply can destroy the board.`,
        protects_against: ["wrong-row", "wrong-rail"],
        if_fail: [
          {
            reading: "Beep",
            likely: `The signal wire or a neighbouring wire touches ${rail}.`,
            fix: `Unplug USB. Pull the wire out of ${label} and look for a wire in the same row.`,
          },
        ],
      });
    }
  }

  // -------------------------------------------------------------------------
  // 16.5: rail against ground at the board
  // -------------------------------------------------------------------------

  private boardGates(): void {
    const ground = this.railLabel(GROUND);
    if (ground === null) return;
    const used = new Set<string>();
    for (const c of this.resolved.connections) {
      for (const e of [c.from, c.to]) {
        if (e !== null && e.kind === "rail") used.add(e.key.slice("rail:".length));
      }
    }
    for (const rail of SUPPLY_RAILS) {
      if (!used.has(rail) || this.railLabel(rail) === null) continue;
      this.add(`board-short:${rail}`, null, "unpowered", {
        title: `${rail} is not shorted to ground`,
        mode: "continuity",
        red: this.railProbe(rail),
        black: `board:${ground}`,
        expect: { state: "no-continuity" },
        user_action: "USB unplugged. Repeat this at the end of every stage.",
        why: `Shows nothing in the build joins ${rail} to ground.`,
        protects_against: ["supply-short", "wrong-row"],
        if_fail: [
          {
            reading: "Beep",
            likely: `A wire or a part joins ${rail} to ground.`,
            fix: "Unplug USB. Remove the last wire you added and measure again.",
          },
        ],
      });
    }
  }

  // -------------------------------------------------------------------------
  // 16.4: supply against ground, per part
  // -------------------------------------------------------------------------

  private supplyGroundGate(part: ResolvedPart, card: IGORPartCard): void {
    const ground = part.pins.find((p) => p.role === "ground");
    if (ground === undefined) return;
    for (const supply of part.pins) {
      if (supply.role !== "power" || supply.direction === "out") continue;
      this.add(`supply-ground:${part.ref}.${supply.id}`, part.ref, "unpowered", {
        title: `${part.ref} ${supply.label} is not shorted to ${ground.label}`,
        mode: "continuity",
        red: this.pinProbe(part.ref, supply.id),
        black: this.pinProbe(part.ref, ground.id),
        expect: { state: "no-continuity" },
        user_action: "USB unplugged.",
        why: `Shows the supply and ground of ${card.identity.name} are not joined.`,
        protects_against: ["supply-short", "reversed-supply"],
        if_fail: [
          {
            reading: "Beep",
            likely: `${supply.label} and ${ground.label} touch, or the part is in backwards.`,
            fix: "Unplug USB. Lift the part out and look for a solder bridge or a wire in the wrong row.",
          },
        ],
      });
    }
  }

  // -------------------------------------------------------------------------
  // 16.6: resistor values
  // -------------------------------------------------------------------------

  private resistorExpect(part: ResolvedPart): Expect | null {
    if (part.entry.value === undefined) return null;
    const parsed = parseValue(part.entry.value);
    if (!parsed.ok || parsed.value.unit !== "ohm") return null;
    const range = roundOutward(resistorRange(parsed.value.value, resistorTolerance(part)).range, REPORT_DECIMALS);
    return { min: range.min, max: range.max, unit: "ohm" };
  }

  private resistorGate(part: ResolvedPart, card: IGORPartCard): void {
    if (!isResistorCard(card) || part.pins.length !== 2) return;
    const expect = this.resistorExpect(part);
    if (expect === null) return;
    this.add(`resistor:${part.ref}`, part.ref, "unpowered", {
      title: `${part.ref} is ${part.entry.value ?? "the right value"}`,
      mode: "resistance",
      red: this.pinProbe(part.ref, part.pins[0].id),
      black: this.pinProbe(part.ref, part.pins[1].id),
      expect,
      user_action: "USB unplugged. Measure before the second wire of this resistor goes in.",
      why: `Shows ${part.ref} has the value the plan needs. A wrong value can burn out a part or give a wrong reading.`,
      protects_against: ["missing-component", "wrong-value"],
      if_fail: [
        {
          reading: "Far above the range",
          likely: `${part.ref} is a larger resistor than the plan asks for, or it is not in the circuit.`,
          fix: "Unplug USB. Read the colour bands and swap in the right resistor.",
        },
        {
          reading: "Far below the range",
          likely: `${part.ref} is a smaller resistor than the plan asks for.`,
          fix: "Unplug USB. Read the colour bands and swap in the right resistor.",
        },
      ],
    });
  }

  // -------------------------------------------------------------------------
  // 16.7: divider tap to ground, before the tap is wired
  // -------------------------------------------------------------------------

  private dividerGates(): void {
    const ground = this.railLabel(GROUND);
    if (ground === null) return;
    const resistors = this.resolved.parts.filter(
      (p) => p.card !== null && isResistorCard(p.card) && p.pins.length === 2 && this.resistorExpect(p) !== null,
    );
    for (const bottom of resistors) {
      const nets = bottom.pins.map((p) => this.lookup.get(`part:${bottom.ref}.${p.id}`));
      const groundIndex = nets.findIndex((n) => n?.klass === "ground");
      if (groundIndex < 0) continue;
      const tapIndex = groundIndex === 0 ? 1 : 0;
      const tap = nets[tapIndex];
      if (tap === undefined || tap.klass !== "signal") continue;
      const top = resistors.find((r) => r !== bottom && r.pins.some((p) => this.lookup.get(`part:${r.ref}.${p.id}`) === tap));
      if (top === undefined) continue;
      const topFarNet = top.pins
        .map((p) => this.lookup.get(`part:${top.ref}.${p.id}`))
        .find((n) => n !== undefined && n !== tap);
      if (topFarNet === undefined || topFarNet.klass === "ground") continue;
      const expect = this.resistorExpect(bottom);
      if (expect === null) continue;
      const tapPin = bottom.pins[tapIndex];
      const before = this.signalGateFor(tap);
      this.add(
        `divider-tap:${bottom.ref}`,
        bottom.ref,
        "unpowered",
        {
          title: `Divider tap ${bottom.ref} ${tapPin.label} to ground`,
          mode: "resistance",
          red: this.pinProbe(bottom.ref, tapPin.id),
          black: `board:${ground}`,
          expect,
          user_action: "USB unplugged. Measure before the tap is wired to the board pin.",
          why: `Shows the lower resistor ${bottom.ref} sets the divider's ratio. A wrong value puts a wrong voltage on the board pin.`,
          protects_against: ["missing-component", "wrong-value"],
          if_fail: [
            {
              reading: "Outside the range",
              likely: `${bottom.ref} has the wrong value or is not wired to ground.`,
              fix: "Unplug USB. Check the colour bands of both divider resistors and the ground wire.",
            },
          ],
        },
        before === null ? {} : { order_before: before },
      );
    }
  }

  /** Id of the signal-continuity gate of the board pin on `net`, or null. */
  private signalGateFor(net: Net): string | null {
    const ids: string[] = [];
    for (const c of this.resolved.connections) {
      if (c.from === null || c.to === null) continue;
      const board = [c.from, c.to].find((e) => e.kind === "board" && net.members.includes(e.key));
      const part = [c.from, c.to].find((e) => e.kind === "part");
      if (board?.label === undefined || part?.ref === undefined || part.pinId === undefined) continue;
      ids.push(`sig-cont:${part.ref}.${part.pinId}:${board.label}`);
    }
    return ids.sort(compareText)[0] ?? null;
  }

  // -------------------------------------------------------------------------
  // 16.8: polarity
  // -------------------------------------------------------------------------

  private polarityGate(part: ResolvedPart, card: IGORPartCard): void {
    if (!isPolarisedCard(card)) return;
    const anode = part.pins.find((p) => p.role === "anode");
    const cathode = part.pins.find((p) => p.role === "cathode");
    if (anode === undefined || cathode === undefined) return;
    this.add(`polarity:${part.ref}`, part.ref, "unpowered", {
      title: `${part.ref} is the right way round`,
      mode: "diode",
      red: this.pinProbe(part.ref, anode.id),
      black: this.pinProbe(part.ref, cathode.id),
      expect: { state: "continuity" },
      user_action: "USB unplugged. Red probe on the anode, black on the cathode. A reading that conducts means it is the right way round.",
      why: `Shows the ${anode.label} side faces the supply side. A part in backwards can be damaged.`,
      protects_against: ["reversed-polarity"],
      if_fail: [
        {
          reading: "No reading (open)",
          likely: `${part.ref} is in backwards.`,
          fix: `Unplug USB. Turn ${part.ref} round so the ${anode.label} leg is where the step shows.`,
        },
      ],
    });
  }

  // -------------------------------------------------------------------------
  // 9.7: part-alone pull-up check when the card says "varies"
  // -------------------------------------------------------------------------

  private i2cPullupGate(part: ResolvedPart, card: IGORPartCard): void {
    const iface = card.interface;
    if (iface.type !== "i2c" || iface.pullups_onboard.present !== "varies") return;
    const sda = part.pins.find((p) => p.role === "i2c-sda");
    const supply = part.pins.find((p) => p.role === "power" && p.direction !== "out");
    if (sda === undefined || supply === undefined) return;
    const check: GateCheck = {
      title: `${part.ref} ${sda.label} pull-up`,
      mode: "resistance",
      red: this.pinProbe(part.ref, sda.id),
      black: this.pinProbe(part.ref, supply.id),
      user_action: "Part on its own, nothing connected. Write down the reading.",
      why: `Some versions of ${card.identity.name} have pull-up resistors and some do not. The reading says whether IGOR must add them.`,
      protects_against: ["missing-component"],
      if_fail: [
        {
          reading: "Open (no reading)",
          likely: "This board has no pull-up resistors, so IGOR adds them.",
          fix: "Tell IGOR the reading. It will add the pull-ups.",
        },
      ],
    };
    const ohms = iface.pullups_onboard.ohms;
    if (ohms !== null && ohms !== undefined) {
      const range = roundOutward(resistorRange(ohms, null).range, REPORT_DECIMALS);
      check.expect = { min: range.min, max: range.max, unit: "ohm" };
    }
    this.add(`i2c-pullup:${part.ref}`, part.ref, "part-alone", check);
  }

  // -------------------------------------------------------------------------
  // card meter checks, hosted part-alone checks (12.6), ADC widening (10.4)
  // -------------------------------------------------------------------------

  private defaultVariantId(card: IGORPartCard): string | null {
    return (card.variants ?? []).find((v) => v.default === true)?.id ?? null;
  }

  private cardMeterGates(part: ResolvedPart, card: IGORPartCard): void {
    const variant = part.variantId ?? this.defaultVariantId(card);
    const pinIds = new Set(part.pins.map((p) => p.id));
    for (const m of card.checks.meter) {
      // A check names the variants it applies to; and never a pin the placed variant does not have
      // (the planner would send the person to probe a pin that is not on their part).
      if (m.variants !== undefined && (variant === null || !m.variants.includes(variant))) continue;
      if ([m.red, m.black].some((p) => p.startsWith("pin:") && part.pins.length > 0 && !pinIds.has(p.slice("pin:".length)))) continue;
      const byVariant = variant === null ? undefined : m.expect_by_variant?.[variant];
      let expect: Expect | undefined = byVariant ?? m.expect;
      if (expect !== undefined && m.mode === "dc-voltage") expect = this.widenForAdc(card, m.red, expect);
      const check: GateCheck = { title: m.title, mode: m.mode, red: m.red, black: m.black, why: m.why };
      if (expect !== undefined) check.expect = expect;
      if (m.user_action !== undefined) check.user_action = m.user_action;
      if (m.protects_against !== undefined) check.protects_against = [...m.protects_against] as FaultClass[];
      if (m.if_fail !== undefined) check.if_fail = m.if_fail;
      const before = m.phase === "part-alone" ? this.firstWireOf(part.ref) : null;
      this.add(`card:${part.ref}:${m.id}`, part.ref, m.phase, check, before === null ? {} : { order_before: before });
    }
  }

  /** A hosted part's part-alone checks come before the first wire that joins it to its host (12.6). */
  private firstWireOf(ref: string): string | null {
    if (!this.hostOf.has(ref)) return null;
    const ids: string[] = [];
    for (const c of this.resolved.connections) {
      if (c.from === null || c.to === null || c.from.kind !== "part" || c.to.kind !== "part") continue;
      if (c.from.ref !== ref && c.to.ref !== ref) continue;
      if (c.from.pinId === undefined || c.to.pinId === undefined) continue;
      const [x, y] = [`${c.from.ref ?? ""}.${c.from.pinId}`, `${c.to.ref ?? ""}.${c.to.pinId}`].sort(compareText);
      ids.push(wireId(x, y));
    }
    return ids.sort(compareText)[0] ?? null;
  }

  /**
   * 10.4: the ADC cannot read outside its usable range. When an analog output can
   * leave that range and the gate's expectation reaches into the clipped zone, the
   * expected interval grows to the output's full range.
   */
  private widenForAdc(card: IGORPartCard, probe: string, expect: Expect): Expect {
    const iface = card.interface;
    if (iface.type !== "analog" || !("unit" in expect)) return expect;
    const pinId = probe.startsWith("pin:") ? probe.slice("pin:".length) : null;
    if (pinId === null || !card.pins.some((p) => p.id === pinId && p.role === "analog-out")) return expect;
    const adc = this.resolved.board.gpio_electrical.adc;
    const scale = expect.unit === "mV" ? MV_PER_V : 1;
    const usableMin = (adc.usable_min_mv / MV_PER_V) * scale;
    const usableMax = (adc.usable_max_mv / MV_PER_V) * scale;
    const outMin = iface.out_min_v * scale;
    const outMax = iface.out_max_v * scale;
    if (outMin >= usableMin && outMax <= usableMax) return expect;
    return {
      min: expect.min < usableMin ? Math.min(expect.min, outMin) : expect.min,
      max: expect.max > usableMax ? Math.max(expect.max, outMax) : expect.max,
      unit: expect.unit,
    };
  }

  // -------------------------------------------------------------------------
  // 15.3 to 15.8: extra gates for cards nobody has held yet
  // -------------------------------------------------------------------------

  /**
   * Only adds gates, never removes or changes one, so an imported card always has
   * every gate of the same card as verified (15.1). `requires_reading` is already
   * true on every gate (15.6). `community-tested` gets the label gate only (15.8).
   */
  private unverifiedGates(part: ResolvedPart, card: IGORPartCard): void {
    const view = cardView(card);
    if (!view.needsLabelConfirmation) return;
    const ref = part.ref;
    this.add(`label-confirm:${ref}`, ref, "part-alone", {
      title: `${ref}: confirm the pin labels on your part`,
      mode: "label-confirm",
      red: `body:${ref}`,
      black: `body:${ref}`,
      user_action: `Part on its own, nothing wired. Read the printed labels on your ${card.identity.name} and compare each one with the step. Write down what you see.`,
      why: `IGOR has not checked ${card.identity.name} on a real part. Labels and pin order differ between sellers, and a swapped supply pin can destroy the part.`,
      if_fail: [
        {
          reading: "A label or the order differs",
          likely: "Your part is a different version from the card.",
          fix: "Do not wire it yet. Tell IGOR what is printed on your part.",
        },
      ],
    });
    if (!view.imported) return;

    const ground = part.pins.find((p) => p.role === "ground");
    for (const supply of part.pins) {
      if (ground === undefined || supply.role !== "power" || supply.direction === "out") continue;
      this.add(`imported-supply-ground:${ref}.${supply.id}`, ref, "part-alone", {
        title: `${ref} ${supply.label} is not shorted to ${ground.label}`,
        mode: "continuity",
        red: this.pinProbe(ref, supply.id),
        black: this.pinProbe(ref, ground.id),
        expect: { state: "no-continuity" },
        user_action: "Part on its own, nothing wired.",
        why: `Shows ${card.identity.name} has no short between supply and ground before it goes on the board.`,
        protects_against: ["supply-short"],
        if_fail: [
          {
            reading: "Beep",
            likely: `${supply.label} and ${ground.label} touch inside the part, or the labels are not what the card says.`,
            fix: "Do not use this part. Try another one.",
          },
        ],
      });
    }

    const rail = this.resolved.board.power.rails.find((r) => r.provides === "3V3");
    if (rail === undefined) return;
    for (const c of this.resolved.connections) {
      if (c.from === null || c.to === null) continue;
      const end = [c.from, c.to].find((e) => e.kind === "part" && e.ref === ref);
      const other = [c.from, c.to].find((e) => e.kind === "board");
      if (end === undefined || other === undefined || end.pinId === undefined || other.label === undefined) continue;
      const pin = part.pins.find((p) => p.id === end.pinId);
      if (pin === undefined || pin.direction !== "out" || pin.role === "power") continue;
      const here = `${ref}.${pin.id}`;
      // Powered gate: carries no `protects_against`, so it never counts as damage protection.
      this.add(
        `imported-out-v:${here}:${other.label}`,
        ref,
        "powered",
        {
          title: `${ref} ${pin.label} output, signal wire not yet connected`,
          mode: "dc-voltage",
          red: this.pinProbe(ref, pin.id),
          black: this.railProbe(GROUND),
          expect: { min: 0, max: rail.max_v, unit: "V" },
          user_action: `Power the part, but leave the wire from ${pin.label} to ${other.label} out. Measure, then unplug USB before adding that wire.`,
          why: `IGOR assumes an unchecked part may put out more than the board accepts. 5 V on a board pin can destroy the ESP32.`,
          if_fail: [
            {
              reading: `Above ${rail.max_v} V`,
              likely: `${card.identity.name} outputs the supply voltage, not 3.3 V.`,
              fix: `Unplug USB. Do not connect ${pin.label} to ${other.label}. Add a divider or level shifter first.`,
            },
          ],
        },
        { order_before: `sig-cont:${here}:${other.label}` },
      );
    }
  }

  // -------------------------------------------------------------------------
  // 16.12, 16.13, 9.9: board self-test
  // -------------------------------------------------------------------------

  private selfTestGate(part: ResolvedPart, card: IGORPartCard): void {
    const test = card.checks.self_test;
    const iface = card.interface;
    let command: string;
    let params: { [key: string]: JsonValue };
    let pass: { [key: string]: JsonValue };
    let userAction: string | undefined;
    let hints = test?.if_fail;
    let viaHost = false;
    if (test !== null) {
      command = test.command;
      params = jsonObject(test.params);
      pass = jsonObject(test.pass);
      userAction = test.needs_user ? test.prompt : undefined;
      viaHost = test.via_host === true;
    } else if (iface.type === "i2c") {
      // 9.9: an I2C part always gets a scan, and an ID read where the card has an ID register.
      const addresses: JsonValue[] = [...iface.addresses];
      if (iface.id_register === null) {
        command = "i2c_scan";
        params = { addresses };
        pass = { found_one_of: addresses };
      } else {
        command = "i2c_id";
        params = { addresses, reg: iface.id_register.reg, len: 1 };
        pass = { found_one_of: addresses, id_one_of: [...iface.id_register.expect] };
      }
      hints = [
        {
          reading: "No device answers",
          likely: "SDA and SCL swapped, or no power to the module.",
          fix: "Unplug USB. Check SDA, SCL, VCC and GND against the step.",
        },
      ];
    } else {
      return;
    }
    const attach = viaHost ? (this.hostOf.get(part.ref) ?? part.ref) : part.ref;
    const attachPart = this.partByRef.get(attach) ?? part;
    const signal =
      attachPart.pins.find((p) => p.role !== "power" && p.role !== "ground" && p.role !== "nc") ?? attachPart.pins[0];
    const check: GateCheck = {
      title: `Board self-test: ${card.identity.name}`,
      mode: "self-test",
      red: signal === undefined ? `ref:${attach}` : this.pinProbe(attach, signal.id),
      black: this.railProbe(GROUND),
      why: `The board runs "${command}" to prove ${part.ref} is wired and alive.`,
    };
    if (userAction !== undefined) check.user_action = userAction;
    if (hints !== undefined) check.if_fail = hints;
    this.add(`selftest:${part.ref}`, attach, "self-test", check, {
      selfTest: { command, params, pass, via_host: viaHost },
    });
  }
}

function wireId(x: string, y: string): string {
  return `wire-cont:${x}:${y}`;
}

/** Gates of the generic rules for a resolved plan. Sorted by the runner. */
export function generateGates(resolved: ResolvedPlan, netlist: Netlist): GateRequirement[] {
  // The gates rule and the coverage rule both ask for the gates of the same model in one
  // check. The output depends only on these two objects, so it is worked out once per pair.
  const cached = generated.get(resolved);
  if (cached !== undefined && cached.netlist === netlist) return [...cached.gates];
  const gates = new GateGenerator(resolved, netlist).run();
  generated.set(resolved, { netlist, gates });
  return [...gates];
}

const generated = new WeakMap<ResolvedPlan, { netlist: Netlist; gates: readonly GateRequirement[] }>();

/** The registered rule: adds the gate requirements. */
export const gatesRule: Rule = {
  id: GATES_RULE_ID,
  run(model: Model) {
    const resolved = model.resolution?.resolved ?? null;
    if (resolved === null || model.netlist === null) return {};
    return { gates: generateGates(resolved, model.netlist) };
  },
};
