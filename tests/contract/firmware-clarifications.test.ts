/**
 * Contract: Clarifications to v1 (docs/contracts/firmware-serial-protocol.md, section 16), host
 * side. Each case runs the real client against the simulator; the firmware runs the same cases
 * natively (firmware/test/test_native, tests named c01_..., f04_..., q1_...), and
 * firmware-sim-agreement.test.ts checks that both answer the firmware's scripted session alike.
 */
import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

import { i2cGenericOpts } from "../../src/bridge/card-runtime";
import { parseBoardLine } from "../../src/bridge/codec";
import { BridgeClient } from "../../src/bridge/client";
import { PROTO_MINOR, TIMEOUT_MARGIN_MS, commandMaxMs, hostTimeoutMs } from "../../src/bridge/protocol";
import type { BoardEvent, RunConfig } from "../../src/bridge/protocol";
import { CONFIG_STORE_MAX_BYTES, checkConfig } from "../../src/bridge/sim-config";
import { FW_VERSION, SIM_BOARD_PROFILE } from "../../src/bridge/sim-firmware";
import { buildPinPolicy } from "../../src/bridge/pin-policy";
import type { IGORPartCard } from "../../src/parts/generated/part-card";
import { connectedRig } from "../helpers/bridge-rig";
import { VALID_CONFIG, sampleWorld } from "../helpers/command-samples";
import { ManualTimers } from "../helpers/manual-timers";
import { BOOT_LINE, ScriptedTransport } from "../helpers/scripted-transport";

const ROOT = resolve(__dirname, "../..");
const cards = readdirSync(resolve(ROOT, "data/parts"))
  .filter((f) => f.endsWith(".json"))
  .map((f) => JSON.parse(readFileSync(resolve(ROOT, "data/parts", f), "utf8")) as IGORPartCard);
const mpu = cards.find((c) => c.id === "mpu6050-gy521")!;
const policy = buildPinPolicy(SIM_BOARD_PROFILE);

function mpuWorld(whoAmI: number) {
  const w = sampleWorld();
  w.i2c!.devices.push({
    address: "0x68",
    regs: { "0x75": [whoAmI], "0x6b": [0x40], "0x3b": [0x00, 0x00, 0x00, 0x00, 0x40, 0x00, 0xf0, 0x00, 0x00, 0x83, 0x00, 0x00, 0xff, 0x7d] },
  });
  return w;
}
function mpuConfig(): RunConfig {
  const built = i2cGenericOpts(mpu);
  if (!built.ok) throw new Error(built.reason);
  return {
    plan_hash: "sha256:imu",
    sample_ms: 100,
    devices: [
      { ref: "U1", driver: "i2c-generic", pins: { sda: 21, scl: 22 }, opts: built.opts, readings: built.readings },
      { ref: "LED1", driver: "digital-out", pins: { signal: 26 } },
    ],
    rules: [{ when: { reading: "U1.accel_z_g", op: "gt", value: 0.5 }, then: [{ target: "LED1", action: "on" }], otherwise: [{ target: "LED1", action: "off" }] }],
  };
}

