import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { fillPromptUrl, IGOR_URL_PLACEHOLDER, promptFromDoc } from "./igor-prompt";

const doc = readFileSync(join(__dirname, "..", "..", "docs", "igor-prompt.md"), "utf8");

describe("the IGOR prompt from docs/igor-prompt.md", () => {
  it("is the text block under the prompt heading", () => {
    const p = promptFromDoc(doc);
    expect(p).not.toBeNull();
    expect(p!.startsWith("MY PROJECT:")).toBe(true);
    expect(p).toContain(IGOR_URL_PLACEHOLDER);
    expect(p).not.toContain("````");
  });

  it("fills every placeholder with the origin", () => {
    const filled = fillPromptUrl(promptFromDoc(doc)!, "https://igor.example/");
    expect(filled).not.toContain(IGOR_URL_PLACEHOLDER);
    expect(filled).toContain("Paste this plan into IGOR at https://igor.example");
  });

  it("is null for a doc with no block", () => {
    expect(promptFromDoc("# nothing here")).toBeNull();
  });
});
