/**
 * Hosted passive rules (Requirement 12). A bridge (a load cell) never talks to the
 * board. Each of its four pins must sit in the same net as the pin of a hosting
 * part (the amplifier) that the host card's `hosts.pin_map` names for that role.
 *
 * Every fact comes from the cards. Nothing here names a card.
 *
 * - BRIDGE_NEEDS_AMPLIFIER: a bridge pin lands on a board pin or a rail, or the plan
 *   has no part that hosts bridges (the message names the amplifier cards).
 * - BRIDGE_SIGN_REVERSED (info): the two signal pins are exchanged.
 * - BRIDGE_MISWIRED: any other wrong pairing. A clean exchange of two bridge pins
 *   gets a fix that moves the two wires; anything else gets no fix.
 *
 * Meter gates for the hosted part (12.6) belong to the gate generator (group 9).
 */
import type { IGORPartCard } from "../../parts";
import { netOf } from "../netlist";
import { defaultSeverity } from "../problems";
import type { ProblemCode } from "../problems";
import type { NodeKey, ResolvedConnection, ResolvedPart, ResolvedPlan } from "../resolve";
import type { Model, Rule } from "../runner";
import type { Fix, Net, PatchOp, Problem } from "../types";

export const PASSIVES_RULE_ID = "passives";

const BOARD_PREFIX = "board:";
const RAIL_PREFIX = "rail:";
const PART_PREFIX = "part:";
const BRIDGE_KIND = "bridge";
const SIGNAL_ROLES: readonly string[] = ["bridge-sig+", "bridge-sig-"];

