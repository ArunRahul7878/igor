/**
 * Sketch_Reader and Sketch_Printer (spec own-parts, Requirement 3).
 * Pure: finds the first JSON object with `igor_part === "1.0"` inside pasted AI
 * text (code fences and chat text tolerated), never repairs JSON, never throws,
 * never executes or follows strings inside the text.
 */
import { validateDocument } from "../../parts";
import type { SchemaValidator } from "../../parts";
import type { IGORPartSketch as PartSketch } from "../../parts/generated/part-sketch";

export type SketchReadResult =
  | { ok: true; sketch: PartSketch }
  | { ok: false; headline: string };

const HEADLINE_NO_JSON =
  "IGOR found no part description in that text. If your AI said why it could not describe the part, read its answer: IGOR needs the printed pin labels and a supply voltage.";
const HEADLINE_NOT_A_SKETCH =
  "That text has JSON, but not an IGOR part sketch. Copy the part prompt again and ask the AI to answer in exactly that form.";
const HEADLINE_IS_PLAN =
  "This looks like a plan, not a part. Paste it on the check-a-plan page instead.";
const HEADLINE_CUT_OFF =
  "The AI's answer looks cut off. Ask the AI to continue and paste the whole answer again.";

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/**
 * Finds the closing `}` matching the `{` at `start`, respecting JSON string
 * literals and backslash escapes. Returns `-1` if braces are unbalanced.
 */
function findMatchingBrace(text: string, start: number): number {
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < text.length; i++) {
    const ch = text[i];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === "\\") {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
    } else if (ch === '"') {
      inString = true;
    } else if (ch === "{") {
      depth += 1;
    } else if (ch === "}") {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

interface ScanOutcome {
  objects: Record<string, unknown>[];
  sawMalformedOrTruncated: boolean;
}

/**
 * Scans `text` for top-level JSON objects in document order without repairing
 * anything. If a `{` starts a malformed or unclosed span, notes that and keeps
 * scanning from the next `{` so a stray brace in chat text never hides a real
 * JSON object that follows.
 */
function scanJsonObjects(text: string): ScanOutcome {
  const objects: Record<string, unknown>[] = [];
  let sawMalformedOrTruncated = false;
  let pos = text.indexOf("{");
  while (pos !== -1) {
    const end = findMatchingBrace(text, pos);
    if (end === -1) {
      sawMalformedOrTruncated = true;
      pos = text.indexOf("{", pos + 1);
      continue;
    }
    const candidate = text.slice(pos, end + 1);
    try {
      const parsed: unknown = JSON.parse(candidate);
      if (isPlainObject(parsed)) {
        objects.push(parsed);
        pos = text.indexOf("{", end + 1);
        continue;
      }
    } catch {
      sawMalformedOrTruncated = true;
    }
    pos = text.indexOf("{", pos + 1);
  }
  return { objects, sawMalformedOrTruncated };
}

function isPlanObject(obj: Record<string, unknown>, validator: SchemaValidator): boolean {
  if ("igor_plan" in obj) return true;
  if (!validator.validators.has("igor-plan")) return false;
  try {
    return validateDocument(validator, "igor-plan", "pasted", obj).issues.length === 0;
  } catch {
    return false;
  }
}

/**
 * Finds the first JSON object with `igor_part === "1.0"` in pasted text.
 * Scans fenced code blocks first in document order, then brace-delimited
 * objects across the text. Never repairs JSON, never throws.
 */
export function readPastedSketch(text: string, validator: SchemaValidator): SketchReadResult {
  if (typeof text !== "string" || text.trim() === "") {
    return { ok: false, headline: HEADLINE_NO_JSON };
  }

  let sawPlan = false;
  let sawOtherJson = false;
  let sawMalformedOrTruncated = false;

  // 1. Fenced code blocks in document order.
  const fenceRe = /```[^\n]*\n([\s\S]*?)```/g;
  let match: RegExpExecArray | null;
  while ((match = fenceRe.exec(text)) !== null) {
    const body = match[1].trim();
    if (!body.includes("{")) continue;
    let parsedWhole = false;
    try {
      const parsed: unknown = JSON.parse(body);
      if (isPlainObject(parsed)) {
        parsedWhole = true;
        if (parsed.igor_part === "1.0") {
          return { ok: true, sketch: parsed as unknown as PartSketch };
        }
        if (isPlanObject(parsed, validator)) sawPlan = true;
        else sawOtherJson = true;
      }
    } catch {
      // Fall through to object scan inside this fenced block.
    }
    if (!parsedWhole) {
      const inner = scanJsonObjects(body);
      if (inner.sawMalformedOrTruncated) sawMalformedOrTruncated = true;
      for (const obj of inner.objects) {
        if (obj.igor_part === "1.0") {
          return { ok: true, sketch: obj as unknown as PartSketch };
        }
        if (isPlanObject(obj, validator)) sawPlan = true;
        else sawOtherJson = true;
      }
    }
  }

  // 2. Brace-delimited JSON objects across the full text in document order.
  const full = scanJsonObjects(text);
  if (full.sawMalformedOrTruncated) sawMalformedOrTruncated = true;
  for (const obj of full.objects) {
    if (obj.igor_part === "1.0") {
      return { ok: true, sketch: obj as unknown as PartSketch };
    }
    if (isPlanObject(obj, validator)) sawPlan = true;
    else sawOtherJson = true;
  }

  if (sawPlan) {
    return { ok: false, headline: HEADLINE_IS_PLAN };
  }
  if (sawMalformedOrTruncated) {
    return { ok: false, headline: HEADLINE_CUT_OFF };
  }
  if (sawOtherJson) {
    return { ok: false, headline: HEADLINE_NOT_A_SKETCH };
  }
  return { ok: false, headline: HEADLINE_NO_JSON };
}

/**
 * Writes a Part_Sketch as canonical JSON (stable key order with `igor_part`
 * first, 2-space indent) so `readPastedSketch(printSketch(s), v)` round-trips
 * identically.
 */
export function printSketch(sketch: PartSketch): string {
  const ordered: Record<string, unknown> = {
    igor_part: sketch.igor_part,
    name: sketch.name,
    printed: [...sketch.printed],
  };
  if (sketch.body_colour !== undefined) {
    ordered.body_colour = sketch.body_colour;
  }
  if (sketch.size_mm !== undefined) {
    ordered.size_mm =
      sketch.size_mm === null ? null : { w: sketch.size_mm.w, h: sketch.size_mm.h };
  }
  ordered.pins = sketch.pins.map((pin) => {
    const out: Record<string, unknown> = {
      label: pin.label,
      role: pin.role,
    };
    if (pin.idle !== undefined) {
      out.idle = pin.idle;
    }
    return out;
  });
  ordered.supply =
    sketch.supply === null
      ? null
      : { min_v: sketch.supply.min_v, max_v: sketch.supply.max_v };
  ordered.output_level = sketch.output_level;
  ordered.current_ma = sketch.current_ma;
  ordered.i2c_address = sketch.i2c_address;
  ordered.notes = [...sketch.notes];
  return JSON.stringify(ordered, null, 2);
}
