/**
 * P14, pin sync: config_set always echoes exactly the pins it was given, and
 * the host's comparison catches any difference.
 */
import fc from "fast-check";
import { describe, expect, it } from "vitest";

import { comparePinSync, diffPinEcho } from "../../src/bridge/pin-sync";
import type { PinEcho } from "../../src/bridge/protocol";
import { connectedRig } from "../helpers/bridge-rig";
import { arbValidConfig, arbWildConfig } from "./arbitraries/bridge";
import { fcParams } from "./helpers/fc-config";

describe("P14: pin sync (property)", () => {
  it("config_set echoes exactly the pins it was given, and plan_hash", async () => {
    await fc.assert(
      fc.asyncProperty(arbValidConfig, async ({ config, pins }) => {
        const { api } = await connectedRig();
        const r = await api.config_set({ config });
        expect(r.ok).toBe(true);
        if (!r.ok) return;
        expect(r.res.pins_echo).toEqual(pins);
        expect(r.res.plan_hash).toBe(config.plan_hash);
        expect(comparePinSync({ plan_hash: config.plan_hash, pins }, r.res.pins_echo, r.res.plan_hash)).toEqual([]);
        const got = await api.config_get({});
        expect(got.ok && got.res.pins_echo).toEqual(pins);
        // C-02: config_get returns the stored config's identity, not its body.
        expect(got.ok && got.res.config).toEqual({ plan_hash: config.plan_hash, rev: config.rev, title: config.title === "" ? null : config.title, sample_ms: config.sample_ms, bytes: new TextEncoder().encode(JSON.stringify(config)).length });
      }),
      fcParams(),
    );
  });

  it("any single changed pin, missing entry or hash is reported", async () => {
    await fc.assert(
      fc.asyncProperty(arbValidConfig, fc.nat(), fc.integer({ min: 1, max: 30 }), async ({ config, pins }, pick, delta) => {
        if (pins.length === 0) return;
        const { api } = await connectedRig();
        const r = await api.config_set({ config });
        if (!r.ok) throw new Error("valid config refused");
        const i = pick % pins.length;
        const changed: PinEcho[] = pins.map((p, j) => (j === i ? { ...p, gpio: p.gpio + delta } : p));
        expect(diffPinEcho(changed, r.res.pins_echo).length).toBeGreaterThan(0);
        expect(diffPinEcho(pins.filter((_, j) => j !== i), r.res.pins_echo).length).toBeGreaterThan(0);
        expect(comparePinSync({ plan_hash: config.plan_hash + "x", pins }, r.res.pins_echo, r.res.plan_hash).length).toBeGreaterThan(0);
      }),
      fcParams(),
    );
  });

  it("whatever config_set answers, a refusal stores nothing and an acceptance echoes what was parsed", async () => {
    await fc.assert(
      fc.asyncProperty(arbWildConfig, async (config) => {
        const { api } = await connectedRig();
        const r = await api.config_set({ config: config as never });
        const got = await api.config_get({});
        if (!got.ok) throw new Error("config_get failed");
        if (r.ok) {
          const sent = (config.devices as { ref: string; pins: Record<string, number> }[]).flatMap((d) => Object.entries(d.pins).map(([role, gpio]) => ({ ref: d.ref, role, gpio })));
          expect(r.res.pins_echo).toEqual(sent);
          expect(got.res.pins_echo).toEqual(sent);
        } else {
          expect(got.res.config).toBeNull();
          expect(got.res.pins_echo).toEqual([]);
        }
      }),
      fcParams(),
    );
  });
});
