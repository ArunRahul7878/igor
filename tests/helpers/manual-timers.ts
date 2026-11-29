import type { TimerHandle, Timers } from "../../src/bridge/timers";

/** Deterministic timers: time moves only when `advance` is called. */
export class ManualTimers implements Timers {
  private t = 0;
  private seq = 0;
  private readonly queue = new Map<number, { at: number; fn: () => void }>();

  now(): number {
    return this.t;
  }
  setTimeout(fn: () => void, ms: number): TimerHandle {
    const id = ++this.seq;
    this.queue.set(id, { at: this.t + Math.max(0, ms), fn });
    return id;
  }
  clearTimeout(h: TimerHandle): void {
    this.queue.delete(h as number);
  }
  get pending(): number {
    return this.queue.size;
  }
  /** Run everything due in the next `ms` milliseconds, in order. */
  advance(ms: number): void {
    const target = this.t + ms;
    for (;;) {
      let nextId = -1;
      let nextAt = Infinity;
      for (const [id, e] of this.queue) {
        if (e.at < nextAt || (e.at === nextAt && id < nextId)) {
          nextAt = e.at;
          nextId = id;
        }
      }
      if (nextId < 0 || nextAt > target) break;
      const e = this.queue.get(nextId)!;
      this.queue.delete(nextId);
      this.t = Math.max(this.t, e.at);
      e.fn();
    }
    this.t = target;
  }
}
