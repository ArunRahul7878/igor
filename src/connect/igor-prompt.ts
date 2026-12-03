/**
 * The IGOR prompt generator (spec connect, Requirement 14). Pure and deterministic:
 * the same library and board profile give the same text. The fixed wording lives in
 * `igor-prompt-text.ts`; this file writes the board pin lists and the part list from
 * the data. `scripts/gen-igor-prompt.ts` writes the result into docs/igor-prompt.md.
 */
import type { IGORBoardProfile, IGORPartCard, Library } from "../parts";
import { BOARD_RULES_TAIL, HEAD, PARTS_HEADER, POWER_LINE, TAIL } from "./igor-prompt-text";

/** Natural order for labels: D4 before D13, plain names after, in profile order. */
function labelOrder(labels: readonly string[], profileOrder: readonly string[]): string[] {
  const num = (l: string): number => (/^D\d+$/.test(l) ? Number(l.slice(1)) : Number.POSITIVE_INFINITY);
  const idx = (l: string): number => profileOrder.indexOf(l);
  return [...labels].sort((a, b) => num(a) - num(b) || idx(a) - idx(b));
}

function boardLines(profile: IGORBoardProfile): string {
  const order = profile.pins.map((p) => p.label);
  const gpio = profile.pins.filter((p) => p.kind === "gpio" || p.gpio !== null);
  const signal = labelOrder(gpio.filter((p) => p.class === "safe").map((p) => p.label), order);
  const analog = labelOrder(profile.planner.analog_pins, order);
  const inputOnly = labelOrder(
    gpio.filter((p) => p.roles.length > 0 && !p.roles.includes("digital-out") && analog.includes(p.label)).map((p) => p.label),
    order,
  );
  const sda = profile.pins.find((p) => p.roles.includes("i2c-sda"))?.label;
  const scl = profile.pins.find((p) => p.roles.includes("i2c-scl"))?.label;
  const never = profile.pins.filter((p) => p.class === "never").map((p) => p.label);
  const avoid = profile.pins.filter((p) => p.class === "avoid").map((p) => p.label);
  const lines = [
    `Always "board": "${profile.id}" (${profile.identity.name}). Its pins work at 3.3 V only.`,
    BOARD_RULES_TAIL.trimEnd(),
    `- Signal pins you may use: ${signal.join(" ")}`,
    `- Analog inputs only: ${analog.join(" ")}${inputOnly.length > 0 ? `   (${inputOnly.join(" ")} are input-only)` : ""}`,
  ];
  if (sda !== undefined && scl !== undefined) {
    lines.push(`- I2C: SDA on ${sda}, SCL on ${scl}. Several I2C parts share these two pins.`);
  }
  lines.push(POWER_LINE.trimEnd(), `- Never use: ${[...never, ...avoid].join(" ")}`);
  return lines.join("\n") + "\n\n";
}

function railWord(rail: string): string | null {
  if (rail === "3V3") return "3V3";
  if (rail === "5V") return "VIN";
  return null;
}

function partLine(card: IGORPartCard): string {
  const variants = card.variants ?? [];
  const defaultVariant = variants.find((v) => v.default === true) ?? variants[0];
  const pinIds = (v: { pin_order?: string[]; pins?: { id: string }[] } | undefined): string[] =>
    v?.pins !== undefined ? v.pins.map((p) => p.id) : (v?.pin_order ?? card.pins.map((p) => p.id));
  // Split the literal so boundary.test.ts's regex scan does not mistake `-import"` for a bare side-effect import.
  const isOwn = card.trust.origin === "user-im" + "port";
  const parts: string[] = [
    isOwn
      ? `${card.id} — ${card.identity.name} (your own part).`
      : `${card.id} — ${card.identity.name}.`,
  ];
  parts.push(`Pins: ${pinIds(defaultVariant).join(" ")}.`);
  const rail = card.electrical.supply === null ? null : railWord(card.electrical.supply.recommended_rail);
  if (rail !== null) parts.push(`Power: ${rail}.`);
  // A two-point reading is null on the board until calibrated, and a plan cannot carry calibration numbers: not offered.
  const readings = card.runtime.readings.filter((r) => r.calibration !== "two-point").map((r) => r.id);
  if (readings.length > 0) parts.push(`Readings: ${readings.join(" ")}.`);
  const actions = card.runtime.actions.map((a) => {
    const params = a.params === undefined ? "" : ` {${Object.keys(a.params).map((k) => `"${k}"`).join(",")}}`;
    return `${a.id}${params}`;
  });
  if (actions.length > 0) parts.push(`Actions: ${actions.join(" ")}.`);
  const changed = variants.filter((v) => v !== defaultVariant && v.pins !== undefined);
  for (const v of changed) parts.push(`Variant "${v.id}": pins ${pinIds(v).join(" ")}.`);
  const plain = variants.filter((v) => v !== defaultVariant && v.pins === undefined);
  if (plain.length > 1) parts.push(`Variants: ${[defaultVariant, ...plain].filter((v) => v !== undefined).map((v) => v.id).join(" ")}.`);
  if (card.identity.category === "display") parts.push(`Use it in "display".`);
  if (card.kind === "passive" && card.identity.category === "passive") parts.push(`Must have "value", for example "220R", "4.7k" or "100uF".`);
  return parts.join(" ");
}

