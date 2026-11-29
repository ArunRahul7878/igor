/**
 * Contract tests CT-01 .. CT-22 of docs/contracts/firmware-serial-protocol.md,
 * section 14. Everything runs through the real client against the simulator
 * (`SimFirmware`), on manual time. Cases marked "Board" in the contract are
 * run here against the simulator, which is the executable reading of the
 * contract; the firmware agent runs them again natively against the real
 * dispatcher. Two things cannot be expressed in a simulator and are noted
 * where they come up: the 50 microsecond SCK bound (CT-14) and a real power
 * cut while flash is written (CT-20 is modelled as a reset at each stage).
 */
import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

import { BridgeClient, LinkError, commandApi, servoBrownout } from "../../src/bridge/client";
import { PROTO_MAJOR, COMMAND_NAMES, commandMaxMs, hostTimeoutMs } from "../../src/bridge/protocol";
import type { BoardEvent, CommandName, PinEcho, RunConfig } from "../../src/bridge/protocol";
import { deployAndRun } from "../../src/bridge/pin-sync";
import { SimFirmware } from "../../src/bridge/sim-firmware";
import { connectedRig } from "../helpers/bridge-rig";
import { SAMPLES, VALID_CONFIG, pinVariants, sampleWorld } from "../helpers/command-samples";
import { ManualTimers } from "../helpers/manual-timers";
import { BOOT_LINE, ScriptedTransport } from "../helpers/scripted-transport";

const FORBIDDEN = [0, 1, 3, 6, 7, 8, 9, 10, 11, 20, 24, 28, 29, 30, 31, 37, 38, 40, 99];
const INPUT_ONLY = [34, 35, 36, 39];
const STRAPPING = [2, 5, 12, 15];
const GENERAL = [4, 13, 14, 16, 17, 18, 19, 21, 22, 23, 25, 26, 27, 32, 33];

const rig = () => connectedRig({ world: sampleWorld() });
const settle = async (): Promise<void> => {
  for (let i = 0; i < 5; i++) await Promise.resolve();
};

function errorCode(r: { ok: boolean } & Record<string, unknown>): string | null {
  return r.ok === false && r.kind === "error" ? (r.err as { code: string }).code : null;
}

describe("CT-01 non-JSON lines before boot are ignored", () => {
  it("boot ROM text and broken JSON do not break the session", async () => {
    const timers = new ManualTimers();
    const t = new ScriptedTransport();
    t.autoHello();
    const issues: string[] = [];
    const client = new BridgeClient(t, { timers, onIssue: (i) => issues.push(i.kind) });
    const connecting = client.connect();
    for (const junk of ["ets Jun  8 2016 00:22:57", "rst:0x1 (POWERON_RESET),boot:0x13 (SPI_FAST_FLASH_BOOT)", "", "{not json", "[1,2]", "12"]) t.emit(junk);
    t.emit(BOOT_LINE);
    const out = await connecting;
    expect(out.status).toBe("ready");
    expect(client.isOpen).toBe(true);
    expect(issues).not.toContain("invalid_frame");
  });
});

describe("CT-02 exactly one response per request, same id", () => {
  it("many requests in flight each get exactly one response with their own id", async () => {
    const timers = new ManualTimers();
    const sim = new SimFirmware({ timers, world: sampleWorld() });
    const lines: string[] = [];
    sim.onLine((l) => lines.push(l));
    sim.powerOn();
    timers.advance(100);
    const cmds = ["ping", "hello", "release_all", "config_get", "mode_set"];
    const bodies = cmds.map((cmd, i) => ({ id: 100 + i, cmd, ...(cmd === "mode_set" ? { mode: "test" } : {}) }));
    for (const b of bodies) await sim.send(JSON.stringify(b));
    const responses = lines.map((l) => JSON.parse(l) as { id?: number; ok?: boolean }).filter((o) => o.ok !== undefined);
    for (const b of bodies) expect(responses.filter((r) => r.id === b.id)).toHaveLength(1);
    expect(responses).toHaveLength(bodies.length);
  });
});

describe("CT-03 unknown fields are ignored", () => {
  it("the board ignores unknown request fields", async () => {
    const { client } = await rig();
    const r = await client.rawRequest("gpio_read", { pin: 4, future_field: { a: 1 } });
    expect(r.ok).toBe(true);
  });
  it("the host ignores unknown response and event fields", async () => {
    const timers = new ManualTimers();
    const t = new ScriptedTransport();
    t.autoHello();
    const client = new BridgeClient(t, { timers });
    const c = client.connect();
    t.emit(BOOT_LINE.replace("}", ',"extra":[1]}'));
    await c;
    const seen: BoardEvent[] = [];
    client.on((e) => seen.push(e));
    t.onSend = (line, tt) => {
      const o = JSON.parse(line) as { id: number };
      tt.emit(JSON.stringify({ id: o.id, ok: true, res: { uptime_ms: 5, new_field: "x" }, also: 1 }));
    };
    const r = await client.request("ping", {});
    expect(r).toEqual({ ok: true, res: { uptime_ms: 5, new_field: "x" } });
    t.emit('{"evt":"log","msg":"hi","unknown":true}');
    t.emit('{"evt":"from_the_future","x":1}');
    expect(seen.map((e) => e.evt)).toEqual(["log", "from_the_future"]);
  });
});

