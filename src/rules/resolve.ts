/**
 * Plan resolution (Requirement 2): board, parts, variants, pins and values are
 * matched against the library. Nothing here decides electrical safety; it only
 * says what every endpoint of the plan is, or why that cannot be said.
 *
 * Node keys: `board:<label>`, `rail:<provides>` (every ground header pin is
 * `rail:GND`), `part:<ref>.<pinId>`.
 */
import { parseValue, resolvePin } from "../parts";
import type {
  BoardPin,
  IGORBoardProfile,
  IGORPartCard,
  IGORPlan,
  Library,
  Pin,
  PlanPart,
} from "../parts";
import { defaultSeverity } from "./problems";
import type { ProblemCode } from "./problems";
import type { Rule } from "./runner";
import type { Fix, Problem } from "./types";

export type NodeKey = string;

export interface ResolvedPart {
  ref: string;
  entry: PlanPart;
  /** Null when the part is unknown or its card is not in the library. */
  card: IGORPartCard | null;
  /** The variant the plan names, or null for the default. */
  variantId: string | null;
  /** Pins of the chosen (or default) variant. Empty without a card. */
  pins: Pin[];
}

export interface ResolvedEndpoint {
  /** The endpoint exactly as written in the plan. */
  text: string;
  key: NodeKey;
  kind: "part" | "board" | "rail";
  /** Part ref, for kind `part`. */
  ref?: string;
  /** Resolved card pin id, for kind `part`. */
  pinId?: string;
  /** Board pin label as printed, for kinds `board` and `rail`. */
  label?: string;
}

export interface ResolvedConnection {
  /** Index in the plan's `connections`. */
  index: number;
  /** Null when that end could not be resolved (a problem says why). */
  from: ResolvedEndpoint | null;
  to: ResolvedEndpoint | null;
}

export interface ResolvedPlan {
  plan: IGORPlan;
  board: IGORBoardProfile;
  parts: ResolvedPart[];
  connections: ResolvedConnection[];
}

export interface ResolutionResult {
  /** Null only when the board is unknown. */
  resolved: ResolvedPlan | null;
  problems: Problem[];
}

export const RESOLUTION_RULE_ID = "resolution";

function fold(text: string): string {
  return text.toLowerCase();
}

function problem(
  code: ProblemCode,
  parts: {
    refs?: string[];
    endpoints?: string[];
    message: string;
    reason: string;
    fix?: Fix | null;
  },
): Problem {
  return {
    code,
    severity: defaultSeverity(code),
    refs: [...(parts.refs ?? [])].sort(),
    endpoints: [...(parts.endpoints ?? [])].sort(),
    message: parts.message,
    reason: parts.reason,
    rule: RESOLUTION_RULE_ID,
    fix: parts.fix ?? null,
  };
}

/** True when variants differ in pins or pin order, so the user must say which one they hold. */
function variantsDiffer(card: IGORPartCard): boolean {
  const variants = card.variants ?? [];
  if (variants.length < 2) return false;
  const defaultOrder = card.pins.map((p) => p.id).join("\n");
  return variants.some(
    (v) =>
      v.pins !== undefined ||
      (v.pin_order !== undefined && v.pin_order.join("\n") !== defaultOrder),
  );
}

function pinsOfVariant(card: IGORPartCard, variantId: string | null): Pin[] {
  const variants = card.variants ?? [];
  const chosen =
    variantId === null
      ? variants.find((v) => v.default === true)
      : variants.find((v) => v.id === variantId);
  return chosen?.pins ?? card.pins;
}

function resolveBoardPin(
  board: IGORBoardProfile,
  text: string,
  label: string,
  problems: Problem[],
): ResolvedEndpoint | null {
  const pin: BoardPin | undefined = board.pins.find(
    (p) => fold(p.label) === fold(label),
  );
  const flash = board.mcu.flash_gpio;
  if (pin === undefined || (pin.gpio !== null && flash.includes(pin.gpio))) {
    problems.push(
      problem("PIN_NOT_ON_BOARD", {
        endpoints: [text],
        message:
          pin === undefined
            ? `The ${board.identity.name} has no pin printed "${label}". Use a label from the board's header.`
            : `${pin.label} is wired to the board's flash memory and cannot be used. Pick a different pin.`,
        reason:
          pin === undefined
            ? `No board pin has the label "${label}".`
            : `GPIO ${String(pin.gpio)} is in the board's flash_gpio list.`,
      }),
    );
    return null;
  }
  const rail = board.power.rails.find((r) => fold(r.pin) === fold(pin.label));
  if (rail !== undefined) {
    return { text, key: `rail:${rail.provides}`, kind: "rail", label: pin.label };
  }
  if (pin.kind === "ground") {
    return { text, key: "rail:GND", kind: "rail", label: pin.label };
  }
  return { text, key: `board:${pin.label}`, kind: "board", label: pin.label };
}

