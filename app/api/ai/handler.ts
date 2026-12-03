/**
 * Server handler for POST /api/ai (brief: docs/briefs/ai-route/BRIEF.md).
 * Supports two jobs only: "plan" (one sentence -> IGOR plan) and "part" (1-3 photos -> Part Sketch).
 * Builds prompts strictly on the server (never accepts a client prompt), enforces
 * AI_ENABLED, body size cap, production Origin check, production rate limits,
 * and provider fallback. Logs only job, provider, status and ms.
 */
import {
  AI_TEMPERATURE,
  AiRateLimiter,
  callAiWithFallback,
  MAX_AI_BODY_BYTES,
  MAX_AI_OWN_PARTS,
  MAX_AI_PICKED_PARTS,
  readAiConfig,
} from "../../../src/ai";
import type {
  AiAttemptLog,
  AiEnvInput,
  AiImageInput,
  AiImageMediaType,
  FetchLike,
} from "../../../src/ai";
import { igorPrompt, MAX_PROJECT_CHARS, sanitizeProjectText } from "../../../src/connect/igor-prompt";
import { buildPartPrompt, mergeLibrary } from "../../../src/ownparts";
import type { IGORPartCard } from "../../../src/parts";
import { fillPromptUrl } from "../../../src/render/igor-prompt";
import { baseContext } from "../../check/library";
import { DEFAULT_BOARD_ID } from "../mcp/load-library";

export type AiFailureReason = "off" | "limit" | "busy" | "timeout" | "bad_input";

export type AiRouteResponse =
  | { readonly ok: true; readonly text: string }
  | { readonly ok: false; readonly reason: AiFailureReason };

export interface AiHandlerOptions {
  readonly env?: () => AiEnvInput;
  readonly fetchImpl?: FetchLike;
  readonly limiter?: AiRateLimiter;
  readonly now?: () => number;
  readonly log?: (attempt: AiAttemptLog) => void;
  readonly timeoutMs?: number;
}

export const MAX_AI_PART_IMAGES = 3;
const ALLOWED_IMAGE_TYPES = new Set<AiImageMediaType>([
  "image/jpeg",
  "image/png",
  "image/webp",
]);
const BASE64_PATTERN = /^[A-Za-z0-9+/]+={0,2}$/;

function defaultLog(attempt: AiAttemptLog): void {
  const entry: Record<string, unknown> = {
    event: "ai",
    job: attempt.job,
    provider: attempt.provider,
    status: attempt.status,
    ms: attempt.ms,
  };
  if (attempt.reason !== undefined) {
    entry.reason = attempt.reason;
  }
  console.info(JSON.stringify(entry));
}

function fail(reason: AiFailureReason, status: number): Response {
  const body: AiRouteResponse = { ok: false, reason };
  return Response.json(body, { status });
}

function clientAddress(req: Request): string {
  const forwarded = req.headers.get("x-forwarded-for");
  if (forwarded !== null && forwarded.trim() !== "") {
    return forwarded.split(",")[0].trim();
  }
  return req.headers.get("x-real-ip")?.trim() || "unknown";
}

function expectedOrigin(req: Request): string | null {
  const forwardedHost = req.headers.get("x-forwarded-host")?.split(",")[0]?.trim();
  const host = forwardedHost || req.headers.get("host")?.trim();
  const forwardedProto = req.headers.get("x-forwarded-proto")?.split(",")[0]?.trim();
  try {
    const parsed = new URL(req.url);
    const proto = forwardedProto ? `${forwardedProto}:` : parsed.protocol;
    const authority = host || parsed.host;
    return new URL(`${proto}//${authority}`).origin;
  } catch {
    return null;
  }
}

function hasMatchingOrigin(req: Request): boolean {
  const originHeader = req.headers.get("origin");
  if (originHeader === null || originHeader.trim() === "") return false;
  const expected = expectedOrigin(req);
  if (expected === null) return false;
  try {
    return new URL(originHeader).origin === expected;
  } catch {
    return false;
  }
}

