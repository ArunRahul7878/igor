/**
 * Words and numbers for the guided-build screens. Pure.
 * Expected readings come from the rule check's gates and tolerance from the
 * part card; this file only formats them.
 */
import type { Library } from "../parts";
import type { GateRequirement } from "../rules";
import type { FaultSignature, Gate } from "./guide";

export interface GateExpectation {
  /** Meter setting shown as a word beside the icon. */
  setting: "Continuity (beep)" | "Resistance (Ω)" | "Diode (▶|)";
  /** The reading to expect, for example `Beeps` or `209 to 231 Ω`. */
  reading: string;
  /** Where the numbers come from, for example `220 Ω ± 5 %, from the resistor card`. */
  basis: string;
  /** For a resistance gate, the band as numbers so the page can draw it. */
  band: { min: number; max: number; nominal: number; tolerancePct: number } | null;
}

function ohmText(v: number): string {
  if (v >= 1000) return `${Number((v / 1000).toFixed(2))} kΩ`;
  return `${Number(v.toFixed(1))} Ω`;
}

/**
 * Resolve what a gate expects. Returns null when the gate names a rule gate
 * that the check did not produce: the page must then say it cannot show the gate.
 */
export function gateExpectation(
  gate: Gate,
  ruleGates: readonly GateRequirement[],
  library: Library,
  plan: { parts: { ref: string; part: string; value?: string; variant?: string }[] },
): GateExpectation | null {
  const setting = gate.mode === "continuity" ? "Continuity (beep)" : gate.mode === "diode" ? "Diode (▶|)" : "Resistance (Ω)";
  if ("layout" in gate.expectFrom) {
    return {
      setting,
      reading: gate.expectFrom.layout === "continuity" ? "Beeps" : "Silent, no beep",
      basis: "From the breadboard layout: these holes are joined by the rail and the black wire.",
      band: null,
    };
  }
  if ("planner" in gate.expectFrom) return plannerExpectation(gate, gate.expectFrom.planner);
  const ruleId = gate.expectFrom.rule;
  const rule = ruleGates.find((g) => g.id === ruleId);
  if (rule === undefined || rule.check.expect === undefined) return null;
  const e = rule.check.expect as { state?: string; min?: number; max?: number; unit?: string };
  if (e.state !== undefined) {
    return {
      setting,
      reading: e.state === "continuity" ? "Beeps" : "Silent, no beep",
      basis: `From IGOR's rule check (${rule.check.title}).`,
      band: null,
    };
  }
  if (e.min === undefined || e.max === undefined) return null;
  let basis = `From IGOR's rule check (${rule.check.title}).`;
  let band: GateExpectation["band"] = null;
  if (gate.toleranceFrom !== undefined) {
    const entry = plan.parts.find((p) => p.ref === gate.toleranceFrom);
    const card = entry === undefined ? undefined : library.partCards.get(entry.part)?.card;
    const variant = card?.variants?.find((v) => v.id === entry?.variant) ?? card?.variants?.find((v) => v.default);
    const vTol = (variant?.interface as { tolerance_pct?: number } | undefined)?.tolerance_pct;
    const tol = vTol ?? (card?.interface as { tolerance_pct?: number } | undefined)?.tolerance_pct;
    if (tol !== undefined) {
      const nominal = (e.min + e.max) / 2;
      band = { min: e.min, max: e.max, nominal, tolerancePct: tol };
      basis = `${ohmText(nominal)} ± ${tol} %, the tolerance on the ${card?.identity.name.split(",")[0].toLowerCase()} card.`;
    }
  }
  return { setting, reading: `${ohmText(e.min)} to ${ohmText(e.max)}`, basis, band };
}

/** A planner gate's expectation in words: the planner carries the rule check's interval itself. */
function plannerExpectation(
  gate: Gate,
  e: { state: "continuity" | "no-continuity" } | { min: number; max: number; unit: string },
): GateExpectation {
  const setting = gate.mode === "continuity" ? "Continuity (beep)" : gate.mode === "diode" ? "Diode (▶|)" : "Resistance (Ω)";
  const basis = "From IGOR's rule check, placed in the build by the planner.";
  if ("state" in e) {
    const reading =
      gate.mode === "diode" ? (e.state === "continuity" ? "A reading, not OL" : "OL") : e.state === "continuity" ? "Beeps" : "Silent, no beep";
    return { setting, reading, basis, band: null };
  }
  const fmt = (v: number) => (e.unit === "ohm" ? ohmText(v) : `${Number(v.toFixed(2))} ${e.unit}`);
  return { setting, reading: `${fmt(e.min)} to ${fmt(e.max)}`, basis, band: null };
}

/** Cause-and-fix words for a fault signature, from the fixture or from a card. */
export function faultText(fault: FaultSignature, library: Library): string {
  if (fault.text !== undefined) return fault.text;
  if (fault.fromCard !== undefined) {
    const card = library.partCards.get(fault.fromCard.part)?.card;
    const check = card?.checks.meter.find((m) => m.id === fault.fromCard?.check);
    const hint = check?.if_fail?.[fault.fromCard.index];
    if (hint !== undefined) return `${hint.likely} ${hint.fix}`;
  }
  return "Check this part against the step.";
}

/** Resistor value in ohms and tolerance for a plan part, from the plan and card. */
export function resistorSpec(
  ref: string,
  library: Library,
  plan: { parts: { ref: string; part: string; value?: string; variant?: string }[] },
  parse: (v: string) => { ok: true; value: { value: number; unit: string } } | { ok: false },
): { ohms: number; tolerancePct: number } | null {
  const entry = plan.parts.find((p) => p.ref === ref);
  if (entry?.value === undefined) return null;
  const card = library.partCards.get(entry.part)?.card;
  if (card === undefined) return null;
  const parsed = parse(entry.value);
  if (!parsed.ok || parsed.value.unit !== "ohm") return null;
  const variant = card.variants?.find((v) => v.id === entry.variant) ?? card.variants?.find((v) => v.default);
  const vTol = (variant?.interface as { tolerance_pct?: number } | undefined)?.tolerance_pct;
  const tol = vTol ?? (card.interface as { tolerance_pct?: number }).tolerance_pct;
  if (tol === undefined) return null;
  return { ohms: parsed.value.value, tolerancePct: tol };
}