function compareText(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

interface Host {
  part: ResolvedPart;
  /** Guest role to host pin id. */
  pinMap: { [role: string]: string };
}

interface GuestPin {
  ref: string;
  pinId: string;
  label: string;
  role: string;
  net: Net | undefined;
}

function isBridge(card: IGORPartCard): boolean {
  return card.interface.type === "passive" && card.interface.passive_kind === BRIDGE_KIND;
}

class PassiveChecker {
  readonly problems: Problem[] = [];
  private readonly lookup: ReadonlyMap<NodeKey, Net>;

  constructor(
    private readonly resolved: ResolvedPlan,
    nets: readonly Net[],
    private readonly model: Model,
  ) {
    this.lookup = netOf({ nets: [...nets] });
  }

  run(): void {
    const usable = this.resolved.parts
      .filter((p) => p.card !== null && this.usable(p))
      .sort((a, b) => compareText(a.ref, b.ref));
    const bridges = usable.filter((p) => isBridge(p.card as IGORPartCard));
    if (bridges.length === 0) return;
    const hosts = this.hostsOf(usable);
    for (const bridge of bridges) this.checkBridge(bridge, hosts);
  }

  private usable(part: ResolvedPart): boolean {
    if (part.card === null) return false;
    if (part.variantId === null) return true;
    return (part.card.variants ?? []).some((v) => v.id === part.variantId);
  }

  private hostsOf(parts: ResolvedPart[]): Host[] {
    const out: Host[] = [];
    for (const part of parts) {
      for (const hosting of (part.card as IGORPartCard).hosts ?? []) {
        if (hosting.passive_kind === BRIDGE_KIND) out.push({ part, pinMap: hosting.pin_map });
      }
    }
    return out;
  }

  private add(
    code: ProblemCode,
    parts: { refs: string[]; endpoints: string[]; message: string; reason: string; fix?: Fix | null },
  ): void {
    this.problems.push({
      code,
      severity: defaultSeverity(code),
      refs: [...new Set(parts.refs)].sort(compareText),
      endpoints: [...new Set(parts.endpoints)].sort(compareText),
      message: parts.message,
      reason: parts.reason,
      rule: PASSIVES_RULE_ID,
      fix: parts.fix ?? null,
    });
  }

  /** Names of the library cards that host bridges, in a fixed order. */
  private amplifierNames(): string[] {
    const names: string[] = [];
    for (const id of [...this.model.context.library.partCards.keys()].sort(compareText)) {
      const card = this.model.context.library.partCards.get(id)?.card;
      if (card !== undefined && (card.hosts ?? []).some((h) => h.passive_kind === BRIDGE_KIND)) {
        names.push(card.identity.name);
      }
    }
    return names;
  }

  private checkBridge(bridge: ResolvedPart, hosts: Host[]): void {
    const pins: GuestPin[] = bridge.pins
      .filter((p) => p.role.startsWith("bridge-"))
      .map((p) => ({
        ref: bridge.ref,
        pinId: p.id,
        label: p.label,
        role: p.role,
        net: this.lookup.get(`${PART_PREFIX}${bridge.ref}.${p.id}`),
      }))
      .sort((a, b) => compareText(a.pinId, b.pinId));

    if (hosts.length === 0) {
      const names = this.amplifierNames();
      const list = names.length > 0 ? ` Use ${names.join(" or ")}.` : "";
      this.add("BRIDGE_NEEDS_AMPLIFIER", {
        refs: [bridge.ref],
        endpoints: pins.map((p) => `${p.ref}.${p.pinId}`),
        message: `${bridge.ref} cannot be read by the board directly. Add an amplifier that takes a bridge sensor.${list}`,
        reason: "The plan has no part whose card hosts a bridge.",
      });
      return;
    }

    // 12.2: a bridge pin on a board pin or a rail.
    const direct = pins.filter(
      (p) =>
        p.net !== undefined &&
        p.net.members.some((m) => m.startsWith(BOARD_PREFIX) || m.startsWith(RAIL_PREFIX)),
    );
    if (direct.length > 0) {
      const names = this.amplifierNames();
      this.add("BRIDGE_NEEDS_AMPLIFIER", {
        refs: [bridge.ref],
        endpoints: direct.map((p) => `${p.ref}.${p.pinId}`),
        message: `${bridge.ref} must connect to the amplifier, not to the board or a power pin${names.length > 0 ? ` (${names.join(" or ")})` : ""}. Wire each of its four wires to the matching amplifier pin.`,
        reason: "A bridge pin shares a net with a board pin or rail.",
      });
    }
    const directKeys = new Set(direct.map((p) => p.pinId));

    // 12.1: which guest role does each pin's net actually meet on a host?
    const actual = new Map<string, string>();
    const wrong: GuestPin[] = [];
    for (const pin of pins) {
      if (directKeys.has(pin.pinId) || pin.net === undefined || pin.net.members.length < 2) continue;
      const roles = new Set<string>();
      for (const host of hosts) {
        for (const role of Object.keys(host.pinMap).sort(compareText)) {
          if (pin.net.members.includes(`${PART_PREFIX}${host.part.ref}.${host.pinMap[role]}`)) roles.add(role);
        }
      }
      if (roles.has(pin.role)) continue;
      wrong.push(pin);
      if (roles.size === 1) actual.set(pin.pinId, [...roles][0]);
    }

    const handled = new Set<string>();
    for (const a of wrong) {
      if (handled.has(a.pinId)) continue;
      const wantsA = actual.get(a.pinId);
      const partner = wrong.find(
        (b) => b.pinId !== a.pinId && !handled.has(b.pinId) && wantsA === b.role && actual.get(b.pinId) === a.role,
      );
      if (partner !== undefined) {
        handled.add(a.pinId);
        handled.add(partner.pinId);
        this.reportExchange(bridge, a, partner);
      }
    }
    for (const pin of wrong) {
      if (handled.has(pin.pinId)) continue;
      this.add("BRIDGE_MISWIRED", {
        refs: [bridge.ref],
        endpoints: [`${pin.ref}.${pin.pinId}`],
        message: `${bridge.ref} ${pin.label} is not wired to the amplifier pin that matches it. Unplug USB, then check each wire against the amplifier's labels.`,
        reason: `Bridge pin ${pin.pinId} (${pin.role}) is not in the net of the host pin the host card maps to that role.`,
      });
    }
  }

  private reportExchange(bridge: ResolvedPart, a: GuestPin, b: GuestPin): void {
    const endpoints = [`${a.ref}.${a.pinId}`, `${b.ref}.${b.pinId}`];
    if (SIGNAL_ROLES.includes(a.role) && SIGNAL_ROLES.includes(b.role)) {
      this.add("BRIDGE_SIGN_REVERSED", {
        refs: [bridge.ref],
        endpoints,
        message: `The two signal wires of ${bridge.ref} (${a.label} and ${b.label}) are swapped. It still works, but the reading goes down when you press. IGOR can flip the sign for you.`,
        reason: "The two signal pins are exchanged with each other.",
      });
      return;
    }
    this.add("BRIDGE_MISWIRED", {
      refs: [bridge.ref],
      endpoints,
      message: `${bridge.ref} ${a.label} and ${b.label} are swapped. Unplug USB, then swap those two wires so each meets the amplifier pin with the same job.`,
      reason: `Bridge pins ${a.pinId} (${a.role}) and ${b.pinId} (${b.role}) are exchanged.`,
      fix: this.exchangeFix(a, b),
    });
  }

  /** The connection that joins a guest pin directly to a pin of another part. */
  private directConnections(pin: GuestPin): ResolvedConnection[] {
    const key = `${PART_PREFIX}${pin.ref}.${pin.pinId}`;
    return this.resolved.connections.filter(
      (c) => c.from !== null && c.to !== null && (c.from.key === key || c.to.key === key),
    );
  }

  private exchangeFix(a: GuestPin, b: GuestPin): Fix | null {
    const ca = this.directConnections(a);
    const cb = this.directConnections(b);
    if (ca.length !== 1 || cb.length !== 1) return null;
    const endOf = (c: ResolvedConnection, pin: GuestPin): "from" | "to" =>
      c.from?.key === `${PART_PREFIX}${pin.ref}.${pin.pinId}` ? "from" : "to";
    const ops: PatchOp[] = [
      { op: "move-end", connection: ca[0].index, end: endOf(ca[0], a), to: `${b.ref}.${b.pinId}` },
      { op: "move-end", connection: cb[0].index, end: endOf(cb[0], b), to: `${a.ref}.${a.pinId}` },
    ];
    return {
      id: `bridge-swap:${a.ref}:${[a.pinId, b.pinId].sort(compareText).join(",")}`,
      summary: `Swap the ${a.label} and ${b.label} wires of ${a.ref}.`,
      ops,
    };
  }
}

export const passivesRule: Rule = {
  id: PASSIVES_RULE_ID,
  run(model: Model) {
    const resolved = model.resolution?.resolved ?? null;
    const netlist = model.netlist;
    if (resolved === null || netlist === null) return {};
    const checker = new PassiveChecker(resolved, netlist.nets, model);
    checker.run();
    return { problems: checker.problems };
  },
};
