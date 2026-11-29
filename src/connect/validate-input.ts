/**
 * The shared input validator (spec connect, Requirement 3.5). Every tool validates its
 * input against its published input schema first and gets a list of issues instead of
 * an exception. Pure: schemas are imported statically.
 */
import Ajv2020 from "ajv/dist/2020";
import type { ValidateFunction } from "ajv/dist/2020";
import addFormats from "ajv-formats";
import { BASE_SCHEMAS, MCP_SCHEMAS, TOOL_NAMES, toolSchemas } from "./schema-docs";
import type { ToolName } from "./schema-docs";

export interface SchemaIssue {
  path: string;
  message: string;
}

export type InputCheck = { ok: true; value: unknown } | { ok: false; issues: SchemaIssue[] };

/** At most this many issues are reported, so one bad plan cannot make a huge result. */
export const MAX_ISSUES = 50;

export interface ToolValidators {
  input: ReadonlyMap<ToolName, ValidateFunction>;
  output: ReadonlyMap<ToolName, ValidateFunction>;
}

let compiled: ToolValidators | null = null;

/** Compiles every tool schema once (Ajv 2020 with formats) and returns the validators. */
export function compileToolSchemas(): ToolValidators {
  if (compiled !== null) return compiled;
  const ajv = new Ajv2020({ allErrors: true, strict: false });
  addFormats(ajv);
  for (const s of [...BASE_SCHEMAS, ...MCP_SCHEMAS]) ajv.addSchema(s);
  const input = new Map<ToolName, ValidateFunction>();
  const output = new Map<ToolName, ValidateFunction>();
  for (const tool of TOOL_NAMES) {
    const { input: i, output: o } = toolSchemas(tool);
    const vi = ajv.getSchema(i.$id as string);
    const vo = ajv.getSchema(o.$id as string);
    if (vi === undefined || vo === undefined) throw new Error(`MCP schema for ${tool} did not compile`);
    input.set(tool, vi);
    output.set(tool, vo);
  }
  compiled = { input, output };
  return compiled;
}

function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Validates `input` for `tool`. Never throws; issues are sorted by path, then message. */
export function validateInput(tool: ToolName, input: unknown): InputCheck {
  try {
    const validate = compileToolSchemas().input.get(tool);
    if (validate === undefined) return { ok: false, issues: [{ path: "/", message: `no input schema for ${tool}` }] };
    if (validate(input)) return { ok: true, value: input };
    const seen = new Set<string>();
    const issues: SchemaIssue[] = [];
    for (const e of validate.errors ?? []) {
      const path = e.instancePath === "" ? "/" : e.instancePath;
      const message = e.message ?? "invalid";
      const key = `${path}\u0000${message}`;
      if (seen.has(key)) continue;
      seen.add(key);
      issues.push({ path, message });
    }
    issues.sort((a, b) => compareText(a.path, b.path) || compareText(a.message, b.message));
    if (issues.length === 0) issues.push({ path: "/", message: "invalid input" });
    return { ok: false, issues: issues.slice(0, MAX_ISSUES) };
  } catch {
    return { ok: false, issues: [{ path: "/", message: "the input could not be checked" }] };
  }
}
