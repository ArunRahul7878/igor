/** Issue shapes reported by the schema validator and the integrity checker. */

export interface SchemaIssue {
  /** File name the document was loaded from. */
  file: string;
  /** JSON Pointer to the failing location, e.g. "/pins/2/id". "/" is the document root. */
  path: string;
  /** Ajv keyword that failed, e.g. "enum". */
  keyword: string;
  message: string;
}

export interface IntegrityIssue {
  /** Name of the integrity check, e.g. "card-id-matches-file-name". */
  check: string;
  file: string;
  path: string;
  message: string;
  /** The offending value. */
  value: unknown;
  severity: "error" | "warning";
}

/** Code-unit comparison: locale independent, so the order is the same everywhere. */
function compareText(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

/** Returns a new list sorted by file, then path, then keyword. */
export function sortSchemaIssues(issues: readonly SchemaIssue[]): SchemaIssue[] {
  return [...issues].sort(
    (a, b) =>
      compareText(a.file, b.file) ||
      compareText(a.path, b.path) ||
      compareText(a.keyword, b.keyword) ||
      compareText(a.message, b.message),
  );
}

/** Returns a new list sorted by file, then path, then check name. */
export function sortIntegrityIssues(
  issues: readonly IntegrityIssue[],
): IntegrityIssue[] {
  return [...issues].sort(
    (a, b) =>
      compareText(a.file, b.file) ||
      compareText(a.path, b.path) ||
      compareText(a.check, b.check) ||
      compareText(a.message, b.message),
  );
}
