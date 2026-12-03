/**
 * The tool registry (spec connect, Requirements 3.1, 8.1, 8.2, 18). One `ToolDef` per
 * tool, in a fixed order. Both transports register exactly `registeredTools()`.
 * The deferred tools `identify_part`, `import_part` and `get_build` are not here.
 */
import type { IGORBoardProfile, Library } from "../parts";
import type { ConnectContext, ResultEnvelope } from "./envelope";
import { errorResult } from "./results";
import { toolSchemas } from "./schema-docs";
import type { ToolName } from "./schema-docs";
import { hasPlanBuild } from "./planner-gate";
import { applyFixesTool } from "./tools/apply-fixes";
import { checkPlanTool } from "./tools/check-plan";
import { createBuildTool } from "./tools/create-build";
import { findPartTool } from "./tools/find-part";
import { getBoardTool } from "./tools/get-board";
import { getPartTool } from "./tools/get-part";
import { getSheets } from "./tools/get-sheets";
import { pinSyncCheck } from "./tools/pin-sync-check";
import { validatePartCardTool } from "./tools/validate-part-card";

export interface ToolDef {
  name: ToolName;
  description: string;
  input: object;
  output: object;
  /** Never throws: any failure inside becomes an error result. */
  handler(input: unknown, lib: Library, profile: IGORBoardProfile, ctx: ConnectContext): ResultEnvelope<unknown>;
  registered(): boolean;
}

type Handler = ToolDef["handler"];

function safe(run: Handler): Handler {
  return (input, lib, profile, ctx) => {
    try {
      return run(input, lib, profile, ctx);
    } catch {
      return errorResult(ctx, "The tool stopped because of an internal error. Nothing was changed.");
    }
  };
}

function def(name: ToolName, description: string, handler: Handler, registered: () => boolean = () => true): ToolDef {
  const { input, output } = toolSchemas(name);
  return { name, description, input, output, handler: safe(handler), registered };
}

export const TOOLS: readonly ToolDef[] = [
  def(
    "check_plan",
    "Check an IGOR wiring plan with the same rules as the IGOR web app. Returns each problem with a stable code, one plain sentence, a severity and the fix id the rules offer, plus the worst-case margins. A refusal (mains, over 12 V, bare lithium cells, high power) returns the reason and no workaround.",
    (i, lib, p, c) => checkPlanTool(i, lib, p, c),
  ),
  def(
    "apply_fixes",
    "Apply the fixes the rules offer to an IGOR plan. Give fix_ids to apply exactly those, or leave them out to apply every offered fix. Returns the revised plan and the problems that remain.",
    (i, lib, p, c) => applyFixesTool(i, lib, p, c),
  ),
  def(
    "find_part",
    "Find part cards by name, alias, marking or id, for example HC-SR04. Returns each match with its trust level.",
    (i, lib, _p, c) => findPartTool(i, lib, c),
  ),
  def(
    "get_part",
    "Get one part card by id, exactly as stored: pins, voltages, readings, actions and trust.",
    (i, lib, _p, c) => getPartTool(i, lib, c),
  ),
  def(
    "get_board",
    "Get a board profile by id, or the default board profile when no id is given: pin labels, pin classes and electrical limits.",
    (i, lib, p, c) => getBoardTool(i, lib, p, c),
  ),
  def(
    "validate_part_card",
    "Check a draft part card against the card schema and the integrity checks. Returns the issues only, never a card. A draft is never treated as verified.",
    (i, lib, p, c) => validatePartCardTool(i, lib, p, c),
  ),
  def(
    "create_build",
    "Make the guided build (stages, wires, meter checks and gates) for an IGOR plan that has no blocker. A plan with a blocker gets its problems and no guide.",
    (i, lib, p, c) => createBuildTool(i, lib, p, c),
    hasPlanBuild,
  ),
  def(
    "pin_sync_check",
    "Compare the pin constants in firmware source (Arduino C++ or Python) or in a run config with the GPIO pins an IGOR plan assigns. Every difference is a blocker.",
    (i, lib, p, c) => pinSyncCheck(i, lib, p, c),
  ),
  def(
    "get_sheets",
    "The checked wiring sheets for an IGOR plan or an example id, as text and JSON: the verdict and what IGOR fixed, the part versions it chose and why, each step's numbered wires (from, to, colour, jumper type) with its before-you-power and check-it-works lines, the plan text for a coding AI, the one-file Arduino sketch or the plain reason there is none, and a link. A link comes back with every set of sheets: /check#plan= for a plan, /sheets/<id> for an example. When the plan uses a part card the public library does not have yet, the plan link also carries that card (&parts=, ids in sheets.carried_parts); the site asks the person once before using it, and then treats it as their own part, not hand-checked. A refused plan returns the reason, a plan with a blocker returns the problems, and neither returns sheets.",
    (i, lib, p, c) => getSheets(i, lib, p, c),
  ),
];

/** The tools a server lists: exactly those whose `registered()` is true. */
export function registeredTools(): ToolDef[] {
  return TOOLS.filter((t) => t.registered());
}
