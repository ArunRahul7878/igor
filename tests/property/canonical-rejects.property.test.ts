import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { serializeDocument } from "../../src/parts/canonical/serialize";
import type { DocKind } from "../../src/parts/canonical/serialize";
import { arbBoard, arbCard, arbPlan, arbRecipe } from "./arbitraries";
import { fcParams } from "./helpers/fc-config";

// Feature: parts-and-schemas, Property 20: Serialization rejects non-JSON data by path, never returns text for it
// **Validates: Requirements 8.9**

const params = fcParams();

type Container = Record<string, unknown> | unknown[];

interface Node {
  /** Raw (unescaped) path segments from the document root. */
  readonly segments: readonly string[];
  /** The values from the root down to this node, inclusive. */
  readonly chain: readonly unknown[];
}

function isContainer(value: unknown): value is Container {
  return typeof value === "object" && value !== null;
}

/** Every value position in the document, root first. */
function collectNodes(root: unknown): Node[] {
  const nodes: Node[] = [];
  const visit = (value: unknown, segments: readonly string[], chain: readonly unknown[]): void => {
    nodes.push({ segments, chain });
    if (Array.isArray(value)) {
      value.forEach((item, i) => visit(item, [...segments, String(i)], [...chain, item]));
    } else if (isContainer(value)) {
      for (const [key, item] of Object.entries(value)) visit(item, [...segments, key], [...chain, item]);
    }
  };
  visit(root, [], [root]);
  return nodes;
}

function pointerOf(segments: readonly string[]): string {
  return segments.map((s) => "/" + s.replace(/~/g, "~0").replace(/\//g, "~1")).join("");
}

function nodeAt(root: unknown, segments: readonly string[]): unknown {
  let current: unknown = root;
  for (const segment of segments) {
    if (!isContainer(current)) throw new Error("path leaves the document");
    current = Array.isArray(current) ? current[Number(segment)] : current[segment];
  }
  return current;
}

/** Sets `value` at `segments` (never the root). */
function setAt(root: unknown, segments: readonly string[], value: unknown): void {
  const parent = nodeAt(root, segments.slice(0, -1));
  const last = segments[segments.length - 1];
  if (last === undefined || !isContainer(parent)) throw new Error("cannot set the root");
  if (Array.isArray(parent)) parent[Number(last)] = value;
  else parent[last] = value;
}

/** Appends `value` to a container under a new key; returns the key used (array: the new index). */
function addChild(container: Container, value: unknown): string {
  if (Array.isArray(container)) {
    container.push(value);
    return String(container.length - 1);
  }
  const key = "extra/key~1";
  container[key] = value;
  return key;
}

/**
 * Deep copy with no shared references. Generators reuse object instances
 * (e.g. `fc.constantFrom` over objects), and an injected value must appear at
 * exactly one path.
 */
function cloneUnshared(value: unknown): unknown {
  return JSON.parse(JSON.stringify(value)) as unknown;
}

interface DocCase {
  readonly kind: DocKind;
  readonly doc: unknown;
}

const arbDocCase: fc.Arbitrary<DocCase> = fc.oneof(
  arbCard().map((doc): DocCase => ({ kind: "part-card", doc })),
  arbBoard().map((doc): DocCase => ({ kind: "board-profile", doc })),
  arbRecipe().map((doc): DocCase => ({ kind: "recipe", doc })),
  fc
    .tuple(fc.array(arbCard(), { minLength: 1, maxLength: 3 }), fc.array(arbBoard(), { minLength: 1, maxLength: 2 }))
    .chain(([cards, boards]) => arbPlan({ cards, boards }))
    .map((doc): DocCase => ({ kind: "igor-plan", doc })),
);

type Bad = "undefined" | "function" | "NaN" | "Infinity" | "-Infinity";

function makeBad(bad: Bad): unknown {
  switch (bad) {
    case "undefined":
      return undefined;
    case "function":
      return () => 1;
    case "NaN":
      return Number.NaN;
    case "Infinity":
      return Number.POSITIVE_INFINITY;
    case "-Infinity":
      return Number.NEGATIVE_INFINITY;
  }
}

const arbBad = fc.constantFrom<Bad>("undefined", "function", "NaN", "Infinity", "-Infinity");

/** Picks a value position (by index, wrapped) from the document. */
const arbPick = fc.nat({ max: 1_000_000 });

describe("Property 20: Serialization rejects non-JSON data by path, never returns text for it", { timeout: 120_000 }, () => {
  it("rejects undefined, functions, NaN and Infinity at the exact JSON Pointer path", () => {
    fc.assert(
      fc.property(arbDocCase, arbBad, arbPick, fc.boolean(), ({ kind, doc: original }, bad, pick, replace) => {
        const doc = cloneUnshared(original);
        const nodes = collectNodes(doc);
        let expectedPath: string;
        if (replace) {
          // Replace an existing value (never the root) with the bad value.
          const candidates = nodes.filter((n) => n.segments.length > 0);
          const target = candidates[pick % candidates.length];
          if (target === undefined) throw new Error("document has no non-root value");
          setAt(doc, target.segments, makeBad(bad));
          expectedPath = pointerOf(target.segments);
        } else {
          // Add a new child holding the bad value to any object or array, root included.
          const containers = nodes.filter((n) => isContainer(n.chain[n.chain.length - 1]));
          const target = containers[pick % containers.length];
          const container = target?.chain[target.chain.length - 1];
          if (target === undefined || !isContainer(container)) throw new Error("document has no container");
          const key = addChild(container, makeBad(bad));
          expectedPath = pointerOf([...target.segments, key]);
        }

        const result = serializeDocument(doc, kind);
        expect(result.ok).toBe(false);
        if (result.ok) return;
        expect(result.path).toBe(expectedPath);
        expect(result.reason.length).toBeGreaterThan(0);
        expect("text" in result).toBe(false);
      }),
      params,
    );
  });

  it("rejects a cyclic reference at the exact JSON Pointer path", () => {
    fc.assert(
      fc.property(arbDocCase, arbPick, arbPick, ({ kind, doc: original }, pickNode, pickAncestor) => {
        const doc = cloneUnshared(original);
        const containers = collectNodes(doc).filter((n) => isContainer(n.chain[n.chain.length - 1]));
        const target = containers[pickNode % containers.length];
        const container = target?.chain[target.chain.length - 1];
        if (target === undefined || !isContainer(container)) throw new Error("document has no container");
        // Point back at the container itself or any container above it.
        const ancestors = target.chain.filter(isContainer);
        const ancestor = ancestors[pickAncestor % ancestors.length];
        const key = addChild(container, ancestor);

        const result = serializeDocument(doc, kind);
        expect(result.ok).toBe(false);
        if (result.ok) return;
        expect(result.path).toBe(pointerOf([...target.segments, key]));
        expect(result.reason.length).toBeGreaterThan(0);
        expect("text" in result).toBe(false);
      }),
      params,
    );
  });
});
