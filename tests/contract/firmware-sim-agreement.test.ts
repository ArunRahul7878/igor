/**
 * Contract: the simulator answers the firmware's scripted session the way the real firmware core
 * did (Clarifications to v1: "both sides agree, with identical behaviour").
 *
 * firmware/test/transcript.generated.json holds every request the native test sent and every line
 * the firmware core answered (test_transcript.cpp). Here the same requests go to `SimFirmware`
 * with an equivalent simulated world, and each response is compared:
 *
 * - errors: the same `code` and the same `detail` (for E_BAD_PARAM: the same `param`);
 * - results: deep equality, except the fields named in SHAPE_ONLY, which depend on noise, the
 *   phase of a pulse train or a clock (there only the set of result keys must match);
 * - run-mode events: the same events, ignoring `t_ms`.
 *
 * `msg` is never compared: the host builds text from `err.code` only.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

import { SimFirmware } from "../../src/bridge/sim-firmware";
import type { SimWorld } from "../../src/bridge/sim-world";
import { emptyWorld } from "../../src/bridge/sim-world";
import { ManualTimers } from "../helpers/manual-timers";

interface Entry { request: string; lines: string[] }
type Line = { id?: number | null; ok?: boolean; res?: Record<string, unknown>; err?: { code: string; detail?: Record<string, unknown> }; evt?: string } & Record<string, unknown>;

const transcript = JSON.parse(readFileSync(resolve(__dirname, "../../firmware/test/transcript.generated.json"), "utf8")) as { entries: Entry[] };

/** The world of test_transcript.cpp, `world(Bench&)`, in simulator terms. */
function transcriptWorld(): SimWorld {
  return {
    ...emptyWorld(),
    adcNoiseMv: 0,
    ties: { 34: { type: "voltage", mv: 1800 }, 27: { type: "pulse_train", hz: 50, phase_us: 5000 } },
    shorts: [[13, 14]],
    i2c: {
      sda: 21,
      scl: 22,
      externalPullups: true,
      devices: [
        { address: "0x3c", regs: {} },
        { address: "0x76", regs: { "0xd0": [0x60] } },
        { address: "0x68", regs: { "0x75": [0x68], "0x3b": [0x40], "0x3c": [0x00], "0x6b": [0x00] } },
      ],
    },
    hx711: { dout: 19, sck: 18, ready: true, ready_ms: 0, baseline: -5000, noise_pp: 5, saturate: false, samples_per_s: 10 },
    echo: { trig: 16, echo: 17, echo_us: 1160, jitter_us: 0, stuck_high: false },
  };
}

/**
 * Result fields that depend on the fake board's noise, pulse-train phase or clock. Each entry is
 * a modelling difference of the two test worlds, not of the protocol.
 */
const SHAPE_ONLY: Record<string, string> = {
  hx711_read: "sample values come from each side's own noise model; a floating DOUT reads low on the fake HAL",
  wait_edge: "edge times depend on the pulse train's phase",
  count_pulses: "counts and times depend on the pulse train's phase",
};
/** Clocks, chip identity, and SW1 (on GPIO27, which carries the 50 Hz pulse train: its level depends on the phase). */
const VOLATILE = new Set(["uptime_ms", "chip", "mac", "t_ms", "SW1.pressed"]);

function strip(o: unknown): unknown {
  if (Array.isArray(o)) return o.map(strip);
  if (o !== null && typeof o === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(o)) if (!VOLATILE.has(k)) out[k] = strip(v);
    return out;
  }
  return o;
}

function replay(sim: SimFirmware, timers: ManualTimers, out: Line[], request: string, maxMs = 35_000): Line | null {
  const before = out.length;
  void sim.send(request);
  let id: number | null = null;
  try {
    const o = JSON.parse(request) as { id?: unknown };
    id = typeof o.id === "number" ? o.id : null;
  } catch {
    id = null;
  }
  for (let t = 0; t <= maxMs; t += 5) {
    const hit = out.slice(before).find((l) => l.evt === undefined && (l.id === id || (id === null && l.id === null) || (l.id === null && l.err?.code === "E_BAD_PARAM")));
    if (hit !== undefined) return hit;
    timers.advance(5);
  }
  return null;
}

function responseFor(e: Entry): Line | null {
  let id: number | null = null;
  try {
    const o = JSON.parse(e.request) as { id?: unknown };
    id = typeof o.id === "number" ? o.id : null;
  } catch {
    id = null;
  }
  const lines = e.lines.map((l) => JSON.parse(l) as Line);
  return lines.find((l) => l.evt === undefined && l.id === id) ?? lines.find((l) => l.evt === undefined) ?? null;
}

