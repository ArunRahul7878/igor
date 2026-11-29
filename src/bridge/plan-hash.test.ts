import { describe, expect, it } from "vitest";
import type { IGORPlan } from "../parts";
import { examplePlan } from "../../tests/helpers/connect-fixtures";
import { planHashOf } from "./plan-hash";
import { sha256Hex, utf8Bytes } from "./sha256";

const ascii = (s: string) => utf8Bytes(s);

describe("sha256Hex: FIPS 180-4 vectors", () => {
  it("empty input", () => {
    expect(sha256Hex(new Uint8Array(0))).toBe("e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
  });
  it("abc", () => {
    expect(sha256Hex(ascii("abc"))).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  });
  it("the 448-bit message", () => {
    expect(sha256Hex(ascii("abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq"))).toBe("248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1");
  });
  it("one million a", () => {
    expect(sha256Hex(new Uint8Array(1_000_000).fill(0x61))).toBe("cdc76e5c9914fb9281a1c7e284d73e67f1809a48a497200e046d39ccc7112cd0");
  });
  it("block-boundary lengths (55, 56, 64 bytes)", () => {
    expect(sha256Hex(new Uint8Array(55).fill(0x61))).toBe("9f4390f8d30c2dd92ec9f095b65e2b9ae9b0a925a5258e241c9f1e910f734318");
    expect(sha256Hex(new Uint8Array(56).fill(0x61))).toBe("b35439a4ac6f0948b6d6f9e3c6af0f5f590ce20f1bde7090ef7970686ec6738a");
    expect(sha256Hex(new Uint8Array(64).fill(0x61))).toBe("ffe054fe7ae0cb6dc65c3af9b61d5209f439851db43d0ba5997337df154668eb");
  });
  it("utf8Bytes encodes multi-byte characters", () => {
    expect([...utf8Bytes("µ°€😀")]).toEqual([0xc2, 0xb5, 0xc2, 0xb0, 0xe2, 0x82, 0xac, 0xf0, 0x9f, 0x98, 0x80]);
  });
});

describe("planHashOf", () => {
  it("is sha256: plus 64 lower-case hex digits, the same on repeat", () => {
    const plan = examplePlan("plant-alarm");
    const a = planHashOf(plan);
    expect(a.ok && a.hash).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(planHashOf(structuredClone(plan))).toEqual(a);
  });
  it("changes when the plan changes", () => {
    const plan = examplePlan("plant-alarm");
    const other = { ...structuredClone(plan), title: `${plan.title}!` };
    const a = planHashOf(plan);
    const b = planHashOf(other);
    expect(a.ok && b.ok && a.hash !== b.hash).toBe(true);
  });
  it("an unserializable plan gives PLAN_HASH_UNSERIALIZABLE and no hash", () => {
    const plan = { ...examplePlan("plant-alarm"), title: Number.NaN } as unknown as IGORPlan;
    const r = planHashOf(plan);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.problem.code).toBe("PLAN_HASH_UNSERIALIZABLE");
  });
});
