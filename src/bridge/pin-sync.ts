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
  | { status: "blocked"; reason: "gates_not_passed" }
  | { status: "blocked"; reason: "config_rejected"; code: string; detail?: JsonObject }
  | { status: "blocked"; reason: "pin_sync"; problems: PinSyncProblem[]; cleared: boolean }
  | { status: "blocked"; reason: "mode_refused"; code: string };

/** The build's gate record: true only when every gate of every stage has passed. */
export interface GateLedger {
  allPassed(): boolean;
}

/**
 * Run entry (contract section 10, property F6, spec firmware-and-bridge task 5.1):
 * refuse with no call unless every gate passed; store the config with
 * `autostart:true`; compare the echo and hash of the reply; read them back with
 * `config_get` and compare again; only then `mode_set run`. Any difference sends
 * `config_clear` and stays in test mode.
 */
export async function deployAndRun(api: CommandApi, config: RunConfig, expected: ExpectedBuild, ledger: GateLedger): Promise<DeployOutcome> {
  if (!ledger.allPassed()) return { status: "blocked", reason: "gates_not_passed" };
  const set = await api.config_set({ config: config as unknown as JsonObject, autostart: true });
  if (!set.ok) {
    return set.kind === "error"
      ? { status: "blocked", reason: "config_rejected", code: set.err.code, ...(set.err.detail !== undefined ? { detail: set.err.detail } : {}) }
      : { status: "blocked", reason: "config_rejected", code: "RESET" };
  }
  const clear = async (problems: PinSyncProblem[]): Promise<DeployOutcome> => {
    const cleared = await api.config_clear({});
    return { status: "blocked", reason: "pin_sync", problems, cleared: cleared.ok };
  };
  const first = comparePinSync(expected, set.res.pins_echo, set.res.plan_hash);
  if (first.length > 0) return clear(first);
  const got = await api.config_get({});
  if (!got.ok) return clear([{ kind: "plan_hash", expected: expected.plan_hash, actual: null }]);
  const storedHash = typeof got.res.config?.plan_hash === "string" ? got.res.config.plan_hash : null;
  const second = comparePinSync(expected, got.res.pins_echo, storedHash);
  if (second.length > 0) return clear(second);
  const mode = await api.mode_set({ mode: "run" });
  if (!mode.ok) return { status: "blocked", reason: "mode_refused", code: mode.kind === "error" ? mode.err.code : "RESET" };
  return { status: "running" };
}

/**
 * On every connect to a board that reports a stored config, before any other
 * step: compare `config_get` with the build. A difference sends `config_clear`
 * (Req 12.5, 12.6), so the board stays in test mode with nothing stale stored.
 */
export async function verifyStoredConfig(api: CommandApi, expected: ExpectedBuild): Promise<{ inSync: boolean; problems: PinSyncProblem[]; cleared: boolean }> {
  const got = await api.config_get({});
  const problems: PinSyncProblem[] = !got.ok
    ? [{ kind: "plan_hash", expected: expected.plan_hash, actual: null }]
    : comparePinSync(expected, got.res.pins_echo, typeof got.res.config?.plan_hash === "string" ? got.res.config.plan_hash : null);
  if (problems.length === 0) return { inSync: true, problems, cleared: false };
  const cleared = await api.config_clear({});
  return { inSync: false, problems, cleared: cleared.ok };
}
