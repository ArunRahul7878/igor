/**
 * Plan hash (contract section 10): `sha256:` + 64 lower-case hex digits of the
 * canonical plan text, `serializeDocument(plan, "igor-plan")`, as UTF-8. Pure.
 */
import { serializeDocument } from "../parts";
import type { IGORPlan } from "../parts";
import type { BridgeProblem } from "./problems";
import { problem } from "./problems";
import { sha256Hex, utf8Bytes } from "./sha256";

export type PlanHashResult = { ok: true; hash: string } | { ok: false; problem: BridgeProblem };

export function planHashOf(plan: IGORPlan): PlanHashResult {
  const s = serializeDocument(plan, "igor-plan");
  if (!s.ok) {
    return {
      ok: false,
      problem: problem("PLAN_HASH_UNSERIALIZABLE", "IGOR could not write this plan down in its fixed form, so it cannot tell the board which plan it holds. Check the plan for a value that is not plain data.", { field: s.path }),
    };
  }
  return { ok: true, hash: `sha256:${sha256Hex(utf8Bytes(s.text))}` };
}
