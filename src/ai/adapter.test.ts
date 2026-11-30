import { describe, expect, it } from "vitest";
import {
  AI_TEMPERATURE,
  callAiWithFallback,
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
});
