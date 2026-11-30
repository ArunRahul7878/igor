/**
 * Sketch_Checker (spec own-parts, Requirement 4 & 5.19).
 * Pure, total, deterministic: validates a Part_Sketch against
 * `data/schemas/part-sketch.schema.json` and the own-parts rules, returning
 * either `{ ok: true; sketch; notes }`, `{ ok: false; issues }`, or a safety
 * refusal `{ ok: false; refused: true; headline }`. Never throws.
 */
import { validateDocument } from "../../parts";
import type { SchemaIssue, SchemaValidator } from "../../parts";
import type { IGORPartSketch as PartSketch } from "../../parts/generated/part-sketch";
import { pinIdOf } from "./pin-id";

export interface SketchIssue {
  code: string;
  message: string;
}

export type SketchCheckResult =
  | { ok: true; sketch: PartSketch; notes: string[] }
  | { ok: false; issues: SketchIssue[] }
  | { ok: false; refused: true; headline: string };

/**
 * Hazard word list and thresholds matching the refusal categories in
 * `.kiro/steering/electrical-safety.md` ("What IGOR refuses"):
 * - mains voltage or anything above 12 V DC
 * - bare LiPo or Li-ion cells, or charging circuits
 * - high-power motors drawing more than 1 A (checked with `current_ma > 1000`)
 */
export const HAZARD_PATTERNS = {
  mains: /\bmains\b/i,
  lithiumCell: /\b(lithium|li-?ion|lipo)\s*cell/i,
  charger: /\bcharg(er|ing)\b/i,
  motor: /\bmotor\b/i,
  highCurrentMotorMa: 1000,
  maxSafeVoltageV: 12,
} as const;

const HEX_COLOUR_RE = /^#[0-9a-fA-F]{6}$/;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function formatBound(value: unknown): string {
  if (typeof value === "number") return String(value);
  if (typeof value === "string") return value;
  return String(value);
}

function humanField(path: string): string {
  const parts = path.split("/").filter((p) => p.length > 0);
  if (parts.length === 0) return "the part description";
  if (parts[0] === "pins" && parts.length >= 2 && /^\d+$/.test(parts[1])) {
    const pinNum = Number(parts[1]) + 1;
    return parts.length >= 3 ? `pin ${pinNum} ${parts[2]}` : `pin ${pinNum}`;
  }
  return parts.join(".");
}

function plainSchemaMessage(issue: SchemaIssue): string {
  const req = /must have required property '([^']+)'/.exec(issue.message);
  if (req !== null) {
    const missingField = req[1];
    if (issue.path === "/" || issue.path === "") {
      return `${missingField} is missing. Ask the AI to include it.`;
    }
    return `${humanField(issue.path)} is missing ${missingField}. Ask the AI to include it.`;
  }
  if (/must NOT have additional properties/.test(issue.message)) {
    return "The part description has an extra field IGOR does not know. Ask the AI to use only the listed fields.";
  }
  if (issue.path === "/i2c_address") {
    return "i2c_address is not written as a hex byte like 0x3C. Ask the AI to check it.";
  }
  if (issue.path === "/name") {
    return "name is missing or empty. Ask the AI to name the part.";
  }
  if (issue.path === "/output_level") {
    return "output_level must be follows_supply, 3v3, 5v, or null. Ask the AI to check it.";
  }
  return `${humanField(issue.path)} has the wrong format. Ask the AI to check it.`;
}

function checkSupply(raw: Record<string, unknown>): SketchIssue | null {
  if (!("supply" in raw) || raw.supply === null || raw.supply === undefined) {
    return {
      code: "OWN_PART_SUPPLY_RANGE_MISSING",
      message:
        "supply needs a lowest and a highest voltage. Read the supply voltage from the part or its datasheet and ask the AI to include it.",
    };
  }
  if (!isPlainObject(raw.supply)) {
    return {
      code: "OWN_PART_SUPPLY_RANGE_INVALID",
      message: `IGOR read a supply range of ${formatBound(raw.supply)} V to unknown V, which does not make sense. A part's lowest voltage must be above zero and below its highest.`,
    };
  }
  const hasMin = "min_v" in raw.supply && raw.supply.min_v !== null && raw.supply.min_v !== undefined;
  const hasMax = "max_v" in raw.supply && raw.supply.max_v !== null && raw.supply.max_v !== undefined;
  if (!hasMin || !hasMax) {
    return {
      code: "OWN_PART_SUPPLY_RANGE_MISSING",
      message:
        "supply needs a lowest and a highest voltage. Read the supply voltage from the part or its datasheet and ask the AI to include it.",
    };
  }
  const minV = raw.supply.min_v;
  const maxV = raw.supply.max_v;
  const minFinite = typeof minV === "number" && Number.isFinite(minV);
  const maxFinite = typeof maxV === "number" && Number.isFinite(maxV);
  if (!minFinite || !maxFinite || minV <= 0 || minV >= maxV) {
    return {
      code: "OWN_PART_SUPPLY_RANGE_INVALID",
      message: `IGOR read a supply range of ${formatBound(minV)} V to ${formatBound(maxV)} V, which does not make sense. A part's lowest voltage must be above zero and below its highest.`,
    };
  }
  return null;
}