function expectSame(cmd: string, fw: Line, sim: Line, label: string): void {
  expect(sim.ok, `${label}: ok`).toBe(fw.ok);
  if (fw.ok === false) {
    expect(sim.err?.code, `${label}: code`).toBe(fw.err?.code);
    const fd = fw.err?.detail ?? {};
    const sd = sim.err?.detail ?? {};
    if (fw.err?.code === "E_BAD_PARAM" || fw.err?.code === "E_BAD_JSON" || fw.err?.code === "E_CANCELLED") {
      expect(sd.param, `${label}: detail.param`).toEqual(fd.param);
      if (fw.err?.code === "E_CANCELLED") expect(Object.keys(sd).sort(), `${label}: detail keys`).toEqual(Object.keys(fd).sort());
    } else {
      expect(strip(sd), `${label}: detail`).toEqual(strip(fd));
    }
    return;
  }
  if (cmd in SHAPE_ONLY) {
    expect(Object.keys(sim.res ?? {}).sort(), `${label}: result keys (${SHAPE_ONLY[cmd]})`).toEqual(Object.keys(fw.res ?? {}).sort());
    return;
  }
  expect(strip(sim.res), `${label}: result`).toEqual(strip(fw.res));
}

function cmdOf(request: string): string {
  try {
    return String((JSON.parse(request) as { cmd?: unknown }).cmd);
  } catch {
    return "(bad json)";
  }
}

function boot(): { sim: SimFirmware; timers: ManualTimers; out: Line[] } {
  const timers = new ManualTimers();
  const sim = new SimFirmware({ timers, world: transcriptWorld(), bootDelayMs: 1 });
  const out: Line[] = [];
  sim.onLine((l) => out.push(JSON.parse(l) as Line));
  sim.powerOn();
  timers.advance(1);
  return { sim, timers, out };
}

describe("simulator vs the firmware transcript", () => {
  const entries = transcript.entries;
  const imuStart = entries.findIndex((e) => e.request.includes('"plan_hash":"imu"'));

  it("the boot event matches", () => {
    const { out } = boot();
    expect(strip(out[0])).toEqual(strip(JSON.parse(entries[0]!.lines[0]!)));
  });

  it("every request of the test-mode session gets the firmware's answer", () => {
    const { sim, timers, out } = boot();
    let compared = 0;
    for (const e of entries.slice(1, imuStart)) {
      const cmd = cmdOf(e.request);
      const fw = responseFor(e);
      if (fw === null) continue;
      if (e.request.includes('"id":47,')) {
        // The busy block: 48, 49 and 50 arrive while count_pulses 47 runs (test_transcript.cpp).
        const at = out.length;
        void sim.send(e.request);
        timers.advance(50);
        void sim.send('{"id":48,"cmd":"gpio_read","pin":21}');
        timers.advance(10);
        void sim.send('{"id":49,"cmd":"ping"}');
        timers.advance(10);
        void sim.send('{"id":50,"cmd":"cancel"}');
        const got = out.slice(at).filter((l) => l.evt === undefined);
        const want = e.lines.map((l) => JSON.parse(l) as Line);
        expect(got.map((l) => l.id)).toEqual(want.map((l) => l.id));
        for (const [i, w] of want.entries()) expectSame(i === 2 ? "count_pulses" : "-", w, got[i]!, `busy block line ${i}`);
        compared += 4;
        continue;
      }
      const got = replay(sim, timers, out, e.request);
      expect(got, `${e.request}: no answer`).not.toBeNull();
      expectSame(cmd, fw, got!, e.request.slice(0, 80));
      compared++;
      if (cmd === "oled_pattern" && e.request.includes("60000")) {
        // C-05 and CT-11: silence with the display-off timer running
        const at = out.length;
        timers.advance(10_500);
        expect(out.slice(at).map((l) => strip(l))).toEqual(e.lines.slice(1).map((l) => strip(JSON.parse(l))));
      }
      if (cmd === "mode_set" && e.request.includes('"run"') && fw.ok === true) {
        // run mode: drain what the firmware sent after the response (the first sample is immediate)
        timers.advance(1);
      }
    }
    expect(compared).toBeGreaterThan(55);
  });

  it("run mode with an i2c-generic device, init and identity check: same events, then the same fault", () => {
    const { sim, timers, out } = boot();
    const [set, run, ping] = [entries[imuStart]!, entries[imuStart + 1]!, entries[imuStart + 2]!];
    expectSame("config_set", responseFor(set)!, replay(sim, timers, out, set.request)!, "config_set imu");
    const events = (from: number) => out.slice(from).filter((l) => l.evt !== undefined).map((l) => strip(l));
    const dedupe = (xs: unknown[]) => xs.filter((x, i) => i === 0 || JSON.stringify(x) !== JSON.stringify(xs[i - 1]));
    let at = out.length;
    expectSame("mode_set", responseFor(run)!, replay(sim, timers, out, run.request)!, "mode_set run");
    timers.advance(300);
    expect(dedupe(events(at))).toEqual(dedupe(run.lines.slice(1).map((l) => strip(JSON.parse(l)))));
    // the board wrote exactly the declared init step, to the device's own address
    expect(sim.observed.i2cWrites).toEqual([{ address: "0x68", reg: "0x6b", value: "0x00" }]);
    sim.world.i2c!.devices = [];
    at = out.length;
    expectSame("ping", responseFor(ping)!, replay(sim, timers, out, ping.request)!, "ping");
    timers.advance(300);
    expect(dedupe(events(at))).toEqual(dedupe(ping.lines.slice(1).map((l) => strip(JSON.parse(l)))));
  });
});