describe("CT-04 one command at a time", () => {
  it("a second command while one runs gets E_BUSY; ping and cancel still work", async () => {
    const { api, sim, timers } = await rig();
    const pulse = api.gpio_pulse({ pin: 4, count: 5, on_ms: 100, off_ms: 100 });
    expect(sim.busy).toBe(true);
    const busy = await api.gpio_read({ pin: 13 });
    expect(errorCode(busy as never)).toBe("E_BUSY");
    for (const call of [() => api.hello({}), () => api.release_all({}), () => api.config_get({}), () => api.mode_set({ mode: "test" })]) {
      expect(errorCode((await call()) as never)).toBe("E_BUSY");
    }
    const ping = await api.ping({});
    expect(ping.ok).toBe(true);
    timers.advance(250);
    const cancel = await api.cancel({});
    expect(cancel).toEqual({ ok: true, res: { cancelled: true } });
    const first = await pulse;
    expect(first.ok).toBe(false);
    expect(errorCode(first as never)).toBe("E_CANCELLED");
    if (!first.ok && first.kind === "error") expect(first.err.detail).toEqual({ count: 1 });
    expect(sim.busy).toBe(false);
  });
  it("cancel with nothing running answers cancelled:false", async () => {
    const { api } = await rig();
    expect(await api.cancel({})).toEqual({ ok: true, res: { cancelled: false } });
  });
});

describe("CT-05 every command answers within its maximum duration", () => {
  for (const cmd of COMMAND_NAMES) {
    it(cmd, async () => {
      const { client, timers } = await rig();
      const params = SAMPLES[cmd];
      let settled = false;
      const p = client.rawRequest(cmd, params).then((r) => { settled = true; return r; });
      timers.advance(commandMaxMs(cmd, params));
      await settle();
      expect(settled, `${cmd} did not answer within ${commandMaxMs(cmd, params)} ms`).toBe(true);
      await p;
    });
  }
});

describe("CT-06 host timeout, cancel, link lost", () => {
  async function silentRig() {
    const timers = new ManualTimers();
    const t = new ScriptedTransport();
    t.autoHello();
    const client = new BridgeClient(t, { timers });
    const c = client.connect();
    t.emit(BOOT_LINE);
    await c;
    t.onSend = null; // from now on the board says nothing
    return { timers, t, client };
  }
  it("times out at maximum + 1000, sends cancel, then reports the link lost 1000 ms later", async () => {
    const { timers, t, client } = await silentRig();
    const params = { pin: 4, count: 1, on_ms: 200, off_ms: 200 };
    const max = commandMaxMs("gpio_pulse", params);
    expect(hostTimeoutMs("gpio_pulse", params)).toBe(max + 1000);
    const sentBefore = t.sent.length;
    let result: unknown = "pending";
    client.request("gpio_pulse", params).then((r) => (result = r), (e) => (result = e));
    timers.advance(max + 999);
    await settle();
    expect(t.sent.length).toBe(sentBefore + 1);
    timers.advance(1);
    expect(t.sent.length).toBe(sentBefore + 2);
    expect(JSON.parse(t.sent[sentBefore + 1]!)).toMatchObject({ cmd: "cancel" });
    timers.advance(999);
    await settle();
    expect(result).toBe("pending");
    timers.advance(1);
    await settle();
    expect(result).toBeInstanceOf(LinkError);
    expect((result as LinkError).kind).toBe("link_lost");
    expect(client.isOpen).toBe(false);
  });
  it("a board that answers cancel but not the command gives a timeout, not a lost link", async () => {
    const { timers, t, client } = await silentRig();
    let result: unknown = "pending";
    client.request("adc_read", { pin: 32 }).then((r) => (result = r), (e) => (result = e));
    t.onSend = (line, tt) => {
      const o = JSON.parse(line) as { id: number; cmd: string };
      if (o.cmd === "cancel") tt.emit(JSON.stringify({ id: o.id, ok: true, res: { cancelled: false } }));
    };
    timers.advance(commandMaxMs("adc_read") + 1000);
    await settle();
    expect((result as LinkError).kind).toBe("timeout");
    expect(client.isOpen).toBe(true);
  });
  it("a dropped port rejects everything in flight with link_lost", async () => {
    const { t, client } = await silentRig();
    const p = client.request("ping", {}).catch((e: unknown) => e);
    t.drop();
    expect(((await p) as LinkError).kind).toBe("link_lost");
    await expect(client.request("ping", {})).rejects.toMatchObject({ kind: "closed" });
  });
});

describe("CT-07 forbidden GPIOs are refused by every command, and no pin changes", () => {
  for (const cmd of COMMAND_NAMES) {
    const variants = pinVariants(cmd, 0);
    if (variants.length === 0) continue;
    it(cmd, async () => {
      const { client, sim } = await rig();
      for (const pin of FORBIDDEN) {
        for (const v of pinVariants(cmd, pin)) {
          const before = sim.driveLog.length;
          const r = await client.rawRequest(cmd, v.params);
          expect(errorCode(r as never), `${cmd} ${v.slot}=${pin}`).toBe("E_PIN_FORBIDDEN");
          expect(sim.driveLog.length).toBe(before);
          expect(sim.unsafePins).toEqual([]);
        }
      }
    });
  }
  it("config_set refuses a forbidden GPIO and stores nothing", async () => {
    const { api } = await rig();
    for (const pin of [1, 6, 99]) {
      const cfg = { ...VALID_CONFIG, devices: [{ ref: "LED1", driver: "digital-out", pins: { signal: pin } }] } as RunConfig;
      const r = await api.config_set({ config: cfg });
      expect(errorCode(r as never)).toBe("E_CONFIG_INVALID");
      if (!r.ok && r.kind === "error") expect(r.err.detail).toMatchObject({ reason: "E_PIN_FORBIDDEN", pin });
    }
    expect(await api.config_get({})).toMatchObject({ ok: true, res: { config: null } });
  });
});

