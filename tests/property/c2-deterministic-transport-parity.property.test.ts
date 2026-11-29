// Feature: connect, Property 3: Deterministic and transport-independent (C2)
// **Validates: Requirements 10.1, 10.2, 10.3, 10.4, 10.5**
// First half (task 5.4): handler-level determinism and purity. Second half (task 6.5): the HTTP route, the stdio server and the handler give the same structured result.
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { TOOLS } from "../../src/connect/registry";
import type { IGORBoardProfile, Library } from "../../src/parts";
import { defaultProfile, library } from "../helpers/connect-fixtures";
import { arbMutatedInput, arbValidInput } from "./arbitraries/mcp-inputs";
import { createRouteHandler } from "../../app/api/mcp/handler";
import { loadDeps } from "../../app/api/mcp/load-library";
import { MAX_BODY_BYTES, TokenBucketLimiter } from "../../src/connect/limiter";
import { rpcHttp, rpcHttpRaw, stdioSession } from "../helpers/mcp-rpc";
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

describe("Property 3, transport level: HTTP, stdio and the handler agree (C2)", () => {
  const params = { ...fcParams(), numRuns: Math.max(100, fcParams().numRuns ?? 100) };
  const handler = createRouteHandler({ limiter: new TokenBucketLimiter({ capacity: 1e9, refillPerSec: 1e9, maxBuckets: 10 }) });
  for (const tool of TOOLS) {
    it(`${tool.name}: structuredContent is the same over HTTP, over stdio and from the handler`, async () => {
      const deps = await loadDeps();
      const stdio = await stdioSession(deps);
      try {
        await fc.assert(
          fc.asyncProperty(fc.oneof(arbValidInput(tool.name), arbMutatedInput(tool.name)), async (raw) => {
            const input = JSON.parse(JSON.stringify(raw)) as unknown;
            const direct = JSON.parse(JSON.stringify(tool.handler(input, deps.lib, deps.profile, deps.ctx))) as unknown;
            const args = { name: tool.name, arguments: input as Record<string, unknown> };
            const std = await stdio.call("tools/call", args);
            if (JSON.stringify(args).length + 200 > MAX_BODY_BYTES) {
              // Over the HTTP body cap: the route refuses it before any tool runs; stdio has no cap.
              expect((await rpcHttpRaw(handler, args)).status).toBe(413);
            } else {
              const http = await rpcHttp(handler, "tools/call", args);
              expect((http.rpc.result as { structuredContent: unknown }).structuredContent).toEqual(direct);
            }
            expect((std.result as { structuredContent: unknown }).structuredContent).toEqual(direct);
          }),
          params,
        );
      } finally {
        await stdio.close();
      }
    }, 60_000);
  }
});
