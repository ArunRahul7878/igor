/**
 * Pure helper for replacing an Unknown_Entry in a parsed IGORPlan with a saved
 * Own_Card (spec own-parts Req 9, extended by FIX-ROUND-3 item 1).
 *
 * When called with 3 arguments `(plan, targetRef, ownCardId)`, preserves the
 * `connections` array by reference (backwards-compatible with Req 9.4 tests).
 * When given a `card` or `library` via `options` (or via `replaceUnknownWithRemap`),
 * remaps every wire end of `targetRef` by pin role and carries single-reading /
 * single-action behaviour over to the own card, returning any remaining unmapped
 * pins as plain questions instead of missing-pin blockers.
 */
import type {
  Behavior,
  Command,
  IGORBoardProfile,
  IGORPartCard,
  IGORPlan,
  Library,
  Pin,
  PlanPart,
} from "../../src/parts";
import { resolvePin } from "../../src/parts";
import type { UnknownEntryInput } from "../../src/ownparts";

type PlanCondition = NonNullable<Behavior["rules"]>[number]["when"];

export interface UnmappedPinChoice {
  id: string;
  label: string;
  role: Pin["role"];
  roleLabel: string;
}

export interface UnmappedPinQuestion {
  ref: string;
  partName: string;
  oldPin: string;
  choices: UnmappedPinChoice[];
}

export interface ReplaceUnknownOptions {
  library?: Library;
  card?: IGORPartCard;
  /** User-chosen mapping from original unknown pin name -> target card pin id. */
  manualPinMap?: Readonly<Record<string, string>>;
}

export interface ReplaceUnknownResult {
  plan: IGORPlan;
  /** Resolved map from original unknown pin name -> target card pin id. */
  pinMap: Record<string, string>;
  /** Wire pins that could not be matched uniquely and need one plain user choice. */
  unmapped: UnmappedPinQuestion[];
}

type PinCategory = "power" | "ground" | "signal";
type SignalKind = "analog_out" | "digital_out" | "input" | "i2c_sda" | "i2c_scl" | null;

const norm = (s: string): string => s.trim().toLowerCase();

const POWER_LABELS = new Set([
  "vcc",
  "vdd",
  "vin",
  "v+",
  "+",
  "+v",
  "5v",
  "3v3",
  "3.3v",
  "pwr",
  "power",
  "vs",
  "vbus",
]);

const GROUND_LABELS = new Set([
  "gnd",
  "vss",
  "v-",
  "-",
  "-v",
  "ground",
  "0v",
  "com",
]);

/** Common single-word signal aliases from FIX-ROUND-3 item 1 (case-insensitive). */
const GENERIC_SIGNAL_ALIASES = new Set(["s", "sig", "signal", "out", "do", "ao", "data"]);
const ANALOG_OUT_ALIASES = new Set(["ao", "aout", "a_out", "analog", "analog_out", "analogout", "adc", "vout"]);
const DIGITAL_OUT_ALIASES = new Set(["do", "dout", "d_out", "dig", "digital", "digital_out", "digitalout"]);
const INPUT_ALIASES = new Set([
  "in",
  "din",
  "d_in",
  "input",
  "ctrl",
  "control",
  "pwm",
  "trig",
  "trigger",
  "en",
  "enable",
  "rx",
  "sig_in",
]);
const I2C_SDA_ALIASES = new Set(["sda"]);
const I2C_SCL_ALIASES = new Set(["scl", "sck", "clk"]);

const ROLE_LABELS: Readonly<Record<string, string>> = {
  power: "power",
  ground: "ground",
  "analog-out": "analog output",
  "digital-out": "digital output",
  "digital-in": "input",
  "analog-in": "analog input",
  "pwm-in": "input",
  "clock-in": "clock input",
  "digital-io": "signal",
  "i2c-sda": "I2C data",
  "i2c-scl": "I2C clock",
  "uart-tx": "serial TX",
  "uart-rx": "serial RX",
  onewire: "1-Wire data",
  nc: "not connected",
};

function splitEndpoint(ep: string): { ref: string; pin: string } | null {
  const dot = ep.indexOf(".");
  if (dot <= 0 || dot >= ep.length - 1) return null;
  return { ref: ep.slice(0, dot), pin: ep.slice(dot + 1) };
}

