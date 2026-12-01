/**
 * Variant chooser view model. When the check reports VARIANT_UNCONFIRMED (or
 * when the person switches a part's version on `/sheets/plan`), the choice is
 * written to `parts[].variant` and wires are remapped by pin role so switching
 * versions never leaves missing-pin blockers.
 * No rule logic here: every variant and pin definition comes from the part card
 * and board profile, and every verdict comes from `checkPlan`.
 */
import type { IGORBoardProfile, IGORPartCard, IGORPlan, Library } from "../parts";
import type { CheckResult, Problem, RuleContext } from "../rules";
import { checkPlan } from "../rules";
import { buildCheckView } from "./check-view";
import type { CheckView } from "./check-view";
import { planVerdict } from "./plan-verdict";

export interface VariantChoice {
  id: string;
  name: string;
  /** What tells this version apart, straight from the card's `how_to_tell`. */
  fact: string;
  /** Further facts the card states for this variant, such as its address or supply range. */
  extras: string[];
}

export interface VariantQuestion {
  ref: string;
  /** The plan's name for the part, or the card's name. */
  label: string;
  choices: VariantChoice[];
}

export interface AutoPickedVariantInfo {
  /** Variant id that caused a blocker before IGOR switched away from it. */
  fromVariantId: string;
  /** Display name of the blocked variant. */
  fromVariantName: string;
  /** Plain one-clause reason starting lowercase, e.g. "a bare 5 V active buzzer needs more current than a board pin can give". */
  reason: string;
  /** Blocker message reported for the original blocked variant. */
  blockerMessage: string;
}

export interface DefaultVariantChoice {
  ref: string;
  /** Short part label without leading ref (for example "Buzzer" or "Display"). */
  partLabel: string;
  /** Variant id selected automatically by IGOR. */
  variantId: string;
  /** Display name of the selected variant. */
  variantName: string;
  /** Full question with every variant option so the user can switch it. */
  question: VariantQuestion;
  /** Set when IGOR auto-picked a buildable version because the written or inferred version had a blocker. */
  autoPicked?: AutoPickedVariantInfo;
}

type Loose = Record<string, unknown>;
type CardPin = IGORPartCard["pins"][number];
type CardVariant = NonNullable<IGORPartCard["variants"]>[number];

const asRecord = (v: unknown): Loose | null =>
  typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Loose) : null;

const norm = (s: string): string => s.trim().toLowerCase();

/** Facts a variant overrides on the card, printed from the card's own numbers. */
function extrasOf(variant: { interface?: unknown; electrical?: unknown }): string[] {
  const out: string[] = [];
  const iface = asRecord(variant.interface);
  const addr = iface?.default_address;
  if (typeof addr === "string" || typeof addr === "number") out.push(`Address ${String(addr)}`);
  const supply = asRecord(asRecord(variant.electrical)?.supply);
  const min = supply?.min_v ?? supply?.min;
  const max = supply?.max_v ?? supply?.max;
  if (typeof min === "number" && typeof max === "number") out.push(`Supply ${min} to ${max} V`);
  return out;
}

/** Resolves the effective pin list of a specific variant (or the card's base pins). */
export function variantPinsOf(card: IGORPartCard, variantId?: string): CardPin[] {
  const variant =
    variantId === undefined ? undefined : card.variants?.find((v) => v.id === variantId);
  if (variant?.pins !== undefined && variant.pins.length > 0) {
    return variant.pins as CardPin[];
  }
  if (variant?.pin_order !== undefined && variant.pin_order.length > 0) {
    const byId = new Map(card.pins.map((p) => [p.id, p]));
    const ordered: CardPin[] = [];
    for (const id of variant.pin_order) {
      const found = byId.get(id);
      if (found !== undefined) ordered.push(found);
    }
    if (ordered.length > 0) return ordered;
  }
  return card.pins;
}

function pinMatchesExact(pin: CardPin, name: string): boolean {
  const target = norm(name);
  return norm(pin.id) === target || norm(pin.label) === target;
}

function pinMatchesAny(pin: CardPin, name: string): boolean {
  if (pinMatchesExact(pin, name)) return true;
  const target = norm(name);
  return (pin.label_variants ?? []).some((lv) => norm(lv) === target);
}

function splitEndpoint(ep: string): { ref: string; pin: string } | null {
  const dot = ep.indexOf(".");
  if (dot <= 0 || dot >= ep.length - 1) return null;
  return { ref: ep.slice(0, dot), pin: ep.slice(dot + 1) };
}

