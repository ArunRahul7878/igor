import { createHash } from "node:crypto";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { serializeDocument } from "../../src/parts/canonical/serialize";
import { planHashOf } from "../../src/bridge/plan-hash";
import { sha256Hex } from "../../src/bridge/sha256";
import { arbBoard, arbCard, arbPlan } from "./arbitraries";
import { fcParams } from "./helpers/fc-config";

// Feature: firmware-and-bridge, Property 10: Plan hash is stable and correct
// **Validates: Requirements 7.1, 7.3, 7.4**
// Oracle: Node crypto (in this test file only) and the FIPS 180-4 vectors.

const nodeSha = (b: Uint8Array | string) => createHash("sha256").update(b).digest("hex");

const arbPlanFromSmallLibrary = fc
  .tuple(fc.array(arbCard(), { minLength: 1, maxLength: 2 }), fc.array(arbBoard(), { minLength: 1, maxLength: 1 }))
  .chain(([cards, boards]) => arbPlan({ cards, boards }));

describe("Property 10: plan hash", () => {
  it("equals Node's SHA-256 of the canonical text, has the sha256:<64 hex> form, and survives save, load, save", { timeout: 60000 }, () => {
    fc.assert(
      fc.property(arbPlanFromSmallLibrary, (plan) => {
        const text = serializeDocument(plan, "igor-plan");
        expect(text.ok).toBe(true);
        if (!text.ok) return;
        const h = planHashOf(plan);
        expect(h.ok).toBe(true);
        if (!h.ok) return;
        expect(h.hash).toMatch(/^sha256:[0-9a-f]{64}$/);
        expect(h.hash).toBe(`sha256:${nodeSha(text.text)}`);
        const reloaded = JSON.parse(text.text) as typeof plan;
        expect(planHashOf(reloaded)).toEqual(h);
      }),
      fcParams(),
    );
  });

  it("sha256Hex equals Node's for any bytes, including block boundaries", () => {
    fc.assert(
      fc.property(fc.uint8Array({ minLength: 0, maxLength: 300 }), (bytes) => {
        expect(sha256Hex(bytes)).toBe(nodeSha(bytes));
      }),
      fcParams(),
    );
  });

  it("FIPS 180-4 vectors", () => {
    const enc = (s: string) => new TextEncoder().encode(s);
    expect(sha256Hex(enc(""))).toBe("e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
    expect(sha256Hex(enc("abc"))).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
    expect(sha256Hex(enc("abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq"))).toBe("248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1");
    expect(sha256Hex(new Uint8Array(1_000_000).fill(0x61))).toBe("cdc76e5c9914fb9281a1c7e284d73e67f1809a48a497200e046d39ccc7112cd0");
  });
});