function resolveEndpoint(
  text: string,
  board: IGORBoardProfile,
  parts: ReadonlyMap<string, ResolvedPart>,
  problems: Problem[],
): ResolvedEndpoint | null {
  const dot = text.indexOf(".");
  const head = dot < 0 ? text : text.slice(0, dot);
  const tail = dot < 0 ? "" : text.slice(dot + 1);

  if (fold(head) === "board") return resolveBoardPin(board, text, tail, problems);

  const part = parts.get(head);
  if (part === undefined) {
    problems.push(
      problem("ENDPOINT_UNKNOWN", {
        endpoints: [text],
        message: `"${text}" names a part that is not in the plan. The parts are: ${[...parts.keys()].sort().join(", ")}.`,
        reason: `No part has the ref "${head}".`,
      }),
    );
    return null;
  }
  // Without a card the part is reported once as PART_NEEDS_IDENTIFY.
  if (part.card === null) return null;

  const found = resolvePin(part.card, part.variantId, tail);
  switch (found.kind) {
    case "found":
      return {
        text,
        key: `part:${part.ref}.${found.pinId}`,
        kind: "part",
        ref: part.ref,
        pinId: found.pinId,
      };
    case "ambiguous":
      problems.push(
        problem("ENDPOINT_AMBIGUOUS", {
          refs: [part.ref],
          endpoints: [text],
          message: `"${text}" could mean more than one pin: ${found.pinIds.join(", ")}. Say which one you mean.`,
          reason: `The name "${tail}" matches ${found.pinIds.length} pins of ${part.card.id}.`,
        }),
      );
      return null;
    case "not-found":
      problems.push(
        problem("ENDPOINT_UNKNOWN", {
          refs: [part.ref],
          endpoints: [text],
          message: `${part.card.identity.name} has no pin "${tail}". Its pins are: ${found.validPinIds.join(", ")}.`,
          reason: `The name "${tail}" is not an id, label or label variant of any pin of ${part.card.id}.`,
        }),
      );
      return null;
    case "unknown-variant":
      // Already reported as VARIANT_UNKNOWN for the part.
      return null;
  }
}

function railLabel(board: IGORBoardProfile, provides: string): string | null {
  const rail = board.power.rails.find((r) => r.provides === provides);
  return rail === undefined ? null : rail.pin;
}