function usedPinNamesForRef(plan: IGORPlan, ref: string): string[] {
  const seen = new Set<string>();
  for (const conn of plan.connections) {
    for (const ep of [conn.from, conn.to]) {
      const parsed = splitEndpoint(ep);
      if (parsed !== null && parsed.ref === ref) seen.add(parsed.pin);
    }
  }
  return [...seen];
}

/**
 * When the pin names used in `plan.connections` for `ref` match exactly one variant
 * of `card`, returns that variant id. Otherwise returns null.
 */
export function inferVariantFromPins(
  plan: IGORPlan,
  ref: string,
  card: IGORPartCard,
): string | null {
  const variants = card.variants ?? [];
  if (variants.length < 2) return null;
  const used = usedPinNamesForRef(plan, ref);
  if (used.length === 0) return null;

  // Tier 1: exact pin id or printed label match.
  const exactMatches = variants.filter((v) => {
    const pins = variantPinsOf(card, v.id);
    return used.every((u) => pins.some((p) => pinMatchesExact(p, u)));
  });
  if (exactMatches.length === 1) return exactMatches[0].id;

  // Tier 2: match including label_variants.
  const aliasMatches = variants.filter((v) => {
    const pins = variantPinsOf(card, v.id);
    return used.every((u) => pins.some((p) => pinMatchesAny(p, u)));
  });
  if (aliasMatches.length === 1) return aliasMatches[0].id;

  return null;
}

function railEndpointFor(
  board: IGORBoardProfile | undefined,
  rail: string,
): string {
  if (board !== undefined) {
    const wantedRole =
      rail === "GND" ? "ground" : rail === "5V" ? "supply-5v" : "supply-3v3";
    const match = board.pins.find((p) => p.roles.includes(wantedRole));
    if (match !== undefined) return `board.${match.label}`;
  }
  if (rail === "GND") return "board.GND";
  if (rail === "5V") return "board.VIN";
  return "board.3V3";
}

function recommendedRailOf(card: IGORPartCard, variant: CardVariant | undefined): string {
  const vSupply = asRecord(asRecord(variant?.electrical)?.supply);
  const vRail = vSupply?.recommended_rail;
  if (typeof vRail === "string" && vRail.trim() !== "") return vRail;
  return card.electrical.supply?.recommended_rail ?? "3V3";
}

function boardPinKind(
  board: IGORBoardProfile | undefined,
  endpoint: string,
): "power" | "ground" | "signal" | "other" {
  const parsed = splitEndpoint(endpoint);
  if (parsed === null || parsed.ref !== "board") return "other";
  const label = parsed.pin;
  if (board !== undefined) {
    const pin = board.pins.find((p) => norm(p.label) === norm(label));
    if (pin !== undefined) {
      if (pin.kind === "ground" || pin.roles.includes("ground")) return "ground";
      if (
        pin.kind === "power" ||
        pin.roles.includes("supply-3v3") ||
        pin.roles.includes("supply-5v")
      ) {
        return "power";
      }
      if (pin.kind === "gpio") return "signal";
    }
  }
  const upper = label.toUpperCase();
  if (upper === "GND") return "ground";
  if (upper === "3V3" || upper === "VIN" || upper === "5V") return "power";
  return "signal";
}

function findOldPin(
  card: IGORPartCard,
  fromVariantId: string | undefined,
  pinName: string,
): CardPin | undefined {
  if (fromVariantId !== undefined) {
    const pins = variantPinsOf(card, fromVariantId);
    const direct = pins.find((p) => pinMatchesAny(p, pinName));
    if (direct !== undefined) return direct;
  }
  const baseDirect = card.pins.find((p) => pinMatchesAny(p, pinName));
  if (baseDirect !== undefined) return baseDirect;
  for (const v of card.variants ?? []) {
    const hit = variantPinsOf(card, v.id).find((p) => pinMatchesAny(p, pinName));
    if (hit !== undefined) return hit;
  }
  return undefined;
}

const SIGNAL_ROLES = new Set([
  "digital-in",
  "digital-out",
  "digital-io",
  "pwm-in",
  "analog-out",
  "analog-in",
  "clock-in",
  "i2c-sda",
  "i2c-scl",
  "uart-tx",
  "uart-rx",
  "onewire",
]);

