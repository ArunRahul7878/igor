/**
 * Contract: FIRMWARE_COMMANDS equals the command tables in section 8 of
 * docs/contracts/firmware-serial-protocol.md. The document is the contract.
 *
 * Validates: Requirements 3.7, 3.8
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

import { FIRMWARE_COMMANDS } from "../../src/parts/integrity/firmware-commands";

const DOC_PATH = resolve(__dirname, "../../docs/contracts/firmware-serial-protocol.md");

/** Text of section 8 (from its "## 8." heading up to the next "## " heading). */
function commandSection(doc: string): string {
  const lines = doc.split(/\r?\n/);
  const start = lines.findIndex((l) => /^##\s+8\.\s/.test(l));
  if (start < 0) throw new Error("Section '## 8.' not found in the protocol document");
  let end = lines.length;
  for (let i = start + 1; i < lines.length; i++) {
    if (/^##\s(?!#)/.test(lines[i] ?? "")) {
      end = i;
      break;
    }
  }
  return lines.slice(start, end).join("\n");
}

/** Command names: first-column backticked identifiers of table rows, minus the `cmd` header. */
export function parseDocCommands(doc: string): string[] {
  const names: string[] = [];
  for (const line of commandSection(doc).split("\n")) {
    const match = /^\|\s*`([a-z][a-z0-9_]*)`\s*\|/.exec(line.trim());
    if (match?.[1] !== undefined && match[1] !== "cmd") names.push(match[1]);
  }
  return names;
}

describe("firmware commands vs docs/contracts/firmware-serial-protocol.md", () => {
  const docCommands = parseDocCommands(readFileSync(DOC_PATH, "utf8"));

  it("parses 26 distinct commands from the document", () => {
    expect(docCommands).toHaveLength(26);
    expect(new Set(docCommands).size).toBe(docCommands.length);
  });

  it("FIRMWARE_COMMANDS equals the documented command set", () => {
    const doc = new Set(docCommands);
    const code = new Set(FIRMWARE_COMMANDS);
    const missing = [...doc].filter((c) => !code.has(c)).sort();
    const extra = [...code].filter((c) => !doc.has(c)).sort();
    const message = `missing from FIRMWARE_COMMANDS: [${missing.join(", ")}]; extra in FIRMWARE_COMMANDS: [${extra.join(", ")}]`;
    expect({ missing, extra }, message).toEqual({ missing: [], extra: [] });
    expect(FIRMWARE_COMMANDS).toHaveLength(code.size);
  });
});
