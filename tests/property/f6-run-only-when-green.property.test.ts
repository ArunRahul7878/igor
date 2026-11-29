import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { CommandApi } from "../../src/bridge/client";
import { deployAndRun } from "../../src/bridge/pin-sync";
import type { PinEcho } from "../../src/bridge/protocol";
import { VALID_CONFIG } from "../helpers/command-samples";
import { fcParams } from "./helpers/fc-config";

// Feature: firmware-and-bridge, Property 7: F6 Run only when green
// **Validates: Requirements 12.1, 12.2, 12.6, 24.1, 24.2, 24.3, 24.4**
// Oracle: a recording CommandApi on a scripted board. "Run was sent" must hold iff every
// gate passed and both the config_set reply and config_get match the build, computed here
// with a plain comparison written apart from deployAndRun.

const pins: PinEcho[] = VALID_CONFIG.devices.flatMap((d) => Object.entries(d.pins).map(([role, gpio]) => ({ ref: d.ref, role, gpio })));
const sameEcho = (a: PinEcho[], b: PinEcho[]) => a.length === b.length && a.every((x) => b.some((y) => y.ref === x.ref && y.role === x.role && y.gpio === x.gpio));

const arbEcho: fc.Arbitrary<PinEcho[]> = fc.oneof(
  fc.constant(pins),
  fc.integer({ min: 0, max: pins.length - 1 }).chain((i) => fc.integer({ min: 0, max: 39 }).map((g) => pins.map((p, k) => (k === i ? { ...p, gpio: g } : p)))),
  fc.integer({ min: 0, max: pins.length - 1 }).map((i) => pins.filter((_, k) => k !== i)),
  fc.constant<PinEcho[]>([...pins, { ref: "ZZ9", role: "signal", gpio: 4 }]),
);
const arbHash = fc.oneof(fc.constant(VALID_CONFIG.plan_hash), fc.constant("sha256:other"));

describe("F6: run only when green", () => {
  it("mode_set run is sent iff all gates passed and both replies match the build; a differing board gets config_clear", async () => {
    await fc.assert(
      fc.asyncProperty(fc.array(fc.boolean(), { minLength: 1, maxLength: 12 }), arbEcho, arbHash, arbEcho, arbHash, async (gates, setEcho, setHash, getEcho, getHash) => {
        const calls: string[] = [];
        const replies: Record<string, unknown> = {
          config_set: { ok: true, res: { stored: true, bytes: 100, plan_hash: setHash, pins_echo: setEcho } },
          config_get: { ok: true, res: { config: { plan_hash: getHash }, autostart: true, pins_echo: getEcho } },
          config_clear: { ok: true, res: { cleared: true } },
          mode_set: { ok: true, res: { mode: "run" } },
        };
        const api = new Proxy({}, { get: (_t, name: string) => async () => { calls.push(name); return replies[name]; } }) as CommandApi;
        const out = await deployAndRun(api, VALID_CONFIG, { plan_hash: VALID_CONFIG.plan_hash, pins }, { allPassed: () => gates.every(Boolean) });
        const green = gates.every(Boolean);
        const setOk = sameEcho(setEcho, pins) && setHash === VALID_CONFIG.plan_hash;
        const getOk = sameEcho(getEcho, pins) && getHash === VALID_CONFIG.plan_hash;
        const run = green && setOk && getOk;
        expect(calls.includes("mode_set")).toBe(run);
        expect(out.status === "running").toBe(run);
        if (!green) expect(calls).toEqual([]);
        if (green && (!setOk || !getOk)) {
          expect(calls.at(-1)).toBe("config_clear");
          expect(calls).not.toContain("mode_set");
        }
      }),
      fcParams(),
    );
  });
});
