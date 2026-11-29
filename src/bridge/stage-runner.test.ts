import { describe, expect, it } from "vitest";
import { planAndGuide, library, profile } from "../../tests/helpers/bridge-guides";
import { connectedRig } from "../../tests/helpers/bridge-rig";
import { ManualTimers } from "../../tests/helpers/manual-timers";
import { BOOT_LINE, ScriptedTransport } from "../../tests/helpers/scripted-transport";
import { drive, env, recording } from "../../tests/helpers/stage-rig";
import { BridgeClient, LinkError, commandApi } from "./client";
import type { CommandApi } from "./client";
import { CANCEL_GRACE_MS, hostTimeoutMs } from "./protocol";
import type { SimWorld } from "./sim-world";
import { emptyWorld } from "./sim-world";
import { runStageCheck } from "./stage-runner";
import { stageCheckSteps } from "./stage-steps";
import type { StageCheckStep } from "./stage-steps";

const pa = planAndGuide("plant-alarm")!;
const stepsOf = (i: number): StageCheckStep[] => {
  const r = stageCheckSteps(pa.guide, i, pa.plan, library, profile);
  if (!r.ok) throw new Error("no steps");
  return r.steps;
};
const world = (): Partial<SimWorld> => ({ ...emptyWorld(), ties: { 27: { type: "switch_to_ground", pressed: false }, 26: { type: "led" }, 34: { type: "voltage", mv: 2100 } } });

/** A fake board api: each command answers from a handler, unknown ones throw. */
function fakeApi(handlers: Partial<Record<string, (p: unknown) => unknown>>): { api: CommandApi; calls: string[] } {
  const calls: string[] = [];
  const api = new Proxy({}, { get: (_t, name: string) => async (p: unknown) => { calls.push(name); const h = handlers[name]; if (!h) return { ok: true, res: {} }; return h(p); } });
  return { api: api as CommandApi, calls };
}

