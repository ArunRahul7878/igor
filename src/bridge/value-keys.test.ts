import { describe, expect, it } from "vitest";
import type { IGORPartCard } from "../parts";
import { library } from "../../tests/helpers/connect-fixtures";
import { runtimePinKeys } from "./value-keys";

const card = (id: string): IGORPartCard => library.partCards.get(id)!.card;

describe("runtimePinKeys", () => {
  it("by driver, from pin role and direction", () => {
    expect(runtimePinKeys(card("hc-sr04"))).toEqual({ ok: true, keys: { trig: "Trig", echo: "Echo" } });
    expect(runtimePinKeys(card("hx711"))).toEqual({ ok: true, keys: { dout: "DT", sck: "SCK" } });
    expect(runtimePinKeys(card("bme280"))).toEqual({ ok: true, keys: { sda: "SDA", scl: "SCL" } });
    expect(runtimePinKeys(card("mpu6050-gy521"))).toEqual({ ok: true, keys: { sda: "SDA", scl: "SCL" } });
    expect(runtimePinKeys(card("sg90"))).toEqual({ ok: true, keys: { signal: "SIG" } });
    expect(runtimePinKeys(card("soil-moisture-capacitive"))).toEqual({ ok: true, keys: { signal: "AOUT" } });
    expect(runtimePinKeys(card("potentiometer-10k"))).toEqual({ ok: true, keys: { signal: "2" } });
    expect(runtimePinKeys(card("resistor"))).toEqual({ ok: true, keys: {} });
  });
  it("an ambiguous card gives RUNTIME_PIN_KEY_AMBIGUOUS naming the card", () => {
    const r = runtimePinKeys(card("push-button"));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.problems).toEqual([expect.objectContaining({ code: "RUNTIME_PIN_KEY_AMBIGUOUS", card: "push-button", field: "signal" })]);
    const led = runtimePinKeys(card("led-5mm"));
    expect(led.ok).toBe(false);
  });
  it("the build's GPIO pins narrow interchangeable candidates, never add one", () => {
    expect(runtimePinKeys(card("push-button"), new Set(["A"]))).toEqual({ ok: true, keys: { signal: "A" } });
    expect(runtimePinKeys(card("led-5mm"), new Set(["A"]))).toEqual({ ok: true, keys: { signal: "A" } });
    expect(runtimePinKeys(card("push-button"), new Set(["A", "B"])).ok).toBe(false);
    expect(runtimePinKeys(card("push-button"), new Set([])).ok).toBe(false);
  });
  it("the variant's pins are the ones read (buzzer module: VCC, IO, GND)", () => {
    const c = card("active-buzzer");
    const variant = c.variants!.find((v) => v.id === "module-low-trigger") as unknown as { pins: IGORPartCard["pins"] };
    expect(runtimePinKeys({ id: c.id, pins: variant.pins, runtime: c.runtime })).toEqual({ ok: true, keys: { signal: "IO" } });
  });
});
