/**
 * Web Serial implementation of `Transport`. Browser only (Chrome and Edge on a
 * computer). Opens at 115200 8N1, drops DTR and RTS so the board is not held
 * in reset or sent into download mode, splits the byte stream into lines.
 */
import { BAUD_RATE } from "./protocol";
import { LineSplitter } from "./line-splitter";
import type { Transport } from "./transport";

// Minimal Web Serial typings: lib.dom does not ship them.
interface SerialPortInfoLike { usbVendorId?: number; usbProductId?: number }
interface SerialOptionsLike {
  baudRate: number;
  dataBits: number;
  stopBits: number;
  parity: "none" | "even" | "odd";
  flowControl: "none" | "hardware";
  bufferSize?: number;
}
export interface SerialPortLike {
  readable: ReadableStream<Uint8Array> | null;
  writable: WritableStream<Uint8Array> | null;
  open(options: SerialOptionsLike): Promise<void>;
  close(): Promise<void>;
  setSignals(signals: { dataTerminalReady?: boolean; requestToSend?: boolean; break?: boolean }): Promise<void>;
  getInfo(): SerialPortInfoLike;
  addEventListener(type: "disconnect", listener: () => void): void;
  removeEventListener(type: "disconnect", listener: () => void): void;
}
interface SerialLike {
  requestPort(options?: { filters?: { usbVendorId: number; usbProductId?: number }[] }): Promise<SerialPortLike>;
}

export function getSerial(nav: unknown = typeof navigator === "undefined" ? undefined : navigator): SerialLike | null {
  const s = (nav as { serial?: SerialLike } | undefined)?.serial;
  return s !== undefined && typeof s.requestPort === "function" ? s : null;
}

/** Whether this browser can talk to a serial port at all. */
export function webSerialSupported(nav?: unknown): boolean {
  return getSerial(nav) !== null;
}

export interface UsbId { vid: string; pid: string }

/** Ask the person to choose a port. Filters come from the board profile's usb_ids; none are applied when the list is empty. */
export async function requestBoardPort(usbIds: readonly UsbId[], nav?: unknown): Promise<SerialPortLike> {
  const serial = getSerial(nav);
  if (serial === null) throw new Error("Web Serial is not available in this browser");
  const filters = usbIds.map((u) => ({ usbVendorId: parseInt(u.vid, 16), usbProductId: parseInt(u.pid, 16) }));
  return serial.requestPort(filters.length > 0 ? { filters } : {});
}

export class WebSerialTransport implements Transport {
  private readonly handlers = new Set<(line: string) => void>();
  private readonly closeHandlers = new Set<(r?: Error) => void>();
  private readonly backlog: string[] = [];
  private reader: ReadableStreamDefaultReader<Uint8Array> | null = null;
  private writer: WritableStreamDefaultWriter<Uint8Array> | null = null;
  private closedLocally = false;
  private ended = false;
  private readonly encoder = new TextEncoder();
  private readonly onDisconnect = (): void => this.end(new Error("the serial port was disconnected"));

  private constructor(private readonly port: SerialPortLike) {}

  /** Open the port and start reading. Lines that arrive before a handler is attached are kept. */
  static async open(port: SerialPortLike): Promise<WebSerialTransport> {
    await port.open({ baudRate: BAUD_RATE, dataBits: 8, stopBits: 1, parity: "none", flowControl: "none", bufferSize: 16384 });
    // Opening can reset the board through DTR/RTS; release both (contract section 3).
    await port.setSignals({ dataTerminalReady: false, requestToSend: false }).catch(() => undefined);
    const t = new WebSerialTransport(port);
    port.addEventListener("disconnect", t.onDisconnect);
    t.writer = port.writable?.getWriter() ?? null;
    void t.readLoop();
    return t;
  }

  private async readLoop(): Promise<void> {
    const stream = this.port.readable;
    if (stream === null) return this.end(new Error("the port has no readable stream"));
    this.reader = stream.getReader();
    const decoder = new TextDecoder("utf-8");
    const splitter = new LineSplitter();
    try {
      for (;;) {
        const { value, done } = await this.reader.read();
        if (done) break;
        if (value === undefined) continue;
        for (const line of splitter.push(decoder.decode(value, { stream: true }))) this.deliver(line);
      }
      this.end(this.closedLocally ? undefined : new Error("the serial port ended"));
    } catch (e) {
      this.end(this.closedLocally ? undefined : e instanceof Error ? e : new Error(String(e)));
    }
  }

  private deliver(line: string): void {
    if (this.handlers.size === 0) {
      this.backlog.push(line);
      if (this.backlog.length > 500) this.backlog.shift();
      return;
    }
    for (const h of [...this.handlers]) h(line);
  }

  private end(reason?: Error): void {
    if (this.ended) return;
    this.ended = true;
    this.port.removeEventListener("disconnect", this.onDisconnect);
    if (!this.closedLocally) for (const h of [...this.closeHandlers]) h(reason);
  }

  async send(line: string): Promise<void> {
    if (this.writer === null || this.ended) throw new Error("the serial port is not open");
    await this.writer.write(this.encoder.encode(`${line}\n`));
  }

  onLine(handler: (line: string) => void): () => void {
    this.handlers.add(handler);
    if (this.backlog.length > 0) {
      const pending = this.backlog.splice(0);
      for (const l of pending) handler(l);
    }
    return () => this.handlers.delete(handler);
  }

  onClose(handler: (reason?: Error) => void): () => void {
    this.closeHandlers.add(handler);
    return () => this.closeHandlers.delete(handler);
  }

  async close(): Promise<void> {
    if (this.closedLocally) return;
    this.closedLocally = true;
    try {
      await this.reader?.cancel();
    } catch {
      /* already ending */
    }
    try {
      this.reader?.releaseLock();
    } catch {
      /* already released */
    }
    try {
      await this.writer?.close();
    } catch {
      /* the port may already be gone */
    }
    try {
      this.writer?.releaseLock();
    } catch {
      /* already released */
    }
    try {
      await this.port.close();
    } catch {
      /* closing a broken port can throw */
    }
    this.end();
  }
}
