import { COMMAND_NAMES } from "../../src/bridge/protocol";
import type { Transport } from "../../src/bridge/transport";

export const BOOT_LINE = JSON.stringify({
  evt: "boot", fw: "igor", fw_version: "0.1.0", proto: 1, proto_minor: 0,
  board: "esp32-devkit-v1-30pin", mode: "test", reset_reason: "poweron",
});

export function helloResult(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    fw: "igor", fw_version: "0.1.0", proto: 1, proto_minor: 0, board: "esp32-devkit-v1-30pin",
    chip: "ESP32", mac: "aa:bb:cc:dd:ee:ff", mode: "test", reset_reason: "poweron", uptime_ms: 1,
    caps: [...COMMAND_NAMES], config: null, ...overrides,
  };
}

/** A fake board link the test drives by hand. */
export class ScriptedTransport implements Transport {
  readonly sent: string[] = [];
  private readonly handlers = new Set<(l: string) => void>();
  private readonly closers = new Set<(r?: Error) => void>();
  closed = false;
  /** Called for every line the client sends. */
  onSend: ((line: string, t: ScriptedTransport) => void) | null = null;

  send(line: string): Promise<void> {
    this.sent.push(line);
    this.onSend?.(line, this);
    return Promise.resolve();
  }
  onLine(h: (l: string) => void): () => void {
    this.handlers.add(h);
    return () => this.handlers.delete(h);
  }
  onClose(h: (r?: Error) => void): () => void {
    this.closers.add(h);
    return () => this.closers.delete(h);
  }
  close(): Promise<void> {
    this.closed = true;
    return Promise.resolve();
  }
  emit(line: string): void {
    for (const h of [...this.handlers]) h(line);
  }
  drop(reason = new Error("unplugged")): void {
    for (const c of [...this.closers]) c(reason);
  }
  /** Answer `hello` automatically. */
  autoHello(overrides: Record<string, unknown> = {}): void {
    this.onSend = (line, t) => {
      const o = JSON.parse(line) as { id: number; cmd: string };
      if (o.cmd === "hello") t.emit(JSON.stringify({ id: o.id, ok: true, res: helloResult(overrides) }));
    };
  }
}
