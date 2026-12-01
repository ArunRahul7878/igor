/**
 * Pure REST adapter for Gemini and Anthropic with automatic provider fallback.
 * Takes `fetch` and `now` as arguments, uses zero SDK packages, and embeds no
 * API keys or model names.
 */
import {
  AI_TEMPERATURE,
  DEFAULT_TIMEOUT_MS,
  PART_MAX_TOKENS,
  PLAN_MAX_TOKENS,
  providerOrder,
} from "./env";
import type {
  AiConfig,
  AiProviderName,
  GeminiThinkingConfig,
  ProviderCredentials,
} from "./env";

export type AiJob = "plan" | "part";
export type AiImageMediaType = "image/jpeg" | "image/png" | "image/webp";

export interface AiImageInput {
  readonly mediaType: AiImageMediaType;
  readonly base64: string;
}

export interface AiCallRequest {
  readonly job: AiJob;
  readonly prompt: string;
  readonly images?: readonly AiImageInput[];
  readonly maxTokens?: number;
  readonly temperature?: number;
  readonly timeoutMs?: number;
}

export interface AiAttemptLog {
  readonly job: AiJob;
  readonly provider: AiProviderName;
  readonly status: number | "timeout" | "network" | "empty" | "cut";
  readonly ms: number;
  readonly reason?: string;
}

export type AiCallResult =
  | {
      readonly ok: true;
      readonly text: string;
      readonly provider: AiProviderName;
      readonly attempts: readonly AiAttemptLog[];
    }
  | {
      readonly ok: false;
      readonly reason: "busy" | "timeout";
      readonly attempts: readonly AiAttemptLog[];
    };

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export const MAX_ERROR_REASON_CHARS = 120;

const GEMINI_BASE_URL = "https://generativelanguage.googleapis.com/v1beta/models";
const ANTHROPIC_MESSAGES_URL = "https://api.anthropic.com/v1/messages";
const ANTHROPIC_API_VERSION = "2023-06-01";