function pickTargetPin(
  oldPinName: string,
  oldPin: CardPin | undefined,
  otherEndpoint: string,
  targetPins: readonly CardPin[],
  board: IGORBoardProfile | undefined,
): CardPin | null {
  // 1. Exact id match when the target variant has a pin with the same id.
  const sameId = targetPins.find((p) => norm(p.id) === norm(oldPin?.id ?? oldPinName));
  if (sameId !== undefined) return sameId;

  // 2. Printed label or alias match (for example DAT -> DT, CLK -> SCK, VIN -> VCC).
  const byAlias = targetPins.find((p) => pinMatchesAny(p, oldPinName));
  if (byAlias !== undefined) return byAlias;

  if (oldPin === undefined) return null;

  const otherKind = boardPinKind(board, otherEndpoint);
  const role = oldPin.role;

  // 3. Role-based mapping (power, ground, anode/cathode, signal).
  if (role === "ground") {
    return (
      targetPins.find((p) => p.role === "ground") ??
      targetPins.find((p) => p.role === "cathode") ??
      null
    );
  }

  if (role === "power") {
    // Only map a dedicated power pin to another dedicated power pin; if the target
    // variant is a 2-pin passive/bare part without a separate supply pin, drop this wire.
    return targetPins.find((p) => p.role === "power") ?? null;
  }

  if (role === "cathode") {
    if (otherKind === "ground") {
      return (
        targetPins.find((p) => p.role === "ground") ??
        targetPins.find((p) => p.role === "cathode") ??
        null
      );
    }
    if (otherKind === "signal") {
      return (
        targetPins.find((p) => p.role === "digital-in" || p.role === "pwm-in") ??
        targetPins.find((p) => p.role === "cathode") ??
        null
      );
    }
    return (
      targetPins.find((p) => p.role === "ground") ??
      targetPins.find((p) => p.role === "cathode") ??
      null
    );
  }

  if (role === "anode") {
    if (otherKind === "power") {
      return (
        targetPins.find((p) => p.role === "power") ??
        targetPins.find((p) => p.role === "anode") ??
        null
      );
    }
    // Anode wired to a GPIO signal or driver maps to a module's signal input pin (e.g. IO).
    return (
      targetPins.find((p) => p.role === "digital-in" || p.role === "pwm-in") ??
      targetPins.find((p) => p.role === "anode") ??
      null
    );
  }

  // Exact same role (e.g., i2c-sda, i2c-scl, bridge-exc+, digital-out, analog-out).
  const sameRole = targetPins.find((p) => p.role === role);
  if (sameRole !== undefined) return sameRole;

  // Signal input <-> bare anode fallback (e.g. 3-pin module IO -> 2-pin bare buzzer POS).
  if (role === "digital-in" || role === "pwm-in") {
    return (
      targetPins.find((p) => p.role === "anode") ??
      targetPins.find((p) => SIGNAL_ROLES.has(p.role)) ??
      null
    );
  }

  if (SIGNAL_ROLES.has(role)) {
    return targetPins.find((p) => SIGNAL_ROLES.has(p.role)) ?? null;
  }

  return null;
}

