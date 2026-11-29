/** Task 5.2: the IGOR prompt generator, the stale test and the size test (Requirements 14.1 to 14.7). */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { promptFromDoc } from "../render/igor-prompt";
import { library, profile } from "../../tests/helpers/connect-fixtures";
import { replacePromptBlock } from "../../scripts/gen-igor-prompt";
import { igorPrompt, wordCount } from "./igor-prompt";

const DOC = path.resolve(__dirname, "../../docs/igor-prompt.md");

describe("igorPrompt", () => {
  it("is deterministic", () => {
    expect(igorPrompt(library, profile)).toBe(igorPrompt(library, profile));
  });

  it("lists every library card between PARTS and END PARTS, and the board's pin lists", () => {
    const text = igorPrompt(library, profile);
    const between = text.slice(text.indexOf("PARTS  ("), text.indexOf("END PARTS"));
    for (const id of library.partCards.keys()) expect(between).toContain(`${id} —`);
    expect(text).toContain(`"board": "${profile.id}"`);
    expect(text).toContain("- Signal pins you may use: D4 D13");
    expect(text).toContain("- I2C: SDA on D21, SCL on D22.");
    expect(text).toContain("{{IGOR_URL}}");
  });

  it("does not depend on the order cards were loaded", () => {
    const reversed = { ...library, partCards: new Map([...library.partCards].reverse()) };
    expect(igorPrompt(reversed, profile)).toBe(igorPrompt(library, profile));
  });
});

describe("docs/igor-prompt.md", () => {
  it("exists", () => {
    expect(existsSync(DOC)).toBe(true);
  });

  it("is not stale: its prompt block equals the generated text for the current data/", () => {
    const committed = promptFromDoc(readFileSync(DOC, "utf8"));
    expect(committed).toBe(igorPrompt(library, profile));
  });

  it("is at most 1 300 words", () => {
    expect(wordCount(igorPrompt(library, profile))).toBeLessThanOrEqual(1300);
  });

  it("the rewrite helper puts a changed prompt into the doc and leaves the rest alone", () => {
    const doc = readFileSync(DOC, "utf8");
    const changed = replacePromptBlock(doc, "NEW PROMPT");
    expect(promptFromDoc(changed)).toBe("NEW PROMPT");
    expect(changed.startsWith(doc.slice(0, doc.indexOf("````text")))).toBe(true);
    expect(replacePromptBlock(doc, promptFromDoc(doc) as string)).toBe(doc);
  });

  it("the home page still reads the committed file", () => {
    const src = readFileSync(path.resolve(__dirname, "../../app/start/prompt-source.ts"), "utf8");
    expect(src).toContain('"docs", "igor-prompt.md"');
  });
});
