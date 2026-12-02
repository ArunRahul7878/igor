/**
 * Putting a plan on a board and taking it off again, for the sheets page (spec
 * firmware-and-bridge task 9.1). No protocol or pin detail lives in the page: it
 * calls these. They use `deployAndRun` for the store, read-back, pin-sync and
 * mode change, and say each outcome as one plain sentence built from codes,
 * never from the board's own `msg`.
 */
import { LinkError } from "./client";
import type { CommandApi } from "./client";
import { boardErrorText, linkErrorText } from "./messages";
import { deployAndRun } from "./pin-sync";
import type { PinSyncProblem } from "./pin-sync";
import type { RunPlan } from "./run-plan";

export type PutOutcome =
  | { status: "running" }
  | { status: "refused"; reason: "pin_sync" | "config_rejected" | "mode_refused" | "mode_change"; text: string }
  | { status: "link"; text: string };

/** One sentence for the first pin-sync difference, in the words of the sheets. */
export function pinSyncText(problems: readonly PinSyncProblem[], cleared: boolean): string {
  const p = problems[0];
  const tail = cleared ? " IGOR cleared the board's settings and left it in test mode." : " IGOR could not confirm that the board cleared its settings; unplug it and plug it in again.";
  if (p === undefined) return `The board's pins did not match the plan.${tail}`;
  const head =
    p.kind === "plan_hash"
      ? "The board holds a different plan from the one on this page."
      : p.kind === "wrong_gpio"
        ? `The board put ${p.ref}'s ${p.role} pin on GPIO ${p.actual}, but the sheets put it on GPIO ${p.expected}.`
        : p.kind === "missing"
          ? `The board did not report ${p.ref}'s ${p.role} pin (the sheets put it on GPIO ${p.expected}).`
          : `The board reported a pin the sheets do not have (${p.ref} ${p.role}).`;
  return `${head} Nothing is running.${tail}`;
}

/** Link failures become a sentence; anything else is not ours to hide. */
function asLinkOutcome(e: unknown): PutOutcome {
  if (e instanceof LinkError) return { status: "link", text: linkErrorText(e.kind) };
  throw e;
}

/**
 * Store the plan's run config on the board and start it. A board already
 * running a project goes back to test mode first (`config_set` is allowed only
 * in test mode). The ledger answers `true`: the person pressed the button on a
 * page that says the wires and the meter checks come first.
 */
export async function putOnBoard(api: CommandApi, run: Extract<RunPlan, { ok: true }>): Promise<PutOutcome> {
  try {
    const hello = await api.hello({});
    if (hello.ok && hello.res.mode === "run") {
      const back = await api.mode_set({ mode: "test" });
      if (!back.ok) return { status: "refused", reason: "mode_change", text: back.kind === "error" ? boardErrorText(back.err) : "The board restarted while IGOR was stopping the old project." };
    }
    const out = await deployAndRun(api, run.config, run.expected, { allPassed: () => true });
    switch (out.status) {
      case "running":
        return { status: "running" };
      case "blocked":
        if (out.reason === "pin_sync") return { status: "refused", reason: "pin_sync", text: pinSyncText(out.problems, out.cleared) };
        if (out.reason === "config_rejected") return { status: "refused", reason: "config_rejected", text: `${out.code === "RESET" ? "The board restarted while IGOR was storing the plan." : boardErrorText({ code: out.code })} Nothing is running.` };
        if (out.reason === "mode_refused") return { status: "refused", reason: "mode_refused", text: `${out.code === "RESET" ? "The board restarted while IGOR was starting the plan." : boardErrorText({ code: out.code })} It is in test mode.` };
        return { status: "refused", reason: "mode_refused", text: "IGOR did not start the plan." };
    }
  } catch (e) {
    return asLinkOutcome(e);
  }
}

export type StopOutcome = { ok: true; text: string } | { ok: false; text: string };

/** Return the board to a safe state: `release_all` ends run mode and releases every pin (contract C-04). */
export async function stopBoard(api: CommandApi): Promise<StopOutcome> {
  try {
    const r = await api.release_all({});
    if (!r.ok) return { ok: false, text: r.kind === "error" ? boardErrorText(r.err) : "The board restarted. Its pins are in their safe state." };
    return { ok: true, text: "Stopped. Every pin is released and the board is in test mode. The plan is still stored: the board starts it again when it is powered up." };
  } catch (e) {
    if (e instanceof LinkError) return { ok: false, text: linkErrorText(e.kind) };
    throw e;
  }
}