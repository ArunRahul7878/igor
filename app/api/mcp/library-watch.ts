/**
 * Live library reload for the stdio MCP server (spec mcp-sheets, Requirement 18, property L5).
 * Before every tool call the stdio server compares the file names and modified times under
 * data/parts/ and data/plans/examples/ with the last Library_Snapshot. Nothing changed: the
 * library it holds answers, and no card is read. Something changed: the part cards are read
 * from disk again and the library is rebuilt. A file that does not parse or validate never
 * stops the server: the last good library keeps answering, and each result carries one plain
 * sentence that names the file (the Load_Notice), until the file is fixed.
 *
 * The hosted route does not use this module: it keeps the cached library of `loadDeps()`
 * (Requirement 18.7). Boards, recipes and schemas come from the build-time library, as before.
 * Wiring only: no rule, layout or sketch logic lives here.
 */
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { McpServer } from "@modelcontextprotocol/server";
import { dataHash } from "../../../src/connect";
import type { ConnectContext, SheetsProvider } from "../../../src/connect";
import { registerAll } from "../../../src/connect/server-wiring";
import { createSchemaValidator, loadLibrary, validateDocument } from "../../../src/parts";
import type { NamedDocument, SchemaSources } from "../../../src/parts";
import type { RuleContext } from "../../../src/rules";
import { BOARDS_DOCS, RECIPES_DOCS, SCHEMAS_DOCS } from "../../../src/render/generated/library-data";
import pkg from "../../../package.json";
import { DEFAULT_BOARD_ID, DEFAULT_SITE_URL, loadDeps } from "./load-library";
import { context as buildTimeContext } from "../../check/library";
import type { McpDeps } from "./load-library";
import { buildSheetsProvider } from "./sheets-adapter";

/** The two folders the Library_Snapshot covers, relative to `root`. */
export const WATCHED_DIRS = { parts: "data/parts", examples: "data/plans/examples" } as const;

export interface ReloadOptions {
  /** The repository root. Default: the working directory, as every other script uses. */
  root?: string;
  /** Builds the sheets provider for a freshly loaded library. Default: the Default_Site_Url with no local link, as the hosted deps. */
  sheets?: (context: RuleContext) => SheetsProvider;
}

export interface ReloadableDeps {
  /** The deps for the next tool call: reloaded if the watched folders changed, else the ones held. Never rejects. */
  current(): Promise<McpDeps>;
  /** How many times the part cards were read from disk (for tests: an unchanged folder reads none). */
  readonly loads: number;
}

/** Library_Snapshot: watched file path (with forward slashes, relative to the root) to modified time. */
type Snapshot = Map<string, number>;

function takeSnapshot(root: string): Snapshot {
  const out: Snapshot = new Map();
  for (const dir of [WATCHED_DIRS.parts, WATCHED_DIRS.examples]) {
    let names: string[];
    try {
      names = readdirSync(join(root, dir));
    } catch {
      continue;
    }
    for (const name of names.filter((n) => n.endsWith(".json")).sort()) {
      try {
        out.set(`${dir}/${name}`, statSync(join(root, dir, name)).mtimeMs);
      } catch {
        // Removed between the listing and the stat: it is simply not in this snapshot.
      }
    }
  }
  return out;
}

const sameSnapshot = (a: Snapshot, b: Snapshot): boolean => a.size === b.size && [...a].every(([k, v]) => b.get(k) === v);

const schemaFile = (fileName: string): object => {
  const found = SCHEMAS_DOCS.find((d) => d.fileName === fileName);
  if (found === undefined) throw new Error(`Missing schema file data/schemas/${fileName}`);
  return found.json as object;
};

const SCHEMAS: SchemaSources = {
  common: schemaFile("common.schema.json"),
  partCard: schemaFile("part-card.schema.json"),
  boardProfile: schemaFile("board-profile.schema.json"),
  recipe: schemaFile("recipe.schema.json"),
  igorPlan: schemaFile("igor-plan.schema.json"),
  buildGuide: schemaFile("build-guide.schema.json"),
  partSketch: schemaFile("part-sketch.schema.json"),
};

/** Compiled once per process: compiling the schemas is the slow part of a reload. */
let validatorOnce: ReturnType<typeof createSchemaValidator> | null = null;
const sharedValidator = (): ReturnType<typeof createSchemaValidator> => (validatorOnce ??= createSchemaValidator(SCHEMAS));

/** A reload that failed: the first bad file and why, in plain words. */
class LoadFailure extends Error {
  constructor(
    readonly file: string,
    readonly why: string,
  ) {
    super(`${file} ${why}`);
  }
}

function readJson(root: string, rel: string): unknown {
  let text: string;
  try {
    text = readFileSync(join(root, rel), "utf8");
  } catch {
    throw new LoadFailure(rel, "could not be read");
  }
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new LoadFailure(rel, "is not valid JSON");
  }
}

