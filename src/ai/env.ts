/**
 * Environment configuration for the hosted AI route (server only).
 * Pure reader: takes an env record so tests never mutate process.env.
 * Never embeds API keys or model names.
 */

export type AiProviderName = "gemini" | "anthropic";

export type GeminiThinkingLevel = "MINIMAL" | "LOW" | "MEDIUM" | "HIGH";

export type GeminiThinkingConfig =
  | { readonly thinkingLevel: GeminiThinkingLevel }
  | { readonly thinkingBudget: number };

export interface AiEnvInput {
  readonly AI_ENABLED?: string;
  readonly AI_PROVIDER?: string;
  readonly GEMINI_API_KEY?: string;
  readonly AI_GEMINI_MODEL?: string;
  readonly AI_GEMINI_THINKING?: string;
  readonly ANTHROPIC_API_KEY?: string;
  readonly AI_ANTHROPIC_MODEL?: string;
  readonly AI_LIMIT_PER_HOUR?: string;
  readonly AI_DAILY_CAP?: string;
  readonly AI_PLAN_MAX_TOKENS?: string;
  readonly AI_PART_MAX_TOKENS?: string;
  readonly AI_TIMEOUT_MS?: string;
  readonly VERCEL_ENV?: string;
}

export interface ProviderCredentials {
  readonly apiKey: string;
  readonly model: string;
}

export interface AiConfig {
  readonly enabled: boolean;
  readonly primary: AiProviderName;
  readonly gemini: ProviderCredentials | null;
  readonly geminiThinking: GeminiThinkingConfig | null;
  readonly anthropic: ProviderCredentials | null;
  readonly limitPerHour: number;
  readonly dailyCap: number;
  readonly planMaxTokens: number;
  readonly partMaxTokens: number;
  readonly timeoutMs: number;
  readonly isProduction: boolean;
}

export const DEFAULT_LIMIT_PER_HOUR = 10;
export const DEFAULT_DAILY_CAP = 300;
export const DEFAULT_TIMEOUT_MS = 75_000;
export const MAX_AI_BODY_BYTES = 4 * 1024 * 1024;
export const MAX_AI_OWN_PARTS = 8;
export const MAX_AI_PICKED_PARTS = 12;
export const PLAN_MAX_TOKENS = 6000;
export const PART_MAX_TOKENS = 3000;
export const AI_TEMPERATURE = 0.2;

function trimOrNull(value: string | undefined): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed === "" ? null : trimmed;
}

function parsePositiveInt(raw: string | undefined, fallback: number): number {
  const trimmed = trimOrNull(raw);
  if (trimmed === null || !/^\d+$/.test(trimmed)) return fallback;
  const n = Number(trimmed);
  return Number.isSafeInteger(n) && n > 0 ? n : fallback;
}

/** True only when AI_ENABLED is strictly "1". */
export function isAiEnabled(
  env: Pick<AiEnvInput, "AI_ENABLED"> | Readonly<Record<string, string | undefined>>,
): boolean {
  return trimOrNull(env.AI_ENABLED) === "1";
}

function readCredentials(
  apiKey: string | undefined,
  model: string | undefined,
): ProviderCredentials | null {
  const k = trimOrNull(apiKey);
  const m = trimOrNull(model);
  // A provider with no key or no model id is treated as not configured.
  if (k === null || m === null) return null;
  return { apiKey: k, model: m };
}

const GEMINI_THINKING_LEVELS = new Set<GeminiThinkingLevel>([
  "MINIMAL",
  "LOW",
  "MEDIUM",
  "HIGH",
]);

/**
 * Parses optional AI_GEMINI_THINKING into a Gemini `generationConfig.thinkingConfig`
 * payload, or returns null when unset or invalid (leaving the API default untouched).
 * Accepts either a qualitative level (`minimal`, `low`, `medium`, `high`, mapped to
 * `thinkingLevel`) or a non-negative integer token cap (`0`, `512`, `1024`, ...,
 * mapped to `thinkingBudget`).
 */
export function parseGeminiThinking(raw: string | undefined): GeminiThinkingConfig | null {
  const trimmed = trimOrNull(raw);
  if (trimmed === null) return null;
  if (/^\d+$/.test(trimmed)) {
    const budget = Number(trimmed);
    return Number.isSafeInteger(budget) && budget >= 0 ? { thinkingBudget: budget } : null;
  }
  const upper = trimmed.toUpperCase() as GeminiThinkingLevel;
  if (GEMINI_THINKING_LEVELS.has(upper)) {
    return { thinkingLevel: upper };
  }
  return null;
}

/** Reads server environment variables into a typed AI configuration. */
export function readAiConfig(env: AiEnvInput): AiConfig {
  const providerRaw = trimOrNull(env.AI_PROVIDER)?.toLowerCase();
  const primary: AiProviderName = providerRaw === "anthropic" ? "anthropic" : "gemini";
  return {
    enabled: isAiEnabled(env),
    primary,
    gemini: readCredentials(env.GEMINI_API_KEY, env.AI_GEMINI_MODEL),
    geminiThinking: parseGeminiThinking(env.AI_GEMINI_THINKING),
    anthropic: readCredentials(env.ANTHROPIC_API_KEY, env.AI_ANTHROPIC_MODEL),
    limitPerHour: parsePositiveInt(env.AI_LIMIT_PER_HOUR, DEFAULT_LIMIT_PER_HOUR),
    dailyCap: parsePositiveInt(env.AI_DAILY_CAP, DEFAULT_DAILY_CAP),
    planMaxTokens: parsePositiveInt(env.AI_PLAN_MAX_TOKENS, PLAN_MAX_TOKENS),
    partMaxTokens: parsePositiveInt(env.AI_PART_MAX_TOKENS, PART_MAX_TOKENS),
    timeoutMs: parsePositiveInt(env.AI_TIMEOUT_MS, DEFAULT_TIMEOUT_MS),
    isProduction: trimOrNull(env.VERCEL_ENV) === "production",
  };
}

/** Returns configured providers in fallback order (primary first, then backup). */
export function providerOrder(
  config: Pick<AiConfig, "primary" | "gemini" | "anthropic">,
): Array<{ name: AiProviderName; creds: ProviderCredentials }> {
  const order: AiProviderName[] =
    config.primary === "anthropic" ? ["anthropic", "gemini"] : ["gemini", "anthropic"];
  const out: Array<{ name: AiProviderName; creds: ProviderCredentials }> = [];
  for (const name of order) {
    const creds = name === "gemini" ? config.gemini : config.anthropic;
    if (creds !== null) out.push({ name, creds });
  }
  return out;
}
