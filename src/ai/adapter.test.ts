import { describe, expect, it } from "vitest";
import {
  AI_TEMPERATURE,
  callAiWithFallback,
  DEFAULT_TIMEOUT_MS,
  MAX_ERROR_REASON_CHARS,
  PART_MAX_TOKENS,
  PLAN_MAX_TOKENS,
  providerOrder,
  readAiConfig,
} from "./index";
import type { AiConfig, FetchLike } from "./index";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function fullConfig(primary: "gemini" | "anthropic" = "gemini"): AiConfig {
  return readAiConfig({
    AI_ENABLED: "1",
    AI_PROVIDER: primary,
    GEMINI_API_KEY: "stub-gemini-key",
    AI_GEMINI_MODEL: "stub-gemini-model",
    ANTHROPIC_API_KEY: "stub-anthropic-key",
    AI_ANTHROPIC_MODEL: "stub-anthropic-model",
  });
}

describe("readAiConfig & providerOrder", () => {
  it("treats a provider missing key or model id as not set up", () => {
    const cfg = readAiConfig({
      AI_ENABLED: "1",
      AI_PROVIDER: "gemini",
      GEMINI_API_KEY: "stub-key-only",
      // AI_GEMINI_MODEL omitted
      ANTHROPIC_API_KEY: "stub-anthropic-key",
      AI_ANTHROPIC_MODEL: "stub-anthropic-model",
    });
    expect(cfg.gemini).toBeNull();
    expect(cfg.anthropic).toEqual({
      apiKey: "stub-anthropic-key",
      model: "stub-anthropic-model",
    });
    expect(providerOrder(cfg).map((p) => p.name)).toEqual(["anthropic"]);
  });

  it("enables AI only when AI_ENABLED is strictly 1", () => {
    expect(readAiConfig({}).enabled).toBe(false);
    expect(readAiConfig({ AI_ENABLED: "0" }).enabled).toBe(false);
    expect(readAiConfig({ AI_ENABLED: "true" }).enabled).toBe(false);
    expect(readAiConfig({ AI_ENABLED: "1" }).enabled).toBe(true);
  });

  it("parses AI_PLAN_MAX_TOKENS, AI_PART_MAX_TOKENS, and AI_TIMEOUT_MS with positive-integer defaults", () => {
    const defaults = readAiConfig({});
    expect(defaults.planMaxTokens).toBe(6000);
    expect(defaults.partMaxTokens).toBe(3000);
    expect(defaults.timeoutMs).toBe(75_000);
    expect(defaults.geminiThinking).toBeNull();
    expect(PLAN_MAX_TOKENS).toBe(6000);
    expect(PART_MAX_TOKENS).toBe(3000);
    expect(DEFAULT_TIMEOUT_MS).toBe(75_000);

    const custom = readAiConfig({
      AI_PLAN_MAX_TOKENS: "8000",
      AI_PART_MAX_TOKENS: "4500",
      AI_TIMEOUT_MS: "90000",
    });
    expect(custom.planMaxTokens).toBe(8000);
    expect(custom.partMaxTokens).toBe(4500);
    expect(custom.timeoutMs).toBe(90_000);

    const invalid = readAiConfig({
      AI_PLAN_MAX_TOKENS: "0",
      AI_PART_MAX_TOKENS: "-100",
      AI_TIMEOUT_MS: "not-a-number",
    });
    expect(invalid.planMaxTokens).toBe(6000);
    expect(invalid.partMaxTokens).toBe(3000);
    expect(invalid.timeoutMs).toBe(75_000);
  });

  it("parses optional AI_GEMINI_THINKING into thinkingLevel or thinkingBudget, ignoring unset or invalid values (FIX-ROUND-3 item 3)", () => {
    expect(readAiConfig({}).geminiThinking).toBeNull();
    expect(readAiConfig({ AI_GEMINI_THINKING: "   " }).geminiThinking).toBeNull();
    expect(readAiConfig({ AI_GEMINI_THINKING: "low" }).geminiThinking).toEqual({
      thinkingLevel: "LOW",
    });
    expect(readAiConfig({ AI_GEMINI_THINKING: "Minimal" }).geminiThinking).toEqual({
      thinkingLevel: "MINIMAL",
    });
    expect(readAiConfig({ AI_GEMINI_THINKING: "MEDIUM" }).geminiThinking).toEqual({
      thinkingLevel: "MEDIUM",
    });
    expect(readAiConfig({ AI_GEMINI_THINKING: "high" }).geminiThinking).toEqual({
      thinkingLevel: "HIGH",
    });
    expect(readAiConfig({ AI_GEMINI_THINKING: "0" }).geminiThinking).toEqual({
      thinkingBudget: 0,
    });
    expect(readAiConfig({ AI_GEMINI_THINKING: "1024" }).geminiThinking).toEqual({
      thinkingBudget: 1024,
    });
    expect(readAiConfig({ AI_GEMINI_THINKING: "-5" }).geminiThinking).toBeNull();
    expect(readAiConfig({ AI_GEMINI_THINKING: "turbo" }).geminiThinking).toBeNull();
  });
});

