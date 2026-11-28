/**
 * Canonical_Serializer: writes plans, part cards, board profiles and recipes as
 * canonical JSON (Requirement 8).
 *
 * - Object keys follow the per-type schema order from key-order.ts; keys not in
 *   the table follow in ascending code-point order (8.2).
 * - Array element order is kept (8.3).
 * - Numbers use the shortest round-tripping form (8.4).
 * - Two-space indent, `\n` line endings, one trailing newline (8.5).
 * - Non-JSON values (undefined, functions, NaN, Infinity, cycles, ...) give an
 *   error result naming the JSON Pointer path; no text is returned (8.9).
 * - The input is only read, never changed (8.10).
 *
 * Pure: no I/O, no imports from other src folders.
 */
import { ROOT_SHAPES, SHAPE_DEFS, type DocKind, type ObjectShape, type Shape } from "./key-order";

export type SerializeResult =
  | { ok: true; text: string }
  | { ok: false; path: string; reason: string };

export type { DocKind } from "./key-order";

class NotJsonError {
  constructor(
    readonly path: string,
    readonly reason: string,
  ) {}
}

const INDENT = "  ";

/** Ascending UTF-16 code-unit order, independent of locale. */
function compareCodePoints(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function pointer(segments: readonly string[]): string {
  if (segments.length === 0) return "/";
  return segments.map((s) => "/" + s.replace(/~/g, "~0").replace(/\//g, "~1")).join("");
}

function deref(shape: Shape | undefined): Shape | undefined {
  let s = shape;
  const seen = new Set<string>();
  while (s && "ref" in s) {
    if (seen.has(s.ref)) return undefined;
    seen.add(s.ref);
    s = SHAPE_DEFS[s.ref];
  }
  return s;
}

/** Every object branch reachable from a shape, flattening refs and unions. */
function objectBranches(shape: Shape | undefined, out: ObjectShape[] = []): ObjectShape[] {
  const s = deref(shape);
  if (!s) return out;
  if ("object" in s) out.push(s.object);
  else if ("union" in s) for (const option of s.union) objectBranches(option, out);
  return out;
}

/** Element shape of the first array branch reachable from a shape. */
function arrayItems(shape: Shape | undefined): Shape | undefined {
  const s = deref(shape);
  if (!s) return undefined;
  if ("array" in s) return s.array;
  if ("union" in s) {
    for (const option of s.union) {
      const items = arrayItems(option);
      if (items) return items;
    }
  }
  return undefined;
}

function matchingBranches(shape: Shape | undefined, value: Readonly<Record<string, unknown>>): ObjectShape[] {
  const all = objectBranches(shape);
  if (all.length <= 1) return all;
  const matching = all.filter((b) =>
    Object.entries(b.tags ?? {}).every(([key, tag]) => value[key] === tag),
  );
  return matching.length > 0 ? matching : all;
}

function isPlainObject(value: object): value is Record<string, unknown> {
  const proto: unknown = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function writeNumber(n: number, path: readonly string[]): string {
  if (Number.isNaN(n)) throw new NotJsonError(pointer(path), "NaN is not valid JSON");
  if (!Number.isFinite(n)) throw new NotJsonError(pointer(path), `${String(n)} is not valid JSON`);
  if (Object.is(n, -0)) return "-0";
  return String(n);
}

function write(
  value: unknown,
  shape: Shape | undefined,
  path: string[],
  ancestors: Set<object>,
  indent: string,
): string {
  if (value === null) return "null";
  switch (typeof value) {
    case "string":
      return JSON.stringify(value);
    case "boolean":
      return value ? "true" : "false";
    case "number":
      return writeNumber(value, path);
    case "undefined":
      throw new NotJsonError(pointer(path), "undefined is not valid JSON");
    case "function":
      throw new NotJsonError(pointer(path), "a function is not valid JSON");
    case "bigint":
      throw new NotJsonError(pointer(path), "a bigint is not valid JSON");
    case "symbol":
      throw new NotJsonError(pointer(path), "a symbol is not valid JSON");
    default:
      break;
  }

  const obj = value as object;
  if (ancestors.has(obj)) throw new NotJsonError(pointer(path), "cyclic structure");
  const inner = indent + INDENT;

  if (Array.isArray(obj)) {
    const items = arrayItems(shape);
    const arr: readonly unknown[] = obj;
    if (arr.length === 0) return "[]";
    ancestors.add(obj);
    const parts: string[] = [];
    for (let i = 0; i < arr.length; i++) {
      if (!(i in arr)) throw new NotJsonError(pointer([...path, String(i)]), "undefined is not valid JSON");
      path.push(String(i));
      parts.push(inner + write(arr[i], items, path, ancestors, inner));
      path.pop();
    }
    ancestors.delete(obj);
    return "[\n" + parts.join(",\n") + "\n" + indent + "]";
  }

  if (!isPlainObject(obj)) {
    throw new NotJsonError(pointer(path), "only plain objects and arrays are valid JSON");
  }

  const keys = Object.keys(obj);
  if (keys.length === 0) return "{}";
  const branches = matchingBranches(shape, obj);
  const present = new Set(keys);
  const ordered: string[] = [];
  const listed = new Set<string>();
  for (const b of branches) {
    for (const k of b.keys) {
      if (!listed.has(k)) {
        listed.add(k);
        if (present.has(k)) ordered.push(k);
      }
    }
  }
  const rest = keys.filter((k) => !listed.has(k)).sort(compareCodePoints);
  ordered.push(...rest);

  ancestors.add(obj);
  const parts: string[] = [];
  for (const k of ordered) {
    let child: Shape | undefined;
    for (const b of branches) {
      if (b.keys.includes(k)) {
        child = b.props?.[k];
        break;
      }
    }
    if (!child && !listed.has(k)) child = branches.find((b) => b.extra)?.extra;
    path.push(k);
    parts.push(inner + JSON.stringify(k) + ": " + write(obj[k], child, path, ancestors, inner));
    path.pop();
  }
  ancestors.delete(obj);
  return "{\n" + parts.join(",\n") + "\n" + indent + "}";
}

/**
 * Serialises a document of the given kind as canonical JSON text.
 * Never throws: non-JSON input yields `{ ok: false, path, reason }`.
 */
export function serializeDocument(doc: unknown, kind: DocKind): SerializeResult {
  try {
    return { ok: true, text: write(doc, ROOT_SHAPES[kind], [], new Set<object>(), "") + "\n" };
  } catch (e) {
    if (e instanceof NotJsonError) return { ok: false, path: e.path, reason: e.reason };
    // A throwing getter or a nesting depth beyond the call stack: still no text.
    return { ok: false, path: "/", reason: e instanceof Error ? e.message : String(e) };
  }
}
