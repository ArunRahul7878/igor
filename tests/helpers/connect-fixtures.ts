/** Shared fixtures for the connect tests: the real library, the default board, the example plans. */
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { context } from "../../app/check/library";
import type { IGORBoardProfile, IGORPlan, Library } from "../../src/parts";
import type { RuleContext } from "../../src/rules";
import { dataHash } from "../../src/connect";
import { buildSheetsProvider, type SheetsAdapterOptions } from "../../app/api/mcp/sheets-adapter";
import type { ConnectContext } from "../../src/connect";

export const ruleContext: RuleContext = context;
export const library: Library = context.library;
export const DEFAULT_BOARD_ID = "esp32-devkit-v1-30pin";

export function defaultProfile(lib: Library = library): IGORBoardProfile {
  const found = lib.boardProfiles.get(DEFAULT_BOARD_ID);
  if (found === undefined) throw new Error("default board profile missing");
  return found.board;
}

export const profile: IGORBoardProfile = defaultProfile();

const ROOT = path.resolve(__dirname, "../..");
const EXAMPLES = path.join(ROOT, "data/plans/examples");

export function examplePlanNames(): string[] {
  return readdirSync(EXAMPLES).filter((f) => f.endsWith(".igor.json")).sort();
}

export function examplePlan(name: string): IGORPlan {
  const file = name.endsWith(".igor.json") ? name : `${name}.igor.json`;
  return JSON.parse(readFileSync(path.join(EXAMPLES, file), "utf8")) as IGORPlan;
}

export const TEST_SITE_BASE = "https://igor.test";

export async function makeCtx(lib: Library = library, sheets: SheetsAdapterOptions = { siteBase: TEST_SITE_BASE }): Promise<ConnectContext> {
  return { igorVersion: "0.0.0-test", dataHash: await dataHash(lib), sheets: buildSheetsProvider(context, sheets) };
}

/** A library where one card of `plan-alarm`'s parts carries a hazard, so the rules refuse any plan that uses it. */
export function libraryWithHazard(cardId: string, hazard: "mains" | "lithium-cell" | "charger"): Library {
  const entry = library.partCards.get(cardId);
  if (entry === undefined) throw new Error(`no card ${cardId}`);
  return { ...library, partCards: new Map(library.partCards).set(cardId, { ...entry, card: { ...entry.card, hazard } }) };
}
