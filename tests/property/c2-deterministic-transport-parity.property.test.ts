// Feature: connect, Property 3: Deterministic and transport-independent (C2)
// **Validates: Requirements 10.1, 10.2, 10.3, 10.4, 10.5**
// First half (task 5.4): handler-level determinism and purity. The transport-parity half is added in task 6.5.
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { TOOLS } from "../../src/connect/registry";
import type { IGORBoardProfile, Library } from "../../src/parts";
import { defaultProfile, library } from "../helpers/connect-fixtures";
import { arbValidInput } from "./arbitraries/mcp-inputs";
import { fcParams } from "./helpers/fc-config";

const ctx = { igorVersion: "t", dataHash: "0".repeat(64) };

/** Freezes every plain object and array reachable from `v`, and the values inside Maps. */
export function deepFreeze<T>(v: T, seen = new Set<object>()): T {
  if (typeof v !== "object" || v === null || seen.has(v)) return v;
  seen.add(v);
  if (v instanceof Map) for (const x of v.values()) deepFreeze(x, seen);
  else for (const x of Object.values(v)) deepFreeze(x, seen);
  return Object.freeze(v);
}

const snap = (lib: Library, board: IGORBoardProfile): string => JSON.stringify([[...lib.partCards], [...lib.boardProfiles], [...lib.recipes], board]);

describe("Property 3, handler level: deterministic and pure (C2)", () => {
  const params = { ...fcParams(), numRuns: Math.max(100, fcParams().numRuns ?? 100) };
  for (const tool of TOOLS) {
    it(`${tool.name}: two calls give deep-equal output and change no input`, () => {
      fc.assert(
        fc.property(arbValidInput(tool.name), (raw) => {
          const input = deepFreeze(JSON.parse(JSON.stringify(raw)) as unknown);
          const lib = deepFreeze({ ...library, partCards: new Map(library.partCards), boardProfiles: new Map(library.boardProfiles), recipes: new Map(library.recipes) });
          const board = deepFreeze(JSON.parse(JSON.stringify(defaultProfile())) as IGORBoardProfile);
          const before = snap(lib, board);
          const inputBefore = JSON.stringify(input);
          const a = tool.handler(input, lib, board, ctx);
          const b = tool.handler(input, lib, board, ctx);
          expect(b).toEqual(a);
          expect(JSON.stringify(a)).toBe(JSON.stringify(b));
          expect(JSON.stringify(input)).toBe(inputBefore);
          expect(snap(lib, board)).toBe(before);
          // The output does not alias a frozen input in a way that lets a caller change it.
          expect((a as { igor_version: string }).igor_version).toBe("t");
        }),
        params,
      );
    });
  }
});
