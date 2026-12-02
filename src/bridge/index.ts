/**
 * Public API of the bridge: firmware protocol codec, client, simulator and Web
 * Serial transport. The web serial transport is browser only; import it from
 * `./web-serial-transport` where it is used, not from this barrel.
 */
export * from "./protocol";
export * from "./codec";
export * from "./client";
export * from "./pin-policy";
export * from "./pin-sync";
export * from "./timers";
export * from "./transport";
export * from "./line-splitter";
export { SimFirmware, SIM_BOARD_PROFILE, RUN_MODE_NOTE, FW_VERSION } from "./sim-firmware";
export type { SimOptions, SimObservation } from "./sim-firmware";
export { emptyWorld } from "./sim-world";
export type { PinTie, SimWorld, SimI2cDevice } from "./sim-world";
export { checkConfig, CONFIG_STORE_MAX_BYTES } from "./sim-config";
export { i2cGenericOpts } from "./card-runtime";
export type { CardRuntimeResult } from "./card-runtime";
export { installIgor, loadFirmware, INSTALL_FAILURE_TEXT } from "./flash";
export type { FlashLoader, IgorProbe, InstallDeps, InstallFailure, InstallProgress, InstallResult, InstallStage } from "./flash";
export { parseManifest } from "./firmware-manifest";
export { sha256Hex } from "./sha256";
export { planHashOf } from "./plan-hash";
export type { PlanHashResult } from "./plan-hash";
export { BRIDGE_PROBLEM_CODES, SKETCH_POINTER } from "./problems";
export type { BridgeProblem, BridgeProblemCode, BridgeLimit } from "./problems";
export type { FirmwareManifest, ManifestFile } from "./firmware-manifest";
export { pinMapOf } from "./pin-map";
export type { PartLibrary, PinMapEntry, PinMapResult } from "./pin-map";
export { runtimePinKeys, DRIVER_KEY_TABLE } from "./value-keys";
export type { RuntimePinKeysResult } from "./value-keys";
export { runConfigFor } from "./run-config";
export type { RunConfigResult } from "./run-config";
export { stageCheckSteps, chunkPins, stageGates, stageRefs, stageSignalPins } from "./stage-steps";
export type { StageCheckStep, StageStepsResult, BoardRead, PersonRead, Expectation } from "./stage-steps";
export { judgeStep, PASS_KEYS, inUnit } from "./judge";
export type { Verdict, StepAnswers } from "./judge";
export { causesOf } from "./causes";
export type { Cause } from "./causes";
export { runStageCheck } from "./stage-runner";
export type { StageCheckEnv, StageCheckResult, StepResult, StepStatus, PersonPrompt, PersonAnswer } from "./stage-runner";
export { initialRunView, reduceRunEvents, SIM_NULL_READING_DRIVERS } from "./run-view";
export type { RunViewState, RunPart, ShownValue } from "./run-view";
export { sketchFor, pinConstant, planFileStem } from "./sketch";
export type { SketchResult } from "./sketch";
export { runPlanFor } from "./run-plan";
export type { RunPlan } from "./run-plan";
export { putOnBoard, stopBoard, pinSyncText } from "./board-session";
export type { PutOutcome, StopOutcome } from "./board-session";
export { liveRows, liveLine, ruleReadingKeys } from "./live-panel";
export type { LiveReadingRow, LiveOutputRow, LiveInput } from "./live-panel";export { thresholdLeaves, withThreshold, updateThreshold } from "./thresholds";
export type { ThresholdLeaf, UpdateOutcome } from "./thresholds";