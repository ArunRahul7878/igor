/**
 * The one place in src/connect that imports the MCP SDK (spec connect, Requirements 3.4,
 * 3.10, 3.11, 13.5). Both transports call `registerAll`, so they serve the same tools
 * from the same registry. Tool schemas are published only through the SDK's native
 * support: `fromJsonSchema` hands each tool's input and output schema to `registerTool`,
 * and `tools/list` carries them. No custom schema publishing exists.
 */
import { McpServer, fromJsonSchema } from "@modelcontextprotocol/server";
import type { JsonSchemaType, jsonSchemaValidator } from "@modelcontextprotocol/server";
import type { IGORBoardProfile, Library } from "../parts";
import type { ConnectContext, ResultEnvelope } from "./envelope";
import { registeredTools } from "./registry";
import { publishedSchema } from "./schema-docs";

export interface WiringDeps {
  lib: Library;
  profile: IGORBoardProfile;
  ctx: ConnectContext;
}

/**
 * Input arguments are checked by the tool handler itself, against the same published input
 * schema (`validateInput`), so a bad call gets IGOR's structured schema-error result with
 * every issue and its path, not the SDK's one-line message. This validator therefore lets
 * the arguments through to the handler. The schema is still published natively.
 */
const handlerChecksInput: jsonSchemaValidator = {
  getValidator: (() => (input: unknown) => ({ valid: true, data: input, errorMessage: undefined })) as jsonSchemaValidator["getValidator"],
};

/** The MCP tool result for an envelope: the JSON as text, and as structured content. */
export function toCallToolResult(env: ResultEnvelope<unknown>): {
  content: Array<{ type: "text"; text: string }>;
  structuredContent: Record<string, unknown>;
  isError?: boolean;
} {
  const kind = (env.result as { kind?: unknown } | null)?.kind;
  return {
    content: [{ type: "text", text: JSON.stringify(env) }],
    structuredContent: env as unknown as Record<string, unknown>,
    ...(kind === "schema_error" || kind === "error" ? { isError: true } : {}),
  };
}

/** Registers every registered tool on `server`. */
export function registerAll(server: McpServer, deps: WiringDeps): void {
  for (const t of registeredTools()) {
    server.registerTool(
      t.name,
      {
        description: t.description,
        inputSchema: fromJsonSchema(publishedSchema(t.input as Record<string, unknown>) as JsonSchemaType, handlerChecksInput),
        outputSchema: fromJsonSchema(publishedSchema(t.output as Record<string, unknown>) as JsonSchemaType),
      },
      (args: unknown) => toCallToolResult(t.handler(args, deps.lib, deps.profile, deps.ctx)),
    );
  }
}

export { McpServer };
