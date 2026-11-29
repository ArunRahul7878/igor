/**
 * Builders for the three non-normal result forms: schema error, error and refusal
 * (spec connect, Requirements 3.5, 7.7, 11.1, 11.2). A refusal carries a reason and
 * the refused item and nothing else: no fix id, no workaround.
 */
import { envelope } from "./envelope";
import type { ConnectContext, ResultEnvelope, UnverifiedEntry } from "./envelope";
import type { SchemaIssue } from "./validate-input";

export interface SchemaErrorResult {
  kind: "schema_error";
  issues: SchemaIssue[];
}
export interface ErrorResult {
  kind: "error";
  reason: string;
}
export interface RefusalResult {
  kind: "refusal";
  reason: string;
  item: string;
  code: string;
}

export function schemaErrorResult(ctx: ConnectContext, issues: SchemaIssue[]): ResultEnvelope<SchemaErrorResult> {
  return envelope(ctx, [], { kind: "schema_error", issues });
}

export function errorResult(ctx: ConnectContext, reason: string): ResultEnvelope<ErrorResult> {
  return envelope(ctx, [], { kind: "error", reason });
}

export function refusalResult(
  ctx: ConnectContext,
  reason: string,
  item: string,
  code: string,
  unverified: readonly UnverifiedEntry[] = [],
): ResultEnvelope<RefusalResult> {
  return envelope(ctx, unverified, { kind: "refusal", reason, item, code });
}