/** Resolves a plan that already passed the schema. Pure. */
export function resolvePlan(plan: IGORPlan, library: Library): ResolutionResult {
  const problems: Problem[] = [];

  const boardEntry = library.boardProfiles.get(plan.board);
  if (boardEntry === undefined) {
    problems.push(
      problem("BOARD_UNKNOWN", {
        message: `IGOR does not have the board "${plan.board}" yet. Choose one of: ${[...library.boardProfiles.keys()].sort().join(", ")}.`,
        reason: `No board profile has the id "${plan.board}".`,
      }),
    );
    return { resolved: null, problems };
  }
  const board = boardEntry.board;

  // Parts
  const parts: ResolvedPart[] = [];
  const byRef = new Map<string, ResolvedPart>();
  for (const entry of plan.parts) {
    if (byRef.has(entry.ref)) {
      problems.push(
        problem("REF_DUPLICATE", {
          refs: [entry.ref],
          message: `Two parts are both called ${entry.ref}. Give each part its own name such as R1, R2.`,
          reason: `The ref "${entry.ref}" appears more than once in parts.`,
        }),
      );
      continue;
    }
    const cardEntry =
      entry.part === "unknown" ? undefined : library.partCards.get(entry.part);
    const card = cardEntry === undefined ? null : cardEntry.card;
    const variants = card?.variants ?? [];
    let variantId: string | null = null;

    if (card === null) {
      const what =
        entry.part === "unknown"
          ? (entry.unknown?.description ?? "this part")
          : `"${entry.part}"`;
      problems.push(
        problem("PART_NEEDS_IDENTIFY", {
          refs: [entry.ref],
          message: `${entry.ref} (${what}) is not in IGOR's parts library yet. Identify it from a photo or a meter test, or import its datasheet.`,
          reason:
            entry.part === "unknown"
              ? "The plan marks this part as unknown."
              : `No part card has the id "${entry.part}".`,
        }),
      );
    } else if (entry.variant !== undefined) {
      if (variants.some((v) => v.id === entry.variant)) {
        variantId = entry.variant;
      } else {
        problems.push(
          problem("VARIANT_UNKNOWN", {
            refs: [entry.ref],
            message: `${card.identity.name} has no variant "${entry.variant}". The variants are: ${variants.map((v) => v.id).join(", ") || "none"}.`,
            reason: `The variant id "${entry.variant}" is not in the variants of ${card.id}.`,
          }),
        );
        variantId = entry.variant;
      }
    } else if (variantsDiffer(card)) {
      problems.push(
        problem("VARIANT_UNCONFIRMED", {
          refs: [entry.ref],
          message: `${card.identity.name} comes in versions with different pins. Look at yours and choose: ${variants.map((v) => `${v.id} (${v.how_to_tell})`).join("; ")}.`,
          reason: `The variants of ${card.id} differ in pins or pin order and the plan names none.`,
        }),
      );
    }

    // Value
    if (
      card !== null &&
      card.interface.type === "passive" &&
      card.interface.value_required === true
    ) {
      const parsed =
        entry.value === undefined ? null : parseValue(entry.value);
      if (parsed === null || !parsed.ok) {
        problems.push(
          problem("VALUE_MISSING", {
            refs: [entry.ref],
            message:
              entry.value === undefined
                ? `${entry.ref} needs a value, such as 220R or 4.7k. Add it to the plan.`
                : `IGOR cannot read the value "${entry.value}" for ${entry.ref}. Write it like 220R, 4.7k or 100nF.`,
            reason:
              parsed === null
                ? `Card ${card.id} requires a value and the plan has none.`
                : `parseValue rejected "${entry.value}".`,
          }),
        );
      }
    }

    const resolvedPart: ResolvedPart = {
      ref: entry.ref,
      entry,
      card,
      variantId,
      pins:
        card === null
          ? []
          : variantId !== null && !variants.some((v) => v.id === variantId)
            ? card.pins
            : pinsOfVariant(card, variantId),
    };
    parts.push(resolvedPart);
    byRef.set(entry.ref, resolvedPart);
  }

  // Connections. Each distinct endpoint text is resolved, and reported, once.
  const cache = new Map<string, ResolvedEndpoint | null>();
  const endpoint = (text: string): ResolvedEndpoint | null => {
    if (!cache.has(text)) {
      cache.set(text, resolveEndpoint(text, board, byRef, problems));
    }
    return cache.get(text) ?? null;
  };
  const connections: ResolvedConnection[] = plan.connections.map((c, index) => ({
    index,
    from: endpoint(c.from),
    to: endpoint(c.to),
  }));

  // Required pins that no connection reaches.
  const touched = new Set<NodeKey>();
  for (const c of connections) {
    if (c.from !== null) touched.add(c.from.key);
    if (c.to !== null) touched.add(c.to.key);
  }
  for (const part of parts) {
    const card = part.card;
    if (card === null) continue;
    const variants = card.variants ?? [];
    if (part.variantId !== null && !variants.some((v) => v.id === part.variantId)) {
      continue;
    }
    for (const pin of part.pins) {
      if (pin.required === false) continue;
      if (touched.has(`part:${part.ref}.${pin.id}`)) continue;
      let fix: Fix | null = null;
      if (pin.role === "power" || pin.role === "ground") {
        const provides =
          pin.role === "ground"
            ? "GND"
            : (card.electrical.supply?.recommended_rail ?? null);
        const label = provides === null ? null : railLabel(board, provides);
        if (label !== null) {
          fix = {
            id: `connect-${part.ref}-${pin.id}`,
            summary: `Connect ${part.ref}.${pin.id} to ${label}.`,
            ops: [
              {
                op: "add-connection",
                from: `${part.ref}.${pin.id}`,
                to: `board.${label}`,
              },
            ],
          };
        }
      }
      problems.push(
        problem("PIN_UNCONNECTED", {
          refs: [part.ref],
          endpoints: [`${part.ref}.${pin.id}`],
          message: `${part.ref} pin ${pin.label} is not wired to anything. ${fix === null ? "Say where it goes." : fix.summary}`,
          reason: `Pin ${pin.id} of ${card.id} is required and appears in no connection.`,
          fix,
        }),
      );
    }
  }

  return {
    resolved: { plan, board, parts, connections },
    problems,
  };
}

/** The registered rule: reports what resolution found. */
export const resolutionRule: Rule = {
  id: RESOLUTION_RULE_ID,
  run(model) {
    const resolution =
      model.resolution ?? resolvePlan(model.plan, model.context.library);
    return { problems: resolution.problems };
  },
};