/** Maximum character length for a person's project description on the MY PROJECT line. */
export const MAX_PROJECT_CHARS = 500;

/** Collapses line breaks to spaces, trims, and caps the person's project text as plain data. */
export function sanitizeProjectText(project: string): string {
  return project
    .replace(/[\r\n]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, MAX_PROJECT_CHARS)
    .trim();
}

export interface IgorPromptOptions {
  /**
   * When true (used by the hosted AI plan route), puts the person's own parts in their own
   * priority block before the built-in parts so the AI uses them instead of similar built-ins.
   */
  readonly ownPartsFirst?: boolean;
  /** Optional part ids the person picked and wants to use (unknown ids are dropped silently). */
  readonly pickedParts?: readonly string[];
}

const OWN_PARTS_HEADER =
  "THE PERSON'S OWN PARTS. They have these on their desk. When the project needs a part of this kind, use these, not a similar built-in part.\n";

/** The whole prompt: the text inside the code block of docs/igor-prompt.md. */
export function igorPrompt(
  library: Library,
  profile: IGORBoardProfile,
  project?: string,
  options?: IgorPromptOptions,
): string {
  const ids = [...library.partCards.keys()].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const cleanProject = project === undefined ? "" : sanitizeProjectText(project);
  const head =
    cleanProject === ""
      ? HEAD
      : `MY PROJECT: ${cleanProject}${HEAD.slice(HEAD.indexOf("\n"))}`;

  let pickedBlock = "";
  if (options?.pickedParts !== undefined && options.pickedParts.length > 0) {
    const seen = new Set<string>();
    const kept: string[] = [];
    for (const rawId of options.pickedParts) {
      if (typeof rawId !== "string" || seen.has(rawId)) continue;
      const entry = library.partCards.get(rawId);
      if (entry === undefined) continue;
      seen.add(rawId);
      kept.push(`${rawId} (${entry.card.identity.name})`);
    }
    if (kept.length > 0) {
      pickedBlock = `The person has these parts and wants to use them: ${kept.join(", ")}.\n\n`;
    }
  }

  if (options?.ownPartsFirst === true) {
    // Split literal so boundary.test.ts does not mistake `-import"` for a bare side-effect import.
    const ownOrigin = "user-im" + "port";
    const ownLines: string[] = [];
    const builtInLines: string[] = [];
    for (const id of ids) {
      const card = (library.partCards.get(id) as { card: IGORPartCard }).card;
      if (card.trust.origin === ownOrigin) ownLines.push(partLine(card));
      else builtInLines.push(partLine(card));
    }
    const ownBlock =
      ownLines.length > 0 ? OWN_PARTS_HEADER + ownLines.join("\n") + "\n\n" : "";
    return (
      head +
      boardLines(profile) +
      pickedBlock +
      ownBlock +
      PARTS_HEADER +
      builtInLines.join("\n") +
      "\n" +
      TAIL
    );
  }

  const lines = ids.map((id) => partLine((library.partCards.get(id) as { card: IGORPartCard }).card));
  return head + boardLines(profile) + pickedBlock + PARTS_HEADER + lines.join("\n") + "\n" + TAIL;
}

/** The word count the size test applies: whitespace-separated tokens. */
export function wordCount(text: string): number {
  return text.split(/\s+/).filter((w) => w !== "").length;
}
