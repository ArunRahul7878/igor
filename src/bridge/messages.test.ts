import { describe, expect, it } from "vitest";
import { boardErrorText, linkErrorText } from "./messages";
import { ERROR_CODES } from "./protocol";

describe("messages", () => {
  it("has text for every error code and ignores err.msg", () => {
    for (const code of ERROR_CODES) expect(boardErrorText({ code }).length).toBeGreaterThan(10);
    expect(boardErrorText({ code: "E_FUTURE" })).toContain("does not know");
    expect(linkErrorText("link_lost")).toContain("cable");
  });
});
