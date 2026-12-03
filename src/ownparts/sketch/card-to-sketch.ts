/**
 * Linked_Card (built by a Claude agent on 4 December 2026, outside any Kiro spec). A plan link may carry a full
 * part card for a part the site's library does not have. Such a card never becomes a library part: it is read back
 * into the Part_Sketch a person would paste into "Add this part", and that sketch then goes through the same
 * `checkSketch` and `mapSketchToCard` as a pasted one. So the own part a link gives is exactly the own part a person
 * gets by pasting that sketch: same pins, limits, trust and extra checks, and none of the card's own claims
 * (trust, absolute maximum, 5 V tolerance, firmware code, footprint) survive.
 *
 * Pure, total, deterministic. Never throws: a card is untrusted text from a link.
 */
import type { IGORPartCard, SchemaValidator } from "../../parts";
import type { IGORPartSketch as PartSketch } from "../../parts/generated/part-sketch";
import { mapSketchToCard } from "./card-mapper";
import { checkSketch } from "./sketch-checker";

type SketchRole = PartSketch["pins"][number]["role"];

/** Card pin roles an own part can hold, and the sketch role each comes from. Every other role is refused. */
const ROLE_FROM_CARD: Readonly<Record<string, SketchRole>> = {
  power: "power",
  ground: "ground",
  "digital-out": "digital_out",
  "digital-in": "digital_in",
  "analog-out": "analog_out",
  "i2c-sda": "i2c_sda",
  "i2c-scl": "i2c_scl",
};

const OUTPUT_LEVEL: Readonly<Record<string, PartSketch["output_level"]>> = {
  "3v3": "3v3",
  "5v": "5v",
  "follows-supply": "follows_supply",
};

export type SketchFromCardResult = { ok: true; sketch: PartSketch } | { ok: false; reason: string };

export type LinkedOwnCardResult =
  | { ok: true; card: IGORPartCard; sketch: PartSketch }
  | { ok: false; reason: string };

function obj(v: unknown): Record<string, unknown> | null {
  return typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
}

function str(v: unknown): string | null {
  return typeof v === "string" ? v : null;
}