/** Reads every watched file and builds a rule context, or throws a LoadFailure naming the first bad file. */
function contextFromDisk(root: string, snapshot: Snapshot): RuleContext {
  const validator = sharedValidator();
  const partCards: NamedDocument[] = [];
  for (const rel of snapshot.keys()) {
    const json = readJson(root, rel);
    const fileName = rel.slice(rel.lastIndexOf("/") + 1);
    if (rel.startsWith(`${WATCHED_DIRS.parts}/`)) {
      partCards.push({ fileName, json });
    } else {
      const issue = validateDocument(validator, "igor-plan", fileName, json).issues[0];
      if (issue !== undefined) throw new LoadFailure(rel, `does not match the plan schema at ${issue.path} (${issue.message})`);
    }
  }
  const loaded = loadLibrary({ schemas: SCHEMAS, boardProfiles: [...BOARDS_DOCS], partCards, recipes: [...RECIPES_DOCS] });
  const partsDir = `${WATCHED_DIRS.parts}/`;
  const bad = loaded.schemaIssues.find((i) => snapshot.has(partsDir + i.file));
  if (bad !== undefined) throw new LoadFailure(partsDir + bad.file, `does not match the part card schema at ${bad.path} (${bad.message})`);
  const broken = loaded.integrityIssues.find((i) => i.severity === "error");
  if (broken !== undefined) {
    const file = snapshot.has(partsDir + broken.file) ? partsDir + broken.file : broken.file;
    throw new LoadFailure(file, `fails the ${broken.check} check (${broken.message})`);
  }
  if (loaded.schemaIssues.length > 0) {
    const i = loaded.schemaIssues[0];
    throw new LoadFailure(i.file, `does not match its schema at ${i.path} (${i.message})`);
  }
  return { library: loaded.library, validator };
}

async function depsFor(context: RuleContext, sheets: (context: RuleContext) => SheetsProvider): Promise<McpDeps> {
  const lib = context.library;
  const profile = lib.boardProfiles.get(DEFAULT_BOARD_ID)?.board;
  if (profile === undefined) throw new LoadFailure(`data/boards/${DEFAULT_BOARD_ID}.json`, "is missing");
  return { lib, profile, ctx: { igorVersion: pkg.version, dataHash: await dataHash(lib), sheets: sheets(context) } };
}

function noticeFor(e: unknown): { file: string; sentence: string } {
  const file = e instanceof LoadFailure ? e.file : "a file in data/parts or data/plans/examples";
  const why = e instanceof LoadFailure ? e.why : "could not be loaded";
  return {
    file,
    sentence: `IGOR is still using its last working part library, because ${file} ${why}; fix that file and the next call loads it.`,
  };
}

const withNotice = (deps: McpDeps, notice: ConnectContext["loadNotice"]): McpDeps =>
  notice === undefined ? deps : { ...deps, ctx: { ...deps.ctx, loadNotice: notice } };

/**
 * The reloadable deps. The first call loads from disk; if that load fails, the build-time
 * library (`loadDeps()`) is the last good one, with the Load_Notice. Calls are serialised,
 * so two calls never reload at once.
 */
export function loadReloadableDeps(options: ReloadOptions = {}): ReloadableDeps {
  const root = resolve(options.root ?? ".");
  const sheets = options.sheets ?? ((context: RuleContext) => buildSheetsProvider(context, { siteBase: DEFAULT_SITE_URL }));
  let snapshot: Snapshot | null = null;
  let lastGood: McpDeps | null = null;
  let notice: ConnectContext["loadNotice"];
  let loads = 0;
  let queue: Promise<unknown> = Promise.resolve();

  const refresh = async (): Promise<McpDeps> => {
    const next = takeSnapshot(root);
    if (lastGood !== null && snapshot !== null && sameSnapshot(snapshot, next)) return withNotice(lastGood, notice); // 18.3
    snapshot = next;
    try {
      loads += 1;
      lastGood = await depsFor(contextFromDisk(root, next), sheets); // 18.2
      notice = undefined; // 18.5
    } catch (e) {
      notice = noticeFor(e); // 18.4
      if (lastGood === null) {
        // Broken at start: the build-time library, with this transport's sheets provider (site base, local link).
        const built = await loadDeps();
        lastGood = { ...built, ctx: { ...built.ctx, sheets: sheets(buildTimeContext) } };
      }
    }
    return withNotice(lastGood, notice);
  };

  return {
    current(): Promise<McpDeps> {
      const run = queue.then(refresh, refresh);
      queue = run.catch(() => undefined);
      return run;
    },
    get loads() {
      return loads;
    },
  };
}

/**
 * An McpServer whose every tool call first awaits `before()`. `registerAll` is reused as it is:
 * it reads `deps` at call time, and `before()` has just swapped in the current deps.
 */
class ReloadingServer extends McpServer {
  constructor(
    info: { name: string; version: string },
    private readonly before: () => Promise<void>,
  ) {
    super(info);
  }

  override registerTool(...args: Parameters<McpServer["registerTool"]>): ReturnType<McpServer["registerTool"]> {
    const [name, config, cb] = args;
    const wrapped = (async (...cbArgs: unknown[]) => {
      await this.before();
      return (cb as (...a: unknown[]) => unknown)(...cbArgs);
    }) as typeof cb;
    return super.registerTool(name, config, wrapped);
  }
}

/** The stdio server: every IGOR tool, each call answered by the library as it is on disk now. */
export async function buildReloadingServer(live: ReloadableDeps): Promise<McpServer> {
  let deps = await live.current();
  const view: McpDeps = {
    get lib() {
      return deps.lib;
    },
    get profile() {
      return deps.profile;
    },
    get ctx() {
      return deps.ctx;
    },
  };
  const server = new ReloadingServer({ name: "igor", version: deps.ctx.igorVersion }, async () => {
    deps = await live.current();
  });
  registerAll(server, view);
  return server;
}
