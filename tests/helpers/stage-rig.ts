/**
 * Test rig for the stage runner (spec firmware-and-bridge group 4): a simulator
 * on manual time, a recording CommandApi in front of it, a person who answers
 * from a script, and a driver that advances simulated time until the runner ends.
 */
import type { CommandApi } from "../../src/bridge/client";
import { PROTO_MAJOR, COMMAND_NAMES } from "../../src/bridge/protocol";
import type { CommandName } from "../../src/bridge/protocol";
import { FW_VERSION } from "../../src/bridge/sim-firmware";
import type { SimOptions } from "../../src/bridge/sim-firmware";
import type { PersonAnswer, PersonPrompt, StageCheckEnv } from "../../src/bridge/stage-runner";
import { connectedRig } from "./bridge-rig";
import type { ManualTimers } from "./manual-timers";

export interface Recorded {
  cmd: CommandName;
  params: unknown;
}

/** Wraps an api so every call is recorded (and optionally rewritten) before it goes through. */
export function recording(api: CommandApi, rewrite?: (cmd: CommandName, reply: unknown) => unknown, before?: (cmd: CommandName) => void): { api: CommandApi; calls: Recorded[] } {
  const calls: Recorded[] = [];
  const out: Record<string, unknown> = {};
  for (const name of COMMAND_NAMES) {
    out[name] = async (params: unknown, opts?: unknown) => {
      calls.push({ cmd: name, params });
      before?.(name);
      const r = await (api[name] as (p: unknown, o?: unknown) => Promise<unknown>)(params, opts);
      return rewrite ? rewrite(name, r) : r;
    };
  }
  return { api: out as CommandApi, calls };
}

export const SIM_MANIFEST = { proto: PROTO_MAJOR, fw_version: FW_VERSION };

export function env(over: Partial<StageCheckEnv> & { answer?: (p: PersonPrompt) => PersonAnswer | Promise<PersonAnswer> } = {}): StageCheckEnv {
  const { answer, ...rest } = over;
  return {
    gateStatus: () => "passed",
    unpoweredGateIds: [],
    askPerson: async (p) => (answer ? answer(p) : p.kind === "confirm" ? { kind: "yes" } : p.kind === "action" ? { kind: "done" } : { kind: "none" }),
    manifest: SIM_MANIFEST,
    cancelled: () => false,
    ...rest,
  };
}

/** Advance simulated time in small steps until the promise settles. */
export async function drive<T>(timers: ManualTimers, p: Promise<T>, maxMs = 300_000): Promise<T> {
  let settled = false;
  let value: T | undefined;
  let error: unknown;
  p.then(
    (v) => {
      settled = true;
      value = v;
    },
    (e) => {
      settled = true;
      error = e;
    },
  );
  for (let t = 0; !settled && t <= maxMs; t += 10) {
    for (let i = 0; i < 20; i++) await Promise.resolve();
    if (settled) break;
    timers.advance(10);
  }
  for (let i = 0; i < 20; i++) await Promise.resolve();
  if (!settled) throw new Error("runner did not end in simulated time");
  if (error !== undefined) throw error;
  return value as T;
}

export async function simStageRig(simOptions: SimOptions = {}) {
  const rig = await connectedRig(simOptions);
  return rig;
}