function boardEndpointCategory(
  board: IGORBoardProfile | undefined,
  endpoint: string,
): PinCategory | null {
  const parsed = splitEndpoint(endpoint);
  if (parsed === null || parsed.ref !== "board") return null;
  const label = parsed.pin;
  if (board !== undefined) {
    const bp = board.pins.find((p) => norm(p.label) === norm(label));
    if (bp !== undefined) {
      if (bp.kind === "ground" || bp.roles.includes("ground")) return "ground";
      if (
        bp.kind === "power" ||
        bp.roles.includes("supply-3v3") ||
        bp.roles.includes("supply-5v")
      ) {
        return "power";
      }
      if (bp.kind === "gpio") return "signal";
    }
  }
  const upper = label.toUpperCase();
  if (upper === "GND") return "ground";
  if (upper === "3V3" || upper === "VIN" || upper === "5V") return "power";
  return "signal";
}

function classifyOldPin(
  oldPin: string,
  otherEndpoints: readonly string[],
  board: IGORBoardProfile | undefined,
): PinCategory {
  for (const ep of otherEndpoints) {
    const kind = boardEndpointCategory(board, ep);
    if (kind === "ground") return "ground";
    if (kind === "power") return "power";
  }
  const key = norm(oldPin);
  if (GROUND_LABELS.has(key)) return "ground";
  if (POWER_LABELS.has(key)) return "power";
  return "signal";
}

function inferOldSignalKind(oldPin: string): SignalKind {
  const key = norm(oldPin).replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");
  if (I2C_SDA_ALIASES.has(key)) return "i2c_sda";
  if (I2C_SCL_ALIASES.has(key)) return "i2c_scl";
  if (ANALOG_OUT_ALIASES.has(key) || key.startsWith("analog") || key.endsWith("_ao")) {
    return "analog_out";
  }
  if (DIGITAL_OUT_ALIASES.has(key) || key.startsWith("digital") || key.endsWith("_do")) {
    return "digital_out";
  }
  if (INPUT_ALIASES.has(key) || key.endsWith("_in")) {
    return "input";
  }
  return null;
}

function targetSignalKind(pin: Pin): SignalKind {
  switch (pin.role) {
    case "analog-out":
      return "analog_out";
    case "digital-out":
      return "digital_out";
    case "digital-in":
    case "pwm-in":
    case "clock-in":
      return "input";
    case "i2c-sda":
      return "i2c_sda";
    case "i2c-scl":
      return "i2c_scl";
    default:
      return null;
  }
}

function cardEffectivePins(card: IGORPartCard): Pin[] {
  const def = (card.variants ?? []).find((v) => v.default === true);
  if (def?.pins !== undefined && def.pins.length > 0) return def.pins;
  return card.pins;
}

function pinTokens(pin: Pin): string[] {
  const out = [pin.id, pin.label, ...(pin.label_variants ?? [])];
  return out.map((t) => norm(t)).filter((t) => t !== "");
}

function aliasMatchesPin(oldPin: string, target: Pin): "specific" | "generic" | null {
  const oldKey = norm(oldPin);
  const tokens = pinTokens(target);
  if (tokens.includes(oldKey)) return "specific";

  const specificFamilies = [
    ANALOG_OUT_ALIASES,
    DIGITAL_OUT_ALIASES,
    INPUT_ALIASES,
    I2C_SDA_ALIASES,
    I2C_SCL_ALIASES,
  ];
  for (const fam of specificFamilies) {
    if (fam.has(oldKey) && tokens.some((t) => fam.has(t))) {
      return "specific";
    }
  }
  if (GENERIC_SIGNAL_ALIASES.has(oldKey) && tokens.some((t) => GENERIC_SIGNAL_ALIASES.has(t))) {
    return "generic";
  }
  return null;
}

function remapCondition(
  cond: PlanCondition,
  targetRef: string,
  onlyReadingId: string | null,
  validReadings: ReadonlySet<string>,
): PlanCondition {
  if ("reading" in cond) {
    const prefix = `${targetRef}.`;
    if (cond.reading.startsWith(prefix)) {
      const oldId = cond.reading.slice(prefix.length);
      if (!validReadings.has(oldId) && onlyReadingId !== null) {
        return { ...cond, reading: `${prefix}${onlyReadingId}` };
      }
    }
    return cond;
  }
  if ("all" in cond) {
    const next = cond.all.map((c) => remapCondition(c, targetRef, onlyReadingId, validReadings));
    if (next.every((c, i) => c === cond.all[i])) return cond;
    return { all: next as typeof cond.all };
  }
  if ("any" in cond) {
    const next = cond.any.map((c) => remapCondition(c, targetRef, onlyReadingId, validReadings));
    if (next.every((c, i) => c === cond.any[i])) return cond;
    return { any: next as typeof cond.any };
  }
  return cond;
}

