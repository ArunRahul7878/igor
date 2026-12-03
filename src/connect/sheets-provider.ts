/**
 * The seam between `get_sheets` and the wiring-sheet pipeline (spec mcp-sheets, Requirement 9).
 * src/connect may not import src/sheets or src/render, so the handler asks a provider instead.
 * The provider is built at the transport edge (app/api/mcp/sheets-adapter.ts) and carried on
 * `ConnectContext.sheets`. Types only: no logic here.
 */
import type { IGORPlan } from "../parts";
import type { Problem } from "../rules";

/** One part version IGOR chose, and why, in plain words. */
export interface SheetsPartVersion {
  ref: string;
  partLabel: string;
  variantId: string;
  variantName: string;
  reason: string;
}

/** One thing IGOR fixed, as the checked plan's picture marks it. */
export interface SheetsFix {
  chip: string;
  what: string;
  why: string | null;
}

export interface SheetsStepView {
  number: number;
  title: string;
  before: string[];
  works: string[];
}

export type SheetsJumper = "F–M" | "F–F" | "M–M" | "solder";

export interface SheetsWireView {
  number: number;
  step: number;
  from: string;
  to: string;
  colour: string;
  jumper: SheetsJumper;
  net: string;
}

export type SheetsSketchView =
  | { ok: true; fileName: string; text: string; needsNumbers: boolean }
  | { ok: false; reason: string };

/**
 * `carried_parts`: ids of the part cards the link carries (`&parts=`), for parts the public library does not have
 * yet; empty when it carries none. `parts_note`: why a card the link should carry is not in it (the link would be
 * too long); the link is then the plain plan link.
 */
export type SheetsUrlView =
  | { url: string; carried_parts: string[]; parts_note?: string; local_url?: string; local_note?: string }
  | { url: null; reason: string };

export interface SheetsOutcomeOk {
  kind: "ok";
  verdictHeadline: string;
  stripLine: string;
  fixes: SheetsFix[];
  partVersions: SheetsPartVersion[];
  steps: SheetsStepView[];
  wires: SheetsWireView[];
  aiText: string;
  sketch: SheetsSketchView;
  sheets: SheetsUrlView;
}

/** A blocker remains after IGOR's fixes: no sheets, sketch or URL. */
export interface SheetsOutcomeBlocked {
  kind: "blocked";
  problems: Problem[];
}

/** The sheet pack could not be made for a reason other than a blocker. */
export interface SheetsOutcomeError {
  kind: "error";
  message: string;
}

export type SheetsOutcome = SheetsOutcomeOk | SheetsOutcomeBlocked | SheetsOutcomeError;

export interface SheetsProvider {
  /** Runs the sheets page pipeline for a plan. Never throws. */
  sheetsFor(plan: IGORPlan, source?: { exampleId: string }): SheetsOutcome;
  /** A provider that builds links against the given site base. */
  withSiteBase(siteBase: string): SheetsProvider;
  /** Ids of the example plans, in the order the check page lists them. */
  exampleIds(): readonly string[];
  /** The example's plan as stored, or null for an unknown id. */
  examplePlan(id: string): IGORPlan | null;
}
