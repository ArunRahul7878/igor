/**
 * Public entry point of src/connect (spec 8). Pure: no I/O, no clock, no AI.
 * Imports only the public entries of src/parts, src/rules and src/planner.
 */
export { dataHash, envelope, sortUnverified } from "./envelope";
export type { ConnectContext, ResultEnvelope, UnverifiedEntry } from "./envelope";
export {
  deepEqualJson,
  isVerifiedCard,
  unverifiedForCards,
  unverifiedForInput,
  unverifiedForPlan,
} from "./unverified";
export { errorResult, refusalResult, schemaErrorResult } from "./results";
export type { ErrorResult, RefusalResult, SchemaErrorResult } from "./results";
export { compileToolSchemas, validateInput } from "./validate-input";
export type { InputCheck, SchemaIssue, ToolValidators } from "./validate-input";
export { TOOL_NAMES, publishedSchema, toolSchemas } from "./schema-docs";
export type { ToolName } from "./schema-docs";
export { TOOLS, registeredTools } from "./registry";
export type { ToolDef } from "./registry";
export { MAX_PROJECT_CHARS, igorPrompt, sanitizeProjectText, wordCount } from "./igor-prompt";
export type { IgorPromptOptions } from "./igor-prompt";
export type {
  SheetsFix,
  SheetsOutcome,
  SheetsPartVersion,
  SheetsProvider,
  SheetsStepView,
  SheetsWireView,
} from "./sheets-provider";
export { LINK_LIMIT, decodePlanLink, encodePlanLink } from "./plan-link";
export type { DecodeLinkResult, EncodeLinkResult } from "./plan-link";
export { hasPlanBuild } from "./planner-gate";
export { parsePinConstants, parseRunConfigPins, pinMismatches } from "./pin-sync";
export type { PinConstant, PinMismatch } from "./pin-sync";
export { readPinConstants } from "./pin-constants";
export type { ParsedPins } from "./pin-constants";
