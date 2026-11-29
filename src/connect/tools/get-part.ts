/** `get_part` (spec connect, Requirement 6.2, 6.3): `findById`; the card exactly as stored. Pure. */
import { findById } from "../../parts";
import type { IGORPartCard, Library } from "../../parts";
import { envelope } from "../envelope";
import type { ConnectContext, ResultEnvelope } from "../envelope";
import { schemaErrorResult } from "../results";
import type { SchemaErrorResult } from "../results";
import { unverifiedForCards } from "../unverified";
import { validateInput } from "../validate-input";

export type GetPartOutput = { card: IGORPartCard } | { found: false; id: string };

export function getPartTool(
  input: unknown,
  lib: Library,
  ctx: ConnectContext,
): ResultEnvelope<GetPartOutput | SchemaErrorResult> {
  const checked = validateInput("get_part", input);
  if (!checked.ok) return schemaErrorResult(ctx, checked.issues);
  const { id } = checked.value as { id: string };
  const match = findById(lib, id);
  if (match === null) return envelope(ctx, [], { found: false as const, id });
  return envelope(ctx, unverifiedForCards(lib, [id]), { card: match.card });
}