function checkSafetyRefusal(sketch: PartSketch): string | null {
  if (
    sketch.supply !== null &&
    typeof sketch.supply.max_v === "number" &&
    Number.isFinite(sketch.supply.max_v) &&
    sketch.supply.max_v > HAZARD_PATTERNS.maxSafeVoltageV
  ) {
    return "IGOR does not handle anything above 12 V DC.";
  }

  const corpus = [sketch.name, ...sketch.printed, ...sketch.notes];
  for (const text of corpus) {
    if (HAZARD_PATTERNS.mains.test(text)) {
      return "IGOR does not handle mains voltage.";
    }
    if (HAZARD_PATTERNS.lithiumCell.test(text)) {
      return "IGOR does not handle bare lithium cells.";
    }
    if (HAZARD_PATTERNS.charger.test(text)) {
      return "IGOR does not handle battery charging circuits.";
    }
  }

  if (
    typeof sketch.current_ma === "number" &&
    Number.isFinite(sketch.current_ma) &&
    sketch.current_ma > HAZARD_PATTERNS.highCurrentMotorMa
  ) {
    for (const text of corpus) {
      if (HAZARD_PATTERNS.motor.test(text)) {
        return "IGOR does not handle motors that draw more than 1 A.";
      }
    }
  }

  return null;
}

/**
 * Checks a Part_Sketch against `part-sketch.schema.json` and all Requirement 4
 * rules in deterministic order. Never throws.
 */
