/** Task 4.1: find_part, get_part, get_board (Requirements 6.1 to 6.7, 2.4). */
import { describe, expect, it } from "vitest";
import { findById } from "../../parts";
import { defaultProfile, library, makeCtx, profile } from "../../../tests/helpers/connect-fixtures";
import { findPartTool } from "./find-part";
import { getBoardTool } from "./get-board";
import { getPartTool } from "./get-part";

describe("find_part", () => {
  it("finds HC-SR04 by marking or name with reason and trust level, and lists it as unverified", async () => {
    const ctx = await makeCtx();
    const r = findPartTool({ query: "HC-SR04" }, library, ctx);
    const res = r.result as { matches: { id: string; reason: string; trust_level: string }[] };
    expect(res.matches.length).toBeGreaterThan(0);
    expect(res.matches[0]).toMatchObject({ id: "hc-sr04", trust_level: expect.any(String) });
    expect(r.unverified.map((u) => u.id)).toContain("hc-sr04");
  });

  it("gives an empty list for no match and a schema error for garbage", async () => {
    const ctx = await makeCtx();
    expect(findPartTool({ query: "zzz-nothing" }, library, ctx).result).toEqual({ matches: [] });
    for (const g of [null, {}, { query: 3 }, { query: "a".repeat(500) }]) {
      expect(findPartTool(g, library, ctx).result).toMatchObject({ kind: "schema_error" });
    }
  });
});

describe("get_part", () => {
  it("returns the card exactly as stored", async () => {
    const r = getPartTool({ id: "hc-sr04" }, library, await makeCtx());
    expect((r.result as { card: unknown }).card).toEqual(findById(library, "hc-sr04")!.card);
    expect(r.unverified.map((u) => u.id)).toEqual(["hc-sr04"]);
  });

  it("states that no card has an unknown id, without throwing", async () => {
    const r = getPartTool({ id: "nope" }, library, await makeCtx());
    expect(r.result).toEqual({ found: false, id: "nope" });
    expect(r.unverified).toEqual([]);
    expect(getPartTool(undefined, library, await makeCtx()).result).toMatchObject({ kind: "schema_error" });
  });
});

describe("get_board", () => {
  it("returns the default profile with no id, and a profile by id", async () => {
    const ctx = await makeCtx();
    expect((getBoardTool({}, library, profile, ctx).result as { board: unknown }).board).toEqual(defaultProfile());
    const byId = getBoardTool({ id: profile.id }, library, profile, ctx);
    expect((byId.result as { board: { id: string } }).board.id).toBe(profile.id);
    expect(byId.unverified.map((u) => u.id)).toEqual([profile.id]);
  });

  it("states that no profile has an unknown id", async () => {
    expect(getBoardTool({ id: "nope" }, library, profile, await makeCtx()).result).toEqual({ found: false, id: "nope" });
    expect(getBoardTool([], library, profile, await makeCtx()).result).toMatchObject({ kind: "schema_error" });
  });
});
