/**
 * Patch application (Requirement 17.3, 17.5, 17.9, 17.13).
 *
 * `applyPatch` applies the fixes of a check result to a plan:
 *  - connection indexes are resolved against the ORIGINAL plan before anything changes;
 *  - a fix identical to an earlier one is applied once, and an identical operation is applied once;
 *  - rules allocate new refs independently, so two different fixes can both add `R1`. The
 *    second one is renamed to the next free ref, in the order the problems are listed, so the
 *    outcome is deterministic and distinct fixes never share a part;
 *  - the input is never mutated, no part is removed, `behavior` is never touched.
 *
 * Pure: no I/O, no clock, no randomness.
 */
import type { IGORPlan } from "../../parts";
import type { CheckResult, Fix, JsonValue, PatchOp, PlanPartEntry } from "../types";

type Conn = IGORPlan["connections"][number];

function sameJson(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

function splitEndpoint(endpoint: string): { head: string; tail: string } {
  const dot = endpoint.indexOf(".");
  return dot < 0 ? { head: endpoint, tail: "" } : { head: endpoint.slice(0, dot), tail: endpoint.slice(dot) };
}

function renameEndpoint(endpoint: string, renames: Map<string, string>): string {
  const { head, tail } = splitEndpoint(endpoint);
  const next = renames.get(head);
  return next === undefined ? endpoint : `${next}${tail}`;
}

function pairKey(a: string, b: string): string {
  return a <= b ? `${a}\u0000${b}` : `${b}\u0000${a}`;
}

/** The fixes of a result in problem order, each distinct fix once. */
function distinctFixes(result: CheckResult): Fix[] {
  const seen = new Set<string>();
  const out: Fix[] = [];
  for (const problem of result.problems) {
    const fix = problem.fix;
    if (fix === null) continue;
    const key = JSON.stringify(fix.ops);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(fix);
  }
  return out;
}

/** Fixes of a result that `applyPatch` applied, in the order it applied them. */
export function appliedFixes(result: CheckResult): Fix[] {
  return distinctFixes(result);
}

function freshRef(old: string, taken: Set<string>): string {
  const prefix = /^[A-Za-z]+/.exec(old)?.[0] ?? "X";
  let n = 1;
  while (taken.has(`${prefix}${String(n)}`)) n += 1;
  return `${prefix}${String(n)}`;
}

export function applyPatch(plan: IGORPlan, result: CheckResult): IGORPlan {
  const out = structuredClone(plan);
  const originalConnections: Conn[] = structuredClone(plan.connections);
  const parts: PlanPartEntry[] = out.parts;
  const originalRefs = new Map<string, PlanPartEntry>();
  for (const p of plan.parts) originalRefs.set(p.ref, p);
  const taken = new Set<string>(originalRefs.keys());

  const removed = new Set<number>();
  const moved = new Map<string, string>(); // `${index}:${end}` -> target
  const added: Conn[] = [];
  const setOnce = new Map<string, string>(); // `${ref}:${what}` -> JSON of value

  const existingPairs = new Set<string>();
  for (const c of originalConnections) existingPairs.add(pairKey(c.from, c.to));
  const addedPairs = new Set<string>();

  const inRange = (i: number): boolean => Number.isInteger(i) && i >= 0 && i < originalConnections.length;
  const partByRef = (ref: string): PlanPartEntry | undefined => parts.find((p) => p.ref === ref);

  // A fix was applied before (17.9) when the plan already holds every part it adds and every
  // wire it adds. An earlier apply may have renamed the added parts (two fixes asking for the
  // same ref), so added parts are matched by content under a one-to-one ref mapping, and the
  // fix's wires must be present with that mapping applied.
  const plainPart = (p: PlanPartEntry): string => JSON.stringify({ ...p, ref: null });
  const alreadyApplied = (fix: Fix): boolean => {
    const addedParts = fix.ops.filter((op): op is Extract<PatchOp, { op: "add-part" }> => op.op === "add-part");
    const addedConns = fix.ops.filter((op): op is Extract<PatchOp, { op: "add-connection" }> => op.op === "add-connection");
    if (addedParts.length + addedConns.length === 0) return false;
    const wiresPresent = (mapping: Map<string, string>): boolean =>
      addedConns.every((op) => {
        const from = renameEndpoint(op.from, mapping);
        const to = renameEndpoint(op.to, mapping);
        return from === to || existingPairs.has(pairKey(from, to));
      });
    const used = new Set<string>();
    const mapping = new Map<string, string>();
    const search = (i: number): boolean => {
      if (i === addedParts.length) return wiresPresent(mapping);
      const want = plainPart(addedParts[i].part);
      for (const candidate of plan.parts) {
        if (used.has(candidate.ref) || plainPart(candidate) !== want) continue;
        used.add(candidate.ref);
        mapping.set(addedParts[i].part.ref, candidate.ref);
        if (search(i + 1)) return true;
        used.delete(candidate.ref);
        mapping.delete(addedParts[i].part.ref);
      }
      return false;
    };
    return search(0);
  };
  // When any fix was applied before, this plan is not the one the result was computed for:
  // connection indexes in the result point at the old plan, and removals there shifted them.
  // Every index-based operation of the result is stale and is skipped, or it would change
  // other wires. Fixes that were applied before are skipped whole.
  const fixes = distinctFixes(result);
  const applied = fixes.map(alreadyApplied);
  const stale = applied.some((a) => a);

  for (const [fixIndex, fix] of fixes.entries()) {
    if (applied[fixIndex]) continue;
    // Refs this fix adds that clash with a part from the plan or an earlier fix get a new name.
    const renames = new Map<string, string>();
    const skipAdd = new Set<string>();
    for (const op of fix.ops) {
      if (op.op !== "add-part") continue;
      const ref = op.part.ref;
      if (!taken.has(ref)) {
        taken.add(ref);
        continue;
      }
      const existing = originalRefs.get(ref);
      if (existing !== undefined && sameJson(existing, op.part)) {
        // Already applied to this plan: leave the part as it is.
        skipAdd.add(ref);
        continue;
      }
      const next = freshRef(ref, taken);
      taken.add(next);
      renames.set(ref, next);
    }

    for (const op of fix.ops as PatchOp[]) {
      switch (op.op) {
        case "add-part": {
          if (skipAdd.has(op.part.ref)) break;
          const ref = renames.get(op.part.ref) ?? op.part.ref;
          parts.push({ ...structuredClone(op.part), ref });
          break;
        }
        case "add-connection": {
          const from = renameEndpoint(op.from, renames);
          const to = renameEndpoint(op.to, renames);
          const key = pairKey(from, to);
          if (from === to || existingPairs.has(key) || addedPairs.has(key)) break;
          addedPairs.add(key);
          added.push({ from, to } as Conn);
          break;
        }
        case "remove-connection":
          if (!stale && inRange(op.connection)) removed.add(op.connection);
          break;
        case "move-end": {
          if (stale || !inRange(op.connection)) break;
          const key = `${String(op.connection)}:${op.end}`;
          if (!moved.has(key)) moved.set(key, renameEndpoint(op.to, renames));
          break;
        }
        case "set-variant":
        case "set-value": {
          const ref = renames.get(op.ref) ?? op.ref;
          const part = partByRef(ref);
          if (part === undefined) break;
          const what = op.op === "set-variant" ? "variant" : "value";
          const value = op.op === "set-variant" ? op.variant : op.value;
          const key = `${ref}:${what}`;
          if (setOnce.has(key)) break;
          setOnce.set(key, JSON.stringify(value));
          if (op.op === "set-variant") part.variant = value;
          else part.value = value;
          break;
        }
        case "set-param": {
          const ref = renames.get(op.ref) ?? op.ref;
          const part = partByRef(ref);
          if (part === undefined) break;
          const key = `${ref}:param:${op.key}`;
          if (setOnce.has(key)) break;
          setOnce.set(key, JSON.stringify(op.value));
          const params = { ...((part.params as { [k: string]: JsonValue } | undefined) ?? {}) };
          params[op.key] = structuredClone(op.value);
          part.params = params;
          break;
        }
      }
    }
  }

  const kept: Conn[] = [];
  originalConnections.forEach((c, i) => {
    if (removed.has(i)) return;
    const next: Conn = { ...c };
    const from = moved.get(`${String(i)}:from`);
    const to = moved.get(`${String(i)}:to`);
    if (from !== undefined) next.from = from;
    if (to !== undefined) next.to = to;
    kept.push(next);
  });
  out.connections = [...kept, ...added] as IGORPlan["connections"];
  return out;
}
