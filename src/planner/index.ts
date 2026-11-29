/**
 * Public API of src/planner (spec 3). Pure: no I/O, no clock, no randomness, no AI.
 * Imports only the public entries of src/parts and src/rules.
 *
 * `planBuild` and `replayGuide` (task group 6) are the main entries. Also exported, additive
 * to the design (reconciliation 003c): the breadboard model, because src/lab and
 * src/render use the planner's one hole/strip/rail model; the fault enumeration
 * (`enumerateFaults`, `Fault`, and `faultsOfGuide` for a finished guide, with the
 * Damaging_Fault classification), because the Virtual Lab injects the planner's
 * own faults; `planGuideParts`, the pipeline through task group 5 that
 * `planBuild` calls.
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

// Breadboard model and layout (task group 3).
export {
  BREADBOARD_IDS,
  BoardGridUnknownError,
  ROWS,
  ROWS_B,
  ROWS_T,
  acrossGap,
  acrossPositions,
  adjacentHoles,
  allHoles,
  coveredRails,
  gridOf,
  halfOf,
  holeId,
  holeOf,
  holesOfStrip,
  isHoleOf,
  isRailHole,
  mainHole,
  neighbourColumns,
  parseHoleId,
  railHole,
  sameHole,
  stripOf,
  stripOfId,
  usableRails,
} from "./layout/breadboard-model";
export type { Adjacency, BreadboardGrid, BreadboardId, Half, HeaderMount, RailSpec, RowLetter } from "./layout/breadboard-model";
export { placeAll } from "./layout/place";
export type { Layout, RailUse } from "./layout/place";
export { SIGNAL_PALETTE, buildWires, lengthClass } from "./layout/wires";

// Modules, stages and order_before (task group 4).
export { groupModules, hostsOf } from "./stages/group";
export { buildSteps, draftStages } from "./stages/steps";
export type { GatePositions, GateSlots, StageDraft, StepTexts } from "./stages/steps";
export { applyOrderBefore, renumberWires, wireOfGate } from "./stages/order-before";
export type { OrderBeforeResult } from "./stages/order-before";

// Gates, readings, faults and coverage (task group 5).
export { placeGates, assembleStages, assertPhaseOrder, heldJoins, SOURCE_ISOLATION, SOURCE_LAYOUT } from "./gates/place";
export type { GateRead, PlaceContext, PlacedGates } from "./gates/place";
export { classifyReading, decides, isMeterKind, staticKind } from "./gates/reading";
export type { Classified, Expectation, GateKind, ReadPoints } from "./gates/reading";
export { circuitOf, elementsOf, headerNodes, stripNode } from "./gates/as-built";
export type { Build, Elements, MeteredCircuit, PlacedLeg } from "./gates/as-built";
export { Timeline } from "./gates/timeline";
export type { Moment } from "./gates/timeline";
export { FAULT_RANK, applyFault, enumerateFaults, rotated } from "./faults/enumerate";
export type { Fault, FaultChange, FaultKind, StageEnd, WireEnd } from "./faults/enumerate";
export { FaultBench, buildSignatures, catches, signatureOf } from "./faults/signature";
export { changesNets, checkGuideCoverage, consequenceOf, damage, damages, harmsOf, protects } from "./faults/coverage";
export type { Harm } from "./faults/coverage";
export type { CoverageContext } from "./faults/coverage";
export { draftsOfGuide, faultsOfGuide } from "./faults/guide-faults";
export { chooseEssential, damagePairs, effort, markEssential } from "./faults/essential";
export type { DamagePair, EssentialContext } from "./faults/essential";
export type { GuideFault } from "./faults/guide-faults";
export { planGuideParts } from "./guide-parts";
export type { GuideParts } from "./guide-parts";

// Words, assembly, replay and planBuild (task group 6).
export { DEFAULT_STAGES, PlannerStageError, blockerSentences, planBuild, planBuildDetailed, withWords } from "./entry";
export type { DetailedResult, PipelineStages } from "./entry";
export { assembleGuide } from "./assemble";
export type { BreadboardSummary } from "./assemble";
export { netMembers, replayGuide } from "./replay";
export {
  boardText,
  breadboardWords,
  expectWords,
  faultSentence,
  gateText,
  holeOnBoard,
  holeWords,
  listWords,
  partText,
  probeWords,
  shortName,
  wireText,
  wordsFor,
} from "./words";
export type { FaultWordsContext, WireWords, Words } from "./words";