function remapConnectionsForVariant(
  plan: IGORPlan,
  ref: string,
  fromVariantId: string | undefined,
  toVariantId: string,
  card: IGORPartCard,
  board: IGORBoardProfile | undefined,
): IGORPlan["connections"] {
  const targetPins = variantPinsOf(card, toVariantId);
  const targetVariant = card.variants?.find((v) => v.id === toVariantId);

  const remapped: Array<{ from: string; to: string }> = [];
  const seenWires = new Set<string>();
  const connectedTargetPins = new Set<string>();

  const pushUnique = (from: string, to: string) => {
    const key = [from, to].sort().join("~");
    if (seenWires.has(key)) return;
    seenWires.add(key);
    remapped.push({ from, to });
    for (const ep of [from, to]) {
      const parsed = splitEndpoint(ep);
      if (parsed !== null && parsed.ref === ref) connectedTargetPins.add(parsed.pin);
    }
  };

  for (const conn of plan.connections) {
    const f = splitEndpoint(conn.from);
    const t = splitEndpoint(conn.to);
    const fromIsRef = f !== null && f.ref === ref;
    const toIsRef = t !== null && t.ref === ref;

    if (!fromIsRef && !toIsRef) {
      pushUnique(conn.from, conn.to);
      continue;
    }

    if (fromIsRef && toIsRef) {
      const pFrom = pickTargetPin(f.pin, findOldPin(card, fromVariantId, f.pin), conn.to, targetPins, board);
      const pTo = pickTargetPin(t.pin, findOldPin(card, fromVariantId, t.pin), conn.from, targetPins, board);
      if (pFrom !== null && pTo !== null && pFrom.id !== pTo.id) {
        pushUnique(`${ref}.${pFrom.id}`, `${ref}.${pTo.id}`);
      }
      continue;
    }

    if (fromIsRef) {
      const oldPin = findOldPin(card, fromVariantId, f.pin);
      const mapped = pickTargetPin(f.pin, oldPin, conn.to, targetPins, board);
      if (mapped !== null) {
        pushUnique(`${ref}.${mapped.id}`, conn.to);
      } else if (oldPin === undefined) {
        // Never silently drop a wire naming an unknown pin (would hide ENDPOINT_UNKNOWN).
        pushUnique(conn.from, conn.to);
      }
      continue;
    }

    if (toIsRef) {
      const oldPin = findOldPin(card, fromVariantId, t.pin);
      const mapped = pickTargetPin(t.pin, oldPin, conn.from, targetPins, board);
      if (mapped !== null) {
        pushUnique(conn.from, `${ref}.${mapped.id}`);
      } else if (oldPin === undefined) {
        pushUnique(conn.from, conn.to);
      }
    }
  }

  // If the target version has required power or ground pins that the old version lacked,
  // connect them to the recommended board rail / GND so switching never leaves missing power.
  const powerRail = railEndpointFor(board, recommendedRailOf(card, targetVariant));
  const gndRail = railEndpointFor(board, "GND");
  for (const pin of targetPins) {
    if (pin.required === false) continue;
    if (connectedTargetPins.has(pin.id)) continue;
    if (pin.role === "power") {
      pushUnique(`${ref}.${pin.id}`, powerRail);
    } else if (pin.role === "ground") {
      pushUnique(`${ref}.${pin.id}`, gndRail);
    }
  }

  return remapped as IGORPlan["connections"];
}

/** One question per unconfirmed part in the check result. Empty when nothing is unconfirmed. */
export function variantQuestions(
  plan: IGORPlan,
  result: CheckResult,
  library: Library,
): VariantQuestion[] {
  const questions: VariantQuestion[] = [];
  for (const problem of result.problems) {
    if (problem.code !== "VARIANT_UNCONFIRMED") continue;
    for (const ref of problem.refs) {
      const entry = plan.parts.find((p) => p.ref === ref);
      const card = entry === undefined ? undefined : library.partCards.get(entry.part)?.card;
      if (entry === undefined || card === undefined) continue;
      questions.push({
        ref,
        label: entry.name ? `${ref} ${entry.name}` : `${ref} ${card.identity.name}`,
        choices: (card.variants ?? []).map((v) => ({
          id: v.id,
          name: v.name,
          fact: v.how_to_tell,
          extras: extrasOf(v),
        })),
      });
    }
  }
  return questions;
}

/**
 * A copy of the plan with `parts[ref].variant` set to `variantId`.
 * When `library` is passed, remaps wire endpoints touching `ref` by pin role and adds
 * any required power/ground wires the target version needs so switching never leaves
 * missing-pin blockers.
 */
export function withVariant(
  plan: IGORPlan,
  ref: string,
  variantId: string,
  library?: Library,
): IGORPlan {
  const entry = plan.parts.find((p) => p.ref === ref);
  const parts = plan.parts.map((p) => (p.ref === ref ? { ...p, variant: variantId } : p));
  if (library === undefined || entry === undefined) {
    return { ...plan, parts: parts as IGORPlan["parts"] };
  }
  const card = library.partCards.get(entry.part)?.card;
  if (card === undefined) {
    return { ...plan, parts: parts as IGORPlan["parts"] };
  }
  const fromVariant = entry.variant ?? inferVariantFromPins(plan, ref, card) ?? undefined;
  const board = library.boardProfiles.get(plan.board)?.board;
  const connections = remapConnectionsForVariant(
    plan,
    ref,
    fromVariant,
    variantId,
    card,
    board,
  );
  return {
    ...plan,
    parts: parts as IGORPlan["parts"],
    connections,
  };
}

export interface VariantOutcome {
  plan: IGORPlan;
  result: CheckResult;
  view: CheckView;
}