describe("callAiWithFallback", () => {
  it("calls Gemini REST API, skips thought parts, and returns text with attempt log", async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    let tick = 1000;
    const fakeFetch: FetchLike = async (url, init) => {
      calls.push({ url, init });
      tick += 420;
      return jsonResponse({
        candidates: [
          {
            content: {
              role: "model",
              parts: [
                { text: "internal reasoning", thought: true },
                { text: "{\"version\":1}" },
              ],
            },
          },
        ],
      });
    };

    const res = await callAiWithFallback(
      { job: "plan", prompt: "MY PROJECT: blink an LED" },
      fullConfig("gemini"),
      fakeFetch,
      () => tick,
    );

    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.provider).toBe("gemini");
    expect(res.text).toBe("{\"version\":1}");
    expect(res.attempts).toEqual([
      { job: "plan", provider: "gemini", status: 200, ms: 420 },
    ]);

    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe(
      "https://generativelanguage.googleapis.com/v1beta/models/stub-gemini-model:generateContent",
    );
    const headers = calls[0].init?.headers as Record<string, string>;
    expect(headers["x-goog-api-key"]).toBe("stub-gemini-key");
    const sent = JSON.parse(String(calls[0].init?.body)) as {
      contents: Array<{ role: string; parts: Array<{ text?: string }> }>;
      generationConfig: { temperature: number; maxOutputTokens: number };
    };
    expect(sent.contents[0].parts).toEqual([{ text: "MY PROJECT: blink an LED" }]);
    expect(sent.generationConfig).toEqual({
      temperature: AI_TEMPERATURE,
      maxOutputTokens: PLAN_MAX_TOKENS,
    });
  });

  it("calls Anthropic REST API with image blocks and extracts only text blocks", async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    const fakeFetch: FetchLike = async (url, init) => {
      calls.push({ url, init });
      return jsonResponse({
        content: [
          { type: "thinking", thinking: "hidden" },
          { type: "text", text: "{\"sketch\":1}" },
        ],
      });
    };

    const res = await callAiWithFallback(
      {
        job: "part",
        prompt: "Describe this part",
        images: [{ mediaType: "image/jpeg", base64: "AAAA" }],
      },
      fullConfig("anthropic"),
      fakeFetch,
      () => 500,
    );

    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.provider).toBe("anthropic");
    expect(res.text).toBe("{\"sketch\":1}");
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe("https://api.anthropic.com/v1/messages");
    const headers = calls[0].init?.headers as Record<string, string>;
    expect(headers["x-api-key"]).toBe("stub-anthropic-key");
    expect(headers["anthropic-version"]).toBe("2023-06-01");
    const sent = JSON.parse(String(calls[0].init?.body)) as {
      model: string;
      messages: Array<{ content: unknown[] }>;
    };
    expect(sent.model).toBe("stub-anthropic-model");
    expect(sent.messages[0].content).toEqual([
      {
        type: "image",
        source: { type: "base64", media_type: "image/jpeg", data: "AAAA" },
      },
      { type: "text", text: "Describe this part" },
    ]);
  });

  it("sends inline_data images to Gemini", async () => {
    let sentBody = "";
    const fakeFetch: FetchLike = async (_url, init) => {
      sentBody = String(init?.body ?? "");
      return jsonResponse({
        candidates: [{ content: { parts: [{ text: "ok" }] } }],
      });
    };

    const res = await callAiWithFallback(
      {
        job: "part",
        prompt: "Read the pins",
        images: [{ mediaType: "image/png", base64: "BBBB" }],
      },
      fullConfig("gemini"),
      fakeFetch,
    );
    expect(res.ok).toBe(true);
    const parsed = JSON.parse(sentBody) as {
      contents: Array<{ parts: unknown[] }>;
    };
    expect(parsed.contents[0].parts).toEqual([
      { inline_data: { mime_type: "image/png", data: "BBBB" } },
      { text: "Read the pins" },
    ]);
  });

  it("falls back to the second provider when the first returns non-2xx or empty text", async () => {
    let n = 0;
    const fakeFetch: FetchLike = async () => {
      n += 1;
      if (n === 1) return new Response("overloaded", { status: 503 });
      return jsonResponse({ content: [{ type: "text", text: "from-backup" }] });
    };

    const res = await callAiWithFallback(
      { job: "plan", prompt: "test" },
      fullConfig("gemini"),
      fakeFetch,
      () => 100,
    );

    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.provider).toBe("anthropic");
    expect(res.text).toBe("from-backup");
    expect(res.attempts).toEqual([
      { job: "plan", provider: "gemini", status: 503, ms: 0 },
      { job: "plan", provider: "anthropic", status: 200, ms: 0 },
    ]);
  });

  it("falls back when the first provider returns empty text", async () => {
    let n = 0;
    const fakeFetch: FetchLike = async () => {
      n += 1;
      if (n === 1) return jsonResponse({ candidates: [{ content: { parts: [{ text: "   " }] } }] });
      return jsonResponse({ content: [{ type: "text", text: "backup-answer" }] });
    };

    const res = await callAiWithFallback(
      { job: "plan", prompt: "test" },
      fullConfig("gemini"),
      fakeFetch,
      () => 0,
    );

    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.provider).toBe("anthropic");
    expect(res.attempts[0]?.status).toBe("empty");
  });

  it("aborts after timeoutMs and falls back to the second provider", async () => {
    let call = 0;
    const fakeFetch: FetchLike = (_url, init) => {
      call += 1;
      if (call === 1) {
        return new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => {
            const err = new Error("aborted");
            err.name = "AbortError";
            reject(err);
          });
        });
      }
      return Promise.resolve(
        jsonResponse({ content: [{ type: "text", text: "fast-backup" }] }),
      );
    };

    const res = await callAiWithFallback(
      { job: "plan", prompt: "test", timeoutMs: 25 },
      fullConfig("gemini"),
      fakeFetch,
    );

    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.provider).toBe("anthropic");
    expect(res.text).toBe("fast-backup");
    expect(res.attempts[0]?.status).toBe("timeout");
    expect(res.attempts[1]?.status).toBe(200);
  });

  it("returns busy when both providers fail", async () => {
    const fakeFetch: FetchLike = async () => {
      throw new Error("socket hang up");
    };

    const res = await callAiWithFallback(
      { job: "plan", prompt: "test" },
      fullConfig("gemini"),
      fakeFetch,
      () => 0,
    );

    expect(res).toEqual({
      ok: false,
      reason: "busy",
      attempts: [
        { job: "plan", provider: "gemini", status: "network", ms: 0 },
        { job: "plan", provider: "anthropic", status: "network", ms: 0 },
      ],
    });
  });

  it("returns busy with zero calls when no provider is configured", async () => {
    let called = 0;
    const fakeFetch: FetchLike = async () => {
      called += 1;
      return jsonResponse({});
    };

    const res = await callAiWithFallback(
      { job: "plan", prompt: "test" },
      readAiConfig({ AI_ENABLED: "1" }),
      fakeFetch,
    );

    expect(res).toEqual({ ok: false, reason: "busy", attempts: [] });
    expect(called).toBe(0);
  });

  it("logs short provider error status/type on non-2xx without leaking message, key, or prompt", async () => {
    let call = 0;
    const fakeFetch: FetchLike = async () => {
      call += 1;
      if (call === 1) {
        return jsonResponse(
          {
            error: {
              code: 404,
              status: "NOT_FOUND",
              message: "models/bad is not found; secret-user-sentence stub-gemini-key",
            },
          },
          404,
        );
      }
      return jsonResponse(
        {
          type: "error",
          error: {
            type: "not_found_error",
            message: "model not found; secret-user-sentence stub-anthropic-key",
          },
        },
        404,
      );
    };

    const res = await callAiWithFallback(
      { job: "plan", prompt: "secret-user-sentence" },
      fullConfig("gemini"),
      fakeFetch,
      () => 100,
    );

    expect(res.ok).toBe(false);
    expect(res.attempts).toEqual([
      { job: "plan", provider: "gemini", status: 404, ms: 0, reason: "NOT_FOUND" },
      { job: "plan", provider: "anthropic", status: 404, ms: 0, reason: "not_found_error" },
    ]);
    const serialized = JSON.stringify(res.attempts);
    expect(serialized).not.toContain("secret-user-sentence");
    expect(serialized).not.toContain("stub-gemini-key");
    expect(serialized).not.toContain("stub-anthropic-key");
  });

  it("caps long non-2xx reason strings at 120 chars and drops reasons containing the key", async () => {
    let call = 0;
    const longStatus = "E".repeat(200);
    const fakeFetch: FetchLike = async () => {
      call += 1;
      if (call === 1) {
        return jsonResponse({ error: { status: longStatus } }, 400);
      }
      return jsonResponse({ error: { type: "leak stub-anthropic-key here" } }, 401);
    };

    const res = await callAiWithFallback(
      { job: "plan", prompt: "test" },
      fullConfig("gemini"),
      fakeFetch,
      () => 0,
    );

    expect(res.ok).toBe(false);
    expect(res.attempts[0]?.reason).toBe("E".repeat(MAX_ERROR_REASON_CHARS));
    expect(res.attempts[0]?.reason?.length).toBe(120);
    expect(res.attempts[1]?.reason).toBeUndefined();
  });

  it("logs status cut on Gemini MAX_TOKENS while still returning the partial text", async () => {
    let calls = 0;
    const fakeFetch: FetchLike = async () => {
      calls += 1;
      return jsonResponse({
        candidates: [
          {
            finishReason: "MAX_TOKENS",
            content: { role: "model", parts: [{ text: "{\"igor_plan\": \"1.0\"," }] },
          },
        ],
      });
    };

    const res = await callAiWithFallback(
      { job: "plan", prompt: "test" },
      fullConfig("gemini"),
      fakeFetch,
      () => 200,
    );

    expect(calls).toBe(1);
    expect(res).toEqual({
      ok: true,
      provider: "gemini",
      text: "{\"igor_plan\": \"1.0\",",
      attempts: [{ job: "plan", provider: "gemini", status: "cut", ms: 0 }],
    });
  });

  it("logs status cut on Anthropic max_tokens while still returning the partial text", async () => {
    let calls = 0;
    const fakeFetch: FetchLike = async () => {
      calls += 1;
      return jsonResponse({
        stop_reason: "max_tokens",
        content: [{ type: "text", text: "{\"igor_part\": \"1.0\"," }],
      });
    };

    const res = await callAiWithFallback(
      { job: "part", prompt: "test" },
      fullConfig("anthropic"),
      fakeFetch,
      () => 200,
    );

    expect(calls).toBe(1);
    expect(res).toEqual({
      ok: true,
      provider: "anthropic",
      text: "{\"igor_part\": \"1.0\",",
      attempts: [{ job: "part", provider: "anthropic", status: "cut", ms: 0 }],
    });
  });

  it("sends generationConfig.thinkingConfig for Gemini plan and part jobs only when AI_GEMINI_THINKING is set (FIX-ROUND-3 item 3)", async () => {
    const seenConfigs: Array<Record<string, unknown>> = [];
    const fakeFetch: FetchLike = async (_url, init) => {
      const parsed = JSON.parse(String(init?.body ?? "{}")) as {
        generationConfig: Record<string, unknown>;
      };
      seenConfigs.push(parsed.generationConfig);
      return jsonResponse({
        candidates: [{ content: { parts: [{ text: "ok" }] } }],
      });
    };

    const baseEnv = {
      AI_ENABLED: "1",
      AI_PROVIDER: "gemini",
      GEMINI_API_KEY: "stub-gemini-key",
      AI_GEMINI_MODEL: "stub-gemini-model",
    };

    // Unset -> thinkingConfig omitted completely.
    await callAiWithFallback(
      { job: "plan", prompt: "test" },
      readAiConfig(baseEnv),
      fakeFetch,
    );
    expect("thinkingConfig" in seenConfigs[0]).toBe(false);

    // Level string -> thinkingLevel sent for both plan and part jobs.
    const levelCfg = readAiConfig({ ...baseEnv, AI_GEMINI_THINKING: "low" });
    await callAiWithFallback({ job: "plan", prompt: "test" }, levelCfg, fakeFetch);
    await callAiWithFallback(
      { job: "part", prompt: "test", images: [{ mediaType: "image/jpeg", base64: "AAAA" }] },
      levelCfg,
      fakeFetch,
    );
    expect(seenConfigs[1].thinkingConfig).toEqual({ thinkingLevel: "LOW" });
    expect(seenConfigs[2].thinkingConfig).toEqual({ thinkingLevel: "LOW" });

    // Integer string -> thinkingBudget sent.
    const budgetCfg = readAiConfig({ ...baseEnv, AI_GEMINI_THINKING: "0" });
    await callAiWithFallback({ job: "plan", prompt: "test" }, budgetCfg, fakeFetch);
    expect(seenConfigs[3].thinkingConfig).toEqual({ thinkingBudget: 0 });
  });

  it("returns reason timeout when the sole configured provider times out (FIX-ROUND-3 item 3)", async () => {
    const stalledFetch: FetchLike = (_url, init) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => {
          const err = new Error("aborted");
          err.name = "AbortError";
          reject(err);
        });
      });

    const soloCfg = readAiConfig({
      AI_ENABLED: "1",
      AI_PROVIDER: "gemini",
      GEMINI_API_KEY: "stub-gemini-key",
      AI_GEMINI_MODEL: "stub-gemini-model",
    });

    const res = await callAiWithFallback(
      { job: "plan", prompt: "test", timeoutMs: 20 },
      soloCfg,
      stalledFetch,
    );
    expect(res.ok).toBe(false);
    if (res.ok) return;
    expect(res.reason).toBe("timeout");
    expect(res.attempts).toHaveLength(1);
    expect(res.attempts[0].status).toBe("timeout");
  });
});
