/**
 * Public API of src/compose. Pure: no I/O, no clock, no randomness, no AI.
 * Imports only the public entries of src/parts and src/rules.
 */
export type {
  ActionPick,
  Choices,
  Cmp,
  Draft,
  PartChoice,
  RuleChoice,
  ShowChoice,
  StockChoice,
  Unwired,
} from "./types";
export { draftPlan, removePart } from "./draft";
export {
  OPS,
  actionWords,
  behaviourOptions,
  conditionWords,
  defaultValue,
  describeRule,
  niceRound,
  partNames,
  pickOf,
  plannedBehaviour,
  undoOf,
} from "./behaviour";
export type {
  ActionOption,
  BehaviourOptions,
  DisplayOption,
  Idea,
  ParamSpec,
  PlanDisplay,
  PlanRule,
  PlannedBehaviour,
  ReadingOption,
} from "./behaviour";
export { nextRef, refPrefix } from "./refs";
export { makePlan } from "./make";
export type { AddedPart, Made, MakeResult } from "./make";
export { speak, valueNumber, valueWords } from "./words";
