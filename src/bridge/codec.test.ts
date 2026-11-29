import { describe, expect, it } from "vitest";
import { CodecError, encodeRequest, parseBoardLine, parseRequestLine, utf8Length } from "./codec";

describe("encodeRequest", () => {
  it("writes id, cmd, then parameters on one line", () => {
    expect(encodeRequest(12, "adc_read", { pin: 34, samples: 32 })).toBe('{"id":12,"cmd":"adc_read","pin":34,"samples":32}');
  });
  it("refuses what the contract refuses", () => {
    const bad = (f: () => unknown, kind: string): void => {
      try {
        f();
        throw new Error("did not throw");
      } catch (e) {
        expect(e).toBeInstanceOf(CodecError);
        expect((e as CodecError).kind).toBe(kind);
      }
    };
    bad(() => encodeRequest(0, "ping", {}), "bad_id");
    bad(() => encodeRequest(2_147_483_648, "ping", {}), "bad_id");
    bad(() => encodeRequest(1, "gpio_write", { pin: 4, level: 2 as 0 }), "bad_params");
    bad(() => encodeRequest(1, "gpio_read", { pin: 4, pul: "up" } as never), "bad_params");
    bad(() => encodeRequest(1, "count_pulses", { pin: 4, pull: "up", progress_ms: 50 }), "bad_params");
    bad(() => encodeRequest(1, "cal_set", { ref: "U1", kind: "two-point", raw_lo: 0 } as never), "bad_params");
    bad(() => encodeRequest(1, "i2c_id", { sda: 21, scl: 22, addresses: ["76"], reg: "0xd0" }), "bad_params");
    bad(() => encodeRequest(1, "config_set", { config: { plan_hash: "x".repeat(13_000) } }), "line_too_long");
    bad(() => encodeRequest(1, "nope" as never, {} as never), "unknown_command");
  });
  it("accepts the edge values", () => {
    expect(() => encodeRequest(2_147_483_647, "count_pulses", { pin: 4, pull: "none", progress_ms: 100, stop_after: 1_000_000, window_ms: 10_000 })).not.toThrow();
    expect(() => encodeRequest(1, "adc_read", { pin: 34, atten_db: 2.5 })).not.toThrow();
  });
});

describe("parseBoardLine", () => {
  it("ignores boot ROM text and non-objects", () => {
    for (const l of ["", "  ", "ets Jun 8 2016", "[1]", "{broken", "null", "123"]) expect(parseBoardLine(l).kind).toBe("ignored");
  });
  it("reads responses, errors and events", () => {
    expect(parseBoardLine('{"id":3,"ok":true,"res":{"uptime_ms":5}}')).toEqual({ kind: "response", id: 3, ok: true, res: { uptime_ms: 5 } });
    expect(parseBoardLine('{"id":null,"ok":false,"err":{"code":"E_BAD_JSON","msg":"x"}}')).toMatchObject({ kind: "response", id: null, ok: false });
    expect(parseBoardLine('{"evt":"released","reason":"host_silent"}')).toEqual({ kind: "event", event: { evt: "released", reason: "host_silent" } });
  });
  it("flags frames that break the contract", () => {
    for (const l of [
      '{"id":0,"ok":true,"res":{}}',
      '{"id":1,"ok":"yes","res":{}}',
      '{"id":1,"ok":true}',
      '{"id":null,"ok":true,"res":{}}',
      '{"id":1,"ok":false,"err":{"msg":"no code"}}',
      '{"id":1,"ok":false,"err":{"code":"bad"}}',
      '{"hello":1}',
      '{"evt":"boot","fw":"igor"}',
    ]) expect(parseBoardLine(l).kind, l).toBe("invalid");
  });
});

describe("parseRequestLine", () => {
  it("answers like a board", () => {
    expect(parseRequestLine("nope")).toMatchObject({ ok: false, id: null, code: "E_BAD_JSON" });
    expect(parseRequestLine("[]")).toMatchObject({ ok: false, code: "E_BAD_JSON" });
    expect(parseRequestLine('{"cmd":"ping"}')).toMatchObject({ ok: false, id: null, code: "E_BAD_PARAM" });
    expect(parseRequestLine('{"id":4,"cmd":"zap"}')).toMatchObject({ ok: false, id: 4, code: "E_UNKNOWN_CMD" });
    expect(parseRequestLine('{"id":4,"cmd":"gpio_read"}')).toMatchObject({ ok: false, id: 4, code: "E_BAD_PARAM", detail: { param: "pin" } });
    expect(parseRequestLine('{"id":4,"cmd":"gpio_read","pin":4,"x":1}')).toMatchObject({ ok: true });
  });
});

describe("utf8Length", () => {
  it("counts bytes", () => {
    expect(utf8Length("abc")).toBe(3);
    expect(utf8Length("é")).toBe(2);
    expect(utf8Length("€")).toBe(3);
    expect(utf8Length("😀")).toBe(4);
  });
});
