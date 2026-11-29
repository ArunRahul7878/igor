/**
 * Runs one stage's board checks on any `CommandApi`: the real link or the
 * simulator (spec firmware-and-bridge task 4.1). The only code that issues
 * stage-check commands and judges their answers (`judgeStep`). It holds no clock
 * and no randomness of its own; timeouts are the client's (maximum + 1 000 ms).
 *
 * - F1: before any call, every unpowered gate of the stage must be `passed`;
 *   otherwise `blocked` with zero calls, `hello` included.
 * - `hello` must match the manifest's `proto` and `fw_version`, or `blocked` with
 *   a reinstall cause.
 * - `config`: `config_set` with `autostart:false`, then pin sync; any difference
 *   sends `config_clear` and blocks, naming the first differing pin.
 * - After a step that failed, was cancelled or lost the link, `release_all` (when
 *   the link is up). A cancel while a command runs sends `cancel` first.
 * - A brownout reset during a servo sweep is a failed step, not a lost link.
 * - It never writes a hand check, a card or a profile.
 */
import type { CommandApi } from "./client";
import { LinkError, servoBrownout } from "./client";
import type { FirmwareManifest } from "./firmware-manifest";
import { judgeStep } from "./judge";
import type { StepAnswers, Verdict } from "./judge";
import { causesOf } from "./causes";
import type { Cause } from "./causes";
import { comparePinSync } from "./pin-sync";
import type { PinSyncProblem } from "./pin-sync";
import type { CommandName, JsonObject, ParamsOf, Reply } from "./protocol";
import type { StageCheckStep } from "./stage-steps";

export type PersonPrompt =
  | { kind: "confirm"; ref: string | null; text: string }
  | { kind: "action"; ref: string | null; text: string; phase?: string }
  | { kind: "reading"; gateId: string; ref: string | null; text: string; unit: string };

export type PersonAnswer = { kind: "yes" } | { kind: "no" } | { kind: "done" } | { kind: "value"; amount: number; unit: "mV" | "V" | "mA" | "ohm" } | { kind: "none" } | { kind: "cancel" };

export interface StageCheckEnv {
  gateStatus(gateId: string): "passed" | "failed" | "skipped" | "none";
  unpoweredGateIds: readonly string[];
  askPerson(prompt: PersonPrompt): Promise<PersonAnswer>;
  manifest: Pick<FirmwareManifest, "proto" | "fw_version">;
  cancelled(): boolean;
}

export type StepStatus = "passed" | "failed" | "skipped" | "blocked" | "cancelled" | "link_lost";

export interface StepResult {
  index: number;
  kind: StageCheckStep["kind"];
  status: StepStatus;
  causes: Cause[];
  /** An internal gap: a failed step the card and guide give no cause for. */
  gap?: string;
  verdict?: Verdict;
}

export interface StageCheckResult {
  steps: StepResult[];
  done: boolean;
  ended: "complete" | "failed" | "cancelled" | "link_lost" | "blocked";
}

class Cancelled extends Error {}

const REINSTALL: Cause = {
  source: "code",
  sentence: "The IGOR firmware on this board is not the version this page expects.",
  fix: "Use Install IGOR on my board to put the matching version on it, then plug in again.",
};

function pinSyncCause(p: PinSyncProblem): Cause {
  const fix = "Nothing was changed on the board. Reconnect; if it happens again, reinstall IGOR on the board.";
  if (p.kind === "plan_hash") return { source: "code", sentence: "The board holds a different plan from the one on this page.", fix };
  if (p.kind === "wrong_gpio") return { source: "code", sentence: `The board reported ${p.ref}'s ${p.role} pin on GPIO ${p.actual}, but the build puts it on GPIO ${p.expected}.`, fix };
  if (p.kind === "missing") return { source: "code", sentence: `The board did not report ${p.ref}'s ${p.role} pin.`, fix };
  return { source: "code", sentence: `The board reported a pin the build does not have (${p.ref} ${p.role}).`, fix };
}

const isLinkLoss = (e: unknown): boolean => e instanceof LinkError && (e.kind === "link_lost" || e.kind === "closed" || e.kind === "send_failed");