describe("CT-08 input-only GPIOs: no output, no pull", () => {
  const outputs: [CommandName, (pin: number) => Record<string, unknown>][] = [
    ["gpio_write", (pin) => ({ pin, level: 1 })],
    ["gpio_pulse", (pin) => ({ pin })],
    ["servo_write", (pin) => ({ pin, us: 1500 })],
    ["servo_sweep", (pin) => ({ pin, from_us: 1000, to_us: 1100 })],
    ["i2c_scan", (pin) => ({ sda: pin, scl: 22 })],
    ["hx711_read", (pin) => ({ dout: 32, sck: pin })],
    ["pulse_echo", (pin) => ({ trig: pin, echo: 19 })],
  ];
  const pulls: [CommandName, (pin: number, pull: string) => Record<string, unknown>][] = [
    ["gpio_read", (pin, pull) => ({ pin, pull })],
    ["wait_edge", (pin, pull) => ({ pin, pull, edge: "both" })],
    ["count_pulses", (pin, pull) => ({ pin, pull })],
  ];
  it("output use gives E_PIN_INPUT_ONLY", async () => {
    const { client, sim } = await rig();
    for (const pin of INPUT_ONLY) for (const [cmd, make] of outputs) {
      expect(errorCode((await client.rawRequest(cmd, make(pin))) as never), `${cmd} ${pin}`).toBe("E_PIN_INPUT_ONLY");
    }
    expect(sim.driveLog).toEqual([]);
  });
  it("any pull gives E_NO_INTERNAL_PULL", async () => {
    const { client } = await rig();
    for (const pin of INPUT_ONLY) {
      for (const pull of ["up", "down"]) for (const [cmd, make] of pulls) {
        expect(errorCode((await client.rawRequest(cmd, make(pin, pull))) as never), `${cmd} ${pin} ${pull}`).toBe("E_NO_INTERNAL_PULL");
      }
      expect(errorCode((await client.rawRequest("line_probe", { pin })) as never)).toBe("E_NO_INTERNAL_PULL");
    }
  });
  it("plain input use is allowed", async () => {
    const { api } = await rig();
    for (const pin of INPUT_ONLY) expect((await api.gpio_read({ pin })).ok).toBe(true);
  });
});

describe("CT-09 strapping GPIOs", () => {
  it("refused without allow_strapping, allowed with it", async () => {
    const { client } = await rig();
    for (const pin of STRAPPING) {
      expect(errorCode((await client.rawRequest("gpio_read", { pin })) as never)).toBe("E_PIN_STRAPPING");
      expect(errorCode((await client.rawRequest("gpio_write", { pin, level: 0 })) as never)).toBe("E_PIN_STRAPPING");
      expect((await client.rawRequest("gpio_read", { pin, allow_strapping: true })).ok).toBe(true);
    }
  });
  it("always refused in config_set, override or not", async () => {
    const { client, api } = await rig();
    for (const pin of STRAPPING) {
      const cfg = { plan_hash: "h", devices: [{ ref: "SW1", driver: "digital-in", pins: { signal: pin } }] };
      for (const extra of [{}, { allow_strapping: true }]) {
        const r = await client.rawRequest("config_set", { config: cfg, ...extra });
        expect(errorCode(r as never)).toBe("E_CONFIG_INVALID");
        if (!r.ok && r.kind === "error") expect(r.err.detail).toMatchObject({ reason: "E_PIN_STRAPPING" });
      }
    }
    expect(await api.config_get({})).toMatchObject({ res: { config: null } });
  });
});

describe("CT-10 safe state after every command", () => {
  it("success, error and cancel all leave every pin released", async () => {
    const { client, sim, timers } = await rig();
    const oneShot = COMMAND_NAMES.filter((c) => !["gpio_write", "servo_write", "oled_pattern", "mode_set"].includes(c));
    for (const cmd of oneShot) {
      const p = client.rawRequest(cmd, SAMPLES[cmd]);
      timers.advance(commandMaxMs(cmd, SAMPLES[cmd]));
      await p;
      expect(sim.unsafePins, `after ${cmd}`).toEqual([]);
    }
    for (const bad of [{ pin: 1 }, { pin: 34, pull: "up" }, { pin: 2 }, { pin: 4, pull: "sideways" }]) {
      await client.rawRequest("gpio_read", bad);
      expect(sim.unsafePins).toEqual([]);
    }
    const p = client.rawRequest("count_pulses", { pin: 27, pull: "up", window_ms: 5000 });
    timers.advance(1000);
    await client.rawRequest("cancel", {});
    await p;
    expect(sim.unsafePins).toEqual([]);
  });
  it("the timed holds release by themselves", async () => {
    const { api, sim, timers } = await rig();
    await api.gpio_write({ pin: 4, level: 1, hold_ms: 300 });
    await api.servo_write({ pin: 23, us: 1500, hold_ms: 200 });
    expect(sim.unsafePins).toEqual([4, 23]);
    timers.advance(200);
    expect(sim.unsafePins).toEqual([4]);
    timers.advance(100);
    expect(sim.unsafePins).toEqual([]);
    await api.gpio_write({ pin: 4, level: 1, hold_ms: 5000 });
    expect(await api.release_all({})).toEqual({ ok: true, res: { released: 1 } });
    expect(sim.unsafePins).toEqual([]);
  });
});