describe("runStageCheck", () => {
  it("F1: an unpowered gate not passed blocks with zero calls, hello included", async () => {
    const { api, calls } = fakeApi({});
    const r = await runStageCheck(api, stepsOf(2), env({ unpoweredGateIds: ["g1", "g2"], gateStatus: (id) => (id === "g1" ? "passed" : "skipped") }));
    expect(r.ended).toBe("blocked");
    expect(calls).toEqual([]);
  });

  it("LED stage on the simulator, person says yes: done; the LED's own steps; all pins safe", async () => {
    const { api: raw, sim, timers } = await connectedRig({ world: world() });
    const { api, calls } = recording(raw);
    const r = await drive(timers, runStageCheck(api, stepsOf(2), env()));
    expect(r).toMatchObject({ done: true, ended: "complete" });
    expect(calls.map((c) => c.cmd)).toEqual(["hello", "config_set", "gpio_pulse", "release_all"]);
    expect(calls[1]!.params).toMatchObject({ autostart: false });
    expect(sim.unsafePins).toEqual([]);
  });

  it("needs_user: the person's no fails the step with the card's if_fail causes", async () => {
    const { api, timers } = await connectedRig({ world: world() });
    const r = await drive(timers, runStageCheck(api, stepsOf(2), env({ answer: (p) => (p.kind === "confirm" ? { kind: "no" } : { kind: "done" }) })));
    expect(r.ended).toBe("failed");
    const failed = r.steps.find((s) => s.status === "failed")!;
    expect(failed.kind).toBe("card_self_test");
    expect(failed.causes.map((c) => c.source)).toEqual(["if_fail", "if_fail", "if_fail"]);
  });

  it("a proto or fw_version mismatch blocks with a reinstall cause and sends nothing after hello", async () => {
    const { api: raw, timers } = await connectedRig({ world: world() });
    const { api, calls } = recording(raw);
    const r = await drive(timers, runStageCheck(api, stepsOf(2), env({ manifest: { proto: 1, fw_version: "9.9.9" } })));
    expect(r.ended).toBe("blocked");
    expect(r.steps[0]!.causes[0]!.fix).toContain("Install IGOR");
    expect(calls.map((c) => c.cmd)).toEqual(["hello"]);
  });

  it("an echo that differs by one pin: config_clear, blocked, the first differing pin named", async () => {
    const { api: raw, timers, sim } = await connectedRig({ world: world() });
    const { api, calls } = recording(raw, (cmd, reply) => {
      const r = reply as { ok: boolean; res?: { pins_echo: { ref: string; gpio: number }[] } };
      if (cmd === "config_set" && r.ok) r.res!.pins_echo = r.res!.pins_echo.map((e) => (e.ref === "LED1" ? { ...e, gpio: 4 } : e));
      return r;
    });
    const r = await drive(timers, runStageCheck(api, stepsOf(2), env()));
    expect(r.ended).toBe("blocked");
    expect(calls.map((c) => c.cmd)).toEqual(["hello", "config_set", "config_clear"]);
    expect(r.steps.at(-1)!.causes).toHaveLength(1);
    expect(r.steps.at(-1)!.causes[0]!.sentence).toContain("LED1");
    const got = await drive(timers, raw.config_get({}));
    expect(got.ok && got.res.config).toBeNull();
    expect(sim.unsafePins).toEqual([]);
  });

  it("a brownout during a servo sweep is a failed step with the card's hint, not a lost link", async () => {
    const st = library.partCards.get("sg90")!.card.checks.self_test!;
    const steps: StageCheckStep[] = [
      { kind: "card_self_test", gateId: "selftest:M1", ref: "M1", card: "sg90", method: st.method, command: st.command, params: { ...(st.params as object), pin: 18 }, pass: st.pass as never, needsUser: true, prompt: st.prompt ?? null, ifFail: st.if_fail, faults: [] },
    ];
    const { api, calls } = fakeApi({ servo_sweep: () => ({ ok: false, kind: "reset", boot: { evt: "boot", reset_reason: "brownout" } }) });
    const r = await runStageCheck(api, steps, env());
    expect(r.ended).toBe("failed");
    expect(r.steps[0]!.causes.some((c) => /brownout/i.test(c.sentence))).toBe(true);
    expect(calls).toEqual(["servo_sweep", "release_all"]);
  });

  it("a powered gate with no reading is skipped; one with protects_against blocks the stage", async () => {
    const gate: StageCheckStep = { kind: "powered_gate", gateId: "g", ref: "U1", read: { by: "person", prompt: "Read it" }, expect: { min: 1, max: 2, unit: "V" }, protectsAgainst: null, ifFail: [], faults: [] };
    const { api } = fakeApi({});
    const plain = await runStageCheck(api, [gate], env());
    expect(plain).toMatchObject({ done: false, ended: "complete", steps: [{ status: "skipped" }] });
    const guarded = await runStageCheck(api, [{ ...gate, protectsAgainst: ["short to 5 V"] }], env());
    expect(guarded).toMatchObject({ done: false, ended: "blocked" });
    const typed = await runStageCheck(api, [gate], env({ answer: () => ({ kind: "value", amount: 1500, unit: "mV" }) }));
    expect(typed).toMatchObject({ done: true, ended: "complete" });
  });

  it("cancel inside a command sends cancel, then release_all, and ends cancelled", async () => {
    const { api: raw, timers, sim } = await connectedRig({ world: world() });
    const { api, calls } = recording(raw);
    const r = await drive(timers, runStageCheck(api, stepsOf(3), env({ answer: (p) => (p.kind === "action" ? Promise.resolve().then(() => ({ kind: "cancel" as const })) : { kind: "yes" }) })));
    expect(r.ended).toBe("cancelled");
    const names = calls.map((c) => c.cmd);
    expect(names.slice(-3)).toEqual(["wait_edge", "cancel", "release_all"]);
    expect(sim.unsafePins).toEqual([]);
  });

  it("a dropped link ends link_lost", async () => {
    const { api } = fakeApi({ short_scan: () => { throw new LinkError("link_lost", "unplugged"); } });
    const r = await runStageCheck(api, [{ kind: "short_scan", pins: [4, 5] }], env());
    expect(r.ended).toBe("link_lost");
  });

  it("timeouts follow maximum + 1 000 ms: a silent board is link_lost only after the client's cancel grace", async () => {
    const timers = new ManualTimers();
    const t = new ScriptedTransport();
    t.autoHello();
    const client = new BridgeClient(t, { timers });
    const c = client.connect();
    t.emit(BOOT_LINE);
    await c;
    t.onSend = null;
    const p = runStageCheck(commandApi(client), [{ kind: "short_scan", pins: [4, 5] }], env());
    let ended: string | null = null;
    void p.then((r) => (ended = r.ended));
    const limit = hostTimeoutMs("short_scan", { pins: [4, 5] }) + CANCEL_GRACE_MS;
    timers.advance(limit - 1);
    for (let i = 0; i < 20; i++) await Promise.resolve();
    expect(ended).toBeNull();
    timers.advance(1);
    for (let i = 0; i < 40; i++) await Promise.resolve();
    expect(ended).toBe("link_lost");
  });
});
