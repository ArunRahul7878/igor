/**
 * `draftPlan`: "these parts, these behaviours" in, an IGOR Plan out.
 *
 * It writes the honest naive plan: every supply pin to the rail its card recommends, grounds to
 * GND, every signal pin to a board pin picked by the rules' own pin chooser with the rules' own
 * legality test, shared buses wired as one bus, and the behaviour in the plan's declarative
 * format. It adds no protection part (resistor, divider, capacitor): the caller runs
 * `checkPlan` and `acceptFixes`, and the same rules that check pasted plans add them.
 * Deterministic: the same choices always give the same plan.
 */
import type { BoardPin, IGORBoardProfile, IGORPartCard, IGORPlan, Library, Pin } from "../parts";
import { buildNetlist, chooseBoardPin, pinLegalityFor, resolvePlan } from "../rules";
import { partNames, plannedBehaviour } from "./behaviour";
import type { Choices, Draft, PartChoice, Unwired } from "./types";

type PlanPart = IGORPlan["parts"][number];
type Connection = IGORPlan["connections"][number];

/** Card pin roles that carry a signal the board must read or drive. */
const SIGNAL_ROLES: ReadonlySet<Pin["role"]> = new Set<Pin["role"]>([
  "digital-out",
  "digital-in",
  "analog-out",
  "pulse-out",
  "pwm-in",
  "clock-in",
  "i2c-sda",
  "i2c-scl",
  "uart-tx",
  "uart-rx",
  "onewire",
]);

/** Roles several parts share on one board pin. */
const BUS_ROLES: ReadonlySet<Pin["role"]> = new Set<Pin["role"]>(["i2c-sda", "i2c-scl", "onewire"]);

/** What a board pin must be able to do for a card pin that the rules' role table does not cover. */
type Extra = "drive" | "listen" | null;

function supplyRail(card: IGORPartCard, variant: string | undefined): string | null {
  const variants = card.variants ?? [];
  const v = variants.find((x) => x.id === variant) ?? variants.find((x) => x.default === true);
  const own = (v?.electrical as { supply?: { recommended_rail?: string | null } | null } | undefined)?.supply?.recommended_rail;
  return own ?? card.electrical.supply?.recommended_rail ?? null;
}

function railPin(profile: IGORBoardProfile, provides: string): string | null {
  return profile.power.rails.find((r) => r.provides === provides)?.pin ?? null;
}

const endpointOf = (ref: string, pin: string): string => `${ref}.${pin}`;

class Drafter {
  readonly connections: Connection[] = [];
  readonly unwired: Unwired[] = [];
  private readonly used = new Set<string>();
  private readonly bus = new Map<string, string>();
  private resolvedParts: ReturnType<typeof resolvePlan>["resolved"] = null;

  constructor(
    private readonly parts: PlanPart[],
    private readonly profile: IGORBoardProfile,
    private readonly library: Library,
    private readonly names: Map<string, string>,
  ) {
    this.resolvedParts = resolvePlan(this.basePlan(), library).resolved;
  }

  private basePlan(): IGORPlan {
    return {
      igor_plan: "1.0",
      title: "Draft",
      board: this.profile.id,
      parts: this.parts,
      connections: this.connections,
    } as IGORPlan;
  }

  pinsOf(ref: string): Pin[] {
    return this.resolvedParts?.parts.find((p) => p.ref === ref)?.pins ?? [];
  }

  cardOf(ref: string): IGORPartCard | null {
    return this.resolvedParts?.parts.find((p) => p.ref === ref)?.card ?? null;
  }

  private skip(ref: string, pin: string, why: string, blocking = true): void {
    this.unwired.push({ ref, pin, why, blocking });
  }

  private wire(ref: string, pin: string, boardLabel: string): void {
    this.connections.push({ from: endpointOf(ref, pin), to: `board.${boardLabel}` });
  }

  private rail(ref: string, pin: Pin, provides: string | null, what: string): void {
    const label = provides === null ? null : railPin(this.profile, provides);
    if (label === null) {
      this.skip(ref, pin.id, `${this.names.get(ref) ?? ref} does not say what ${what} it needs, so ${pin.label} is not wired.`);
      return;
    }
    this.wire(ref, pin.id, label);
  }

