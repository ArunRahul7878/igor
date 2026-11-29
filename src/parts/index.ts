/** Public surface of src/parts. Other modules import from here only. */

// Loader and library
export { loadLibrary } from "./load/loader";
export type { LoadInput, LoadResult, NamedDocument } from "./load/loader";
export type { DuplicateId, Library, LibraryDocKind } from "./load/library";

// Schema validation and issue types
export { createSchemaValidator, validateDocument } from "./schema/validator";
export type {
  DocKind,
  SchemaSources,
  SchemaValidationResult,
  SchemaValidator,
} from "./schema/validator";
export { sortIntegrityIssues, sortSchemaIssues } from "./schema/issues";
export type { IntegrityIssue, SchemaIssue } from "./schema/issues";

// Integrity checks and firmware command list
export {
  INTEGRITY_CHECKS,
  INTEGRITY_CHECK_NAMES,
  runIntegrityChecks,
} from "./integrity";
export type { IntegrityCheck } from "./integrity";
export { FIRMWARE_COMMANDS } from "./integrity/firmware-commands";

// Finder and pin resolver
export { findById, findByText } from "./find/part-finder";
export type { MatchReason, PartMatch } from "./find/part-finder";
export { resolvePin } from "./pins/pin-resolver";
export type { PinResolution } from "./pins/pin-resolver";

// Value codec
export { formatValue, parseValue } from "./value/value-codec";
export type {
  ComponentUnit,
  ComponentValue,
  ParseResult,
} from "./value/value-codec";

// Canonical serializer
export { serializeDocument } from "./canonical/serialize";
export type { SerializeResult } from "./canonical/serialize";

// Trust
export { resetToUnverified } from "./trust/reset";

// Generated types. Names that exist in more than one schema come from the part card.
export type {
  Electrical,
  FailureHint,
  HandCheck,
  IGORPartCard,
  Interface,
  MeterCheck,
  Pin,
  SelfTest,
  Source,
  Trust,
  Variant,
} from "./generated/part-card";
export type { BoardPin, IGORBoardProfile } from "./generated/board-profile";
export type { IGORRecipe } from "./generated/recipe";
export type {
  Action as RecipeAction,
  Condition as RecipeCondition,
  Endpoint as RecipeEndpoint,
} from "./generated/recipe";
export type {
  Behavior,
  Command,
  Connection,
  Endpoint as PlanEndpoint,
  IGORPlan,
  Part as PlanPart,
  Ref,
  Condition as PlanCondition,
} from "./generated/igor-plan";
export type { IGORCommonDefinitions } from "./generated/common";

// Build guide (spec 3, planner): the planner's output, generated from build-guide.schema.json.
export type {
  BodyProbe,
  FaultEntry,
  Gate as GuideGate,
  Hole,
  IGORBuildGuide,
  MainHole,
  Placement,
  PlacementHole,
  Probe,
  RailHole,
  SelfTest as GuideSelfTest,
  Stage as GuideStage,
  Step as GuideStep,
  Suspect,
  Wire,
} from "./generated/build-guide";
