/**
 * Pin sync (property P14, contract section 10): after `config_set` the host
 * compares the board's `pins_echo` and `plan_hash` with the build before it
 * leaves test mode, and again every time it connects to a board that reports a
 * stored config. Any difference: `config_clear`, stay in test mode, report a
 * blocker.
 */
import type { CommandApi } from "./client";
import type { JsonObject, PinEcho, RunConfig } from "./protocol";

export interface ExpectedBuild {
  plan_hash: string;
  /** The build's pin map, one entry per device pin. */
  pins: PinEcho[];
}

export type PinSyncProblem =
  | { kind: "missing"; ref: string; role: string; expected: number }
  | { kind: "unexpected"; ref: string; role: string; actual: number }
  | { kind: "wrong_gpio"; ref: string; role: string; expected: number; actual: number }
  | { kind: "plan_hash"; expected: string; actual: string | null };

/** Entry-by-entry comparison, independent of order. Empty means in sync. */
export function diffPinEcho(expected: readonly PinEcho[], actual: readonly PinEcho[]): PinSyncProblem[] {
  const key = (e: PinEcho): string => `${e.ref}\u0000${e.role}`;
  const exp = new Map(expected.map((e) => [key(e), e]));
  const act = new Map(actual.map((e) => [key(e), e]));
  const out: PinSyncProblem[] = [];
  for (const [k, e] of exp) {
    const a = act.get(k);
    if (a === undefined) out.push({ kind: "missing", ref: e.ref, role: e.role, expected: e.gpio });
    else if (a.gpio !== e.gpio) out.push({ kind: "wrong_gpio", ref: e.ref, role: e.role, expected: e.gpio, actual: a.gpio });
  }
  for (const [k, a] of act) if (!exp.has(k)) out.push({ kind: "unexpected", ref: a.ref, role: a.role, actual: a.gpio });
  if (expected.length !== actual.length && out.length === 0) {
    // Duplicate entries on one side.
    out.push({ kind: "unexpected", ref: "?", role: "?", actual: -1 });
  }
  return out;
}

export function comparePinSync(expected: ExpectedBuild, echo: readonly PinEcho[], planHash: string | null): PinSyncProblem[] {
  const out = diffPinEcho(expected.pins, echo);
  if (planHash !== expected.plan_hash) out.push({ kind: "plan_hash", expected: expected.plan_hash, actual: planHash });
  return out;
}

export type DeployOutcome =
  | { status: "running" }
  | { status: "blocked"; reason: "config_rejected"; code: string; detail?: JsonObject }
  | { status: "blocked"; reason: "pin_sync"; problems: PinSyncProblem[]; cleared: boolean }
  | { status: "blocked"; reason: "mode_refused"; code: string };

/** Store the config, compare the echo with the build, and only then enter run mode. */
export async function deployAndRun(api: CommandApi, config: RunConfig, expected: ExpectedBuild): Promise<DeployOutcome> {
  const set = await api.config_set({ config });
  if (!set.ok) {
    return set.kind === "error"
      ? { status: "blocked", reason: "config_rejected", code: set.err.code, ...(set.err.detail !== undefined ? { detail: set.err.detail } : {}) }
      : { status: "blocked", reason: "config_rejected", code: "RESET" };
  }
  const problems = comparePinSync(expected, set.res.pins_echo, set.res.plan_hash);
  if (problems.length > 0) {
    const cleared = await api.config_clear({});
    return { status: "blocked", reason: "pin_sync", problems, cleared: cleared.ok };
  }
  const mode = await api.mode_set({ mode: "run" });
  if (!mode.ok) return { status: "blocked", reason: "mode_refused", code: mode.kind === "error" ? mode.err.code : "RESET" };
  return { status: "running" };
}

/** On connect to a board that reports a stored config: compare `config_get` with the build. */
export async function verifyStoredConfig(api: CommandApi, expected: ExpectedBuild): Promise<{ inSync: boolean; problems: PinSyncProblem[] }> {
  const got = await api.config_get({});
  if (!got.ok) return { inSync: false, problems: [{ kind: "plan_hash", expected: expected.plan_hash, actual: null }] };
  const hash = typeof got.res.config?.plan_hash === "string" ? got.res.config.plan_hash : null;
  const problems = comparePinSync(expected, got.res.pins_echo, hash);
  return { inSync: problems.length === 0, problems };
}