  /** The board pin for one signal pin, by the rules' chooser and legality test. Null when none is left. */
  private choose(ref: string, pin: Pin, extra: Extra): BoardPin | null {
    const bus = BUS_ROLES.has(pin.role) ? this.bus.get(pin.role) : undefined;
    if (bus !== undefined) return this.profile.pins.find((p) => p.label === bus) ?? null;
    const resolved = resolvePlan(this.basePlan(), this.library).resolved;
    if (resolved === null) return null;
    const legal = pinLegalityFor(resolved, buildNetlist(resolved), endpointOf(ref, pin.id));
    return chooseBoardPin({
      board: this.profile,
      analog: pin.role === "analog-out",
      isFree: (p) => !this.used.has(p.label),
      isLegal: (p) => {
        if (p.kind !== "gpio") return false;
        if (extra === "drive" && (p.input_only === true || !p.roles.includes("digital-out"))) return false;
        if (extra === "listen" && !(p.roles.includes("digital-in") || p.roles.includes("digital-in-pullup"))) return false;
        return legal(p);
      },
    });
  }

  signal(ref: string, pin: Pin, extra: Extra): void {
    const chosen = this.choose(ref, pin, extra);
    if (chosen === null) {
      this.skip(ref, pin.id, `No free board pin is left for ${this.names.get(ref) ?? ref} ${pin.label}.`);
      return;
    }
    this.used.add(chosen.label);
    if (BUS_ROLES.has(pin.role)) this.bus.set(pin.role, chosen.label);
    this.wire(ref, pin.id, chosen.label);
  }

  /** Wires one part. Pairs a part pin with another part's pin by role when the card says it connects to a part. */
  part(choice: PlanPart, paired: Set<string>): void {
    const ref = choice.ref;
    const card = this.cardOf(ref);
    if (card === null) return;
    const pins = this.pinsOf(ref).filter((p) => p.required !== false);
    const iface = card.interface as { type: string; output_type?: string; passive_kind?: string };
    const switchToGnd = iface.type === "digital" && iface.output_type === "switch-to-gnd";
    const terminals = pins.filter((p) => p.role === "terminal");
    const wiper = pins.some((p) => p.role === "analog-out");
    const pot = iface.type === "passive" && wiper;
    const gnd = railPin(this.profile, "GND");

    for (const pin of pins) {
      switch (pin.role) {
        case "power":
          this.rail(ref, pin, supplyRail(card, choice.variant), "supply");
          break;
        case "ground":
          if (gnd === null) this.skip(ref, pin.id, "The board has no ground pin.");
          else this.wire(ref, pin.id, gnd);
          break;
        case "anode":
          if (iface.type === "load") this.signal(ref, pin, "drive");
          else this.skip(ref, pin.id, `${this.names.get(ref) ?? ref} is a helper part: IGOR adds it where it is needed.`, false);
          break;
        case "cathode":
          if (iface.type === "load" && gnd !== null) this.wire(ref, pin.id, gnd);
          else this.skip(ref, pin.id, `${this.names.get(ref) ?? ref} is a helper part: IGOR adds it where it is needed.`, false);
          break;
        case "terminal":
          if (switchToGnd) {
            if (pin === terminals[0]) this.signal(ref, pin, "listen");
            else if (gnd !== null) this.wire(ref, pin.id, gnd);
          } else if (pot) {
            // The outer terminals go across the logic supply and ground, the wiper to an analog pin.
            if (pin === terminals[0] && gnd !== null) this.wire(ref, pin.id, gnd);
            else this.rail(ref, pin, "3V3", "supply");
          } else {
            this.skip(ref, pin.id, `${this.names.get(ref) ?? ref} is a helper part: IGOR adds it where it is needed.`, false);
          }
          break;
        case "bridge-exc+":
        case "bridge-exc-":
        case "bridge-sig+":
        case "bridge-sig-":
          this.pair(ref, pin, paired);
          break;
        case "config":
        case "nc":
        case "spi-sck":
        case "spi-mosi":
        case "spi-miso":
        case "spi-cs":
          if (pin.role.startsWith("spi")) this.skip(ref, pin.id, "SPI parts are not supported here yet.");
          break;
        default:
          if (SIGNAL_ROLES.has(pin.role)) this.signal(ref, pin, null);
      }
    }
  }

