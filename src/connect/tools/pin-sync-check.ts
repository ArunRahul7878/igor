/**
 * `pin_sync_check` (spec connect, Requirement 9). Pin constants in firmware source or a
 * run config against the GPIO numbers the plan assigns. Each mismatch is a blocker.
 * Pure. The plan's assignment is read from its own connections and the board profile
 * (the planner's `assignPins` needs a resolved, rule-legal plan and does not carry the
 * GPIO number or the part pin name, so it cannot serve a plan that has not passed the
 * rules).
 */
import type { IGORBoardProfile, IGORPlan, Library } from "../../parts";
import { envelope } from "../envelope";
import type { ConnectContext, ResultEnvelope } from "../envelope";
import { inferKind, parsePinConstants, parseRunConfigPins, pinMismatches } from "../pin-sync";
import type { PinMismatch } from "../pin-sync";
import { errorResult, schemaErrorResult } from "../results";
import type { ErrorResult, SchemaErrorResult } from "../results";
import { unverifiedForPlan } from "../unverified";
import { validateInput } from "../validate-input";

export interface PinSyncInput {
  plan: IGORPlan;
  source?: string;
  kind?: "arduino" | "python";
  run_config?: object;
  board?: string;
}
export interface PinSyncOutput {
  in_sync: boolean;
  mismatches: PinMismatch[];
}

export function pinSyncCheck(
  input: unknown,
  lib: Library,
  profile: IGORBoardProfile,
  ctx: ConnectContext,
): ResultEnvelope<PinSyncOutput | SchemaErrorResult | ErrorResult> {
  const checked = validateInput("pin_sync_check", input);
  if (!checked.ok) return schemaErrorResult(ctx, checked.issues);
  const { plan, source, kind, run_config, board: boardId } = checked.value as PinSyncInput;
  const wanted = boardId ?? plan.board;
  const board = lib.boardProfiles.get(wanted)?.board ?? (boardId === undefined ? profile : undefined);
  if (board === undefined) return errorResult(ctx, `No board profile has the id "${boardId}".`);
  const constants =
    source !== undefined
      ? parsePinConstants(source, kind ?? inferKind(source))
      : parseRunConfigPins(run_config);
  const mismatches = pinMismatches(plan, board, constants, lib);
  return envelope(ctx, unverifiedForPlan(lib, plan), { in_sync: mismatches.length === 0, mismatches });
}