function remapCommand(
  cmd: Command,
  targetRef: string,
  onlyActionId: string | null,
  validActions: ReadonlySet<string>,
): Command {
  if (cmd.target !== targetRef) return cmd;
  if (validActions.has(cmd.action) || onlyActionId === null) return cmd;
  return { ...cmd, action: onlyActionId };
}

function remapBehavior(
  behavior: Behavior | undefined,
  targetRef: string,
  card: IGORPartCard,
): Behavior | undefined {
  if (behavior === undefined) return undefined;
  const readings = card.runtime.readings ?? [];
  const actions = card.runtime.actions ?? [];
  const validReadings = new Set(readings.map((r) => r.id));
  const validActions = new Set(actions.map((a) => a.id));
  const onlyReadingId = readings.length === 1 ? readings[0].id : null;
  const onlyActionId = actions.length === 1 ? actions[0].id : null;

  let changed = false;

  const nextRules = behavior.rules?.map((rule) => {
    const nextWhen = remapCondition(rule.when, targetRef, onlyReadingId, validReadings);
    const nextThen = rule.then.map((c) => remapCommand(c, targetRef, onlyActionId, validActions));
    const nextOtherwise = rule.otherwise?.map((c) =>
      remapCommand(c, targetRef, onlyActionId, validActions),
    );
    const thenChanged = nextThen.some((c, i) => c !== rule.then[i]);
    const elseChanged =
      nextOtherwise !== undefined &&
      rule.otherwise !== undefined &&
      nextOtherwise.some((c, i) => c !== rule.otherwise![i]);
    if (nextWhen === rule.when && !thenChanged && !elseChanged) return rule;
    changed = true;
    return {
      ...rule,
      when: nextWhen,
      then: nextThen as typeof rule.then,
      ...(nextOtherwise !== undefined ? { otherwise: nextOtherwise as typeof rule.otherwise } : {}),
    };
  });

  const placeholderRe = new RegExp(
    `\\{${targetRef.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\.([A-Za-z0-9_]+)(:[^}]+)?\\}`,
    "g",
  );
  const nextDisplay =
    onlyReadingId === null
      ? behavior.display
      : behavior.display?.map((d) => {
          let lineChanged = false;
          const nextLines = d.lines.map((line) =>
            line.replace(placeholderRe, (full, oldId: string, fmt?: string) => {
              if (validReadings.has(oldId)) return full;
              lineChanged = true;
              return `{${targetRef}.${onlyReadingId}${fmt ?? ""}}`;
            }),
          );
          if (!lineChanged) return d;
          changed = true;
          return { ...d, lines: nextLines as typeof d.lines };
        });

  if (!changed) return behavior;
  return {
    ...behavior,
    ...(nextRules !== undefined ? { rules: nextRules as Behavior["rules"] } : {}),
    ...(nextDisplay !== undefined ? { display: nextDisplay as Behavior["display"] } : {}),
  };
}

function replacePartOnly(
  plan: IGORPlan,
  targetRef: string,
  ownCardId: string,
): { plan: IGORPlan; changed: boolean } {
  let changed = false;
  const nextParts = plan.parts.map((entry): PlanPart => {
    if (entry.ref !== targetRef) return entry;
    changed = true;
    const replacement: Record<string, unknown> = {
      ref: entry.ref,
      part: ownCardId,
    };
    if (entry.name !== undefined) replacement.name = entry.name;
    if (entry.value !== undefined) replacement.value = entry.value;
    if (entry.params !== undefined) replacement.params = entry.params;
    return replacement as unknown as PlanPart;
  }) as IGORPlan["parts"];

  if (!changed) return { plan, changed: false };
  return {
    plan: {
      ...plan,
      parts: nextParts,
      connections: plan.connections,
    },
    changed: true,
  };
}

/**
 * Replaces `targetRef` with `ownCardId`, remaps every wire end of `targetRef` by
 * pin role (power/ground, single signal, label/alias, then signal kind), carries
 * single-reading/single-action behaviour over, and reports any wire pin that still
 * needs a plain user choice.
 */