/** Writes the choice into the plan (remapping pins by role), re-runs the check and builds the view. */
export function chooseVariant(
  plan: IGORPlan,
  ref: string,
  variantId: string,
  context: RuleContext,
): VariantOutcome {
  const next = withVariant(plan, ref, variantId, context.library);
  const result = checkPlan(next, context);
  return { plan: next, result, view: buildCheckView(next, result, context.library) };
}

/** Concise human title for a variant name (strips parentheticals and trailing comma details). */
export function shortVariantTitle(name: string): string {
  const noParens = name.replace(/\s*\([^)]*\)/g, "").trim();
  const commaIdx = noParens.indexOf(",");
  const head = commaIdx > 0 ? noParens.slice(0, commaIdx).trim() : noParens;
  return head || name.trim();
}

function lowercaseLeadPhrase(phrase: string): string {
  if (/^(?:[A-Z]{2,}|[A-Z]{1,3}-)/.test(phrase)) return phrase;
  return phrase.charAt(0).toLowerCase() + phrase.slice(1);
}

/** One-click button label to switch back to a buildable version, e.g. "Use the 3-pin buzzer module". */
export function useVariantButtonLabel(partLabel: string, variantName: string): string {
  const short = shortVariantTitle(variantName);
  const partClean = partLabel.trim();
  const partLower = partClean.toLowerCase();
  const lastWord = partLower.split(/\s+/).at(-1) ?? partLower;
  const alreadyMentionsPart =
    lastWord.length > 0 && short.toLowerCase().includes(lastWord);

  if (!alreadyMentionsPart && /\bmodule$/i.test(short)) {
    const inserted = short.replace(/\bmodule$/i, `${partLower} module`);
    return `Use the ${lowercaseLeadPhrase(inserted)}`;
  }
  if (!alreadyMentionsPart && /\bboard$/i.test(short)) {
    const inserted = short.replace(/\bboard$/i, `${partClean} board`);
    return `Use the ${lowercaseLeadPhrase(inserted)}`;
  }
  return `Use the ${lowercaseLeadPhrase(short)}`;
}

function plainAutoPickReason(blocker: Problem, fromVariantName: string): string {
  const fromPhrase = lowercaseLeadPhrase(shortVariantTitle(fromVariantName));
  if (blocker.code === "LOAD_NEEDS_DRIVER") {
    return `a ${fromPhrase} needs more current than a board pin can give`;
  }
  if (blocker.code === "SUPPLY_OVERVOLTAGE") {
    return `the ${fromPhrase} cannot safely take that supply voltage`;
  }
  if (blocker.code === "LEVEL_5V_ON_3V3") {
    return `the ${fromPhrase} sends a 5 V signal that can damage a 3.3 V pin`;
  }
  if (blocker.code === "I2C_ADDRESS_CLASH") {
    return `the ${fromPhrase} shares an address with another part`;
  }
  const firstSentence = (blocker.message.split(/(?<=[.!?])\s+/)[0] ?? blocker.message)
    .replace(/\.$/, "")
    .trim();
  if (firstSentence.length > 0 && !/\b(faults?|nets?|gates?)\b/i.test(firstSentence)) {
    return lowercaseLeadPhrase(firstSentence);
  }
  return `the ${fromPhrase} is blocked by IGOR's safety checks`;
}

function buildVariantQuestion(
  ref: string,
  partName: string | undefined,
  card: IGORPartCard,
): VariantQuestion {
  return {
    ref,
    label: partName ? `${ref} ${partName}` : `${ref} ${card.identity.name}`,
    choices: (card.variants ?? []).map((v) => ({
      id: v.id,
      name: v.name,
      fact: v.how_to_tell,
      extras: extrasOf(v),
    })),
  };
}

function blockerKey(p: Problem): string {
  return `${p.code}|${[...p.refs].sort().join(",")}`;
}

function remainingBlockersOf(verdict: ReturnType<typeof planVerdict>): Problem[] {
  return (verdict.accepted?.result ?? verdict.check).problems.filter(
    (p) => p.severity === "blocker",
  );
}

/**
 * Picks a version for every VARIANT_UNCONFIRMED part and, when a part's chosen or
 * inferred version causes an unfixable blocker that another version of the same
 * card does not (and switching with role remap leaves no blocker from that part),
 * automatically selects the buildable version (FIX-ROUND-3 item 2).
 * Records every auto-selected part so the sheets strip can explain it and offer
 * "Not what you have? Change".
 */
