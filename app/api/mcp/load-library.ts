/**
 * Loads the library for the MCP transports: the same static-import library the /check page
 * uses (built from data/ at build time, so no file access at run time), the default board
 * profile, the package version and the data hash. Shared by the HTTP route and the stdio
 * script. No logic of its own.
 */
import { dataHash } from "../../../src/connect";
import type { ConnectContext } from "../../../src/connect";
import type { IGORBoardProfile, Library } from "../../../src/parts";
import pkg from "../../../package.json";
import { context } from "../../check/library";
import { buildSheetsProvider } from "./sheets-adapter";

export const DEFAULT_BOARD_ID = "esp32-devkit-v1-30pin";
export const DEFAULT_SITE_URL = "https://igor-arun-rahuls-projects.vercel.app";

export interface McpDeps {
  lib: Library;
  profile: IGORBoardProfile;
  ctx: ConnectContext;
}

let cached: Promise<McpDeps> | null = null;

/** The library, default board and context, computed once per process. */
export function loadDeps(): Promise<McpDeps> {
  if (cached === null) {
    cached = (async () => {
      const lib = context.library;
      const profile = lib.boardProfiles.get(DEFAULT_BOARD_ID)?.board;
      if (profile === undefined) throw new Error(`default board profile ${DEFAULT_BOARD_ID} is missing`);
      return { lib, profile, ctx: { igorVersion: pkg.version, dataHash: await dataHash(lib), sheets: buildSheetsProvider(context, { siteBase: DEFAULT_SITE_URL }) } };
    })();
  }
  return cached;
}
