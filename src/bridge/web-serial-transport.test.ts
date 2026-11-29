import { describe, expect, it } from "vitest";
import { BridgeClient } from "./client";
import { BOOT_WAIT_MS } from "./protocol";
import { WebSerialTransport, requestBoardPort, webSerialSupported } from "./web-serial-transport";
import type { SerialPortLike } from "./web-serial-transport";

function fakePort() {
  let push: (b: Uint8Array) => void = () => undefined;
  let end: () => void = () => undefined;
  const written: string[] = [];
  const signals: unknown[] = [];
  const opened: unknown[] = [];
  const listeners = new Set<() => void>();
  const readable = new ReadableStream<Uint8Array>({
    start(c) {
      push = (b) => c.enqueue(b);
      end = () => c.close();
    },
  });
  const dec = new TextDecoder();
  const writable = new WritableStream<Uint8Array>({ write: (c) => { written.push(dec.decode(c)); } });
  const port: SerialPortLike = {
    readable,
    writable,
    open: (o) => { opened.push(o); return Promise.resolve(); },
    close: () => Promise.resolve(),
    setSignals: (s) => { signals.push(s); return Promise.resolve(); },
    getInfo: () => ({}),
    addEventListener: (_t, l) => { listeners.add(l); },
    removeEventListener: (_t, l) => { listeners.delete(l); },
  };
  const enc = new TextEncoder();
  return { port, written, signals, opened, send: (s: string) => push(enc.encode(s)), end, unplug: () => [...listeners].forEach((l) => l()) };
}
const tick = async (): Promise<void> => { for (let i = 0; i < 20; i++) await Promise.resolve(); };

describe("WebSerialTransport", () => {
  it("opens at 115200 8N1, drops DTR and RTS, splits lines, writes with a newline", async () => {
    const f = fakePort();
    const t = await WebSerialTransport.open(f.port);
    expect(f.opened[0]).toMatchObject({ baudRate: 115200, dataBits: 8, stopBits: 1, parity: "none", flowControl: "none" });
    expect(f.signals[0]).toEqual({ dataTerminalReady: false, requestToSend: false });
    f.send("ets junk\r\n{\"evt\":\"bo");
    await tick();
    const lines: string[] = [];
    t.onLine((l) => lines.push(l)); // lines that arrived before a handler are kept
    expect(lines).toEqual(["ets junk"]);
    f.send('ot"}\n');
    await tick();
    expect(lines).toEqual(["ets junk", '{"evt":"boot"}']);
    await t.send('{"id":1,"cmd":"ping"}');
    expect(f.written).toEqual(['{"id":1,"cmd":"ping"}\n']);
  });
  it("reports an unplugged port through onClose, but not a local close", async () => {
    const a = fakePort();
    const ta = await WebSerialTransport.open(a.port);
    let reason: Error | undefined;
    ta.onClose((r) => { reason = r; });
    a.unplug();
    expect(reason).toBeInstanceOf(Error);
    const b = fakePort();
    const tb = await WebSerialTransport.open(b.port);
    let called = false;
    tb.onClose(() => { called = true; });
    await tb.close();
    expect(called).toBe(false);
  });
  it("works under the client: boot, hello", async () => {
    const f = fakePort();
    const t = await WebSerialTransport.open(f.port);
    const client = new BridgeClient(t);
    const c = client.connect();
    f.send('{"evt":"boot","fw":"igor","fw_version":"0.1.0","proto":1,"proto_minor":0,"board":"b","mode":"test","reset_reason":"poweron"}\n');
    await tick();
    const hello = JSON.parse(f.written.at(-1)!) as { id: number };
    f.send(`${JSON.stringify({ id: hello.id, ok: true, res: { fw: "igor", fw_version: "0.1.0", proto: 1, proto_minor: 0, board: "b", chip: "c", mac: "m", mode: "test", reset_reason: "poweron", uptime_ms: 1, caps: ["ping"], config: null } })}\n`);
    expect(await c).toMatchObject({ status: "ready", caps: ["ping"] });
    await client.close();
  });
});

describe("boot wait (Req 1.7, spec firmware-and-bridge task 1.2)", () => {
  it("waits 3 000 ms for boot before it sends hello", async () => {
    let now = 0;
    const due: { at: number; fn: () => void }[] = [];
    const timers = {
      now: () => now,
      setTimeout: (fn: () => void, ms: number) => { const t = { at: now + ms, fn }; due.push(t); return t as unknown as ReturnType<typeof setTimeout>; },
      clearTimeout: (h: unknown) => { const i = due.indexOf(h as never); if (i >= 0) due.splice(i, 1); },
    };
    const advance = (ms: number) => {
      const end = now + ms;
      for (;;) {
        due.sort((a, b) => a.at - b.at);
        const next = due[0];
        if (next === undefined || next.at > end) break;
        due.shift();
        now = next.at;
        next.fn();
      }
      now = end;
    };
    const f = fakePort();
    const t = await WebSerialTransport.open(f.port);
    const client = new BridgeClient(t, { timers } as never);
    void client.connect().catch(() => undefined);
    await tick();
    advance(BOOT_WAIT_MS - 1);
    await tick();
    expect(f.written.filter((l) => l.includes('"hello"'))).toHaveLength(0);
    advance(1);
    await tick();
    expect(f.written.filter((l) => l.includes('"hello"'))).toHaveLength(1);
    expect(BOOT_WAIT_MS).toBe(3_000);
    await client.close();
  });
});

describe("feature detection", () => {
  it("is false without navigator.serial and true with it", async () => {
    expect(webSerialSupported({})).toBe(false);
    expect(webSerialSupported(undefined)).toBe(false);
    const f = fakePort();
    const nav = { serial: { requestPort: (o?: unknown) => { void o; return Promise.resolve(f.port); } } };
    expect(webSerialSupported(nav)).toBe(true);
    let got: unknown;
    nav.serial.requestPort = (o) => { got = o; return Promise.resolve(f.port); };
    await requestBoardPort([{ vid: "0x10C4", pid: "0xEA60" }], nav);
    expect(got).toEqual({ filters: [{ usbVendorId: 0x10c4, usbProductId: 0xea60 }] });
    await expect(requestBoardPort([], {})).rejects.toThrow();
  });
});
