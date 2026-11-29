/** `get_board` (spec connect, Requirements 6.4, 6.5): the profile with this id, or the default profile. Pure. */
import type { IGORBoardProfile, Library } from "../../parts";
import { envelope } from "../envelope";
import type { ConnectContext, ResultEnvelope } from "../envelope";
import { schemaErrorResult } from "../results";
import type { SchemaErrorResult } from "../results";
import { unverifiedForBoard } from "../unverified";
import { validateInput } from "../validate-input";

export type GetBoardOutput = { board: IGORBoardProfile } | { found: false; id: string };

export function getBoardTool(
  input: unknown,
  lib: Library,
  profile: IGORBoardProfile,
  ctx: ConnectContext,
): ResultEnvelope<GetBoardOutput | SchemaErrorResult> {
  const checked = validateInput("get_board", input);
  if (!checked.ok) return schemaErrorResult(ctx, checked.issues);
  const { id } = checked.value as { id?: string };
  if (id === undefined) return envelope(ctx, unverifiedForBoard(profile), { board: profile });
  const found = lib.boardProfiles.get(id);
  if (found === undefined) return envelope(ctx, [], { found: false as const, id });
  return envelope(ctx, unverifiedForBoard(found.board), { board: found.board });
}
