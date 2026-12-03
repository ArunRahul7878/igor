/**
 * Public entry of src/ownparts (spec 10: own-parts).
 * Pure module: imports only from src/parts (and the generated part-sketch type).
 * No React, DOM, network, clock or randomness.
 */
export type { IGORPartSketch as PartSketch } from "../parts/generated/part-sketch";
import type { IGORPartSketch } from "../parts/generated/part-sketch";

export type PartSketchPin = IGORPartSketch["pins"][number];
export type PartSketchRole = PartSketchPin["role"];

export { printSketch, readPastedSketch } from "./sketch/sketch-reader";
export type { SketchReadResult } from "./sketch/sketch-reader";
export { assignPinIds, pinIdOf } from "./sketch/pin-id";
export { checkSketch, HAZARD_PATTERNS } from "./sketch/sketch-checker";
export type { SketchCheckResult, SketchIssue } from "./sketch/sketch-checker";
export {
  ABS_MAX_MARGIN_V,
  bodyColourOfCard,
  DEFAULT_OWN_PART_COLOUR,
  mapSketchToCard,
  migrateOwnCard,
} from "./sketch/card-mapper";
export type { MapCardInput } from "./sketch/card-mapper";
export { ownCardFromLinkedCard, sketchFromCard } from "./sketch/card-to-sketch";
export type { LinkedOwnCardResult, SketchFromCardResult } from "./sketch/card-to-sketch";
export { decodeMyParts, encodeMyParts } from "./store/parts-store-codec";
export type { MyPartsReadResult } from "./store/parts-store-codec";
export {
  loadMyParts,
  MAX_OWN_PARTS,
  MY_PARTS_KEY,
  removeOwnCard,
  saveOwnCard,
} from "./store/parts-store";
export type { SaveResult } from "./store/parts-store";
export { mergeLibrary } from "./library/merge";
export { buildPartPrompt, FC51_WORKED_EXAMPLE } from "./prompt/part-prompt";
export type { UnknownEntryInput } from "./prompt/part-prompt";