describe("CT-11 ten seconds of host silence releases held pins", () => {
  // Clarifications to v1, C-05: oled_pattern releases SDA and SCL at once; a display-off timer
  // (hold_ms > 0) is the only hold longer than 5 s, and it counts as held for this rule.
  it("sends a released event with reason host_silent", async () => {
    const { api, client, sim, timers } = await rig();
    const events: BoardEvent[] = [];
    client.on((e) => events.push(e));
    const r = await api.oled_pattern({ sda: 21, scl: 22, addresses: ["0x3c"], hold_ms: 60000 });
    expect(r).toMatchObject({ ok: true, res: { address: "0x3c", drawn: true } });
    expect(sim.unsafePins).toEqual([]);
    timers.advance(9999);
    expect(events.filter((e) => e.evt === "released")).toEqual([]);
    timers.advance(1);
    expect(events.filter((e) => e.evt === "released")).toEqual([{ evt: "released", reason: "host_silent" }]);
    expect(sim.unsafePins).toEqual([]);
    // the timer is gone: no display-off at 60 s, the picture simply stays
    timers.advance(60000);
    expect(sim.observed.oled).not.toBeNull();
  });
  it("any line from the host restarts the 10 s", async () => {
    const { api, client, timers } = await rig();
    const events: BoardEvent[] = [];
    client.on((e) => events.push(e));
    await api.oled_pattern({ sda: 21, scl: 22, addresses: ["0x3c"], hold_ms: 60000 });
    timers.advance(9000);
    await api.ping({});
    timers.advance(9000);
    expect(events.filter((e) => e.evt === "released")).toEqual([]);
    timers.advance(1000);
    expect(events.filter((e) => e.evt === "released")).toEqual([{ evt: "released", reason: "host_silent" }]);
  });
  it("with nothing held, silence sends nothing (hold_ms 0 sets no timer)", async () => {
    const { api, client, timers } = await rig();
    const events: BoardEvent[] = [];
    client.on((e) => events.push(e));
    await api.oled_pattern({ sda: 21, scl: 22, addresses: ["0x3c"], hold_ms: 0 });
    timers.advance(30000);
    expect(events.filter((e) => e.evt === "released")).toEqual([]);
  });
});

describe("CT-12 count_pulses", () => {
  const cases: [number, number][] = [[1, 3400], [10, 1030], [100, 2003], [1000, 1503], [10000, 500]];
  for (const [hz, window_ms] of cases) {
    it(`counts a ${hz} Hz train exactly`, async () => {
      const { api, sim, timers } = await rig();
      sim.setTie(27, { type: "pulse_train", hz });
      const T = 1e6 / hz;
      const expected = Math.floor((window_ms * 1000 - T / 2) / T) + 1;
      const p = api.count_pulses({ pin: 27, pull: "up", edge: "falling", window_ms, glitch_us: 50 });
      timers.advance(window_ms);
      const r = await p;
      expect(r.ok && r.res.count).toBe(expected);
      if (r.ok) {
        expect(r.res.elapsed_ms).toBe(window_ms);
        expect(r.res.overflow).toBe(false);
        expect(r.res.hz).toBeCloseTo(Math.round(((expected * 1000) / window_ms) * 10) / 10, 5);
        if (expected > 1) expect(r.res.period_us!.avg).toBeCloseTo(T, -1);
      }
    });
  }
  it("rejects injected glitches with glitch_us, counts them without it", async () => {
    const { api, sim, timers } = await rig();
    sim.setTie(27, { type: "pulse_train", hz: 100, glitches: { count: 5, offset_us: 20 } });
    const run = async (glitch_us: number) => {
      const p = api.count_pulses({ pin: 27, pull: "up", window_ms: 1003, glitch_us });
      timers.advance(1003);
      const r = await p;
      if (!r.ok) throw new Error("count_pulses failed");
      return r.res;
    };
    const filtered = await run(100);
    expect(filtered.count).toBe(100);
    expect(filtered.rejected).toBe(5);
    const raw = await run(10);
    expect(raw.count).toBe(105);
    expect(raw.rejected).toBe(0);
  });
  it("reports stuck high, stuck low, and overflow", async () => {
    const { api, sim, timers } = await rig();
    const run = async (params: Parameters<typeof api.count_pulses>[0]) => {
      const p = api.count_pulses(params);
      timers.advance(params.window_ms ?? 2000);
      const r = await p;
      if (!r.ok) throw new Error("count_pulses failed");
      return r.res;
    };
    sim.setTie(27, { type: "open" });
    expect(await run({ pin: 27, pull: "up", window_ms: 100 })).toMatchObject({ count: 0, stuck: "high", level_start: 1, level_end: 1, period_us: null });
    expect(await run({ pin: 27, pull: "down", window_ms: 100 })).toMatchObject({ count: 0, stuck: "low" });
    sim.setTie(27, { type: "ground" });
    expect(await run({ pin: 27, pull: "up", window_ms: 100 })).toMatchObject({ count: 0, stuck: "low" });
    sim.setTie(27, { type: "pulse_train", hz: 200_000 });
    expect(await run({ pin: 27, pull: "none", window_ms: 100 })).toMatchObject({ overflow: true, period_us: null });
  });
  it("stop_after ends early and progress events carry the command id", async () => {
    const { client, sim, timers } = await rig();
    sim.setTie(27, { type: "pulse_train", hz: 100 });
    const progress: BoardEvent[] = [];
    const p = client.request("count_pulses", { pin: 27, pull: "up", window_ms: 2000, progress_ms: 100, stop_after: 30 }, { onEvent: (e) => progress.push(e) });
    timers.advance(2000);
    const r = await p;
    expect(r.ok && r.res.count).toBe(30);
    expect(r.ok && r.res.elapsed_ms).toBeLessThan(400);
    expect(progress.length).toBeGreaterThan(0);
    expect(progress.every((e) => e.evt === "pulses" && typeof (e as { id?: number }).id === "number")).toBe(true);
  });
});

