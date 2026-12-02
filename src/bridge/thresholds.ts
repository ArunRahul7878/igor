/**
 * Changing a rule's number without a new firmware (spec firmware-and-bridge
 * task 9.6). The contract allows it as a second `config_set`: `release_all`
 * ends run mode (C-04), the config is built again from the plan with one number
 * changed, and the same store, read-back, pin-sync and mode change run again.
 * The plan hash is the hash of the changed plan, so the board never holds
 * settings whose hash names another plan. Pure apart from the calls on `api`.
 */
import type { IGORPlan } from "../parts";
import type { RuleContext } from "../rules";
import { putOnBoard, stopBoard } from "./board-session";
import type { PutOutcome } from "./board-session";
import type { CommandApi } from "./client";
import { runPlanFor } from "./run-plan";
import type { RunPlan } from "./run-plan";

export interface ThresholdLeaf {
  /** Index in `behavior.rules`. */
  rule: number;
  /** Child indexes under `all` or `any` down to the condition; empty for a plain condition. */
  path: number[];
  reading: string;
  op: string;
  value: number;
}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);

function leavesOf(cond: unknown, rule: number, path: number[], out: ThresholdLeaf[]): void {
  if (!isObj(cond)) return;
  const kids = Array.isArray(cond.all) ? cond.all : Array.isArray(cond.any) ? cond.any : null;
  if (kids !== null) {
    kids.forEach((k, i) => leavesOf(k, rule, [...path, i], out));
    return;
  }
  if (typeof cond.reading === "string" && typeof cond.op === "string" && typeof cond.value === "number") out.push({ rule, path, reading: cond.reading, op: cond.op, value: cond.value });
}

/** Every number a rule compares a reading with, in plan order. */
export function thresholdLeaves(plan: IGORPlan): ThresholdLeaf[] {
  const out: ThresholdLeaf[] = [];
  (plan.behavior?.rules ?? []).forEach((r, i) => leavesOf((r as { when?: unknown }).when, i, [], out));
  return out;
}

/** A copy of the plan with that one number changed. The original is not touched. */
export function withThreshold(plan: IGORPlan, leaf: Pick<ThresholdLeaf, "rule" | "path">, value: number): IGORPlan {
  const copy = JSON.parse(JSON.stringify(plan)) as IGORPlan;
  const rule = (copy.behavior?.rules ?? [])[leaf.rule] as { when?: unknown } | undefined;
  let node: unknown = rule?.when;
  for (const i of leaf.path) {
    const o = node as Obj;
    node = (Array.isArray(o.all) ? o.all : (o.any as unknown[]))[i];
  }
  if (isObj(node)) node.value = value;
  return copy;
}

export type UpdateOutcome = { status: "updated"; run: Extract<RunPlan, { ok: true }> } | { status: "refused"; text: string } | Exclude<PutOutcome, { status: "running" }>;

/** Stop, rebuild the config from the changed plan, store it with pin sync, and run it. */
export async function updateThreshold(api: CommandApi, ctx: RuleContext, plan: IGORPlan, leaf: Pick<ThresholdLeaf, "rule" | "path">, value: number): Promise<UpdateOutcome> {
  if (!Number.isFinite(value)) return { status: "refused", text: "Type a number." };
  const changed = withThreshold(plan, leaf, value);
  const run = runPlanFor(changed, ctx);
  if (!run.ok) return { status: "refused", text: `IGOR cannot use that number. ${run.sentences[0] ?? ""}`.trim() };
  const stopped = await stopBoard(api);
  if (!stopped.ok) return { status: "link", text: stopped.text };
  const out = await putOnBoard(api, run);
  return out.status === "running" ? { status: "updated", run } : out;
}