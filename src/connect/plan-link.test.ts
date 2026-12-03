/** Task 7.2: the plan link codec (Requirements 13.1 to 13.4). */
import { describe, expect, it } from "vitest";
import type { IGORPlan } from "../parts";
import { decodePlanLink, encodePlanLink, LINK_LIMIT } from "./plan-link";

const b64 = (s: string | Buffer) => Buffer.from(s).toString("base64url");

const plan = {
  title: "Night light",
  board: "esp32-devkit-v1-30pin",
  parts: [{ id: "led-5mm", ref: "D1" }],
  connections: [{ from: "D1.anode", to: "GPIO2" }],
  notes: "Unicode check: é ✓",
} as unknown as IGORPlan;

describe("plan link codec", () => {
  it("round-trips a hand-built plan", () => {
    const enc = encodePlanLink(plan);
    expect(enc.ok).toBe(true);
    if (!enc.ok) return;
    expect(enc.text).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(decodePlanLink(enc.text)).toEqual({ ok: true, plan });
  });

  it("refuses to encode a plan whose link text would exceed LINK_LIMIT", () => {
    const big = { ...plan, notes: "x".repeat(LINK_LIMIT) } as unknown as IGORPlan;
    const r = encodePlanLink(big);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toMatch(/too large/);
  });

  const refusals: Array<[string, string]> = [
    ["bad characters", "abc+/="],
    ["a space", "ab cd"],
    ["non-UTF-8 bytes", b64(Buffer.from([0xff, 0xfe, 0xfd]))],
    ["non-JSON text", b64("not json at all")],
    ["a JSON array", b64("[1,2,3]")],
    ["a JSON number", b64("42")],
    ["a JSON string", b64('"hi"')],
    ["JSON null", b64("null")],
    ["text longer than LINK_LIMIT", "A".repeat(LINK_LIMIT + 1)],
  ];

  for (const [name, text] of refusals) {
    it(`refuses ${name} without throwing`, () => {
      let r: ReturnType<typeof decodePlanLink> | undefined;
      expect(() => {
        r = decodePlanLink(text);
      }).not.toThrow();
      expect(r?.ok).toBe(false);
      if (r && !r.ok) expect(r.reason.length).toBeGreaterThan(0);
    });
  }
});
