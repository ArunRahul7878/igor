/**
 * The blink times IGOR uses when a plan says "blink" without them. The firmware's
 * config reader (firmware/lib/igor_core/config.cpp, contract C-13) requires
 * `on_ms` and `off_ms` (whole numbers, 1..60000) on a blink or beep action and has
 * no default of its own, so a plan that leaves them out is completed here, in one
 * place: the run config (run-config.ts), the sketch export (sketch.ts) and the
 * sheets' rule words all read these numbers. `count` keeps the firmware's own
 * default (0, blink until the rule changes). Only "blink" is completed; a "beep"
 * without times is still refused (left for later). Pure.
 */

/** 500 ms on, 500 ms off: one blink a second. */
export const BLINK_DEFAULT_MS: Readonly<{ on_ms: number; off_ms: number }> = Object.freeze({ on_ms: 500, off_ms: 500 });

type Params = Record<string, unknown>;

/**
 * The params a "blink" action runs with: the plan's own, with `on_ms` and `off_ms`
 * filled from BLINK_DEFAULT_MS where the plan gives none. A value the plan does give
 * is kept as it is, even a wrong one, so the checks that refuse it still see it.
 * Any other action's params come back unchanged.
 */
export function blinkParams(action: string, params: Params | undefined): Params | undefined {
  if (action !== "blink") return params;
  const p: Params = { ...(params ?? {}) };
  if (p.on_ms === undefined) p.on_ms = BLINK_DEFAULT_MS.on_ms;
  if (p.off_ms === undefined) p.off_ms = BLINK_DEFAULT_MS.off_ms;
  return p;
}

/** True when the plan's blink action leaves out a time IGOR fills in. */
export function blinkUsesDefault(action: string, params: Params | undefined): boolean {
  return action === "blink" && (params?.on_ms === undefined || params?.off_ms === undefined);
}

const isObj = (v: unknown): v is Params => typeof v === "object" && v !== null && !Array.isArray(v);

/** The rules with every blink action's times completed (a copy; the input is not changed). */
export function rulesWithBlinkDefaults<T>(rules: readonly T[]): T[] {
  const fill = (list: unknown): unknown =>
    Array.isArray(list)
      ? list.map((a) => (isObj(a) && typeof a.action === "string" && a.action === "blink" ? { ...a, params: blinkParams(a.action, isObj(a.params) ? a.params : undefined) } : a))
      : list;
  return rules.map((r) => {
    if (!isObj(r)) return r;
    const out: Params = { ...r, then: fill(r.then) };
    if (r.otherwise !== undefined) out.otherwise = fill(r.otherwise);
    return out as T;
  });
}