describe("CT-13 count_pulses pull on an input-only GPIO", () => {
  it("pull up gives E_NO_INTERNAL_PULL, pull none works", async () => {
    const { api } = await rig();
    expect(errorCode((await api.count_pulses({ pin: 34, pull: "up" })) as never)).toBe("E_NO_INTERNAL_PULL");
    expect(errorCode((await api.count_pulses({ pin: 34, pull: "down" })) as never)).toBe("E_NO_INTERNAL_PULL");
    const p = api.count_pulses({ pin: 34, pull: "none", window_ms: 10 });
    expect(p).toBeInstanceOf(Promise);
  });
});

describe("CT-14 hx711_read", () => {
  it("not ready is ok:true with ready:false", async () => {
    const world = sampleWorld();
    world.hx711!.ready = false;
    const { api, timers } = await connectedRig({ world });
    const p = api.hx711_read({ dout: 32, sck: 33, ready_timeout_ms: 300 });
    timers.advance(300);
    const r = await p;
    expect(r).toMatchObject({ ok: true, res: { ready: false, ready_ms: null, samples: [] } });
  });
  it("ready returns samples and flags", async () => {
    const { api, timers } = await rig();
    const p = api.hx711_read({ dout: 32, sck: 33, samples: 8 });
    timers.advance(commandMaxMs("hx711_read", { samples: 8 }));
    const r = await p;
    expect(r.ok && r.res.samples).toHaveLength(8);
    expect(r.ok && r.res.saturated).toBe(false);
  });
});

describe("CT-15 config_set is all or nothing", () => {
  it("any invalid field stores nothing and keeps the old config", async () => {
    const { client, api } = await rig();
    expect((await api.config_set({ config: VALID_CONFIG })).ok).toBe(true);
    const mutations: ((c: Record<string, unknown>) => void)[] = [
      (c) => delete c.plan_hash,
      (c) => { c.devices = "nope"; },
      (c) => { (c.devices as Record<string, unknown>[])[0]!.driver = "teleporter"; },
      (c) => { (c.devices as Record<string, unknown>[])[0]!.pins = {}; },
      (c) => { (c.devices as Record<string, unknown>[])[1]!.pins = { signal: 34 }; },
      (c) => { (c.devices as Record<string, unknown>[])[1]!.ref = "U1"; },
      (c) => { (c.rules as Record<string, unknown>[])[0]!.when = { reading: "NOPE.x", op: "lt", value: 1 }; },
      (c) => { ((c.rules as { then: { target: string }[] }[])[0]!.then[0]!).target = "GHOST"; },
      (c) => { c.rules = Array.from({ length: 9 }, () => (VALID_CONFIG.rules as unknown[])[0]); },
      (c) => { c.display = [{}, {}, {}]; },
    ];
    for (const [i, mutate] of mutations.entries()) {
      const c = JSON.parse(JSON.stringify(VALID_CONFIG)) as Record<string, unknown>;
      c.plan_hash = "sha256:NEW";
      mutate(c);
      const r = await client.rawRequest("config_set", { config: c });
      expect(errorCode(r as never), `mutation ${i}`).toBe("E_CONFIG_INVALID");
      if (!r.ok && r.kind === "error") expect(r.err.detail).toHaveProperty("path");
    }
    const got = await api.config_get({});
    // C-02: the stored config's identity, not its body.
    expect(got.ok && got.res.config).toEqual({ plan_hash: "sha256:abc", rev: "A", title: "Plant alarm", sample_ms: 1000, bytes: Buffer.byteLength(JSON.stringify(VALID_CONFIG)) });
  });
  it("config_set is refused in run mode", async () => {
    const { api } = await rig();
    await api.config_set({ config: VALID_CONFIG });
    await api.mode_set({ mode: "run" });
    expect(errorCode((await api.config_set({ config: VALID_CONFIG })) as never)).toBe("E_WRONG_MODE");
    expect(errorCode((await api.gpio_read({ pin: 4 })) as never)).toBe("E_WRONG_MODE");
    expect((await api.config_get({})).ok).toBe(true);
    expect(errorCode((await api.mode_set({ mode: "run" })) as never)).toBeNull();
  });
  it("mode_set run with no config is E_NO_CONFIG", async () => {
    const { api } = await rig();
    expect(errorCode((await api.mode_set({ mode: "run" })) as never)).toBe("E_NO_CONFIG");
  });
});