export function checkSketch(sketch: unknown, validator: SchemaValidator): SketchCheckResult {
  if (!isPlainObject(sketch)) {
    return {
      ok: false,
      issues: [
        {
          code: "OWN_PART_SCHEMA",
          message: "This does not look like a part description. Paste the AI's whole answer again.",
        },
      ],
    };
  }

  let schemaIssues: SchemaIssue[];
  try {
    schemaIssues = validateDocument(validator, "part-sketch", "sketch", sketch).issues;
  } catch {
    return {
      ok: false,
      issues: [
        {
          code: "OWN_PART_SCHEMA",
          message: "IGOR could not check this part description right now. Reload the page and try again.",
        },
      ],
    };
  }

  const issues: SketchIssue[] = [];
  const rawPins = Array.isArray(sketch.pins) ? sketch.pins : null;
  let emittedPinCount = false;

  // 1. Translate schema failures (keeping pin-count, unknown-role and supply codes exact).
  for (const si of schemaIssues) {
    if (si.path === "/" && si.keyword === "required" && si.message.includes("'supply'")) {
      // Handled deterministically in step 6/7 by checkSupply.
      continue;
    }
    if (
      (si.path === "/supply" && (si.keyword === "required" || si.keyword === "type")) ||
      ((si.path === "/supply/min_v" || si.path === "/supply/max_v") && si.keyword === "type")
    ) {
      // Handled deterministically in step 6/7 by checkSupply.
      continue;
    }
    if (si.path === "/pins" && (si.keyword === "minItems" || si.keyword === "maxItems")) {
      if (!emittedPinCount) {
        emittedPinCount = true;
        issues.push({
          code: "OWN_PART_PIN_COUNT",
          message:
            "IGOR handles modules with between 2 and 12 pins. Check the pin list and ask the AI to list every header pin.",
        });
      }
      continue;
    }
    const roleMatch = /^\/pins\/(\d+)\/role$/.exec(si.path);
    if (roleMatch !== null && si.keyword === "enum") {
      const idx = Number(roleMatch[1]);
      const pinObj = rawPins !== null && isPlainObject(rawPins[idx]) ? rawPins[idx] : null;
      const pinLabel =
        pinObj !== null && typeof pinObj.label === "string" && pinObj.label.trim() !== ""
          ? pinObj.label.trim()
          : `pin ${idx + 1}`;
      const badRole = pinObj !== null ? String(pinObj.role) : "unknown";
      issues.push({
        code: "OWN_PART_ROLE_UNKNOWN",
        message: `Pin "${pinLabel}" has role "${badRole}", which IGOR does not know. Ask the AI to use one of the allowed pin roles.`,
      });
      continue;
    }
    issues.push({
      code: "OWN_PART_SCHEMA",
      message: plainSchemaMessage(si),
    });
  }

  // 2–5. Pin label, pin-id clash, power/ground and I2C address checks.
  if (rawPins !== null) {
    const seenLower = new Map<string, string>();
    const reportedDuplicates = new Set<string>();
    const seenPinIds = new Map<string, string>();
    const reportedClashes = new Set<string>();
    let hasPower = false;
    let hasGround = false;
    let hasI2c = false;

    for (let i = 0; i < rawPins.length; i++) {
      const pin = rawPins[i];
      if (!isPlainObject(pin)) continue;
      if (pin.role === "power") hasPower = true;
      if (pin.role === "ground") hasGround = true;
      if (pin.role === "i2c_sda" || pin.role === "i2c_scl") hasI2c = true;

      if (typeof pin.label !== "string") continue;
      const trimmed = pin.label.trim();
      if (trimmed === "") {
        issues.push({
          code: "OWN_PART_EMPTY_LABEL",
          message: `Pin ${i + 1} has an empty label. Ask the AI to copy the label printed beside that pin.`,
        });
        continue;
      }

      const lower = trimmed.toLowerCase();
      if (seenLower.has(lower)) {
        if (!reportedDuplicates.has(lower)) {
          reportedDuplicates.add(lower);
          issues.push({
            code: "OWN_PART_DUPLICATE_LABEL",
            message: `Two pins are both labelled "${trimmed}". Ask the AI to check the silkscreen so each pin has its own label.`,
          });
        }
        continue;
      }
      seenLower.set(lower, trimmed);

      const derivedId = pinIdOf(pin.label) || "PIN";
      const earlierLabel = seenPinIds.get(derivedId);
      if (earlierLabel !== undefined) {
        if (!reportedClashes.has(derivedId)) {
          reportedClashes.add(derivedId);
          issues.push({
            code: "OWN_PART_PIN_ID_CLASH",
            message: `Pins "${earlierLabel}" and "${trimmed}" collapse to the same pin id "${derivedId}". Ask the AI to give them distinct labels.`,
          });
        }
      } else {
        seenPinIds.set(derivedId, trimmed);
      }
    }

    if (!hasPower || !hasGround) {
      issues.push({
        code: "OWN_PART_NO_POWER_PINS",
        message:
          "IGOR needs one power pin and one ground pin on a part. Ask the AI to check which pins supply power and ground.",
      });
    }

    if (hasI2c && (sketch.i2c_address === null || sketch.i2c_address === undefined)) {
      issues.push({
        code: "OWN_PART_I2C_NO_ADDRESS",
        message:
          "This part has I2C pins, but no I2C address is listed. Ask the AI to read the I2C address from the datasheet and include it.",
      });
    }
  }

  // 6–7. Supply range missing / invalid checks.
  const supplyIssue = checkSupply(sketch);
  if (supplyIssue !== null) {
    issues.push(supplyIssue);
  }

  if (issues.length > 0) {
    return { ok: false, issues };
  }

  const validSketch = sketch as unknown as PartSketch;

  // 8. Safety refusals (checked before anything is allowed to pass).
  const refusalHeadline = checkSafetyRefusal(validSketch);
  if (refusalHeadline !== null) {
    return { ok: false, refused: true, headline: refusalHeadline };
  }

  // 9. Non-blocking body_colour note.
  const notes: string[] = [];
  if (typeof validSketch.body_colour === "string" && !HEX_COLOUR_RE.test(validSketch.body_colour)) {
    notes.push(
      `IGOR will draw this part in its default colour because "${validSketch.body_colour}" is not a six-digit hex colour.`,
    );
  }

  return { ok: true, sketch: validSketch, notes };
}
