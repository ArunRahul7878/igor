import { describe, expect, it } from "vitest";
import { connectedRig } from "../../tests/helpers/bridge-rig";
import { emptyWorld } from "./sim-world";
import { initialRunView, reduceRunEvents, SIM_NULL_READING_DRIVERS } from "./run-view";
import type { RunPart } from "./run-view";
import type { BoardEvent } from "./protocol";

const parts: RunPart[] = [
  { ref: "U1", name: "Soil sensor", driver: "adc" },
  { ref: "U2", name: "Distance sensor", driver: "pulse-echo" },
];
const reading = (values: Record<string, number | null>): BoardEvent => ({ evt: "reading", t_ms: 1, values });

describe("reduceRunEvents", () => {
  it("alive only on the first reading while pins are in sync", () => {
    let s = initialRunView("board", parts);
    s = reduceRunEvents(s, reading({ "U1.moisture_mv": 2000 }), false);
    expect(s.alive).toBe(false);
    s = reduceRunEvents(s, { evt: "rule", t_ms: 2, index: 0, state: true }, true);
    expect(s.alive).toBe(false);
    s = reduceRunEvents(s, reading({ "U1.moisture_mv": 2000 }), true);
    expect(s.alive).toBe(true);
    expect(s.values["U1.moisture_mv"]).toEqual({ kind: "number", value: 2000 });
  });
  it("E_DEVICE_SILENT clears alive for that part, with one card-named sentence", () => {
    let s = reduceRunEvents(initialRunView("board", parts), reading({ "U1.moisture_mv": 1 }), true);
    s = reduceRunEvents(s, { evt: "fault", t_ms: 3, ref: "U1", code: "E_DEVICE_SILENT" }, true);
    expect(s.alive).toBe(false);
    expect(s.partAlive).toEqual({ U1: false, U2: true });
    expect(s.faults.U1!.sentence).toContain("Soil sensor");
    expect(s.faults.U1!.sentence.split(". ").length).toBeLessThanOrEqual(2);
  });
  it("a null from a driver the simulator does not model is 'not simulated', never a number; from the board it is unknown", () => {
    const sim = reduceRunEvents(initialRunView("simulator", parts), reading({ "U2.distance_cm": null, "U1.moisture_pct": null }), true);
    expect(sim.values["U2.distance_cm"]).toEqual({ kind: "not_simulated" });
    expect(sim.values["U1.moisture_pct"]).toEqual({ kind: "unknown" });
    const board = reduceRunEvents(initialRunView("board", parts), reading({ "U2.distance_cm": null }), true);
    expect(board.values["U2.distance_cm"]).toEqual({ kind: "unknown" });
  });
  it("rules: on, off and unknown", () => {
    let s = initialRunView("board", parts);
    s = reduceRunEvents(s, { evt: "rule", t_ms: 1, index: 0, state: true }, true);
    s = reduceRunEvents(s, { evt: "rule", t_ms: 1, index: 1, state: false, unknown: true } as BoardEvent, true);
    expect(s.rules).toEqual({ 0: true, 1: null });
  });
  it("SIM_NULL_READING_DRIVERS matches the simulator: an hx711 reads null", async () => {
    expect(SIM_NULL_READING_DRIVERS).toContain("hx711");
    const { api } = await connectedRig({ world: emptyWorld() });
    await api.config_set({ config: { plan_hash: "sha256:x", devices: [{ ref: "U1", driver: "hx711", pins: { dout: 32, sck: 33 }, readings: ["raw"] }] } });
    const now = await api.read_now({});
    expect(now.ok && now.res.values["U1.raw"]).toBeNull();
  });
});