  /** A bridge pin goes to the same-role pin of another part (a load cell to its amplifier). */
  private pair(ref: string, pin: Pin, paired: Set<string>): void {
    for (const other of this.parts) {
      if (other.ref === ref) continue;
      const match = this.pinsOf(other.ref).find((p) => p.role === pin.role && !paired.has(endpointOf(other.ref, p.id)));
      if (match === undefined) continue;
      if (paired.has(endpointOf(ref, pin.id))) return;
      paired.add(endpointOf(ref, pin.id));
      paired.add(endpointOf(other.ref, match.id));
      this.connections.push({ from: endpointOf(ref, pin.id), to: endpointOf(other.ref, match.id) });
      return;
    }
    if (!paired.has(endpointOf(ref, pin.id))) this.skip(ref, pin.id, `${this.names.get(ref) ?? ref} ${pin.label} needs an amplifier module to connect to.`);
  }
}

function titleOf(parts: readonly PartChoice[], names: Map<string, string>): string {
  const list = [...new Set(parts.map((p) => names.get(p.ref) ?? p.ref))];
  const text = `My project: ${list.join(", ")}`;
  return text.length <= 80 ? text : `${text.slice(0, 77)}...`;
}

/** The honest naive plan for what the person has and what they want it to do. */
export function draftPlan(choices: Choices, library: Library, profile: IGORBoardProfile): Draft {
  const seen = new Set<string>();
  const known = choices.parts.filter((p) => {
    if (seen.has(p.ref) || !library.partCards.has(p.part)) return false;
    seen.add(p.ref);
    return true;
  });
  // Helper parts (a resistor, a capacitor) are not drafted: IGOR adds them where the rules need them.
  const names = partNames(known, library);
  const planParts: PlanPart[] = known.map((p) => ({
    ref: p.ref,
    part: p.part,
    ...(p.variant === undefined ? {} : { variant: p.variant }),
    ...(p.value === undefined ? {} : { value: p.value }),
    name: (names.get(p.ref) ?? p.ref).slice(0, 40),
  }));

  const d = new Drafter(planParts, profile, library, names);
  const paired = new Set<string>();
  for (const part of planParts) d.part(part, paired);

  if (d.connections.length === 0 || planParts.length === 0) return { plan: null, unwired: d.unwired, dropped: [] };

  const behaviour = plannedBehaviour({ parts: known, rules: choices.rules, shows: choices.shows }, library);
  const hasBehaviour = behaviour.rules.length > 0 || behaviour.display.length > 0;
  const plan: IGORPlan = {
    igor_plan: "1.0",
    title: titleOf(known, names),
    description: "Made on the IGOR make page from the parts the person has.",
    board: profile.id,
    power: { source: "usb" },
    wifi: false,
    parts: planParts as IGORPlan["parts"],
    connections: d.connections as IGORPlan["connections"],
    ...(hasBehaviour
      ? ({
          behavior: {
            summary: behaviour.summary === "" ? "Runs the rules of this plan." : behaviour.summary,
            sample_ms: behaviour.sample_ms,
            ...(behaviour.rules.length === 0 ? {} : { rules: behaviour.rules }),
            ...(behaviour.display.length === 0 ? {} : { display: behaviour.display }),
          } as IGORPlan["behavior"],
        } as Pick<IGORPlan, "behavior">)
      : {}),
    source: { kind: "human" },
  };
  return { plan, unwired: d.unwired, dropped: behaviour.dropped };
}

/** The choices without one part, and without every rule and display that names it. Never renames another part. */
export function removePart(choices: Choices, ref: string): Choices {
  return {
    ...choices,
    parts: choices.parts.filter((p) => p.ref !== ref),
    rules: choices.rules.filter((r) => r.ref !== ref && ![...r.then, ...(r.otherwise ?? [])].some((a) => a.target === ref)),
    shows: choices.shows
      .filter((s) => s.target !== ref)
      .map((s) => ({ ...s, readings: s.readings.filter((x) => x.ref !== ref) }))
      .filter((s) => s.readings.length > 0),
  };
}