/** Reads up to MAX_AI_BODY_BYTES bytes from the request stream; returns null if exceeded. */
async function readCappedBytes(req: Request, maxBytes: number): Promise<Uint8Array | null> {
  if (req.body === null) return new Uint8Array(0);
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

function filterCandidateOwnParts(raw: readonly unknown[]): IGORPartCard[] {
  const candidates: IGORPartCard[] = [];
  for (const item of raw) {
    if (item === null || typeof item !== "object" || Array.isArray(item)) continue;
    const rec = item as { identity?: { name?: unknown } };
    const name = rec.identity?.name;
    if (typeof name === "string" && /[\r\n]/.test(name)) continue;
    candidates.push(item as IGORPartCard);
  }
  return candidates;
}

function parsePartImages(raw: unknown): AiImageInput[] | null {
  if (!Array.isArray(raw) || raw.length < 1 || raw.length > MAX_AI_PART_IMAGES) {
    return null;
  }
  const out: AiImageInput[] = [];
  for (const item of raw) {
    if (item === null || typeof item !== "object" || Array.isArray(item)) return null;
    const rec = item as { mediaType?: unknown; base64?: unknown };
    if (
      typeof rec.mediaType !== "string" ||
      !ALLOWED_IMAGE_TYPES.has(rec.mediaType as AiImageMediaType)
    ) {
      return null;
    }
    if (typeof rec.base64 !== "string") return null;
    const compact = rec.base64.replace(/\s+/g, "");
    if (compact.length === 0 || !BASE64_PATTERN.test(compact)) return null;
    out.push({ mediaType: rec.mediaType as AiImageMediaType, base64: compact });
  }
  return out;
}

export function createAiRouteHandler(
  options: AiHandlerOptions = {},
): (req: Request) => Promise<Response> {
  const readEnv = options.env ?? (() => process.env as AiEnvInput);
  const fetchImpl: FetchLike = options.fetchImpl ?? ((url, init) => fetch(url, init));
  const limiter = options.limiter ?? new AiRateLimiter();
  const now = options.now ?? (() => Date.now());
  const log = options.log ?? defaultLog;
  const timeoutOverride = options.timeoutMs;

  return async (req: Request): Promise<Response> => {
    const config = readAiConfig(readEnv());
    const timeoutMs = timeoutOverride ?? config.timeoutMs;
    if (!config.enabled) {
      return fail("off", 503);
    }

    if (config.isProduction && !hasMatchingOrigin(req)) {
      return fail("bad_input", 403);
    }

    const limitDecision = limiter.take(clientAddress(req), now(), {
      isProduction: config.isProduction,
      limitPerHour: config.limitPerHour,
      dailyCap: config.dailyCap,
    });
    if (!limitDecision.allowed) {
      return fail("limit", 429);
    }

    const declaredLength = Number(req.headers.get("content-length"));
    if (Number.isFinite(declaredLength) && declaredLength > MAX_AI_BODY_BYTES) {
      return fail("bad_input", 400);
    }

    const bytes = await readCappedBytes(req, MAX_AI_BODY_BYTES);
    if (bytes === null || bytes.byteLength === 0) {
      return fail("bad_input", 400);
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(new TextDecoder().decode(bytes));
    } catch {
      return fail("bad_input", 400);
    }

    if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
      return fail("bad_input", 400);
    }

    const body = parsed as Record<string, unknown>;

    if (body.job === "plan") {
      if (typeof body.project !== "string" || body.project.length > MAX_PROJECT_CHARS) {
        return fail("bad_input", 400);
      }
      const cleanProject = sanitizeProjectText(body.project);
      if (cleanProject === "") {
        return fail("bad_input", 400);
      }

      let rawOwnParts: unknown[] = [];
      if (body.ownParts !== undefined) {
        if (!Array.isArray(body.ownParts) || body.ownParts.length > MAX_AI_OWN_PARTS) {
          return fail("bad_input", 400);
        }
        rawOwnParts = body.ownParts;
      }

      let pickedParts: string[] | undefined;
      if (body.parts !== undefined) {
        if (!Array.isArray(body.parts) || body.parts.length > MAX_AI_PICKED_PARTS) {
          return fail("bad_input", 400);
        }
        pickedParts = body.parts.filter((id): id is string => typeof id === "string");
      }

      const merged = mergeLibrary(
        baseContext.library,
        filterCandidateOwnParts(rawOwnParts),
        baseContext.validator,
      );
      const profile = merged.boardProfiles.get(DEFAULT_BOARD_ID)?.board;
      if (profile === undefined) {
        return fail("busy", 503);
      }

      const rawPrompt = igorPrompt(merged, profile, cleanProject, {
        ownPartsFirst: true,
        pickedParts,
      });
      const origin = expectedOrigin(req);
      const prompt = origin !== null ? fillPromptUrl(rawPrompt, origin) : rawPrompt;

      const result = await callAiWithFallback(
        {
          job: "plan",
          prompt,
          maxTokens: config.planMaxTokens,
          temperature: AI_TEMPERATURE,
          timeoutMs,
        },
        config,
        fetchImpl,
        now,
      );

      for (const attempt of result.attempts) log(attempt);
      if (!result.ok) return fail(result.reason, 503);
      const okBody: AiRouteResponse = { ok: true, text: result.text };
      return Response.json(okBody, { status: 200 });
    }

    if (body.job === "part") {
      const images = parsePartImages(body.images);
      if (images === null) {
        return fail("bad_input", 400);
      }

      let cleanNote = "";
      if (body.note !== undefined) {
        if (typeof body.note !== "string" || body.note.length > MAX_PROJECT_CHARS) {
          return fail("bad_input", 400);
        }
        cleanNote = sanitizeProjectText(body.note);
      }

      const prompt =
        cleanNote === ""
          ? buildPartPrompt()
          : buildPartPrompt({ description: cleanNote });

      const result = await callAiWithFallback(
        {
          job: "part",
          prompt,
          images,
          maxTokens: config.partMaxTokens,
          temperature: AI_TEMPERATURE,
          timeoutMs,
        },
        config,
        fetchImpl,
        now,
      );

      for (const attempt of result.attempts) log(attempt);
      if (!result.ok) return fail(result.reason, 503);
      const okBody: AiRouteResponse = { ok: true, text: result.text };
      return Response.json(okBody, { status: 200 });
    }

    return fail("bad_input", 400);
  };
}