describe("C-01 declarative I2C steps from the part card", () => {
  it("every i2c-generic card declares runtime.i2c, with a read for each of its readings", () => {
    const generic = cards.filter((c) => c.runtime.driver === "i2c-generic");
    expect(generic.map((c) => c.id)).toContain("mpu6050-gy521");
    for (const c of generic) {
      const r = i2cGenericOpts(c);
      expect(r, c.id).toMatchObject({ ok: true });
      if (r.ok) expect(checkConfig({ plan_hash: "h", devices: [{ ref: "U1", driver: "i2c-generic", pins: { sda: 21, scl: 22 }, opts: r.opts, readings: r.readings }] }, policy), c.id).toMatchObject({ ok: true });
    }
  });
  it("the MPU6050 wakes with PWR_MGMT_1 and checks WHO_AM_I against the card's id_register", () => {
    const r = i2cGenericOpts(mpu);
    expect(r.ok && r.opts.init).toEqual(expect.arrayContaining([{ reg: "0x6B", value: "0x00" }]));
    expect(r.ok && r.opts.id).toEqual({ reg: mpu.interface.type === "i2c" ? mpu.interface.id_register!.reg : "", expect: ["0x68"] });
  });
  it("the board writes only the declared steps, then reads the card's scales", async () => {
    const { api, sim } = await connectedRig({ world: mpuWorld(0x68) });
    expect((await api.config_set({ config: mpuConfig() })).ok).toBe(true);
    const now = await api.read_now({});
    expect(now.ok && now.res.values["U1.accel_z_g"]).toBeCloseTo(1, 3);
    expect(now.ok && now.res.values["U1.temperature_c"]).toBeCloseTo(-4096 / 340 + 36.53, 2);
    expect(now.ok && now.res.values["U1.gyro_x_dps"]).toBeCloseTo(131 / 131, 3);
    expect(now.ok && now.res.values["U1.gyro_z_dps"]).toBeCloseTo(-131 / 131, 3);
    const declared = i2cGenericOpts(mpu);
    const steps = declared.ok ? (declared.opts.init as { reg: string; value: string }[]) : [];
    expect(sim.observed.i2cWrites).toEqual(steps.map((s) => ({ address: "0x68", reg: s.reg.toLowerCase(), value: s.value.toLowerCase() })));
    expect(sim.unsafePins).toEqual([]);
  });
  it("a different chip at the address gives one E_DEVICE_ID fault, null readings and inactive outputs", async () => {
    const { api, client, sim, timers } = await connectedRig({ world: mpuWorld(0x70) });
    const events: BoardEvent[] = [];
    client.on((e) => events.push(e));
    await api.config_set({ config: mpuConfig() });
    await api.mode_set({ mode: "run" });
    timers.advance(500);
    expect(events.filter((e) => e.evt === "fault")).toMatchObject([{ ref: "U1", code: "E_DEVICE_ID" }]);
    expect((events.filter((e) => e.evt === "reading").at(-1) as { values: Record<string, unknown> }).values["U1.accel_z_g"]).toBeNull();
    expect(sim.drivenLevel(26)).toBe(0);
  });
  it("config_set validates every step before storing", () => {
    const base = mpuConfig();
    const opts = base.devices[0]!.opts as Record<string, unknown>;
    const variants: [Record<string, unknown>, string, string][] = [
      [{ ...opts, init: Array.from({ length: 5 }, () => ({ reg: "0x6B", value: "0x00" })) }, "devices[0].opts.init", "range"],
      [{ ...opts, init: [{ reg: "0x6B", value: "0x100" }] }, "devices[0].opts.init[0].value", "value"],
      [{ ...opts, id: { reg: "0x75", expect: [] } }, "devices[0].opts.id.expect", "range"],
      [{ ...opts, reads: [] }, "devices[0].readings[0]", "unknown_reading"],
    ];
    for (const [o, path, reason] of variants) {
      const cfg = { ...base, devices: [{ ...base.devices[0]!, opts: o as never }, base.devices[1]!] };
      expect(checkConfig(cfg, policy)).toEqual({ ok: false, path, reason });
    }
  });
});

describe("C-02 config_get returns the summary; no board line exceeds 4 096 bytes", () => {
  it("summary fields", async () => {
    const { api } = await connectedRig({ world: sampleWorld() });
    await api.config_set({ config: VALID_CONFIG });
    const got = await api.config_get({});
    expect(got.ok && got.res.config).toEqual({ plan_hash: "sha256:abc", rev: "A", title: "Plant alarm", sample_ms: 1000, bytes: Buffer.byteLength(JSON.stringify(VALID_CONFIG)) });
  });
  it("the host refuses a board line over 4 096 bytes", () => {
    const line = JSON.stringify({ id: 1, ok: true, res: { uptime_ms: 1, pad: "x".repeat(4100) } });
    expect(parseBoardLine(line).kind).toBe("invalid");
  });
});

