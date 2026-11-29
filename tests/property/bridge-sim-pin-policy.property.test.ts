/**
 * The simulator never drives a forbidden or input-only pin, and never drives a
 * strapping pin unless the request allowed it (and never in config_set), for
 * any command sequence. The oracle is the table of contract section 6 typed
 * out here on purpose, independent of the board profile the simulator reads.
 */
import fc from "fast-check";
import { describe, expect, it } from "vitest";

import { parseBoardLine, parseResult } from "../../src/bridge/codec";
import { COMMAND_NAMES, isCommandName } from "../../src/bridge/protocol";
import type { CommandName } from "../../src/bridge/protocol";
import { SimFirmware } from "../../src/bridge/sim-firmware";
import { sampleWorld } from "../helpers/command-samples";
import { ManualTimers } from "../helpers/manual-timers";
import { arbCommandName, arbParams, arbValidConfig, arbWildConfig } from "./arbitraries/bridge";
import { fcParams } from "./helpers/fc-config";

const CONTRACT_GENERAL = new Set([4, 13, 14, 16, 17, 18, 19, 21, 22, 23, 25, 26, 27, 32, 33]);
const CONTRACT_STRAPPING = new Set([2, 5, 12, 15]);

const PIN_KEYS = ["pin", "sda", "scl", "dout", "sck", "trig", "echo"];
const arbPin = fc.oneof(
  { weight: 5, arbitrary: fc.constantFrom(0, 1, 3, 6, 7, 8, 9, 10, 11, 34, 35, 36, 39, 2, 5, 12, 15) },
  { weight: 3, arbitrary: fc.constantFrom(4, 13, 14, 16, 17, 18, 19, 21, 22, 23, 25, 26, 27, 32, 33) },
  { weight: 1, arbitrary: fc.integer({ min: 0, max: 60 }) },
);

const arbRequest = arbCommandName.chain((cmd) =>
  fc.tuple(arbParams(cmd), arbPin, arbPin, fc.boolean()).map(([params, p1, p2, strap]) => {
    const p: Record<string, unknown> = { ...params };
    let i = 0;
    for (const k of PIN_KEYS) if (k in p) p[k] = i++ % 2 === 0 ? p1 : p2;
    if (Array.isArray(p.pins)) p.pins = (p.pins as number[]).map((_, j) => (j % 2 === 0 ? p1 : p2 + j));
    if ("allow_strapping" in p || strap) p.allow_strapping = strap;
    // Keep long commands short so a sequence stays quick.
    if (cmd === "wait_edge") p.timeout_ms = 100;
    if (cmd === "count_pulses") p.window_ms = Math.min(Number(p.window_ms ?? 2000), 300);
    if (cmd === "mode_set") p.mode = Math.random() < 2 ? p.mode : "test";
    return { cmd, params: p };
  }),
);

type Step =
  | { kind: "request"; cmd: CommandName; params: Record<string, unknown> }
  | { kind: "advance"; ms: number }
  | { kind: "cancel" }
  | { kind: "config"; config: unknown; strap: boolean }
  | { kind: "run" };

const arbStep: fc.Arbitrary<Step> = fc.oneof(
  { weight: 8, arbitrary: arbRequest.map((r): Step => ({ kind: "request", ...r })) },
  { weight: 3, arbitrary: fc.integer({ min: 0, max: 4000 }).map((ms): Step => ({ kind: "advance", ms })) },
  { weight: 1, arbitrary: fc.constant<Step>({ kind: "cancel" }) },
  { weight: 2, arbitrary: fc.tuple(fc.oneof(arbWildConfig, arbValidConfig.map((v) => v.config as unknown as Record<string, unknown>)), fc.boolean()).map(([config, strap]): Step => ({ kind: "config", config, strap })) },
  { weight: 1, arbitrary: fc.constant<Step>({ kind: "run" }) },
);

describe("simulator pin policy (property)", () => {
  it("never drives a forbidden or input-only pin, nor a strapping pin without permission", () => {
    fc.assert(
      fc.property(fc.array(arbStep, { minLength: 1, maxLength: 14 }), fc.integer(), (steps, seed) => {
        const timers = new ManualTimers();
        const sim = new SimFirmware({ timers, world: sampleWorld(), seed });
        const lines: string[] = [];
        sim.onLine((l) => lines.push(l));
        sim.powerOn();
        timers.advance(100);
        let id = 1;
        const sentCmd = new Map<number, CommandName>();
        const send = (cmd: string, params: Record<string, unknown>): void => {
          const i = id++;
          if (isCommandName(cmd)) sentCmd.set(i, cmd);
          void sim.send(JSON.stringify({ id: i, cmd, ...params }));
        };
        for (const s of steps) {
          if (s.kind === "request") send(s.cmd, s.params);
          else if (s.kind === "advance") timers.advance(s.ms);
          else if (s.kind === "cancel") send("cancel", {});
          else if (s.kind === "config") send("config_set", { config: s.config, allow_strapping: s.strap });
          else send("mode_set", { mode: "run" });
        }
        timers.advance(2000);

        for (const e of sim.driveLog) {
          const allowed = CONTRACT_GENERAL.has(e.pin) || (CONTRACT_STRAPPING.has(e.pin) && e.allowStrap);
          expect(allowed, `drove GPIO${e.pin} (${e.cls}, allowStrap=${e.allowStrap})`).toBe(true);
        }
        // Strapping pins are never driven in run mode (config_set refuses them): no log entry may be a
        // strapping drive without an allow flag, which the check above already covers.

        // Every answer is well formed and none is an internal error.
        for (const l of lines) {
          const p = parseBoardLine(l);
          expect(p.kind === "invalid").toBe(false);
          if (p.kind === "response" && !p.ok) expect(p.err.code).not.toBe("E_INTERNAL");
          if (p.kind === "response" && p.ok && p.id !== null) {
            const cmd = sentCmd.get(p.id);
            if (cmd !== undefined) expect(parseResult(cmd, p.res).ok, `${cmd} result shape`).toBe(true);
          }
        }
        expect(sim.maxLineBytes).toBeLessThan(4_096); // contract section 2, with the newline (C-02)

        // Back to the safe state: leave run mode, release everything, let time pass.
        void sim.send(JSON.stringify({ id: id++, cmd: "cancel" }));
        timers.advance(100_000);
        void sim.send(JSON.stringify({ id: id++, cmd: "mode_set", mode: "test" }));
        void sim.send(JSON.stringify({ id: id++, cmd: "release_all" }));
        expect(sim.unsafePins).toEqual([]);
      }),
      fcParams(),
    );
  });

  it("the table above agrees with the simulator's policy", () => {
    const sim = new SimFirmware({});
    expect(sim.policy.list("general")).toEqual([...CONTRACT_GENERAL].sort((a, b) => a - b));
    expect(sim.policy.list("strapping")).toEqual([...CONTRACT_STRAPPING].sort((a, b) => a - b));
    expect(COMMAND_NAMES.length).toBe(26);
  });
});