export function replaceUnknownWithRemap(
  plan: IGORPlan,
  targetRef: string,
  ownCardId: string,
  options: ReplaceUnknownOptions,
): ReplaceUnknownResult {
  const { plan: partReplaced, changed } = replacePartOnly(plan, targetRef, ownCardId);
  if (!changed) return { plan, pinMap: {}, unmapped: [] };

  const card = options.card ?? options.library?.partCards.get(ownCardId)?.card;
  if (card === undefined) {
    return { plan: partReplaced, pinMap: {}, unmapped: [] };
  }

  const board = options.library?.boardProfiles.get(plan.board)?.board;
  // A pin marked not connected (nc) is never a wire end, so it is never a target or a choice.
  const targetPins = cardEffectivePins(card).filter((p) => p.role !== "nc");
  const targetPowerPins = targetPins.filter((p) => p.role === "power");
  const targetGroundPins = targetPins.filter((p) => p.role === "ground");
  const targetSignalPins = targetPins.filter((p) => p.role !== "power" && p.role !== "ground");

  // Collect every unique old pin on targetRef and all endpoints wired to it.
  const oldPinOthers = new Map<string, string[]>();
  for (const conn of plan.connections) {
    const f = splitEndpoint(conn.from);
    const t = splitEndpoint(conn.to);
    if (f !== null && f.ref === targetRef) {
      const list = oldPinOthers.get(f.pin) ?? [];
      list.push(conn.to);
      oldPinOthers.set(f.pin, list);
    }
    if (t !== null && t.ref === targetRef) {
      const list = oldPinOthers.get(t.pin) ?? [];
      list.push(conn.from);
      oldPinOthers.set(t.pin, list);
    }
  }

  const oldEntries = [...oldPinOthers.entries()].map(([oldPin, others]) => ({
    oldPin,
    others,
    category: classifyOldPin(oldPin, others, board),
    signalKind: inferOldSignalKind(oldPin),
  }));

  const pinMap: Record<string, string> = {};
  const usedTargetIds = new Set<string>();
  const manual = options.manualPinMap ?? {};

  const assign = (oldPin: string, targetId: string) => {
    pinMap[oldPin] = targetId;
    usedTargetIds.add(targetId);
  };

  // Pass 1: explicit user answers from a previous pin-mapping question.
  for (const entry of oldEntries) {
    const chosen = manual[entry.oldPin];
    if (chosen === undefined) continue;
    const hit = targetPins.find((p) => norm(p.id) === norm(chosen) || norm(p.label) === norm(chosen));
    if (hit !== undefined) assign(entry.oldPin, hit.id);
  }

  // Pass 2: direct pin resolution on the card (exact id, label, or label_variants).
  for (const entry of oldEntries) {
    if (pinMap[entry.oldPin] !== undefined) continue;
    const direct = resolvePin(card, null, entry.oldPin);
    if (direct.kind === "found") {
      // Only take direct match if it agrees with power/ground role (avoid e.g. a weird collision).
      const hit = targetPins.find((p) => p.id === direct.pinId);
      if (hit !== undefined && !usedTargetIds.has(hit.id)) {
        const targetCat: PinCategory =
          hit.role === "power" ? "power" : hit.role === "ground" ? "ground" : "signal";
        if (targetCat === entry.category) {
          assign(entry.oldPin, hit.id);
        }
      }
    }
  }

  // Pass 3: power -> power, ground -> ground.
  for (const entry of oldEntries) {
    if (pinMap[entry.oldPin] !== undefined) continue;
    if (entry.category === "power") {
      if (targetPowerPins.length === 1) {
        assign(entry.oldPin, targetPowerPins[0].id);
      } else {
        const candidates = targetPowerPins.filter((p) => !usedTargetIds.has(p.id));
        if (candidates.length === 1) assign(entry.oldPin, candidates[0].id);
      }
    } else if (entry.category === "ground") {
      if (targetGroundPins.length === 1) {
        assign(entry.oldPin, targetGroundPins[0].id);
      } else {
        const candidates = targetGroundPins.filter((p) => !usedTargetIds.has(p.id));
        if (candidates.length === 1) assign(entry.oldPin, candidates[0].id);
      }
    }
  }

  // Pass 4: signal -> signal when each side has exactly one signal pin.
  const oldSignalEntries = oldEntries.filter((e) => e.category === "signal");
  if (oldSignalEntries.length === 1 && targetSignalPins.length === 1) {
    const only = oldSignalEntries[0];
    if (pinMap[only.oldPin] === undefined) {
      assign(only.oldPin, targetSignalPins[0].id);
    }
  }

  // Pass 5: several signal pins — match by label/common aliases (specific first, then generic).
  for (const tier of ["specific", "generic"] as const) {
    for (const entry of oldSignalEntries) {
      if (pinMap[entry.oldPin] !== undefined) continue;
      const available = targetSignalPins.filter((p) => !usedTargetIds.has(p.id));
      const hits = available.filter((p) => aliasMatchesPin(entry.oldPin, p) === tier);
      if (hits.length === 1) {
        assign(entry.oldPin, hits[0].id);
      }
    }
  }

  // Pass 6: several signal pins — match by signal kind (analog output, digital output, input, I2C).
  for (const entry of oldSignalEntries) {
    if (pinMap[entry.oldPin] !== undefined) continue;
    if (entry.signalKind === null) continue;
    const available = targetSignalPins.filter((p) => !usedTargetIds.has(p.id));
    const hits = available.filter((p) => targetSignalKind(p) === entry.signalKind);
    if (hits.length === 1) {
      assign(entry.oldPin, hits[0].id);
    }
  }

  // Collect any still-unmapped pins as plain user questions.
  const allChoices: UnmappedPinChoice[] = targetPins.map((p) => ({
    id: p.id,
    label: p.label,
    role: p.role,
    roleLabel: ROLE_LABELS[p.role] ?? p.role,
  }));
  const unmapped: UnmappedPinQuestion[] = [];
  for (const entry of oldEntries) {
    if (pinMap[entry.oldPin] !== undefined) continue;
    unmapped.push({
      ref: targetRef,
      partName: card.identity.name,
      oldPin: entry.oldPin,
      choices: allChoices,
    });
  }

  // Rewrite connections with resolved pinMap.
  const rewriteEndpoint = (ep: string): string => {
    const parsed = splitEndpoint(ep);
    if (parsed === null || parsed.ref !== targetRef) return ep;
    const mapped = pinMap[parsed.pin];
    if (mapped === undefined || mapped === parsed.pin) return ep;
    return `${targetRef}.${mapped}`;
  };

  let connsChanged = false;
  const nextConnections = partReplaced.connections.map((conn) => {
    const nextFrom = rewriteEndpoint(conn.from);
    const nextTo = rewriteEndpoint(conn.to);
    if (nextFrom === conn.from && nextTo === conn.to) return conn;
    connsChanged = true;
    return { ...conn, from: nextFrom, to: nextTo };
  }) as IGORPlan["connections"];

  const nextBehavior = remapBehavior(partReplaced.behavior, targetRef, card);

  const nextPlan: IGORPlan = {
    ...partReplaced,
    connections: connsChanged ? nextConnections : partReplaced.connections,
    ...(nextBehavior !== undefined ? { behavior: nextBehavior } : {}),
  };

  return {
    plan: nextPlan,
    pinMap,
    unmapped,
  };
}