describe("C-03 adc_read.clipped follows the board profile at every attenuation", () => {
  const ranges = SIM_BOARD_PROFILE.gpio_electrical.adc.attenuations!.ranges;
  it("has a range for each attenuation the protocol offers", () => {
    expect(ranges.map((r) => r.atten_db).sort((a, b) => a - b)).toEqual([0, 2.5, 6, 11]);
  });
  for (const r of ranges) {
    it(`${r.atten_db} dB: inside ${r.usable_min_mv}..${r.usable_max_mv} mV is not clipped, outside is, full scale saturates`, async () => {
      const w = sampleWorld();
      w.adcNoiseMv = 0;
      const { api, sim } = await connectedRig({ world: w });
      const read = async (mv: number) => {
        sim.setTie(32, { type: "voltage", mv });
        const res = await api.adc_read({ pin: 32, samples: 4, atten_db: r.atten_db as 0 | 2.5 | 6 | 11 });
        if (!res.ok) throw new Error("adc_read failed");
        return res.res;
      };
      expect((await read((r.usable_min_mv + r.usable_max_mv) / 2)).clipped).toBe(false);
      expect((await read(r.usable_max_mv + 1)).clipped).toBe(true);
      expect((await read(r.usable_min_mv - 1)).clipped).toBe(true);
      expect(await read(r.full_scale_mv + 500)).toMatchObject({ clipped: true, raw: 4095, mv: r.full_scale_mv });
    });
  }
});

describe("C-04 release_all in run mode returns the board to test mode", () => {
  it("answers released and mode test, and test commands work again", async () => {
    const { api, sim, timers } = await connectedRig({ world: sampleWorld() });
    await api.config_set({ config: VALID_CONFIG });
    await api.mode_set({ mode: "run" });
    timers.advance(10);
    const r = await api.release_all({});
    expect(r).toEqual({ ok: true, res: { released: 3, mode: "test" } });
    expect(sim.currentMode).toBe("test");
    expect(sim.unsafePins).toEqual([]);
    expect((await api.gpio_read({ pin: 4 })).ok).toBe(true);
    expect(await api.release_all({})).toEqual({ ok: true, res: { released: 0 } });
  });
});

describe("C-05 oled_pattern releases its pins at once and uses a display-off timer", () => {
  it("pins safe at once, picture off at hold_ms", async () => {
    const { api, sim, timers } = await connectedRig({ world: sampleWorld() });
    expect(await api.oled_pattern({ sda: 21, scl: 22, addresses: ["0x3c"], hold_ms: 3000 })).toMatchObject({ ok: true, res: { drawn: true } });
    expect(sim.unsafePins).toEqual([]);
    expect(sim.observed.oled).not.toBeNull();
    timers.advance(2999);
    await api.ping({});
    expect(sim.observed.oled).not.toBeNull();
    timers.advance(1);
    expect(sim.observed.oled).toBeNull();
  });
  it("another command on SDA or SCL drops the timer; hold_ms 0 leaves the picture", async () => {
    const { api, sim, timers } = await connectedRig({ world: sampleWorld() });
    await api.oled_pattern({ sda: 21, scl: 22, addresses: ["0x3c"], hold_ms: 3000 });
    await api.i2c_scan({ sda: 21, scl: 22 });
    timers.advance(5000);
    await api.ping({});
    expect(sim.observed.oled).not.toBeNull();
    await api.oled_pattern({ sda: 21, scl: 22, addresses: ["0x3c"], hold_ms: 0 });
    timers.advance(60_000);
    expect(sim.observed.oled).not.toBeNull();
  });
  it("no display at the address: drawn false", async () => {
    const { api } = await connectedRig({ world: sampleWorld() });
    expect(await api.oled_pattern({ sda: 21, scl: 22, addresses: ["0x3d"], hold_ms: 3000 })).toMatchObject({ ok: true, res: { address: null, drawn: false } });
  });
});