export async function runStageCheck(api: CommandApi, steps: readonly StageCheckStep[], env: StageCheckEnv): Promise<StageCheckResult> {
  const results: StepResult[] = [];
  // F1: no call at all unless every unpowered gate of the stage passed.
  if (!env.unpoweredGateIds.every((id) => env.gateStatus(id) === "passed")) {
    return {
      steps: [{ index: -1, kind: "hello", status: "blocked", causes: [{ source: "code", sentence: "Some checks with USB unplugged have not passed yet.", fix: "Unplug USB and finish the meter checks of this stage first." }] }],
      done: false,
      ended: "blocked",
    };
  }

  let linkUp = true;
  let running = false;
  const call = async <C extends CommandName>(cmd: C, params: ParamsOf<C>): Promise<Reply<C>> => {
    running = true;
    try {
      return await (api[cmd] as (p: ParamsOf<C>) => Promise<Reply<C>>)(params);
    } finally {
      running = false;
    }
  };
  const safe = async (): Promise<void> => {
    if (!linkUp) return;
    try {
      await api.release_all({});
    } catch (e) {
      if (isLinkLoss(e)) linkUp = false;
    }
  };
  /** Run a command while the person may cancel: a cancel during the command sends `cancel`, waits for it to end, then throws. */
  const callWithPerson = async <C extends CommandName>(cmd: C, params: ParamsOf<C>, prompt: PersonPrompt | null): Promise<{ reply: Reply<C>; answer: PersonAnswer | null }> => {
    const pending = call(cmd, params);
    if (prompt === null) return { reply: await pending, answer: null };
    const settled = pending.then((r) => ({ which: "reply" as const, r }));
    const asked = env.askPerson(prompt).then((a) => ({ which: "answer" as const, a }));
    const first = await Promise.race([settled, asked]);
    if (first.which === "answer" && first.a.kind === "cancel") {
      if (running) {
        try {
          await api.cancel({});
        } catch (e) {
          if (isLinkLoss(e)) linkUp = false;
        }
      }
      await pending.catch(() => undefined);
      throw new Cancelled();
    }
    const reply = first.which === "reply" ? first.r : await pending;
    const answer = first.which === "answer" ? first.a : (await asked).a;
    if (answer.kind === "cancel") throw new Cancelled();
    return { reply, answer };
  };
  const ask = async (p: PersonPrompt): Promise<PersonAnswer> => {
    const a = await env.askPerson(p);
    if (a.kind === "cancel") throw new Cancelled();
    return a;
  };
  const resOf = (r: Reply<CommandName>): JsonObject | undefined => (r.ok ? (r.res as unknown as JsonObject) : undefined);
  const errOf = (r: Reply<CommandName>): StepAnswers => (r.ok ? {} : r.kind === "error" ? { error: { code: r.err.code } } : {});
  const confirmed = (a: PersonAnswer | null): boolean | null => (a === null ? null : a.kind === "yes" ? true : a.kind === "no" ? false : null);

  let protectedSkip = false;
  let allPassed = true;
  for (let index = 0; index < steps.length; index++) {
    const step = steps[index]!;
    if (env.cancelled()) {
      await safe();
      results.push({ index, kind: step.kind, status: "cancelled", causes: [] });
      return { steps: results, done: false, ended: "cancelled" };
    }
    try {
      if (step.kind === "hello") {
        const r = await call("hello", {});
        if (!r.ok || r.res.proto !== env.manifest.proto || r.res.fw_version !== env.manifest.fw_version) {
          results.push({ index, kind: "hello", status: "blocked", causes: [REINSTALL] });
          return { steps: results, done: false, ended: "blocked" };
        }
        results.push({ index, kind: "hello", status: "passed", causes: [] });
        continue;
      }
      if (step.kind === "config") {
        const r = await call("config_set", { config: step.config as unknown as JsonObject, autostart: false });
        if (!r.ok) {
          const c = causesOf(step, { status: "failed", code: r.kind === "error" ? r.err.code : "E_INTERNAL" });
          results.push({ index, kind: "config", status: "blocked", causes: Array.isArray(c) ? c : [], ...(Array.isArray(c) ? {} : { gap: c.gap }) });
          return { steps: results, done: false, ended: "blocked" };
        }
        const diff = comparePinSync(step.expected, r.res.pins_echo, r.res.plan_hash);
        if (diff.length > 0) {
          await call("config_clear", {});
          results.push({ index, kind: "config", status: "blocked", causes: [pinSyncCause(diff[0]!)] });
          return { steps: results, done: false, ended: "blocked" };
        }
        results.push({ index, kind: "config", status: "passed", causes: [] });
        continue;
      }
      let answers: StepAnswers = {};
      if (step.kind === "manual_only") {
        results.push({ index, kind: step.kind, status: "skipped", causes: [] });
        continue;
      } else if (step.kind === "short_scan") {
        const r = await call("short_scan", { pins: step.pins });
        answers = { ...errOf(r), ...(r.ok ? { res: resOf(r)! } : {}) };
      } else if (step.kind === "line_probe") {
        const r = await call("line_probe", { pin: step.pin });
        answers = { ...errOf(r), ...(r.ok ? { res: resOf(r)! } : {}) };
      } else if (step.kind === "card_self_test") {
        answers = await runSelfTest(step);
      } else {
        // powered_gate
        if (step.read.by === "board") {
          const r = await call("adc_read", { pin: step.read.gpio, atten_db: step.read.atten_db as 0 | 2.5 | 6 | 11 });
          if (r.ok && !r.res.clipped) answers = { value: { amount: r.res.mv, unit: "mV" } };
          else answers = errOf(r);
        } else {
          const a = await ask({ kind: "reading", gateId: step.gateId, ref: step.ref, text: step.read.prompt, unit: step.expect?.unit ?? "V" });
          answers = a.kind === "value" ? { value: { amount: a.amount, unit: a.unit } } : {};
        }
      }
      const verdict = judgeStep(step, answers);
      if (verdict.status === "passed") {
        results.push({ index, kind: step.kind, status: "passed", causes: [], verdict });
        continue;
      }
      if (verdict.status === "unknown") {
        allPassed = false;
        results.push({ index, kind: step.kind, status: "skipped", causes: [], verdict });
        if (step.kind === "powered_gate" && step.protectsAgainst !== null && step.protectsAgainst.length > 0) protectedSkip = true;
        await safe();
        continue;
      }
      const c = causesOf(step, verdict);
      results.push({ index, kind: step.kind, status: "failed", causes: Array.isArray(c) ? c : [], ...(Array.isArray(c) ? {} : { gap: c.gap }), verdict });
      await safe();
      return { steps: results, done: false, ended: "failed" };
    } catch (e) {
      if (e instanceof Cancelled) {
        await safe();
        results.push({ index, kind: step.kind, status: "cancelled", causes: [] });
        return { steps: results, done: false, ended: "cancelled" };
      }
      if (isLinkLoss(e) || (e instanceof LinkError && e.kind === "timeout")) {
        if (isLinkLoss(e)) linkUp = false;
        await safe();
        results.push({ index, kind: step.kind, status: "link_lost", causes: [] });
        return { steps: results, done: false, ended: "link_lost" };
      }
      throw e;
    }
  }
  await safe();
  if (protectedSkip) return { steps: results, done: false, ended: "blocked" };
  return { steps: results, done: allPassed, ended: "complete" };

  async function runSelfTest(step: Extract<StageCheckStep, { kind: "card_self_test" }>): Promise<StepAnswers> {
    const prompt = step.prompt ?? "";
    const params = step.params as never;
    const action = (phase?: string): PersonPrompt => ({ kind: "action", ref: step.ref, text: phase === undefined ? prompt : `${prompt} (${phase})`, ...(phase !== undefined ? { phase } : {}) });
    const confirm = (): PersonPrompt => ({ kind: "confirm", ref: step.ref, text: prompt });
    const wantsYes = step.pass.user_confirms === true || step.needsUser;
    switch (step.method) {
      case "pulse-echo": {
        if (step.needsUser) await ask(action());
        const r = await call(step.command as "pulse_echo", params);
        return { ...errOf(r), ...(r.ok ? { res: resOf(r)! } : {}), confirmed: step.needsUser ? true : null };
      }
      case "digital-edge-prompt": {
        const { reply, answer } = await callWithPerson(step.command as "wait_edge", params, step.needsUser ? action() : null);
        return { ...errOf(reply), ...(reply.ok ? { res: resOf(reply)! } : {}), confirmed: answer === null ? null : answer.kind === "done" || answer.kind === "yes" ? true : confirmed(answer) };
      }
      case "hx711-read": {
        const rest = await call(step.command as "hx711_read", params);
        if (!rest.ok) return errOf(rest);
        const { reply, answer } = await callWithPerson(step.command as "hx711_read", params, action());
        if (!reply.ok) return errOf(reply);
        return { rest: resOf(rest)!, pressed: resOf(reply)!, confirmed: answer !== null && (answer.kind === "done" || answer.kind === "yes") };
      }
      case "adc-range": {
        const phases: Record<string, JsonObject> = {};
        for (const phase of (Array.isArray(step.pass.phases) ? step.pass.phases : []) as string[]) {
          await ask(action(phase));
          const r = await call(step.command as "adc_read", params);
          if (!r.ok) return errOf(r);
          phases[phase] = resOf(r)!;
        }
        const yes = step.pass.user_confirms === true ? confirmed(await ask(confirm())) : true;
        return { phases, confirmed: yes };
      }
      case "servo-sweep-observe": {
        const r = await call(step.command as "servo_sweep", params);
        if (servoBrownout(r as Reply<"servo_sweep">)) return { brownout: true, confirmed: null };
        if (!r.ok) return errOf(r);
        return { res: resOf(r)!, brownout: false, confirmed: confirmed(await ask(confirm())) };
      }
      default: {
        const r = await call(step.command as CommandName, params);
        if (!r.ok) return errOf(r);
        return { res: resOf(r)!, confirmed: wantsYes ? confirmed(await ask(confirm())) : null };
      }
    }
  }
}
