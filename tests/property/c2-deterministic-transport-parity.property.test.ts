// Feature: connect, Property 3: Deterministic and transport-independent (C2)
// **Validates: Requirements 10.1, 10.2, 10.3, 10.4, 10.5**
// First half (task 5.4): handler-level determinism and purity. Second half (task 6.5): the HTTP route, the stdio server and the handler give the same structured result.
// get_sheets links (spec mcp-sheets task 8): **Validates: mcp-sheets Requirements 15.1, 15.2, 15.3, 16.1, 17.1, 17.2, 17.3, 17.4, 17.5**
// The link's site address depends on the transport by design: the request origin on the hosted route (16.1), the
// configured site base on stdio (17.1, 17.2), and only stdio adds `local_url` and `local_note` (17.3 to 17.5). The
// get_sheets parity check compares everything else exactly and asserts each transport's origin and the shared path.
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { TOOLS } from "../../src/connect/registry";
import type { IGORBoardProfile, Library } from "../../src/parts";
import { defaultProfile, library } from "../helpers/connect-fixtures";
import { arbMutatedInput, arbValidInput } from "./arbitraries/mcp-inputs";
import { createRouteHandler } from "../../app/api/mcp/handler";
import { DEFAULT_SITE_URL, loadDeps } from "../../app/api/mcp/load-library";
import type { McpDeps } from "../../app/api/mcp/load-library";
import { buildSheetsProvider } from "../../app/api/mcp/sheets-adapter";
import { context } from "../../app/check/library";
import { LOCAL_SITE_BASE, siteBaseFromEnv } from "../../scripts/mcp-stdio";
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

/** The origin of the requests `rpcHttp` sends (`http://localhost/api/mcp`): the hosted route's Site_Base (16.1). */
const HTTP_ORIGIN = "http://localhost";
/** The handler's Site_Base is DEFAULT_SITE_URL (loadDeps). The stdio Site_Base, set the way `scripts/mcp-stdio.ts` sets it (17.1, 17.2). */
const STDIO_SITE_BASE = siteBaseFromEnv(process.env.IGOR_SITE_URL);
/** Stands in for each transport's site origin when the rest of the result is compared. */
const SITE_TOKEN = "<site-origin>";

type Sheets = { url?: unknown; local_url?: unknown; local_note?: unknown; [k: string]: unknown };
/** The tool envelope: `{ igor_version, data_hash, unverified, result }`; get_sheets puts `sheets` in `result`. */
type Envelope = { result?: { kind?: unknown; sheets?: Sheets; [k: string]: unknown }; [k: string]: unknown };

/** Deps for the stdio session with the provider `scripts/mcp-stdio.ts` builds: its site base and the local link. */
function stdioDepsFor(tool: string, deps: McpDeps): McpDeps {
  if (tool !== "get_sheets") return deps;
  return { ...deps, ctx: { ...deps.ctx, sheets: buildSheetsProvider(context, { siteBase: STDIO_SITE_BASE, localSiteBase: LOCAL_SITE_BASE }) } };
}

/** `url` with `origin` replaced by the token; fails if `url` is not on `origin`. Returns [normalized url, path-and-hash]. */
function splitOn(url: string, origin: string): [string, string] {
  expect(url.startsWith(`${origin}/`), `${url} should start with ${origin}/`).toBe(true);
  const rest = url.slice(origin.length);
  return [`${SITE_TOKEN}${rest}`, rest];
}

/** A copy of `e` whose `result.sheets` is `sheets`. */
const withSheets = (e: Envelope, sheets: Sheets): Envelope => ({ ...e, result: { ...e.result, sheets } });

/**
 * get_sheets parity. With no link (no sheets, a refusal, a blocker, or url null) the three results are identical.
 * With a link: the path and hash are identical, each origin is that transport's Site_Base, `local_url` is on stdio
 * only with the same path on the Local_Site_Url, and after the origin is replaced by one token and stdio's local
 * fields are set aside, the three results are deep-equal.
 */