describe("C-06 calibrations (F-06)", () => {
  it("a calibrated reading is null until calibrated, and the kind must suit the driver", async () => {
    const { api } = await connectedRig({ world: sampleWorld() });
    await api.config_set({ config: VALID_CONFIG });
    expect(await api.read_now({ refs: ["U1"] })).toMatchObject({ ok: true, res: { values: { "U1.moisture_mv": 1200, "U1.moisture_pct": null } } });
    expect(await api.cal_set({ ref: "U1", kind: "tare-and-scale", offset: 0, scale: 1 })).toMatchObject({ ok: false, err: { code: "E_BAD_PARAM", detail: { param: "kind", reason: "driver", driver: "adc" } } });
    expect(await api.cal_set({ ref: "U1", kind: "two-point", raw_lo: 5, raw_hi: 5, out_lo: 0, out_hi: 1 })).toMatchObject({ ok: false, err: { detail: { param: "raw_hi", reason: "equals_raw_lo" } } });
    expect(await api.cal_set({ ref: "ZZ9", kind: "two-point", raw_lo: 0, raw_hi: 1, out_lo: 0, out_hi: 1 })).toMatchObject({ ok: false, err: { detail: { param: "ref", reason: "unknown_ref" } } });
  });
});

describe("C-10 holds and silence (F-10)", () => {
  it("a command on a held pin ends the hold; a hold on another pin survives", async () => {
    const { api, sim } = await connectedRig({ world: sampleWorld() });
    await api.gpio_write({ pin: 4, level: 1, hold_ms: 5000 });
    await api.gpio_write({ pin: 13, level: 1, hold_ms: 5000 });
    await api.gpio_read({ pin: 14 });
    expect(sim.unsafePins).toEqual([4, 13]);
    await api.gpio_read({ pin: 4 });
    expect(sim.unsafePins).toEqual([13]);
  });
});

describe("C-11 an id still in flight", () => {
  it("gets E_BAD_PARAM with id null, and the running request still gets exactly one answer", async () => {
    const { sim, timers } = await connectedRig({ world: sampleWorld() });
    const lines: string[] = [];
    sim.onLine((l) => lines.push(l));
    await sim.send('{"id":500,"cmd":"gpio_pulse","pin":4,"count":2,"on_ms":10,"off_ms":10}');
    await sim.send('{"id":500,"cmd":"ping"}');
    timers.advance(100);
    const parsed = lines.map((l) => JSON.parse(l) as { id: number | null; ok: boolean; err?: { code: string; detail: unknown } });
    expect(parsed[0]).toMatchObject({ id: null, ok: false, err: { code: "E_BAD_PARAM", detail: { param: "id", reason: "in_flight", value: 500 } } });
    expect(parsed.filter((p) => p.id === 500)).toHaveLength(1);
  });
});

describe("C-12 a stored config is at most 6 000 bytes", () => {
  it("a larger one is E_CONFIG_INVALID too_large, and nothing is stored", async () => {
    const { api } = await connectedRig({ world: sampleWorld() });
    const big: RunConfig = { ...VALID_CONFIG, title: "T", devices: VALID_CONFIG.devices.map((d) => ({ ...d, opts: { ...(d.opts ?? {}), note: "x".repeat(2000) } })) };
    expect(JSON.stringify(big).length).toBeGreaterThan(CONFIG_STORE_MAX_BYTES);
    expect(JSON.stringify(big).length).toBeLessThan(12_000);
    expect(await api.config_set({ config: big })).toMatchObject({ ok: false, err: { code: "E_CONFIG_INVALID", detail: { path: "", reason: "too_large", max_bytes: 6000 } } });
    expect(await api.config_get({})).toMatchObject({ ok: true, res: { config: null } });
  });
});