export function resolveDefaultVariants(
  plan: IGORPlan,
  context: RuleContext,
): { plan: IGORPlan; defaults: DefaultVariantChoice[] } {
  const initialCheck = checkPlan(plan, context);
  const questions = variantQuestions(plan, initialCheck, context.library);

  let next = plan;
  const defaults: DefaultVariantChoice[] = [];
  const defaultByRef = new Map<string, DefaultVariantChoice>();

  // Phase 1: resolve VARIANT_UNCONFIRMED parts (pin-matched first, else card default / first).
  for (const q of questions) {
    const entry = next.parts.find((p) => p.ref === q.ref);
    const card = entry === undefined ? undefined : context.library.partCards.get(entry.part)?.card;
    const variants = card?.variants ?? [];
    if (card === undefined || variants.length === 0) continue;

    const inferredId = inferVariantFromPins(next, q.ref, card);
    const chosen =
      (inferredId !== null ? variants.find((v) => v.id === inferredId) : undefined) ??
      variants.find((v) => v.default === true) ??
      variants[0];
    if (chosen === undefined) continue;

    next = withVariant(next, q.ref, chosen.id, context.library);
    const rec: DefaultVariantChoice = {
      ref: q.ref,
      partLabel: q.label.replace(/^[A-Z]+\d+\s+(?=\S)/, ""),
      variantId: chosen.id,
      variantName: chosen.name,
      question: q,
    };
    defaults.push(rec);
    defaultByRef.set(q.ref, rec);
  }

  // Phase 2: for any multi-variant part whose current version causes a remaining blocker
  // that another version of the same card clears without introducing new blockers, auto-pick
  // the buildable version (applies generally to every card with versions).
  let verdict = planVerdict(next, context);
  if (verdict.tone === "refused") return { plan: next, defaults };
  let remaining = remainingBlockersOf(verdict);
  if (remaining.length === 0) return { plan: next, defaults };

  for (const entry of [...next.parts]) {
    const card = context.library.partCards.get(entry.part)?.card;
    const variants = card?.variants ?? [];
    if (card === undefined || variants.length < 2) continue;

    const partBlockers = remaining.filter((p) => p.refs.includes(entry.ref));
    if (partBlockers.length === 0) continue;

    const currentVariantId =
      entry.variant ?? variants.find((v) => v.default === true)?.id ?? variants[0].id;
    const fromVariant = variants.find((v) => v.id === currentVariantId);
    const existingKeys = new Set(remaining.map(blockerKey));

    // Try every other version of the card (card default first if it wasn't the blocked one).
    const candidates = variants
      .filter((v) => v.id !== currentVariantId)
      .sort((a, b) => Number(b.default === true) - Number(a.default === true));

    for (const cand of candidates) {
      const switched = withVariant(next, entry.ref, cand.id, context.library);
      const candVerdict = planVerdict(switched, context);
      if (candVerdict.tone === "refused") continue;
      const candRemaining = remainingBlockersOf(candVerdict);
      // Must leave zero blockers from this part, strictly reduce blockers, and add zero new blockers.
      if (candRemaining.some((p) => p.refs.includes(entry.ref))) continue;
      if (candRemaining.length >= remaining.length) continue;
      if (candRemaining.some((p) => !existingKeys.has(blockerKey(p)))) continue;

      next = switched;
      verdict = candVerdict;
      remaining = candRemaining;

      const blocker = partBlockers[0];
      const fromName = fromVariant?.name ?? currentVariantId;
      const autoPicked: AutoPickedVariantInfo = {
        fromVariantId: currentVariantId,
        fromVariantName: fromName,
        reason: plainAutoPickReason(blocker, fromName),
        blockerMessage: blocker.message,
      };
      const existingDefault = defaultByRef.get(entry.ref);
      if (existingDefault !== undefined) {
        existingDefault.variantId = cand.id;
        existingDefault.variantName = cand.name;
        existingDefault.autoPicked = autoPicked;
      } else {
        const question = buildVariantQuestion(entry.ref, entry.name, card);
        const rec: DefaultVariantChoice = {
          ref: entry.ref,
          partLabel: question.label.replace(/^[A-Z]+\d+\s+(?=\S)/, ""),
          variantId: cand.id,
          variantName: cand.name,
          question,
          autoPicked,
        };
        defaults.push(rec);
        defaultByRef.set(entry.ref, rec);
      }
      break;
    }

    if (remaining.length === 0) break;
  }

  return { plan: next, defaults };
}
