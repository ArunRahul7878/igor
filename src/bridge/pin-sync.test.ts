import { describe, expect, it } from "vitest";
import { connectedRig } from "../../tests/helpers/bridge-rig";
import { VALID_CONFIG, sampleWorld } from "../../tests/helpers/command-samples";
import { recording } from "../../tests/helpers/stage-rig";
import { comparePinSync, deployAndRun, diffPinEcho, verifyStoredConfig } from "./pin-sync";
import type { PinEcho } from "./protocol";

const pins: PinEcho[] = VALID_CONFIG.devices.flatMap((d) => Object.entries(d.pins).map(([role, gpio]) => ({ ref: d.ref, role, gpio })));
const expected = { plan_hash: VALID_CONFIG.plan_hash, pins };
const GREEN = { allPassed: () => true };

describe("comparePinSync and diffPinEcho (exists: verify)", () => {
  it("empty when in sync, order does not matter; one entry per difference", () => {
    expect(comparePinSync(expected, [...pins].reverse(), expected.plan_hash)).toEqual([]);
    expect(diffPinEcho(pins, pins.map((p, i) => (i === 0 ? { ...p, gpio: p.gpio + 1 } : p)))).toEqual([{ kind: "wrong_gpio", ref: pins[0]!.ref, role: pins[0]!.role, expected: pins[0]!.gpio, actual: pins[0]!.gpio + 1 }]);
    expect(comparePinSync(expected, pins, "sha256:other")).toEqual([{ kind: "plan_hash", expected: expected.plan_hash, actual: "sha256:other" }]);
  });
});

describe("deployAndRun", () => {
  it("refuses with no call when a gate has not passed", async () => {
    const { api: raw } = await connectedRig({ world: sampleWorld() });
    const { api, calls } = recording(raw);
    expect(await deployAndRun(api, VALID_CONFIG, expected, { allPassed: () => false })).toEqual({ status: "blocked", reason: "gates_not_passed" });
    expect(calls).toEqual([]);
  });
  it("config_set (autostart true), config_get, then mode_set run", async () => {
    const { api: raw, sim } = await connectedRig({ world: sampleWorld() });
    const { api, calls } = recording(raw);
    expect(await deployAndRun(api, VALID_CONFIG, expected, GREEN)).toEqual({ status: "running" });
    expect(calls.map((c) => c.cmd)).toEqual(["config_set", "config_get", "mode_set"]);
    expect(calls[0]!.params).toMatchObject({ autostart: true });
    expect(sim.currentMode).toBe("run");
  });
  it("a config_get that differs from the config_set reply still blocks and clears", async () => {
    const { api: raw, sim } = await connectedRig({ world: sampleWorld() });
    const { api, calls } = recording(raw, (cmd, reply) => {
      const r = reply as { ok: boolean; res?: { pins_echo: PinEcho[] } };
      if (cmd === "config_get" && r.ok) r.res!.pins_echo = r.res!.pins_echo.slice(1);
      return r;
    });
    expect(await deployAndRun(api, VALID_CONFIG, expected, GREEN)).toMatchObject({ status: "blocked", reason: "pin_sync", cleared: true });
    expect(calls.map((c) => c.cmd)).toEqual(["config_set", "config_get", "config_clear"]);
    expect(sim.currentMode).toBe("test");
  });
});

describe("verifyStoredConfig", () => {
  it("in sync: no clear", async () => {
    const { api } = await connectedRig({ world: sampleWorld() });
    await api.config_set({ config: VALID_CONFIG, autostart: true });
    expect(await verifyStoredConfig(api, expected)).toEqual({ inSync: true, problems: [], cleared: false });
  });
  it("a difference sends config_clear and reports it", async () => {
    const { api, sim } = await connectedRig({ world: sampleWorld() });
    await api.config_set({ config: VALID_CONFIG, autostart: true });
    const r = await verifyStoredConfig(api, { ...expected, plan_hash: "sha256:new-plan" });
    expect(r).toMatchObject({ inSync: false, cleared: true });
    expect(sim.storedConfig).toBeNull();
  });
});
