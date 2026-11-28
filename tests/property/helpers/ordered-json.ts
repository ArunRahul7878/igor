/**
 * Key-order-preserving JSON reader and writer for test oracles.
 *
 * `JSON.parse` returns plain objects, and the runtime enumerates integer-like
 * keys ("5", "10") first in ascending numeric order, whatever order they have
 * in the text. Any oracle built on `JSON.parse` + `JSON.stringify` therefore
 * disagrees with a serializer that orders keys by code point. This module keeps
 * objects as ordered entry lists so key order is never left to the runtime.
 */

export type OrderedJson =
  | null
  | boolean
  | number
  | string
  | OrderedJson[]
  | { readonly entries: ReadonlyArray<readonly [string, OrderedJson]> };

const TOKEN =
  /\s*(?:(\{)|(\})|(\[)|(\])|(:)|(,)|("(?:[^"\\]|\\.)*")|(-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)|(true|false|null))/y;

/** Parses JSON text, keeping the textual order of every object's keys. */
export function parseOrdered(text: string): OrderedJson {
  let pos = 0;

  function next(): { kind: string; text: string } {
    TOKEN.lastIndex = pos;
    const m = TOKEN.exec(text);
    if (m === null) throw new Error(`unexpected input at offset ${pos}`);
    pos = TOKEN.lastIndex;
    const kinds = ["{", "}", "[", "]", ":", ",", "string", "number", "word"];
    const index = kinds.findIndex((_, i) => m[i + 1] !== undefined);
    return { kind: kinds[index], text: m[index + 1] };
  }

  function value(first: { kind: string; text: string }): OrderedJson {
    switch (first.kind) {
      case "{": {
        const entries: Array<readonly [string, OrderedJson]> = [];
        let token = next();
        if (token.kind === "}") return { entries };
        for (;;) {
          if (token.kind !== "string") throw new Error("object key expected");
          const key = JSON.parse(token.text) as string;
          if (next().kind !== ":") throw new Error("colon expected");
          entries.push([key, value(next())]);
          const sep = next();
          if (sep.kind === "}") return { entries };
          if (sep.kind !== ",") throw new Error("comma expected");
          token = next();
        }
      }
      case "[": {
        const items: OrderedJson[] = [];
        let token = next();
        if (token.kind === "]") return items;
        for (;;) {
          items.push(value(token));
          const sep = next();
          if (sep.kind === "]") return items;
          if (sep.kind !== ",") throw new Error("comma expected");
          token = next();
        }
      }
      case "string":
        return JSON.parse(first.text) as string;
      case "number":
        return Number(first.text);
      case "word":
        return first.text === "null" ? null : first.text === "true";
      default:
        throw new Error(`unexpected token ${first.kind}`);
    }
  }

  const result = value(next());
  TOKEN.lastIndex = pos;
  if (/^\s*$/.test(text.slice(pos)) === false) throw new Error("trailing input");
  return result;
}

/** Writes a value with two-space indent, entry order kept, and no trailing newline. */
export function writeOrdered(value: OrderedJson, indent = ""): string {
  if (value === null) return "null";
  if (typeof value === "boolean") return value ? "true" : "false";
  if (typeof value === "number") return Object.is(value, -0) ? "-0" : String(value);
  if (typeof value === "string") return JSON.stringify(value);
  const inner = indent + "  ";
  if (Array.isArray(value)) {
    if (value.length === 0) return "[]";
    return "[\n" + value.map((v) => inner + writeOrdered(v, inner)).join(",\n") + "\n" + indent + "]";
  }
  if (value.entries.length === 0) return "{}";
  return (
    "{\n" +
    value.entries.map(([k, v]) => inner + JSON.stringify(k) + ": " + writeOrdered(v, inner)).join(",\n") +
    "\n" +
    indent +
    "}"
  );
}

/** Keys of the top-level object, in textual order. */
export function rootKeys(value: OrderedJson): string[] {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return [];
  return value.entries.map(([k]) => k);
}