describe("C-13 and C-14: the firmware's config limits hold in the simulator", () => {
  const bad = (mutate: (c: RunConfig) => void): unknown => {
    const c = JSON.parse(JSON.stringify(VALID_CONFIG)) as RunConfig;
    mutate(c);
    return checkConfig(c, policy);
  };
  it("refs, sample_ms, device count, servo limits, I2C addresses, pulse inputs", () => {
    expect(bad((c) => { c.devices[0]!.ref = "u1"; })).toMatchObject({ ok: false, path: "devices[0].ref", reason: "value" });
    expect(bad((c) => { c.sample_ms = 10; })).toMatchObject({ ok: false, path: "sample_ms", reason: "range" });
    expect(bad((c) => { c.devices = []; })).toMatchObject({ ok: false, path: "devices", reason: "range" });
    expect(bad((c) => { c.devices.push({ ref: "M1", driver: "pwm-servo", pins: { signal: 23 } }); })).toMatchObject({ ok: false, path: "devices[3].opts.min_us", reason: "missing" });
    expect(bad((c) => { c.devices.push({ ref: "S1", driver: "bme280", pins: { sda: 21, scl: 22 }, opts: { address: "0x76" } }, { ref: "S2", driver: "bme280", pins: { sda: 21, scl: 22 }, opts: { address: "0x76" } }); })).toMatchObject({ ok: false, path: "devices[4].opts.address", reason: "address_in_use" });
    expect(bad((c) => { for (const [i, g] of [13, 14, 16, 17].entries()) c.devices.push({ ref: `P${i}`, driver: "pulse-count", pins: { signal: g } }); })).toMatchObject({ ok: false, path: "devices", reason: "too_many_pulse_inputs" });
    expect(bad((c) => { c.devices.push({ ref: "E1", driver: "pulse-echo", pins: { trig: 18, echo: 19 }, readings: ["distance_cm"] }); })).toMatchObject({ ok: false, reason: "needs_opts.us_per_unit" });
    expect(bad(() => undefined)).toMatchObject({ ok: true });
  });
});

describe("versions agree with the firmware source", () => {
  const core = readFileSync(resolve(ROOT, "firmware/lib/igor_core/core.h"), "utf8");
  it("fw_version and proto_minor", () => {
    expect(core).toContain(`kFwVersion = "${FW_VERSION}"`);
    expect(core).toMatch(new RegExp(`kProtoMinor = ${PROTO_MINOR};`));
  });
});

// ---------------------------------------------------------------------------
// Spec firmware-and-bridge task 1.1: the clarifications that had no test named by id.

describe("C-07 I2C bus check: a bus with no pull-ups is still probed", () => {
  it("C-07: no_pullups still probes with the internal pull-ups", async () => {
    const world = sampleWorld();
    world.i2c = { ...world.i2c!, externalPullups: false };
    const { api, sim } = await connectedRig({ world });
    const scan = await api.i2c_scan({ sda: 21, scl: 22, khz: 100 });
    expect(scan).toMatchObject({ ok: true, res: { bus: "no_pullups" } });
    expect(scan.ok && scan.res.found).toEqual(["0x3c", "0x76"]);
    const id = await api.i2c_id({ sda: 21, scl: 22, addresses: ["0x76"], reg: "0xd0" });
    expect(id).toMatchObject({ ok: true, res: { bus: "no_pullups", address: "0x76", data: ["0x60"] } });
    expect(sim.unsafePins).toEqual([]);
  });
});

describe("C-08 rules with a null reading", () => {
  const base = (when: Record<string, unknown>): RunConfig => ({
    plan_hash: "sha256:c08",
    sample_ms: 100,
    devices: [
      { ref: "U1", driver: "adc", pins: { signal: 34 }, opts: { atten_db: 11 }, readings: ["moisture_mv", "moisture_pct"] },
      { ref: "LED1", driver: "digital-out", pins: { signal: 26 }, opts: { active: "high" } },
      { ref: "BZ1", driver: "digital-out", pins: { signal: 25 }, opts: { active: "low" } },
    ],
    rules: [{ when, then: [{ target: "LED1", action: "on" }, { target: "BZ1", action: "on" }], otherwise: [{ target: "LED1", action: "on" }, { target: "BZ1", action: "on" }] } as never],
  });
  async function runWith(when: Record<string, unknown>) {
    const { api, client, sim, timers } = await connectedRig({ world: sampleWorld() });
    const events: BoardEvent[] = [];
    client.on((e) => events.push(e));
    expect((await api.config_set({ config: base(when) })).ok).toBe(true);
    expect((await api.mode_set({ mode: "run" })).ok).toBe(true);
    timers.advance(350);
    return { events, sim };
  }
  it("C-08: a null reading gives state:false, unknown:true and every output of the rule inactive", async () => {
    const { events, sim } = await runWith({ reading: "U1.moisture_pct", op: "lt", value: 30 });
    expect(events.filter((e) => e.evt === "rule")).toEqual([expect.objectContaining({ index: 0, state: false, unknown: true })]);
    expect(sim.drivenLevel(26)).toBe(0); // LED active high: inactive is low
    expect(sim.drivenLevel(25)).toBe(1); // BZ1 active low: inactive is high
  });
  it("C-08: one null among several conditions sets outputs inactive", async () => {
    const { events, sim } = await runWith({
      all: [
        { reading: "U1.moisture_mv", op: "gt", value: 0 },
        { reading: "U1.moisture_pct", op: "lt", value: 30 },
      ],
    });
    expect(events.filter((e) => e.evt === "rule")).toEqual([expect.objectContaining({ index: 0, state: false, unknown: true })]);
    expect(sim.drivenLevel(26)).toBe(0);
    expect(sim.drivenLevel(25)).toBe(1);
  });
  it("C-08: any with one false and one null is unknown, outputs inactive", async () => {
    const { events, sim } = await runWith({
      any: [
        { reading: "U1.moisture_mv", op: "lt", value: 0 },
        { reading: "U1.moisture_pct", op: "lt", value: 30 },
      ],
    });
    expect(events.filter((e) => e.evt === "rule")).toEqual([expect.objectContaining({ index: 0, state: false, unknown: true })]);
    expect(sim.drivenLevel(26)).toBe(0);
    expect(sim.drivenLevel(25)).toBe(1);
  });
});

