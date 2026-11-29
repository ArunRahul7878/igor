/**
 * Schema examples for the board profile's `power.internal_paths` field (spec 5, virtual-lab, task 2.4).
 * Requirements 3.1, 3.2, 3.4, 3.5.
 */
import { describe, expect, it } from "vitest";
import { loadRealLibrary } from "../../tests/property/helpers/real-library";
import { validateDocument } from "./index";
import type { IGORBoardProfile } from "./index";

const real = loadRealLibrary();
const devkit = real.boards.find((b) => b.id === "esp32-devkit-v1-30pin") as IGORBoardProfile;

function withPaths(paths: unknown): unknown {
  const copy = structuredClone(devkit) as unknown as { power: Record<string, unknown> };
  if (paths === undefined) delete copy.power.internal_paths;
  else copy.power.internal_paths = paths;
  return copy;
}

function issues(doc: unknown) {
  return validateDocument(real.validator, "board-profile", "board.json", doc).issues;
}

const draft = {
  origin: "ai-draft",
  same_net: [["left.GND", "right.GND"]],
  regulator_path: null,
  vin_diode: null,
  gpio_protection: null,
  hand_checks: [{ id: "x", what: "w", how: "h", done: false, result: null }],
};

describe("board profile internal_paths field", () => {
  it("validates when absent, null, or a draft object", () => {
    expect(issues(withPaths(undefined))).toEqual([]);
    expect(issues(withPaths(null))).toEqual([]);
    expect(issues(withPaths(draft))).toEqual([]);
  });

  it("rejects a measured origin and a draft without hand checks", () => {
    expect(issues(withPaths({ ...draft, origin: "measured" })).length).toBeGreaterThan(0);
    const noChecks: Record<string, unknown> = { ...draft };
    delete noChecks.hand_checks;
    expect(issues(withPaths(noChecks)).length).toBeGreaterThan(0);
    expect(issues(withPaths({ ...draft, hand_checks: [] })).length).toBeGreaterThan(0);
  });

  it("every board profile in data/boards still validates", () => {
    for (const b of real.boards) expect(issues(b), b.id).toEqual([]);
  });

  it("the DevKit draft names real header pins, keeps every check open and leaves trust alone", () => {
    const paths = devkit.power.internal_paths;
    expect(paths).not.toBeNull();
    expect(paths).toBeDefined();
    if (paths === null || paths === undefined) return;
    expect(paths.origin).toBe("ai-draft");
    const headerPins = new Set(devkit.headers.flatMap((h) => h.pins.map((l) => `${h.id}.${l}`)));
    const named = [...paths.same_net.flat(), ...(paths.isolated ?? []).flatMap((e) => [...e.a, ...e.b])];
    for (const n of named) expect(headerPins.has(n), n).toBe(true);
    for (const c of paths.hand_checks) {
      expect(c.done, c.id).toBe(false);
      expect(c.result ?? null, c.id).toBeNull();
    }
    // Diode paths are not drafted: left null so the lab reads unknown there.
    expect(paths.regulator_path).toBeNull();
    expect(paths.vin_diode).toBeNull();
    expect(paths.gpio_protection).toBeNull();
    expect(devkit.trust.verified).toBe(false);
    expect(devkit.trust.verified_by).toBeNull();
  });
});
