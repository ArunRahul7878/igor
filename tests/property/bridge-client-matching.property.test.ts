/**
 * The client never resolves a request with another request's response, however
 * responses are ordered, duplicated or mixed with junk, unmatched ids and events.
 */
import fc from "fast-check";
import { describe, expect, it } from "vitest";

import { BridgeClient } from "../../src/bridge/client";
import type { Reply } from "../../src/bridge/protocol";
import { ManualTimers } from "../helpers/manual-timers";
import { BOOT_LINE, ScriptedTransport } from "../helpers/scripted-transport";
import { fcParams } from "./helpers/fc-config";

async function flush(): Promise<void> {
  for (let i = 0; i < 10; i++) await Promise.resolve();
}
const tagOf = (id: number): number => id * 7 + 3;
const okLine = (id: number): string => JSON.stringify({ id, ok: true, res: { uptime_ms: tagOf(id) } });

describe("client request matching (property)", () => {
  it("each request resolves only with the response that carries its id", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.integer({ min: 1, max: 12 }),
        fc.array(
          fc.oneof(
            fc.record({ k: fc.constant("resp" as const), who: fc.nat(100) }),
            fc.record({ k: fc.constant("stray" as const), id: fc.integer({ min: 5000, max: 9000 }) }),
            fc.record({ k: fc.constant("junk" as const), text: fc.string({ maxLength: 20 }) }),
            fc.record({ k: fc.constant("event" as const) }),
            fc.record({ k: fc.constant("nullid" as const) }),
          ),
          { maxLength: 40 },
        ),
        async (n, script) => {
          const timers = new ManualTimers();
          const t = new ScriptedTransport();
          t.autoHello();
          const client = new BridgeClient(t, { timers });
          const connecting = client.connect();
          t.emit(BOOT_LINE);
          await connecting;
          t.onSend = null;
          const helloSent = t.sent.length;

          const results: (Reply<"ping"> | "pending")[] = Array.from({ length: n }, () => "pending");
          const resolveCount = new Array<number>(n).fill(0);
          for (let i = 0; i < n; i++) {
            client.request("ping", {}).then((r) => {
              results[i] = r;
              resolveCount[i]!++;
            });
          }
          const ids = t.sent.slice(helloSent).map((l) => (JSON.parse(l) as { id: number }).id);
          expect(new Set(ids).size).toBe(n);

          const delivered = new Set<number>();
          for (const step of script) {
            if (step.k === "resp") {
              const i = step.who % n;
              t.emit(okLine(ids[i]!));
              delivered.add(i);
            } else if (step.k === "stray") t.emit(okLine(step.id));
            else if (step.k === "junk") t.emit(step.text);
            else if (step.k === "event") t.emit('{"evt":"log","msg":"x"}');
            else t.emit('{"id":null,"ok":false,"err":{"code":"E_BAD_JSON","msg":"x"}}');
            await flush();
            for (let i = 0; i < n; i++) {
              if (results[i] === "pending") expect(delivered.has(i)).toBe(false);
              else expect(delivered.has(i)).toBe(true);
            }
          }
          // Finally answer everything not yet answered, in reverse order.
          for (let i = n - 1; i >= 0; i--) if (!delivered.has(i)) t.emit(okLine(ids[i]!));
          await flush();
          for (let i = 0; i < n; i++) {
            expect(resolveCount[i]).toBe(1);
            expect(results[i]).toEqual({ ok: true, res: { uptime_ms: tagOf(ids[i]!) } });
          }
          expect(client.inFlight).toBe(0);
        },
      ),
      fcParams(),
    );
  });

  it("a response that breaks its command's shape rejects only that request", async () => {
    const timers = new ManualTimers();
    const t = new ScriptedTransport();
    t.autoHello();
    const client = new BridgeClient(t, { timers });
    const c = client.connect();
    t.emit(BOOT_LINE);
    await c;
    t.onSend = null;
    const a = client.request("gpio_read", { pin: 4 }).then((r) => r, (e: unknown) => e);
    const b = client.request("ping", {});
    const ids = t.sent.slice(-2).map((l) => (JSON.parse(l) as { id: number }).id);
    t.emit(JSON.stringify({ id: ids[0], ok: true, res: { level: 7 } }));
    t.emit(okLine(ids[1]!));
    expect(((await a) as { kind: string }).kind).toBe("bad_response");
    expect(await b).toEqual({ ok: true, res: { uptime_ms: tagOf(ids[1]!) } });
  });
});
