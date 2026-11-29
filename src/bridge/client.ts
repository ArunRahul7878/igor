/**
 * IGOR bridge client: request/response matching by id, per-command timeouts
 * from the contract, event subscription, and a clean failure when the link
 * drops. Pure apart from the injected `Timers`.
 */
import { CodecError, encodeRawRequest, encodeRequest, parseBoardLine, parseResult } from "./codec";
import {
  CANCEL_GRACE_MS,
  BOOT_WAIT_MS,
  HELLO_WAIT_MS,
  PROTO_MAJOR,
  COMMAND_NAMES,
  hostTimeoutMs,
  isBootEvent,
  isCommandName,
} from "./protocol";
import type { BoardError, BoardEvent, BootEvent, CommandName, HelloResult, ParamsOf, Reply, ResultOf } from "./protocol";
import { realTimers } from "./timers";
import type { TimerHandle, Timers } from "./timers";
import type { Transport } from "./transport";

export type LinkErrorKind =
  /** The client was closed locally. */
  | "closed"
  /** The board stopped answering, or the port went away. */
  | "link_lost"
  /** One command got no answer, but the board answered `cancel`. */
  | "timeout"
  | "send_failed"
  /** The board answered with a result that breaks the contract. */
  | "bad_response"
  /** The request itself is invalid (checked before sending). */
  | "bad_request"
  /** No successful `connect()` yet. */
  | "not_connected"
  /** The board's `caps` do not list this command. */
  | "not_supported"
  /** The board speaks another protocol major; test commands are blocked. */
  | "proto_mismatch";

export class LinkError extends Error {
  readonly kind: LinkErrorKind;
  readonly cause?: unknown;
  constructor(kind: LinkErrorKind, message: string, cause?: unknown) {
    super(message);
    this.name = "LinkError";
    this.kind = kind;
    if (cause !== undefined) this.cause = cause;
  }
}

export interface RequestOptions {
  /** Progress events carrying this request's id (for example `pulses`). */
  onEvent?: (event: BoardEvent) => void;
}

export interface ProtocolIssue {
  kind: "unmatched_response" | "invalid_frame" | "ignored_line";
  detail: string;
}

export interface ClientOptions {
  timers?: Timers;
  /** Called for lines and frames the client had to drop. */
  onIssue?: (issue: ProtocolIssue) => void;
}

export type ConnectOutcome =
  | { status: "ready"; boot: BootEvent | null; hello: HelloResult; caps: readonly string[] }
  | { status: "proto_mismatch"; boardProto: number; hostProto: number; boot: BootEvent | null }
  | { status: "no_firmware" };

type AnyReply = Reply<CommandName>;

interface Pending {
  id: number;
  cmd: string;
  resolve: (r: AnyReply) => void;
  reject: (e: LinkError) => void;
  timer: TimerHandle | null;
  onEvent: ((e: BoardEvent) => void) | undefined;
  /** Set on the internal `cancel` that follows a timeout: the id it is for. */
  cancelFor?: number;
  /** A probe has no cancel step: a timeout rejects with kind `timeout` and the link stays. */
  probe?: boolean;
}

const ALWAYS_ALLOWED: ReadonlySet<string> = new Set(["hello", "ping", "cancel"]);

export class BridgeClient {
  private readonly timers: Timers;
  private readonly onIssue: ((i: ProtocolIssue) => void) | undefined;
  private readonly pending = new Map<number, Pending>();
  private readonly listeners = new Set<(e: BoardEvent) => void>();
  private readonly closeListeners = new Set<(e: LinkError) => void>();
  private readonly bootWaiters = new Set<(b: BootEvent) => void>();
  private nextId = 1;
  private open = true;
  private unsubLine: () => void;
  private unsubClose: () => void;
  private lastBoot: BootEvent | null = null;
  private protoBlocked = false;
  private connected: { boot: BootEvent | null; hello: HelloResult; caps: readonly string[] } | null = null;

