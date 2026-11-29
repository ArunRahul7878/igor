/**
 * The virtual bench's one reading source: the Virtual Lab's reading API
 * (`readGateAt`, with `assume: "healthy"` and `unknown: "report"`). Pure.
 *
 * Policy (director's decision): a wrong reading blocks; a pass on an assumed
 * healthy part is a pass tagged "assumed: part not measured yet"; a check the
 * lab cannot decide says "IGOR cannot simulate this check yet", does not block
 * and is never shown as passed.
 */
import type { IGORBoardProfile, IGORBuildGuide, IGORPlan, Library } from "../parts";
import type { GuideFault } from "../planner";
import { readGateAt } from "../lab";
import type { LabContext, Reading } from "../lab";

export const ASSUMED_NOTE = "assumed: part not measured yet";
export const UNKNOWN_NOTE = "IGOR cannot simulate this check yet";

/** What a meter display shows. */
export interface MeterFace {
  /** `0.0 Ω`, `OL`, `220 Ω`, `1.9 V`, or `?`. */
  text: string;
  beep: boolean;
}

export interface LabRead {
  verdict: "pass" | "fail" | "unknown";
  /** True when the check does not block: a pass, or a check the lab cannot decide. Never true for `fail`. */
  ok: boolean;
  /** Passed on an assumed-healthy part. */
  assumed: boolean;
  face: MeterFace;
  /** "", ASSUMED_NOTE or UNKNOWN_NOTE. */
  note: string;
}

/** The lab context of a planner guide, with the stage pages' policy switched on. */
export function labContextOf(guide: IGORBuildGuide, plan: IGORPlan, library: Library, profile: IGORBoardProfile): LabContext {
  return { guide, plan, library, profile, assume: "healthy", unknown: "report" };
}

function ohms(v: number): string {
  return v >= 1000 ? `${Number((v / 1000).toFixed(2))} kΩ` : `${Number(v.toFixed(1))} Ω`;
}

/** The display for a lab reading. */
export function faceOf(r: Reading | null): MeterFace {
  if (r === null) return { text: "?", beep: false };
  switch (r.kind) {
    case "continuity":
      return r.state === "beep" ? { text: "0.0 Ω", beep: true } : { text: "OL", beep: false };
    case "resistance":
      return r.state === "OL" ? { text: "OL", beep: false } : { text: ohms(r.nominal_ohm), beep: false };
    case "diode":
      return r.state === "OL" ? { text: "OL", beep: false } : { text: r.v === null ? "▶ on" : `${Number(r.v.toFixed(2))} V`, beep: false };
    case "dc-voltage":
      return { text: `${Number(r.v.toFixed(2))} V`, beep: false };
    case "unknown":
      return { text: "?", beep: false };
  }
}

/** One planner gate read on the virtual bench, with a planner fault injected (or none). */
export function labRead(ctx: LabContext, gateId: string, fault: GuideFault | null = null): LabRead {
  const r = readGateAt(ctx, gateId, fault === null ? {} : { fault });
  const assumed = r.verdict === "pass" && r.basis === "assumed-healthy";
  return {
    verdict: r.verdict,
    ok: r.verdict !== "fail",
    assumed,
    face: faceOf(r.reading),
    note: r.verdict === "unknown" ? UNKNOWN_NOTE : assumed ? ASSUMED_NOTE : "",
  };
}