describe("CT-16 pins_echo equals the pins that were sent", () => {
  it("echoes every device pin, in order", async () => {
    const { api } = await rig();
    const r = await api.config_set({ config: VALID_CONFIG });
    const expected: PinEcho[] = VALID_CONFIG.devices.flatMap((d) => Object.entries(d.pins).map(([role, gpio]) => ({ ref: d.ref, role, gpio })));
    expect(r.ok && r.res.pins_echo).toEqual(expected);
    expect(r.ok && r.res.plan_hash).toBe("sha256:abc");
    const got = await api.config_get({});
    expect(got.ok && got.res.pins_echo).toEqual(expected);
  });
});

describe("CT-17 host refuses run mode when the echo or the hash differ from the build (P14)", () => {
  // deployAndRun takes a gate ledger since spec firmware-and-bridge task 5.1; these cases have every gate passed.
  const GREEN = { allPassed: () => true };
  const expectedPins: PinEcho[] = VALID_CONFIG.devices.flatMap((d) => Object.entries(d.pins).map(([role, gpio]) => ({ ref: d.ref, role, gpio })));
  it("goes to run mode when everything matches", async () => {
    const { api, sim } = await rig();
    expect(await deployAndRun(api, VALID_CONFIG, { plan_hash: "sha256:abc", pins: expectedPins }, GREEN)).toEqual({ status: "running" });
    expect(sim.currentMode).toBe("run");
  });
  it("a different pin map: config_clear, stay in test mode, blocker", async () => {
    const { api, sim } = await rig();
    const wrong = expectedPins.map((e) => (e.ref === "LED1" ? { ...e, gpio: 25 } : e));
    const out = await deployAndRun(api, VALID_CONFIG, { plan_hash: "sha256:abc", pins: wrong }, GREEN);
    expect(out).toMatchObject({ status: "blocked", reason: "pin_sync", cleared: true });
    expect(sim.currentMode).toBe("test");
    expect(sim.storedConfig).toBeNull();
  });
  it("a different plan hash blocks too", async () => {
    const { api, sim } = await rig();
    const out = await deployAndRun(api, VALID_CONFIG, { plan_hash: "sha256:other", pins: expectedPins }, GREEN);
    expect(out).toMatchObject({ status: "blocked", reason: "pin_sync" });
    expect(sim.currentMode).toBe("test");
  });
});

describe("CT-18 protocol major mismatch", () => {
  it("reports the mismatch with both versions", async () => {
    const timers = new ManualTimers();
    const sim = new SimFirmware({ timers, proto: PROTO_MAJOR + 1 });
    const client = new BridgeClient(sim, { timers });
    const c = client.connect();
    sim.powerOn();
    timers.advance(100);
    expect(await c).toMatchObject({ status: "proto_mismatch", boardProto: PROTO_MAJOR + 1, hostProto: PROTO_MAJOR });
  });
  it("the typed API sends nothing at all", async () => {
    const timers = new ManualTimers();
    const sim = new SimFirmware({ timers, proto: 2 });
    const sent: string[] = [];
    const client = new BridgeClient({ send: (l) => { sent.push(l); return sim.send(l); }, onLine: (h) => sim.onLine(h), onClose: (h) => sim.onClose(h), close: () => sim.close() }, { timers });
    const c = client.connect();
    sim.powerOn();
    timers.advance(100);
    await c;
    const api = commandApi(client);
    sent.length = 0;
    for (const cmd of COMMAND_NAMES.filter((n) => !["hello", "ping", "cancel"].includes(n))) {
      await expect((api[cmd] as (p: unknown) => Promise<unknown>)(SAMPLES[cmd])).rejects.toMatchObject({ kind: "proto_mismatch" });
    }
    expect(sent).toEqual([]);
  });
});

describe("CT-19 brownout during servo_sweep is a result", () => {
  it("becomes a reset reply with the brownout reason, and the link stays up", async () => {
    const world = sampleWorld();
    world.brownoutOnServo = true;
    const { api, client, timers, sim } = await connectedRig({ world });
    const p = api.servo_sweep({ pin: 23, from_us: 1000, to_us: 2000, step_us: 50, step_ms: 20 });
    timers.advance(500);
    const r = await p;
    expect(r).toMatchObject({ ok: false, kind: "reset", boot: { evt: "boot", reset_reason: "brownout" } });
    expect(servoBrownout(r)).toBe(true);
    expect(client.isOpen).toBe(true);
    expect(sim.unsafePins).toEqual([]);
    expect((await api.ping({})).ok).toBe(true);
  });
  it("without the brownout the sweep completes", async () => {
    const { api, timers } = await rig();
    const p = api.servo_sweep({ pin: 23, from_us: 1000, to_us: 1100, step_us: 50, step_ms: 20 });
    timers.advance(1000);
    expect(await p).toEqual({ ok: true, res: { steps: 6, done: true } });
  });
});

describe("CT-20 a reset during config_set never leaves a half config", () => {
  for (const stage of ["before-commit", "after-commit"] as const) {
    it(`power lost ${stage}`, async () => {
      const { api, sim, timers } = await rig();
      const oldCfg = { ...VALID_CONFIG, plan_hash: "sha256:OLD" };
      const newCfg = { ...VALID_CONFIG, plan_hash: "sha256:NEW" };
      await api.config_set({ config: oldCfg });
      sim.failNextConfigWrite = stage;
      const p = api.config_set({ config: newCfg });
      timers.advance(100);
      expect(await p).toMatchObject({ ok: false, kind: "reset" });
      const got = await api.config_get({});
      const hash = got.ok ? got.res.config?.plan_hash : "unreadable";
      expect(["sha256:OLD", "sha256:NEW"]).toContain(hash);
      expect(hash).toBe(stage === "before-commit" ? "sha256:OLD" : "sha256:NEW");
      expect(got.ok && got.res.pins_echo.length).toBe(VALID_CONFIG.devices.length);
    });
  }
});