function num(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

function strings(v: unknown): string[] {
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
}

/** Every string in `v`, depth first, at most `limit` of them. */
function allStrings(v: unknown, out: string[], limit: number, depth = 0): void {
  if (out.length >= limit || depth > 12) return;
  if (typeof v === "string") {
    out.push(v);
    return;
  }
  if (Array.isArray(v)) {
    for (const x of v) allStrings(x, out, limit, depth + 1);
    return;
  }
  const o = obj(v);
  if (o !== null) for (const x of Object.values(o)) allStrings(x, out, limit, depth + 1);
}

/**
 * The Part_Sketch a person would paste for this card, or the plain reason there is none. `wired` holds the pin
 * names (id or printed label) the plan connects on this part. A pin the card marks not connected (`nc`), or marks
 * not required and the plan leaves unwired, becomes an "unused" pin in its printed place; a plan that wires an `nc`
 * pin refuses the card.
 */
export function sketchFromCard(raw: unknown, wired: ReadonlySet<string> = new Set()): SketchFromCardResult {
  try {
    const card = obj(raw);
    const identity = obj(card?.identity);
    const name = str(identity?.name);
    if (card === null || identity === null || name === null || name.trim() === "") {
      return { ok: false, reason: "It is not a part card IGOR can read." };
    }
    const iface = obj(card.interface);
    const activeLevel = iface?.type === "digital" ? str(iface.active_level) : null;
    const idle: "high" | "low" | null = activeLevel === "low" ? "high" : activeLevel === "high" ? "low" : null;
    const rawPins = Array.isArray(card.pins) ? card.pins : [];
    const pins: Array<PartSketch["pins"][number]> = [];
    for (const p of rawPins) {
      const pin = obj(p);
      const label = str(pin?.label) ?? "";
      const role = str(pin?.role) ?? "";
      const isWired = [str(pin?.id), label].some((n) => n !== null && n !== "" && wired.has(n.trim().toLowerCase()));
      if (role === "nc" && isWired) {
        return { ok: false, reason: `The plan connects its pin "${label.slice(0, 40)}", which the card marks as not connected.` };
      }
      const unused = role === "nc" || (pin?.required === false && !isWired);
      const mapped = unused ? "unused" : Object.prototype.hasOwnProperty.call(ROLE_FROM_CARD, role) ? ROLE_FROM_CARD[role] : undefined;
      if (mapped === undefined) {
        return {
          ok: false,
          reason: `Its pin ${label.trim() === "" ? "with no label" : `"${label.slice(0, 40)}"`} is a kind of pin your own parts cannot have.`,
        };
      }
      pins.push(mapped === "digital_out" ? { label, role: mapped, idle } : { label, role: mapped });
    }
    const electrical = obj(card.electrical);
    const supply = obj(electrical?.supply);
    const current = obj(electrical?.current_ma);
    const currents = [num(current?.max), num(current?.typ)].filter((n): n is number => n !== null);
    const logicFamily = str(obj(electrical?.logic)?.family) ?? "";
    let i2cAddress: string | null = null;
    if (iface?.type === "i2c") {
      i2cAddress = str(iface.default_address) ?? strings(iface.addresses)[0] ?? null;
    }
    const markings = Array.isArray(identity.markings) ? identity.markings : [];
    const sketch: PartSketch = {
      igor_part: "1.0",
      name,
      printed: markings.map((m) => str(obj(m)?.text)).filter((t): t is string => t !== null && t.trim() !== ""),
      // checkSketch enforces the 2 to 12 pin count the tuple type states.
      pins: pins as PartSketch["pins"],
      supply: supply === null ? null : { min_v: num(supply.min_v), max_v: num(supply.max_v) },
      output_level: Object.prototype.hasOwnProperty.call(OUTPUT_LEVEL, logicFamily) ? OUTPUT_LEVEL[logicFamily] : null,
      current_ma: currents.length > 0 ? Math.max(...currents) : null,
      i2c_address: i2cAddress,
      notes: [str(identity.summary), ...strings(card.notes)].filter((t): t is string => t !== null && t.trim() !== ""),
    };
    return { ok: true, sketch };
  } catch {
    return { ok: false, reason: "It is not a part card IGOR can read." };
  }
}

/**
 * The own part a carried card gives: `sketchFromCard`, then the same `checkSketch` and `mapSketchToCard` the
 * "Add this part" paste box runs. The safety refusals are also run over every word of the card outside its trust
 * block (not only the sketch's name, markings and notes), so a card cannot hide "mains" in a field the sketch drops.
 */
export function ownCardFromLinkedCard(
  raw: unknown,
  options: { validator: SchemaValidator; draftedOn: string; takenIds: ReadonlySet<string>; wired?: ReadonlySet<string> },
): LinkedOwnCardResult {
  try {
    const read = sketchFromCard(raw, options.wired);
    if (!read.ok) return read;
    const checked = checkSketch(read.sketch, options.validator);
    if (!checked.ok) {
      if ("refused" in checked) return { ok: false, reason: checked.headline };
      return { ok: false, reason: checked.issues[0]?.message ?? "IGOR could not use this part description." };
    }
    // eslint-disable-next-line @typescript-eslint/no-unused-vars -- the trust block is the card's own claim and is never read
    const { trust, ...rest } = obj(raw) ?? {};
    const words: string[] = [];
    allStrings(rest, words, 5000);
    const probe = checkSketch({ ...read.sketch, notes: words }, options.validator);
    if (!probe.ok && "refused" in probe) return { ok: false, reason: probe.headline };
    const card = mapSketchToCard({ sketch: checked.sketch, draftedOn: options.draftedOn, takenIds: options.takenIds });
    return { ok: true, card, sketch: checked.sketch };
  } catch {
    return { ok: false, reason: "It is not a part card IGOR can read." };
  }
}
