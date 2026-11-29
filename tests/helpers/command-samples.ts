import type { CommandName, RunConfig } from "../../src/bridge/protocol";
import type { SimWorld } from "../../src/bridge/sim-world";
import { emptyWorld } from "../../src/bridge/sim-world";

export const VALID_CONFIG: RunConfig = {
  plan_hash: "sha256:abc",
  title: "Plant alarm",
  rev: "A",
  sample_ms: 1000,
  devices: [
    { ref: "U1", driver: "adc", pins: { signal: 34 }, opts: { atten_db: 11 }, readings: ["moisture_mv", "moisture_pct"] },
    { ref: "LED1", driver: "digital-out", pins: { signal: 26 }, opts: { active: "high" } },
    { ref: "SW1", driver: "digital-in", pins: { signal: 27 }, opts: { pull: "up", active: "low" }, readings: ["pressed"] },
  ],
  rules: [
    { when: { reading: "U1.moisture_pct", op: "lt", value: 30 }, then: [{ target: "LED1", action: "on" }], otherwise: [{ target: "LED1", action: "off" }] },
  ],
  display: [],
};

/** A world with something on every bus the samples use. */
export function sampleWorld(): SimWorld {
  return {
    ...emptyWorld(),
    ties: { 27: { type: "switch_to_ground", pressed: false }, 26: { type: "led" }, 34: { type: "voltage", mv: 1200 } },
    i2c: {
      sda: 21, scl: 22, externalPullups: true,
      devices: [
        { address: "0x76", regs: { "0xd0": [0x60] } },
        { address: "0x3c", regs: {} },
      ],
    },
    hx711: { dout: 32, sck: 33, ready: true, ready_ms: 100, baseline: 1000, noise_pp: 20, saturate: false, samples_per_s: 10 },
    echo: { trig: 18, echo: 19, echo_us: 1200, jitter_us: 20, stuck_high: false },
  };
}

export type Params = Record<string, unknown>;

/** One valid request per command. */
export const SAMPLES: Record<CommandName, Params> = {
  hello: {},
  ping: {},
  cancel: {},
  release_all: {},
  mode_set: { mode: "test" },
  gpio_read: { pin: 4 },
  gpio_write: { pin: 4, level: 1, hold_ms: 100 },
  gpio_pulse: { pin: 4, count: 2, on_ms: 10, off_ms: 10 },
  line_probe: { pin: 4 },
  short_scan: { pins: [4, 13, 14] },
  adc_read: { pin: 32 },
  wait_edge: { pin: 4, pull: "up", edge: "falling", timeout_ms: 100 },
  i2c_scan: { sda: 21, scl: 22 },
  i2c_id: { sda: 21, scl: 22, addresses: ["0x76"], reg: "0xd0" },
  i2c_read: { sda: 21, scl: 22, address: "0x76", reg: "0xd0", len: 1 },
  oled_pattern: { sda: 21, scl: 22, addresses: ["0x3c"], hold_ms: 100 },
  hx711_read: { dout: 32, sck: 33, samples: 5 },
  pulse_echo: { trig: 18, echo: 19, repeats: 3 },
  count_pulses: { pin: 27, pull: "up", window_ms: 100 },
  servo_write: { pin: 23, us: 1500, hold_ms: 100 },
  servo_sweep: { pin: 23, from_us: 1000, to_us: 1100 },
  config_set: { config: VALID_CONFIG },
  config_get: {},
  config_clear: {},
  read_now: {},
  cal_set: { ref: "U1", kind: "two-point", raw_lo: 0, raw_hi: 2000, out_lo: 0, out_hi: 100 },
};

const PIN_KEYS = ["pin", "sda", "scl", "dout", "sck", "trig", "echo"];

/** Variants of a sample with `pin` in each pin slot in turn. Empty for commands without pins. */
export function pinVariants(cmd: CommandName, pin: number): { slot: string; params: Params }[] {
  const base = SAMPLES[cmd];
  const out: { slot: string; params: Params }[] = [];
  for (const k of PIN_KEYS) if (k in base) out.push({ slot: k, params: { ...base, [k]: pin } });
  if (Array.isArray(base.pins)) {
    (base.pins as number[]).forEach((_, i) => out.push({ slot: `pins[${i}]`, params: { ...base, pins: (base.pins as number[]).map((p, j) => (j === i ? pin : p)) } }));
  }
  return out;
}
