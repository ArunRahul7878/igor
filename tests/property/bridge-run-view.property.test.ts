import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { BoardEvent } from "../../src/bridge/protocol";
import { initialRunView, reduceRunEvents, SIM_NULL_READING_DRIVERS } from "../../src/bridge/run-view";
import type { RunPart } from "../../src/bridge/run-view";
import { fcParams } from "./helpers/fc-config";

// Feature: firmware-and-bridge, Property 9: Alive only after the first reading with pins in sync
// **Validates: Requirements 12.3, 12.4, 12.7, 12.8**
// Oracle: a left fold written here over the event list.

const parts: RunPart[] = [
  { ref: "U1", name: "Sensor", driver: "adc" },
  { ref: "U2", name: "Scale", driver: "hx711" },
  { ref: "LED1", name: "LED", driver: "digital-out" },
];
const arbEvent: fc.Arbitrary<{ ev: BoardEvent; sync: boolean }> = fc.record({
  sync: fc.boolean(),
  ev: fc.oneof(
    fc.record({ evt: fc.constant("reading"), t_ms: fc.nat(), values: fc.record({ "U1.mv": fc.option(fc.integer(), { nil: null }), "U2.raw": fc.option(fc.integer(), { nil: null }) }, { requiredKeys: [] }) }),
    fc.record({ evt: fc.constant("rule"), t_ms: fc.nat(), index: fc.nat(3), state: fc.boolean() }),
    fc.record({ evt: fc.constant("fault"), t_ms: fc.nat(), ref: fc.constantFrom("U1", "U2"), code: fc.constantFrom("E_DEVICE_SILENT", "E_DEVICE_ID") }),
  ) as fc.Arbitrary<BoardEvent>,
});

describe("Property 9: alive", () => {
  it("alive iff a reading arrived in sync and no liveness fault is active; null from an unmodelled driver is 'not simulated'", () => {
    fc.assert(
      fc.property(fc.array(arbEvent, { maxLength: 30 }), fc.constantFrom<"board" | "simulator">("board", "simulator"), (events, source) => {
        let s = initialRunView(source, parts);
        let seen = false;
        const faulted = new Set<string>();
        for (const { ev, sync } of events) {
          s = reduceRunEvents(s, ev, sync);
          if (ev.evt === "reading") {
            if (sync) seen = true;
            for (const [k, v] of Object.entries((ev as { values: Record<string, number | null> }).values)) if (v !== null) faulted.delete(k.split(".")[0]!);
          }
          if (ev.evt === "fault") faulted.add((ev as { ref: string }).ref);
          expect(s.alive).toBe(seen && faulted.size === 0);
          for (const p of parts) expect(s.partAlive[p.ref]).toBe(seen && !faulted.has(p.ref));
          for (const [k, v] of Object.entries(s.values)) {
            const driver = parts.find((p) => p.ref === k.split(".")[0])!.driver;
            if (v.kind === "not_simulated") expect(source === "simulator" && SIM_NULL_READING_DRIVERS.includes(driver)).toBe(true);
          }
        }
      }),
      fcParams(),
    );
  });
});