describe("CT-21 run mode drives outputs inactive first, and on a silent device", () => {
  const cfg: RunConfig = {
    plan_hash: "h",
    sample_ms: 1000,
    devices: [
      // C-06: an uncalibrated percentage is null, so the rule reads the voltage itself.
      { ref: "U1", driver: "adc", pins: { signal: 34 }, readings: ["moisture_mv"] },
      { ref: "LED1", driver: "digital-out", pins: { signal: 26 }, opts: { active: "high" } },
      { ref: "BZ1", driver: "digital-out", pins: { signal: 25 }, opts: { active: "low" } },
    ],
    rules: [{ when: { reading: "U1.moisture_mv", op: "lt", value: 1000 }, then: [{ target: "LED1", action: "on" }, { target: "BZ1", action: "on" }], otherwise: [{ target: "LED1", action: "off" }, { target: "BZ1", action: "off" }] }],
  };
  it("every output is at its inactive level before the first sample", async () => {
    const { api, sim, timers } = await rig();
    sim.setTie(34, { type: "voltage", mv: 500 });
    await api.config_set({ config: cfg });
    await api.mode_set({ mode: "run" });
    expect(sim.drivenLevel(26)).toBe(0); // active high -> inactive 0
    expect(sim.drivenLevel(25)).toBe(1); // active low -> inactive 1
    timers.advance(1000);
    expect(sim.drivenLevel(26)).toBe(1);
    expect(sim.drivenLevel(25)).toBe(0);
  });
  it("a silent device gives one fault event, null readings, and inactive outputs", async () => {
    const { api, client, sim, timers } = await rig();
    sim.setTie(34, { type: "voltage", mv: 500 });
    const events: BoardEvent[] = [];
    client.on((e) => events.push(e));
    await api.config_set({ config: cfg });
    await api.mode_set({ mode: "run" });
    timers.advance(1000);
    expect(sim.drivenLevel(26)).toBe(1);
    sim.world.silentDevices = ["U1"];
    timers.advance(1000);
    timers.advance(1000);
    expect(events.filter((e) => e.evt === "fault")).toEqual([{ evt: "fault", t_ms: 2000, ref: "U1", code: "E_DEVICE_SILENT" }]);
    expect(sim.drivenLevel(26)).toBe(0);
    expect(sim.drivenLevel(25)).toBe(1);
    const readings = events.filter((e) => e.evt === "reading");
    expect((readings.at(-1) as { values: Record<string, unknown> }).values["U1.moisture_mv"]).toBeNull();
    // F-08: the rule's state becomes unknown, reported as false with unknown:true
    expect(events.filter((e) => e.evt === "rule").at(-1)).toMatchObject({ state: false, unknown: true });
  });
  it("a stored config with autostart starts in run mode after a reset", async () => {
    const { api, sim, timers, client } = await rig();
    await api.config_set({ config: cfg, autostart: true });
    const boots: BoardEvent[] = [];
    client.on((e) => { if (e.evt === "boot") boots.push(e); });
    sim.reset("external");
    timers.advance(100);
    expect(boots).toMatchObject([{ mode: "run", reset_reason: "external" }]);
    expect(sim.drivenLevel(26)).toBe(0);
  });
});

describe("CT-22 every self_test.command of every part card is in caps", () => {
  const dir = resolve(__dirname, "../../data/parts");
  const commands = new Set<string>();
  const walk = (o: unknown): void => {
    if (Array.isArray(o)) o.forEach(walk);
    else if (o !== null && typeof o === "object") {
      const rec = o as Record<string, unknown>;
      const st = rec.self_test as { command?: unknown } | null | undefined;
      if (st != null && typeof st.command === "string") commands.add(st.command);
      Object.values(rec).forEach(walk);
    }
  };
  for (const f of readdirSync(dir).filter((n) => n.endsWith(".json"))) walk(JSON.parse(readFileSync(resolve(dir, f), "utf8")));
  it("finds self-test commands on the cards", () => {
    expect(commands.size).toBeGreaterThanOrEqual(8);
  });
  it("hello caps contains every one of them", async () => {
    const { outcome } = await rig();
    if (outcome.status !== "ready") throw new Error("not ready");
    for (const c of commands) expect(outcome.caps, c).toContain(c);
    expect([...outcome.caps].sort()).toEqual([...COMMAND_NAMES].sort());
  });
});

describe("pin policy comes from the board profile and matches contract section 6", () => {
  it("classes", async () => {
    const { sim } = await rig();
    expect(sim.policy.list("input_only")).toEqual(INPUT_ONLY.sort((a, b) => a - b));
    expect(sim.policy.list("strapping")).toEqual([2, 5, 12, 15]);
    expect(sim.policy.list("general")).toEqual(GENERAL);
    for (const p of FORBIDDEN) expect(sim.policy.classOf(p)).toBe("forbidden");
  });
});