/**
 * Returns a new IGORPlan where only the `parts[]` entry with `ref === targetRef`
 * has `part` set to `ownCardId` and `unknown` removed, keeping `ref`, `name`,
 * `value`, and `params`. When `options` supplies `card` or `library`, also remaps
 * wire endpoints by pin role and carries single-reading/action behaviour over.
 */
export function replaceUnknownEntry(
  plan: IGORPlan,
  targetRef: string,
  ownCardId: string,
  options?: ReplaceUnknownOptions,
): IGORPlan {
  if (options?.card !== undefined || options?.library !== undefined) {
    return replaceUnknownWithRemap(plan, targetRef, ownCardId, options).plan;
  }
  return replacePartOnly(plan, targetRef, ownCardId).plan;
}

/**
 * Extracts `UnknownEntryInput` for `buildPartPrompt` from the `parts[]` entry
 * matching `targetRef`, or returns undefined if it has no `unknown` block.
 */
export function unknownEntryInputFor(
  plan: IGORPlan,
  targetRef: string,
): UnknownEntryInput | undefined {
  const entry = plan.parts.find((p) => p.ref === targetRef);
  if (entry === undefined || !("unknown" in entry)) return undefined;
  const unk = (entry as { unknown?: { description?: string; markings?: string[]; pins?: string[] } }).unknown;
  if (unk === undefined || typeof unk.description !== "string") return undefined;
  return {
    description: unk.description,
    ...(unk.markings !== undefined ? { markings: [...unk.markings] } : {}),
    ...(unk.pins !== undefined ? { pins: [...unk.pins] } : {}),
  };
}
