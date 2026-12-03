/**
 * Public entry for src/ai: hosted AI configuration, pure REST provider adapter,
 * and best-effort in-memory production limiter.
 */
export {
  AI_TEMPERATURE,
  DEFAULT_DAILY_CAP,
  DEFAULT_LIMIT_PER_HOUR,
  DEFAULT_TIMEOUT_MS,
  isAiEnabled,
  MAX_AI_BODY_BYTES,
  MAX_AI_OWN_PARTS,
  MAX_AI_PICKED_PARTS,
  parseGeminiThinking,
  PART_MAX_TOKENS,
  PLAN_MAX_TOKENS,
  providerOrder,
  readAiConfig,
} from "./env";
export type {
  AiConfig,
  AiEnvInput,
  AiProviderName,
  GeminiThinkingConfig,
  GeminiThinkingLevel,
  ProviderCredentials,
} from "./env";
export { callAiWithFallback, MAX_ERROR_REASON_CHARS } from "./adapter";
export type {
  AiAttemptLog,
  AiCallRequest,
  AiCallResult,
  AiImageInput,
  AiImageMediaType,
  AiJob,
  FetchLike,
} from "./adapter";
export { AiRateLimiter, DAY_MS, HOUR_MS } from "./limiter";
export type { AiLimitDecision, AiLimitOptions } from "./limiter";