describe("C-09 result details", () => {
  it("C-09: short_scan skips input-only pins as drivers and never lists them stuck", async () => {
    const world = sampleWorld();
    world.ties[35] = { type: "ground" };
    world.ties[36] = { type: "vcc" };
    const { api, sim } = await connectedRig({ world });
    const r = await api.short_scan({ pins: [35, 36, 4, 13] });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    for (const p of [35, 36]) {
      expect(r.res.stuck_low).not.toContain(p);
      expect(r.res.stuck_high).not.toContain(p);
    }
    expect(sim.unsafePins).toEqual([]);
  });
  it("C-09: short_scan reports shorts in request order", async () => {
    const world = sampleWorld();
    world.shorts = [[13, 4]];
    const { api } = await connectedRig({ world });
    const r = await api.short_scan({ pins: [4, 13, 14] });
    expect(r.ok && r.res.shorts).toEqual([[4, 13]]);
  });
  it("C-09: wait_edge.edge_count includes the first edge", async () => {
    const { api, sim, timers } = await connectedRig({ world: sampleWorld() });
    const p = api.wait_edge({ pin: 27, pull: "up", edge: "falling", timeout_ms: 2000 });
    timers.advance(300);
    sim.pressButton(27);
    timers.advance(500);
    const r = await p;
    expect(r.ok && r.res.edge_seen).toBe(true);
    expect(r.ok && r.res.edge_count).toBe(1);
  });
});

describe("C-15 known limits", () => {
  it("C-15: a ping 300 ms late in run mode does not trip the maximum + 1 000 ms host timeout", async () => {
    expect(hostTimeoutMs("ping") - commandMaxMs("ping")).toBe(TIMEOUT_MARGIN_MS);
    expect(TIMEOUT_MARGIN_MS).toBeGreaterThan(300);
    const timers = new ManualTimers();
    const t = new ScriptedTransport();
    t.autoHello({ mode: "run" });
    const client = new BridgeClient(t, { timers });
    const c = client.connect();
    t.emit(BOOT_LINE);
    await c;
    const pending: number[] = [];
    t.onSend = (line) => {
      const o = JSON.parse(line) as { id: number; cmd: string };
      if (o.cmd === "ping") pending.push(o.id);
    };
    let result: unknown = "pending";
    client.request("ping", {}).then((r) => (result = r), (e) => (result = e));
    timers.advance(commandMaxMs("ping") + 300);
    for (let i = 0; i < 5; i++) await Promise.resolve();
    expect(t.sent.some((l) => (JSON.parse(l) as { cmd: string }).cmd === "cancel")).toBe(false);
    t.emit(JSON.stringify({ id: pending[0], ok: true, res: { uptime_ms: 5 } }));
    for (let i = 0; i < 5; i++) await Promise.resolve();
    expect(result).toMatchObject({ ok: true, res: { uptime_ms: 5 } });
  });
});
