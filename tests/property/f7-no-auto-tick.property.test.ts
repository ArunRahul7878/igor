import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { pinMapOf } from "../../src/bridge/pin-map";
import { planHashOf } from "../../src/bridge/plan-hash";
import { runConfigFor } from "../../src/bridge/run-config";
import { sketchFor } from "../../src/bridge/sketch";
import { stageCheckSteps } from "../../src/bridge/stage-steps";
import type { IGORBoardProfile, Library } from "../../src/parts";
import { buildableExamples, library, profile } from "../helpers/bridge-guides";
import { fcParams } from "./helpers/fc-config";

// Feature: firmware-and-bridge, Property 8: F7 No auto-tick
// **Validates: Requirements 15.4, 25.1, 25.2, 25.3**
// Oracle: deep-frozen inputs with a deep clone taken before the call (a write throws or
// shows as a difference), and a source scan of app/ and src/bridge for assignments to
// done, result, verified_by or trust.

const ROOT = path.resolve(__dirname, "../..");
function deepFreeze<T>(v: T): T {
  if (v !== null && typeof v === "object" && !Object.isFrozen(v)) {
    Object.freeze(v);
    for (const k of Object.keys(v as object)) deepFreeze((v as Record<string, unknown>)[k]);
  }
  return v;
}
function sources(dir: string): { name: string; text: string }[] {
  const out: { name: string; text: string }[] = [];
  for (const n of readdirSync(dir).sort()) {
    const full = path.join(dir, n);
    if (statSync(full).isDirectory()) out.push(...sources(full));
    else if (/\.(ts|tsx)$/.test(n) && !/\.test\.tsx?$/.test(n)) out.push({ name: path.relative(ROOT, full), text: readFileSync(full, "utf8") });
  }
  return out;
}
export function trustWrites(src: string): string[] {
  const code = src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`])\/\/[^\n]*/g, "$1");
  return [...code.matchAll(/(?:\.|\[\s*["'])(done|result|verified_by|verified|trust)(?:["']\s*\])?\s*(?:=(?!=)|\+=|\|\|=|&&=|\?\?=)/g)].map((m) => m[0]);
}

const frozenProfile = deepFreeze(structuredClone(profile)) as IGORBoardProfile;
const frozenLibrary: Library = { ...library, partCards: new Map([...library.partCards].map(([k, v]) => [k, deepFreeze(structuredClone(v))])) };
const examples = buildableExamples().map((e) => ({ name: e.name, plan: deepFreeze(structuredClone(e.plan)), guide: deepFreeze(structuredClone(e.guide)) }));
const snapshot = () => JSON.stringify({ cards: [...frozenLibrary.partCards.values()].map((c) => c.card.trust), profile: frozenProfile.trust });

describe("F7: no auto-tick", () => {
  it("bridge functions leave every card's and the profile's trust, done, result and verified_by unchanged", () => {
    const before = snapshot();
    fc.assert(
      fc.property(fc.integer({ min: 0, max: examples.length - 1 }), fc.nat(), (i, s) => {
        const { plan, guide } = examples[i]!;
        planHashOf(plan);
        pinMapOf(guide, plan, frozenLibrary, frozenProfile);
        runConfigFor(plan, guide, frozenLibrary, frozenProfile);
        sketchFor(plan, guide, frozenLibrary, frozenProfile);
        stageCheckSteps(guide, s % guide.stages.length, plan, frozenLibrary, frozenProfile);
        expect(snapshot()).toBe(before);
      }),
      fcParams(),
    );
  });
  it("the scan finds such a write in an example", () => {
    expect(trustWrites("check.done = true;")).toEqual([".done ="]);
    expect(trustWrites('card["trust"] = x;')).toEqual(['["trust"] =']);
    expect(trustWrites("if (c.done === true) x();")).toEqual([]);
  });
  it("no file in app/ or src/bridge assigns done, result, verified_by or trust", () => {
    const found = [...sources(path.join(ROOT, "app")), ...sources(path.join(ROOT, "src/bridge"))].flatMap((s) => trustWrites(s.text).map((w) => `${s.name}: ${w}`));
    expect(found).toEqual([]);
  });
});