  constructor(private readonly transport: Transport, options: ClientOptions = {}) {
    this.timers = options.timers ?? realTimers;
    this.onIssue = options.onIssue;
    this.unsubLine = transport.onLine((line) => this.handleLine(line));
    this.unsubClose = transport.onClose((reason) =>
      this.failLink(new LinkError("link_lost", "the serial link closed", reason)),
    );
  }

  get isOpen(): boolean {
    return this.open;
  }
  /** The board's answer to the last successful `connect()`. */
  get session(): { boot: BootEvent | null; hello: HelloResult; caps: readonly string[] } | null {
    return this.connected;
  }
  get inFlight(): number {
    return this.pending.size;
  }

  /** Subscribe to every board event. Returns an unsubscribe function. */
  on(listener: (event: BoardEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
  /** Called once when the link is lost or closed. */
  onClosed(listener: (e: LinkError) => void): () => void {
    this.closeListeners.add(listener);
    return () => this.closeListeners.delete(listener);
  }

  // -- requests -------------------------------------------------------------

  /** Send a typed command. Board errors resolve; link failures reject with `LinkError`. */
  async request<C extends CommandName>(cmd: C, params: ParamsOf<C>, options: RequestOptions = {}): Promise<Reply<C>> {
    this.gate(cmd);
    let line: string;
    let id: number;
    try {
      id = this.allocateId();
      line = encodeRequest(id, cmd, params);
    } catch (e) {
      throw new LinkError("bad_request", e instanceof Error ? e.message : String(e), e instanceof CodecError ? e : undefined);
    }
    return this.dispatch(id, cmd, params as Record<string, unknown>, line, options, false) as Promise<Reply<C>>;
  }

  /**
   * Send anything, with no validation, no caps check and no connect gate. For
   * diagnostics and contract tests that must send a bad request. The result of
   * a known command is still checked against the contract.
   */
  async rawRequest(cmd: string, params: Record<string, unknown> = {}, options: RequestOptions = {}): Promise<AnyReply> {
    if (!this.open) throw new LinkError("closed", "the link is closed");
    const id = this.allocateId();
    return this.dispatch(id, cmd, params, encodeRawRequest(id, cmd, params), options, false);
  }

  private gate(cmd: string): void {
    if (!this.open) throw new LinkError("closed", "the link is closed");
    if (ALWAYS_ALLOWED.has(cmd)) return;
    if (this.protoBlocked) throw new LinkError("proto_mismatch", "the board runs another protocol version");
    if (this.connected === null) throw new LinkError("not_connected", "call connect() first");
    if (!this.connected.caps.includes(cmd)) throw new LinkError("not_supported", `the board does not list ${cmd} in caps`);
  }

  private allocateId(): number {
    for (let i = 0; i < 2_147_483_647; i++) {
      const id = this.nextId;
      this.nextId = this.nextId >= 2_147_483_647 ? 1 : this.nextId + 1;
      if (!this.pending.has(id)) return id;
    }
    throw new LinkError("bad_request", "no free request id");
  }

  private dispatch(
    id: number,
    cmd: string,
    params: Record<string, unknown>,
    line: string,
    options: RequestOptions,
    probe: boolean,
    probeMs?: number,
  ): Promise<AnyReply> {
    return new Promise<AnyReply>((resolve, reject) => {
      const p: Pending = { id, cmd, resolve, reject, timer: null, onEvent: options.onEvent, probe };
      this.pending.set(id, p);
      const wait = probeMs ?? hostTimeoutMs(isCommandName(cmd) ? cmd : "ping", params);
      p.timer = this.timers.setTimeout(() => this.onTimeout(p), wait);
      this.transport.send(line).catch((e: unknown) => {
        if (!this.pending.has(id)) return;
        const err = new LinkError("send_failed", "could not write to the port", e);
        this.failLink(err);
      });
    });
  }

  private onTimeout(p: Pending): void {
    if (this.pending.get(p.id) !== p) return;
    p.timer = null;
    if (p.probe === true) {
      this.pending.delete(p.id);
      p.reject(new LinkError("timeout", `no answer to ${p.cmd}`));
      return;
    }
    if (p.cmd === "ping" || p.cmd === "cancel") {
      this.failLink(new LinkError("link_lost", `no answer to ${p.cmd}`));
      return;
    }
    // Contract section 5: time out at maximum + 1 000 ms, send cancel, then
    // give the board 1 000 ms more before the link counts as lost.
    const cancelId = this.allocateId();
    const c: Pending = {
      id: cancelId,
      cmd: "cancel",
      cancelFor: p.id,
      resolve: () => undefined,
      reject: () => undefined,
      timer: null,
      onEvent: undefined,
    };
    c.timer = this.timers.setTimeout(() => {
      this.failLink(new LinkError("link_lost", `no answer to ${p.cmd} or to cancel`));
    }, CANCEL_GRACE_MS);
    this.pending.set(cancelId, c);
    this.transport.send(encodeRawRequest(cancelId, "cancel", {})).catch((e: unknown) => {
      this.failLink(new LinkError("send_failed", "could not write to the port", e));
    });
  }

  // -- incoming -------------------------------------------------------------

  private handleLine(line: string): void {
    if (!this.open) return;
    const parsed = parseBoardLine(line);
    switch (parsed.kind) {
      case "ignored":
        if (parsed.reason !== "empty") this.onIssue?.({ kind: "ignored_line", detail: line.slice(0, 80) });
        return;
      case "invalid":
        this.onIssue?.({ kind: "invalid_frame", detail: parsed.error.message });
        return;
      case "event":
        this.handleEvent(parsed.event);
        return;
      case "response":
        this.handleResponse(parsed);
        return;
    }
  }

  private handleResponse(r: Extract<ReturnType<typeof parseBoardLine>, { kind: "response" }>): void {
    const p = r.id === null ? undefined : this.pending.get(r.id);
    if (p === undefined) {
      this.onIssue?.({ kind: "unmatched_response", detail: `id ${String(r.id)}` });
      return;
    }
    this.pending.delete(p.id);
    if (p.timer !== null) this.timers.clearTimeout(p.timer);
    p.timer = null;

    if (p.cancelFor !== undefined) {
      const target = this.pending.get(p.cancelFor);
      if (target !== undefined) {
        // The board answered cancel but never answered the command.
        this.pending.delete(target.id);
        if (target.timer !== null) this.timers.clearTimeout(target.timer);
        target.reject(new LinkError("timeout", `no answer to ${target.cmd}`));
      }
      return;
    }

    if (!r.ok) {
      p.resolve({ ok: false, kind: "error", err: r.err as BoardError });
      return;
    }
    if (isCommandName(p.cmd)) {
      const checked = parseResult(p.cmd, r.res);
      if (!checked.ok) {
        p.reject(new LinkError("bad_response", checked.error.message, checked.error));
        return;
      }
    }
    p.resolve({ ok: true, res: r.res as ResultOf<CommandName> });
  }

  private handleEvent(event: BoardEvent): void {
    if (isBootEvent(event)) {
      this.lastBoot = event;
      this.protoBlocked = event.proto !== PROTO_MAJOR;
      if (this.connected !== null) this.connected = { ...this.connected, boot: event };
      // A reset ends every command in flight. That is a result, not a lost link.
      for (const p of [...this.pending.values()]) {
        this.pending.delete(p.id);
        if (p.timer !== null) this.timers.clearTimeout(p.timer);
        if (p.cancelFor === undefined) p.resolve({ ok: false, kind: "reset", boot: event });
      }
      for (const w of [...this.bootWaiters]) w(event);
    } else {
      const eid = (event as { id?: unknown }).id;
      if (typeof eid === "number") this.pending.get(eid)?.onEvent?.(event);
    }
    for (const l of [...this.listeners]) l(event);
  }

  // -- handshake ------------------------------------------------------------

  /**
   * Contract section 3: wait up to 3 000 ms for `boot`; if none, send `hello`
   * and wait 1 000 ms; if that fails the board has no IGOR firmware. Then read
   * `caps` with `hello` and check the protocol major.
   */
  async connect(): Promise<ConnectOutcome> {
    if (!this.open) throw new LinkError("closed", "the link is closed");
    let boot = this.lastBoot;
    if (boot === null) boot = await this.waitForBoot(BOOT_WAIT_MS);
    if (boot !== null && boot.proto !== PROTO_MAJOR) {
      this.protoBlocked = true;
      return { status: "proto_mismatch", boardProto: boot.proto, hostProto: PROTO_MAJOR, boot };
    }
    let reply: AnyReply;
    try {
      const id = this.allocateId();
      reply = await this.dispatch(id, "hello", {}, encodeRawRequest(id, "hello", {}), {}, boot === null, boot === null ? HELLO_WAIT_MS : undefined);
    } catch (e) {
      if (e instanceof LinkError && e.kind === "timeout") return { status: "no_firmware" };
      throw e;
    }
    if (!reply.ok && reply.kind === "reset") return this.connect();
    if (!reply.ok) return { status: "no_firmware" };
    const hello = reply.res as unknown as HelloResult;
    if (hello.proto !== PROTO_MAJOR) {
      this.protoBlocked = true;
      return { status: "proto_mismatch", boardProto: hello.proto, hostProto: PROTO_MAJOR, boot };
    }
    this.protoBlocked = false;
    this.connected = { boot, hello, caps: hello.caps };
    return { status: "ready", boot, hello, caps: hello.caps };
  }

  private waitForBoot(ms: number): Promise<BootEvent | null> {
    return new Promise((resolve) => {
      let timer: TimerHandle | null = null;
      const done = (b: BootEvent | null): void => {
        this.bootWaiters.delete(waiter);
        if (timer !== null) this.timers.clearTimeout(timer);
        resolve(b);
      };
      const waiter = (b: BootEvent): void => done(b);
      this.bootWaiters.add(waiter);
      timer = this.timers.setTimeout(() => done(null), ms);
      const off = this.onClosed(() => {
        off();
        done(null);
      });
    });
  }

  // -- closing --------------------------------------------------------------

  /** Close the link locally. Pending requests reject with kind `closed`. */
  async close(): Promise<void> {
    if (!this.open) return;
    this.teardown(new LinkError("closed", "the link was closed"));
    await this.transport.close().catch(() => undefined);
  }

  private failLink(err: LinkError): void {
    if (!this.open) return;
    this.teardown(err);
    void this.transport.close().catch(() => undefined);
  }

  private teardown(err: LinkError): void {
    this.open = false;
    this.unsubLine();
    this.unsubClose();
    const all = [...this.pending.values()];
    this.pending.clear();
    for (const p of all) {
      if (p.timer !== null) this.timers.clearTimeout(p.timer);
      p.reject(err);
    }
    for (const l of [...this.closeListeners]) l(err);
    this.bootWaiters.clear();
  }
}

/** One typed function per command (steering: no stringly-typed calls elsewhere). */
export type CommandApi = {
  [C in CommandName]: (params: ParamsOf<C>, options?: RequestOptions) => Promise<Reply<C>>;
};

export function commandApi(client: BridgeClient): CommandApi {
  const api: Record<string, unknown> = {};
  for (const name of COMMAND_NAMES) {
    api[name] = (params: never, options?: RequestOptions) => client.request(name, params as never, options);
  }
  return api as CommandApi;
}

/**
 * Reading a servo test (CT-19): a reset during `servo_sweep` with
 * `reset_reason: "brownout"` is the finding "the supply cannot carry the
 * servo", not a lost link.
 */
export function servoBrownout(reply: Reply<"servo_sweep" | "servo_write">): boolean {
  return !reply.ok && reply.kind === "reset" && reply.boot.reset_reason === "brownout";
}
