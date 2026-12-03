/**
 * Static imports of the schema files the MCP tools use, so handlers and transports
 * do no file access at run time (spec connect, Requirement 1.3). `publishedSchema`
 * returns a stand-alone copy of a tool schema for `tools/list`.
 */
import commonSchema from "../../data/schemas/common.schema.json";
import partCardSchema from "../../data/schemas/part-card.schema.json";
import boardProfileSchema from "../../data/schemas/board-profile.schema.json";
import recipeSchema from "../../data/schemas/recipe.schema.json";
import igorPlanSchema from "../../data/schemas/igor-plan.schema.json";
import buildGuideSchema from "../../data/schemas/build-guide.schema.json";
import mcpCommon from "../../data/schemas/mcp/common.schema.json";
import checkPlanIn from "../../data/schemas/mcp/check_plan.input.schema.json";
import checkPlanOut from "../../data/schemas/mcp/check_plan.output.schema.json";
import applyFixesIn from "../../data/schemas/mcp/apply_fixes.input.schema.json";
import applyFixesOut from "../../data/schemas/mcp/apply_fixes.output.schema.json";
import findPartIn from "../../data/schemas/mcp/find_part.input.schema.json";
import findPartOut from "../../data/schemas/mcp/find_part.output.schema.json";
import getPartIn from "../../data/schemas/mcp/get_part.input.schema.json";
import getPartOut from "../../data/schemas/mcp/get_part.output.schema.json";
import getBoardIn from "../../data/schemas/mcp/get_board.input.schema.json";
import getBoardOut from "../../data/schemas/mcp/get_board.output.schema.json";
import validateCardIn from "../../data/schemas/mcp/validate_part_card.input.schema.json";
import validateCardOut from "../../data/schemas/mcp/validate_part_card.output.schema.json";
import createBuildIn from "../../data/schemas/mcp/create_build.input.schema.json";
import createBuildOut from "../../data/schemas/mcp/create_build.output.schema.json";
import pinSyncIn from "../../data/schemas/mcp/pin_sync_check.input.schema.json";
import pinSyncOut from "../../data/schemas/mcp/pin_sync_check.output.schema.json";
import getSheetsIn from "../../data/schemas/mcp/get_sheets.input.schema.json";
import getSheetsOut from "../../data/schemas/mcp/get_sheets.output.schema.json";

export type ToolName =
  | "check_plan"
  | "apply_fixes"
  | "find_part"
  | "get_part"
  | "get_board"
  | "validate_part_card"
  | "create_build"
  | "pin_sync_check"
  | "get_sheets";

export const TOOL_NAMES: readonly ToolName[] = [
  "check_plan",
  "apply_fixes",
  "find_part",
  "get_part",
  "get_board",
  "validate_part_card",
  "create_build",
  "pin_sync_check",
  "get_sheets",
];

type Schema = Record<string, unknown>;

/** The shared IGOR schemas (they refer to one another by relative $ref). */
export const BASE_SCHEMAS: readonly Schema[] = [
  commonSchema,
  partCardSchema,
  boardProfileSchema,
  recipeSchema,
  igorPlanSchema,
  buildGuideSchema,
] as Schema[];

/** The MCP schemas: the shared result shapes, then an input and an output schema per tool. */
export const MCP_SCHEMAS: readonly Schema[] = [
  mcpCommon,
  checkPlanIn,
  checkPlanOut,
  applyFixesIn,
  applyFixesOut,
  findPartIn,
  findPartOut,
  getPartIn,
  getPartOut,
  getBoardIn,
  getBoardOut,
  validateCardIn,
  validateCardOut,
  createBuildIn,
  createBuildOut,
  pinSyncIn,
  pinSyncOut,
  getSheetsIn,
  getSheetsOut,
] as Schema[];

/** The six IGOR schemas by role, in the shape `createSchemaValidator` takes. */
export const SCHEMA_SOURCES = {
  common: commonSchema,
  partCard: partCardSchema,
  boardProfile: boardProfileSchema,
  recipe: recipeSchema,
  igorPlan: igorPlanSchema,
  buildGuide: buildGuideSchema,
} as const;

const BY_TOOL: Record<ToolName, { input: Schema; output: Schema }> = {
  check_plan: { input: checkPlanIn, output: checkPlanOut },
  apply_fixes: { input: applyFixesIn, output: applyFixesOut },
  find_part: { input: findPartIn, output: findPartOut },
  get_part: { input: getPartIn, output: getPartOut },
  get_board: { input: getBoardIn, output: getBoardOut },
  validate_part_card: { input: validateCardIn, output: validateCardOut },
  create_build: { input: createBuildIn, output: createBuildOut },
  pin_sync_check: { input: pinSyncIn, output: pinSyncOut },
  get_sheets: { input: getSheetsIn, output: getSheetsOut },
};

export function toolSchemas(tool: ToolName): { input: Schema; output: Schema } {
  return BY_TOOL[tool];
}

const BY_ID = new Map<string, Schema>(
  [...BASE_SCHEMAS, ...MCP_SCHEMAS].map((s) => [s.$id as string, s]),
);

function collectRefs(node: unknown, out: string[]): void {
  if (Array.isArray(node)) {
    for (const item of node) collectRefs(item, out);
  } else if (typeof node === "object" && node !== null) {
    for (const [key, value] of Object.entries(node)) {
      if (key === "$ref" && typeof value === "string") out.push(value);
      else collectRefs(value, out);
    }
  }
}

/**
 * A stand-alone copy of a tool schema for publishing. Each schema file it refers to
 * (directly or through another) is embedded under `$defs`, keeping its own `$id`, so
 * a client needs nothing else to resolve the `$ref`s (JSON Schema 2020-12, compound
 * schema documents). The stored files are not changed.
 */
export function publishedSchema(schema: Schema): Schema {
  const rootId = schema.$id as string;
  const embedded: Record<string, Schema> = {};
  const queue: Schema[] = [schema];
  while (queue.length > 0) {
    const current = queue.shift() as Schema;
    const base = current.$id as string;
    const refs: string[] = [];
    collectRefs(current, refs);
    for (const r of refs) {
      if (r.startsWith("#")) continue;
      let url: string;
      try {
        const u = new URL(r, base);
        u.hash = "";
        url = u.toString();
      } catch {
        continue;
      }
      const target = BY_ID.get(url);
      if (target === undefined || url === rootId || url in embedded) continue;
      embedded[url] = target;
      queue.push(target);
    }
  }
  const defs = Object.entries(embedded)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([url, doc]) => [url.slice(url.indexOf("/igor/schemas/") + "/igor/schemas/".length), doc] as const);
  if (defs.length === 0) return schema;
  const existing = (schema.$defs ?? {}) as Record<string, unknown>;
  return { ...schema, $defs: { ...existing, ...Object.fromEntries(defs) } };
}