describe("the contract's other mechanics", () => {
  it("wait_edge sees the virtual button press", async () => {
    const { api, sim, timers } = await rig();
    const p = api.wait_edge({ pin: 27, pull: "up", edge: "falling", timeout_ms: 2000 });
    timers.advance(300);
    sim.pressButton(27);
    timers.advance(500);
    expect(await p).toMatchObject({ ok: true, res: { idle_level: 1, edge_seen: true, t_ms: 300, edge_count: 1 } });
  });
  it("wait_edge times out without an edge", async () => {
    const { api, timers } = await rig();
    const p = api.wait_edge({ pin: 27, pull: "up", edge: "falling", timeout_ms: 200 });
    timers.advance(200);
    expect(await p).toMatchObject({ ok: true, res: { edge_seen: false, t_ms: null, edge_count: 0 } });
  });
  it("i2c: scan, id, bus faults", async () => {
    const world = sampleWorld();
    const { api } = await connectedRig({ world });
    expect(await api.i2c_scan({ sda: 21, scl: 22 })).toEqual({ ok: true, res: { found: ["0x3c", "0x76"], bus: "ok" } });
    expect(await api.i2c_id({ sda: 21, scl: 22, addresses: ["0x77", "0x76"], reg: "0xd0" })).toEqual({ ok: true, res: { bus: "ok", found: ["0x76"], address: "0x76", data: ["0x60"] } });
    expect(await api.i2c_scan({ sda: 16, scl: 17 })).toMatchObject({ res: { found: [], bus: "no_pullups" } });
    expect(await api.i2c_scan({ sda: 21, scl: 21 }).then((r) => errorCode(r as never))).toBe("E_BAD_PARAM");
    world.i2c!.stuck = "sda_low";
    expect(await api.i2c_scan({ sda: 21, scl: 22 })).toMatchObject({ res: { found: [], bus: "sda_low" } });
  });
  it("short_scan finds a short and a stuck line", async () => {
    const world = sampleWorld();
    world.shorts = [[13, 14]];
    world.ties[16] = { type: "ground" };
    const { api } = await connectedRig({ world });
    expect(await api.short_scan({ pins: [13, 14, 16, 17] })).toEqual({ ok: true, res: { shorts: [[13, 14]], stuck_low: [16], stuck_high: [] } });
  });
  it("gpio_read follows the virtual button; line_probe tells floating from pulled", async () => {
    const { api, sim } = await rig();
    expect(await api.gpio_read({ pin: 27, pull: "up" })).toMatchObject({ res: { level: 1 } });
    sim.pressButton(27);
    expect(await api.gpio_read({ pin: 27, pull: "up" })).toMatchObject({ res: { level: 0 } });
    expect(await api.line_probe({ pin: 14 })).toMatchObject({ res: { state: "floating" } });
    sim.setTie(14, { type: "external_pullup" });
    expect(await api.line_probe({ pin: 14 })).toMatchObject({ res: { state: "pulled_or_driven_high" } });
  });
  it("adc_read, pulse_echo, cal_set and read_now", async () => {
    const { api, timers, sim } = await rig();
    sim.setTie(32, { type: "voltage", mv: 1200 });
    expect(await api.adc_read({ pin: 32, samples: 4 })).toMatchObject({ res: { clipped: false } });
    const echo = api.pulse_echo({ trig: 18, echo: 19, repeats: 2 });
    timers.advance(400);
    expect(await echo).toMatchObject({ res: { valid: 2, echo_idle_level: 0 } });
    await api.config_set({ config: VALID_CONFIG });
    const now = await api.read_now({ refs: ["U1", "SW1"] });
    expect(now.ok && Object.keys(now.res.values).sort()).toEqual(["SW1.pressed", "U1.moisture_mv", "U1.moisture_pct"]);
    expect(now.ok && now.res.values["U1.moisture_mv"]).toBe(1200);
    expect(now.ok && now.res.values["U1.moisture_pct"]).toBeNull(); // C-06: no calibration, no percentage
    // C-06: tare-and-scale is for an hx711; an adc takes a two-point calibration, and _mv stays raw.
    expect(await api.cal_set({ ref: "U1", kind: "tare-and-scale", offset: 200, scale: 2 })).toMatchObject({ ok: false, err: { code: "E_BAD_PARAM", detail: { param: "kind", reason: "driver" } } });
    await api.cal_set({ ref: "U1", kind: "two-point", raw_lo: 0, raw_hi: 2000, out_lo: 0, out_hi: 100 });
    const cal = await api.read_now({ refs: ["U1"] });
    expect(cal.ok && cal.res.values).toEqual({ "U1.moisture_mv": 1200, "U1.moisture_pct": 60 });
    expect(errorCode((await api.read_now({ refs: ["ZZ"] })) as never)).toBe("E_BAD_PARAM");
  });
  it("bad requests get the contract's error codes", async () => {
    const { client, sim } = await rig();
    expect(errorCode((await client.rawRequest("fly_to_moon", {})) as never)).toBe("E_UNKNOWN_CMD");
    expect(errorCode((await client.rawRequest("gpio_write", { pin: 4, level: 2 })) as never)).toBe("E_BAD_PARAM");
    expect(errorCode((await client.rawRequest("adc_read", { pin: 23 })) as never)).toBe("E_BAD_PARAM");
    const lines: string[] = [];
    sim.onLine((l) => lines.push(l));
    await sim.send("this is not json");
    await sim.send("");
    expect(lines.map((l) => JSON.parse(l))).toEqual([{ id: null, ok: false, err: { code: "E_BAD_JSON", msg: expect.any(String), detail: {} } }]);
  });
});
