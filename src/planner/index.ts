/**
 * Public API of src/planner (spec 3). Pure: no I/O, no clock, no randomness, no AI.
 * Imports only the public entries of src/parts and src/rules.
 *
 * `planBuild` and `replayGuide` arrive with task group 6. Exported now, additive
 * to the design (reconciliation 003c): the breadboard model, because src/lab and
 * src/render use the planner's one hole/strip/rail model; the fault enumeration
 * joins it with task group 5.
 */
export type {
  BoardGridData,
  BoardMountData,
  Footprint,
  Module,
  PipelineProblem,
  PlannerProblem,
  PlannerResult,
  StageResult,
  UnverifiedFact,
} from "./types";
export type {
  BodyProbe,
  FaultEntry,
  GuideGate,
  GuideSelfTest,
  GuideStage,
  GuideStep,
  Hole,
  IGORBuildGuide as BuildGuide,
  MainHole,
  Placement,
  PlacementHole,
  Probe,
  RailHole,
  Suspect,
  Wire,
} from "../parts";

export { assignPins, headerPins, headerPinsOfNode, narrowAssignment } from "./pins/assign";
export type { Assignment, HeaderPinRef } from "./pins/assign";
export { collectBoardFacts, collectUnverifiedFacts, footprintOf, mergeFacts, requireFootprint } from "./footprint/read";