function expectSheetsParity(direct: unknown, http: unknown, std: unknown): void {
  const d = direct as Envelope;
  const dSheets = d.result?.sheets;
  if (typeof dSheets?.url !== "string") {
    // 15.3, 15.4: no link, so nothing depends on the transport.
    if (http !== undefined) expect(http).toEqual(direct);
    expect(std).toEqual(direct);
    return;
  }
  expect(d.result?.kind).toBe("ok");
  const [dNorm, dPath] = splitOn(dSheets.url, DEFAULT_SITE_URL);
  // 15.1, 15.2: the path is /sheets/<example id> or /check#plan=<Link_Text>.
  expect(dPath).toMatch(/^\/(sheets\/[a-z0-9-]+|check#plan=[A-Za-z0-9_-]+(&parts=[A-Za-z0-9_-]+)?)$/);
  // Link parts (Claude agent, 4 December 2026): carried_parts is on every link, and names cards exactly when the
  // link carries them. The deep-equal below makes it the same on every transport.
  expect(Array.isArray(dSheets.carried_parts)).toBe(true);
  expect((dSheets.carried_parts as string[]).length > 0).toBe(dPath.includes("&parts="));
  expect(dSheets).not.toHaveProperty("local_url");
  expect(dSheets).not.toHaveProperty("local_note");
  const normalizedDirect = withSheets(d, { ...dSheets, url: dNorm });

  // 17.1 to 17.4: stdio links on its Site_Base and adds the local link and its sentence.
  const s = std as Envelope;
  const sSheets = s.result?.sheets;
  expect(typeof sSheets?.url).toBe("string");
  const [sNorm, sPath] = splitOn(sSheets!.url as string, STDIO_SITE_BASE);
  expect(sPath).toBe(dPath);
  expect(sSheets!.local_url).toBe(`${LOCAL_SITE_BASE}${dPath}`);
  expect(typeof sSheets!.local_note).toBe("string");
  expect((sSheets!.local_note as string).length).toBeGreaterThan(0);
  const sRest: Sheets = { ...sSheets!, url: sNorm };
  delete sRest.local_url;
  delete sRest.local_note;
  expect(withSheets(s, sRest)).toEqual(normalizedDirect);

  // 16.1, 17.5: the hosted route links on the request origin and has no local link.
  if (http !== undefined) {
    const h = http as Envelope;
    const hSheets = h.result?.sheets;
    expect(typeof hSheets?.url).toBe("string");
    const [hNorm, hPath] = splitOn(hSheets!.url as string, HTTP_ORIGIN);
    expect(hPath).toBe(dPath);
    expect(hSheets).not.toHaveProperty("local_url");
    expect(hSheets).not.toHaveProperty("local_note");
    expect(withSheets(h, { ...hSheets!, url: hNorm })).toEqual(normalizedDirect);
  }
}

describe("Property 3, transport level: HTTP, stdio and the handler agree (C2)", () => {
  const params = { ...fcParams(), numRuns: Math.max(100, fcParams().numRuns ?? 100) };
  const handler = createRouteHandler({ limiter: new TokenBucketLimiter({ capacity: 1e9, refillPerSec: 1e9, maxBuckets: 10 }) });
  for (const tool of TOOLS) {
    it(`${tool.name}: structuredContent is the same over HTTP, over stdio and from the handler`, async () => {
      const deps = await loadDeps();
      const stdio = await stdioSession(stdioDepsFor(tool.name, deps));
      try {
        await fc.assert(
          fc.asyncProperty(fc.oneof(arbValidInput(tool.name), arbMutatedInput(tool.name)), async (raw) => {
            const input = JSON.parse(JSON.stringify(raw)) as unknown;
            const direct = JSON.parse(JSON.stringify(tool.handler(input, deps.lib, deps.profile, deps.ctx))) as unknown;
            const args = { name: tool.name, arguments: input as Record<string, unknown> };
            const std = await stdio.call("tools/call", args);
            if (tool.name === "get_sheets") {
              let httpContent: unknown = undefined;
              if (JSON.stringify(args).length + 200 > MAX_BODY_BYTES) {
                expect((await rpcHttpRaw(handler, args)).status).toBe(413);
              } else {
                httpContent = ((await rpcHttp(handler, "tools/call", args)).rpc.result as { structuredContent: unknown }).structuredContent;
              }
              expectSheetsParity(direct, httpContent, (std.result as { structuredContent: unknown }).structuredContent);
              return;
            }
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
    }, 300_000); // get_sheets alone takes 55 to 60 s on the base commit c82a3d3 (three transports, 500 runs); 60 s timed out under load.
  }
});
