/**
 * Pure helper for Requirement 9 (spec own-parts): replaces one Unknown_Entry in
 * a parsed IGORPlan with a saved Own_Card id while keeping every other part
 * entry and every connection completely unchanged by reference.
 */
import type { IGORPlan, PlanPart } from "../../src/parts";
import type { UnknownEntryInput } from "../../src/ownparts";

/**
 * Returns a new IGORPlan where only the `parts[]` entry with `ref === targetRef`
 * has `part` set to `ownCardId` and `unknown` removed, keeping `ref`, `name`,
 * `value`, and `params`. Every other `parts[]` object and the `connections`
 * array are preserved by reference.
 */
export function replaceUnknownEntry(
  plan: IGORPlan,
  targetRef: string,
  ownCardId: string,
): IGORPlan {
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

  if (!changed) return plan;
  return {
    ...plan,
    parts: nextParts,
    connections: plan.connections,
  };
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