function buildGeminiRequest(
  creds: ProviderCredentials,
  prompt: string,
  images: readonly AiImageInput[],
  maxTokens: number,
  temperature: number,
  thinkingConfig: GeminiThinkingConfig | null,
): { url: string; headers: Record<string, string>; body: string } {
  const modelId = creds.model.replace(/^models\//, "");
  const url = `${GEMINI_BASE_URL}/${encodeURIComponent(modelId)}:generateContent`;
  const parts: Array<Record<string, unknown>> = images.map((img) => ({
    inline_data: {
      mime_type: img.mediaType,
      data: img.base64,
    },
  }));
  parts.push({ text: prompt });
  const generationConfig: Record<string, unknown> = {
    temperature,
    maxOutputTokens: maxTokens,
  };
  if (thinkingConfig !== null) {
    generationConfig.thinkingConfig = thinkingConfig;
  }
  return {
    url,
    headers: {
      "Content-Type": "application/json",
      "x-goog-api-key": creds.apiKey,
    },
    body: JSON.stringify({
      contents: [{ role: "user", parts }],
      generationConfig,
    }),
  };
}

function buildAnthropicRequest(
  creds: ProviderCredentials,
  prompt: string,
  images: readonly AiImageInput[],
  maxTokens: number,
  temperature: number,
): { url: string; headers: Record<string, string>; body: string } {
  const content: Array<Record<string, unknown>> = images.map((img) => ({
    type: "image",
    source: {
      type: "base64",
      media_type: img.mediaType,
      data: img.base64,
    },
  }));
  content.push({ type: "text", text: prompt });
  return {
    url: ANTHROPIC_MESSAGES_URL,
    headers: {
      "Content-Type": "application/json",
      "x-api-key": creds.apiKey,
      "anthropic-version": ANTHROPIC_API_VERSION,
    },
    body: JSON.stringify({
      model: creds.model,
      max_tokens: maxTokens,
      temperature,
      messages: [{ role: "user", content }],
    }),
  };
}

function extractGeminiText(payload: unknown): string {
  if (payload === null || typeof payload !== "object") return "";
  const candidates = (payload as { candidates?: unknown }).candidates;
  if (!Array.isArray(candidates) || candidates.length === 0) return "";
  const first = candidates[0];
  if (first === null || typeof first !== "object") return "";
  const content = (first as { content?: unknown }).content;
  if (content === null || typeof content !== "object") return "";
  const parts = (content as { parts?: unknown }).parts;
  if (!Array.isArray(parts)) return "";
  const chunks: string[] = [];
  for (const part of parts) {
    if (part === null || typeof part !== "object") continue;
    const rec = part as { text?: unknown; thought?: unknown };
    // Skip reasoning/thought parts so only final answer text reaches IGOR.
    if (rec.thought === true) continue;
    if (typeof rec.text === "string") chunks.push(rec.text);
  }
  return chunks.join("").trim();
}

function isGeminiCut(payload: unknown): boolean {
  if (payload === null || typeof payload !== "object") return false;
  const candidates = (payload as { candidates?: unknown }).candidates;
  if (!Array.isArray(candidates) || candidates.length === 0) return false;
  const first = candidates[0];
  if (first === null || typeof first !== "object") return false;
  return (first as { finishReason?: unknown }).finishReason === "MAX_TOKENS";
}

function extractAnthropicText(payload: unknown): string {
  if (payload === null || typeof payload !== "object") return "";
  const content = (payload as { content?: unknown }).content;
  if (!Array.isArray(content)) return "";
  const chunks: string[] = [];
  for (const block of content) {
    if (block === null || typeof block !== "object") continue;
    const rec = block as { type?: unknown; text?: unknown };
    if (rec.type === "text" && typeof rec.text === "string") chunks.push(rec.text);
  }
  return chunks.join("").trim();
}

function isAnthropicCut(payload: unknown): boolean {
  if (payload === null || typeof payload !== "object") return false;
  return (payload as { stop_reason?: unknown }).stop_reason === "max_tokens";
}

/**
 * Extracts only the provider's short error status/type string (never error.message,
 * raw response body, API key, prompt, or user text), capped at 120 characters.
 */
function extractProviderErrorReason(
  provider: AiProviderName,
  payload: unknown,
  apiKey: string,
): string | undefined {
  if (payload === null || typeof payload !== "object") return undefined;
  const errorField = (payload as { error?: unknown }).error;
  if (errorField === null || typeof errorField !== "object") return undefined;
  const errObj = errorField as { status?: unknown; type?: unknown };
  const raw =
    provider === "gemini"
      ? typeof errObj.status === "string"
        ? errObj.status
        : typeof errObj.type === "string"
          ? errObj.type
          : undefined
      : typeof errObj.type === "string"
        ? errObj.type
        : typeof errObj.status === "string"
          ? errObj.status
          : undefined;
  if (raw === undefined) return undefined;
  const clean = raw.replace(/\s+/g, " ").trim().slice(0, MAX_ERROR_REASON_CHARS);
  if (clean === "") return undefined;
  if (apiKey.length >= 4 && clean.includes(apiKey)) return undefined;
  return clean;
}

function isAbortError(err: unknown, aborted: boolean): boolean {
  if (aborted) return true;
  if (err !== null && typeof err === "object" && "name" in err) {
    return (err as { name?: unknown }).name === "AbortError";
  }
  return false;
}

async function callSingleProvider(
  provider: AiProviderName,
  creds: ProviderCredentials,
  req: AiCallRequest,
  geminiThinking: GeminiThinkingConfig | null,
  fetchImpl: FetchLike,
  now: () => number,
): Promise<{ ok: true; text: string; log: AiAttemptLog } | { ok: false; log: AiAttemptLog }> {
  const images = req.images ?? [];
  const maxTokens =
    req.maxTokens ?? (req.job === "part" ? PART_MAX_TOKENS : PLAN_MAX_TOKENS);
  const temperature = req.temperature ?? AI_TEMPERATURE;
  const timeoutMs = req.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  const built =
    provider === "gemini"
      ? buildGeminiRequest(creds, req.prompt, images, maxTokens, temperature, geminiThinking)
      : buildAnthropicRequest(creds, req.prompt, images, maxTokens, temperature);

  const startedAt = now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetchImpl(built.url, {
      method: "POST",
      headers: built.headers,
      body: built.body,
      signal: controller.signal,
    });
    if (!res.ok) {
      let reason: string | undefined;
      try {
        const errJson: unknown = await res.json();
        reason = extractProviderErrorReason(provider, errJson, creds.apiKey);
      } catch {
        reason = undefined;
      }
      const ms = Math.max(0, Math.round(now() - startedAt));
      return {
        ok: false,
        log:
          reason !== undefined
            ? { job: req.job, provider, status: res.status, ms, reason }
            : { job: req.job, provider, status: res.status, ms },
      };
    }
    const json: unknown = await res.json();
    const text =
      provider === "gemini" ? extractGeminiText(json) : extractAnthropicText(json);
    const wasCut =
      provider === "gemini" ? isGeminiCut(json) : isAnthropicCut(json);
    const ms = Math.max(0, Math.round(now() - startedAt));
    if (text === "") {
      return {
        ok: false,
        log: { job: req.job, provider, status: "empty", ms },
      };
    }
    return {
      ok: true,
      text,
      log: { job: req.job, provider, status: wasCut ? "cut" : res.status, ms },
    };
  } catch (err) {
    const ms = Math.max(0, Math.round(now() - startedAt));
    const status = isAbortError(err, controller.signal.aborted) ? "timeout" : "network";
    return {
      ok: false,
      log: { job: req.job, provider, status, ms },
    };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Calls the configured primary provider, falling back to the secondary provider
 * if the first fails (non-2xx, timeout, network error, or empty text).
 */
export async function callAiWithFallback(
  req: AiCallRequest,
  config: Pick<AiConfig, "primary" | "gemini" | "anthropic"> & {
    readonly geminiThinking?: GeminiThinkingConfig | null;
  },
  fetchImpl: FetchLike,
  now: () => number = () => Date.now(),
): Promise<AiCallResult> {
  const ordered = providerOrder(config);
  const attempts: AiAttemptLog[] = [];
  const geminiThinking = config.geminiThinking ?? null;

  for (const { name, creds } of ordered) {
    const res = await callSingleProvider(name, creds, req, geminiThinking, fetchImpl, now);
    attempts.push(res.log);
    if (res.ok) {
      return {
        ok: true,
        text: res.text,
        provider: name,
        attempts,
      };
    }
  }

  const allTimedOut =
    attempts.length > 0 && attempts.every((attempt) => attempt.status === "timeout");
  return { ok: false, reason: allTimedOut ? "timeout" : "busy", attempts };
}
