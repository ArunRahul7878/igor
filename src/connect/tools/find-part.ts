/** `find_part` (spec connect, Requirement 6.1): `findByText`, with the trust level of each match. Pure. */
import { findByText } from "../../parts";
import type { Library, MatchReason } from "../../parts";
import { envelope } from "../envelope";
import type { ConnectContext, ResultEnvelope } from "../envelope";
import { schemaErrorResult } from "../results";
import type { SchemaErrorResult } from "../results";
import { unverifiedForCards } from "../unverified";
import { validateInput } from "../validate-input";

export interface FindPartOutput {
  matches: Array<{ id: string; reason: MatchReason; trust_level: "verified" | "community-tested" | "imported" }>;
}

export function findPartTool(
  input: unknown,
  lib: Library,
  ctx: ConnectContext,
): ResultEnvelope<FindPartOutput | SchemaErrorResult> {
  const checked = validateInput("find_part", input);
  if (!checked.ok) return schemaErrorResult(ctx, checked.issues);
  const { query } = checked.value as { query: string };
  const found = findByText(lib, query);
  return envelope(
    ctx,
    unverifiedForCards(lib, found.map((m) => m.card.id)),
    { matches: found.map((m) => ({ id: m.card.id, reason: m.reason, trust_level: m.card.trust.level })) },
  );
}
