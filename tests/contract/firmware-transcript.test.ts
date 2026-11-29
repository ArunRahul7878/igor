/**
 * Contract: what the real firmware core answers is accepted by the bridge's codec.
 *
 * firmware/test/transcript.generated.json is written by the firmware's native tests
 * (`npm run firmware:test`, test_transcript.cpp): a scripted session against the fake board, with
 * every line the core sent. Each line must parse with `parseBoardLine`, every successful response
 * must pass `parseResult` for its command, and every error code must be one the contract lists.
 * Regenerate the file after changing the firmware.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

import { COMMAND_NAMES, ERROR_CODES, isCommandName, parseBoardLine, parseResult } from "../../src/bridge";

interface Entry {
  request: string;
  lines: string[];
}

const PATH = resolve(__dirname, "../../firmware/test/transcript.generated.json");
const transcript = JSON.parse(readFileSync(PATH, "utf8")) as { entries: Entry[] };

function requestOf(e: Entry): { id: number; cmd: string } | null {
  try {
    const o = JSON.parse(e.request) as { id?: unknown; cmd?: unknown };
    return typeof o.id === "number" && typeof o.cmd === "string" ? { id: o.id, cmd: o.cmd } : null;
  } catch {
    return null;
  }
}

describe("firmware transcript vs src/bridge codec", () => {
  it("has a scripted session", () => {
    expect(transcript.entries.length).toBeGreaterThan(50);
  });

  it("every board line is a valid frame or a known-shape event", () => {
    for (const e of transcript.entries) {
      for (const line of e.lines) {
        const p = parseBoardLine(line);
        expect(p.kind, `${line} (after ${e.request})`).not.toBe("invalid");
        expect(p.kind, line).not.toBe("ignored");
        expect(Buffer.byteLength(line, "utf8") + 1).toBeLessThanOrEqual(4096);
      }
    }
  });

  it("every successful response has the result shape of its command", () => {
    for (const e of transcript.entries) {
      const req = requestOf(e);
      if (req === null || !isCommandName(req.cmd)) continue;
      for (const line of e.lines) {
        const p = parseBoardLine(line);
        if (p.kind !== "response" || p.id !== req.id || !p.ok) continue;
        const checked = parseResult(req.cmd, p.res);
        expect(checked.ok, `${req.cmd}: ${line} ${checked.ok ? "" : checked.error.message}`).toBe(true);
      }
    }
  });

  it("every error code is one the contract lists", () => {
    for (const e of transcript.entries)
      for (const line of e.lines) {
        const p = parseBoardLine(line);
        if (p.kind === "response" && !p.ok) expect(ERROR_CODES as readonly string[], line).toContain(p.err.code);
      }
  });

  it("covers every command with a successful response", () => {
    const seen = new Set<string>();
    for (const e of transcript.entries) {
      const req = requestOf(e);
      if (req === null) continue;
      for (const line of e.lines) {
        const p = parseBoardLine(line);
        if (p.kind === "response" && p.id === req.id && p.ok) seen.add(req.cmd);
      }
    }
    expect([...COMMAND_NAMES].filter((c) => !seen.has(c))).toEqual([]);
  });

  it("boot comes first, hello lists exactly the 26 commands, and progress events carry the id", () => {
    const first = parseBoardLine(transcript.entries[0]!.lines[0]!);
    expect(first.kind === "event" && first.event.evt).toBe("boot");
    const hello = transcript.entries.find((e) => requestOf(e)?.cmd === "hello")!;
    const res = JSON.parse(hello.lines[0]!) as { res: { caps: string[] } };
    expect(res.res.caps).toEqual([...COMMAND_NAMES]);
    const pulses = transcript.entries.flatMap((e) => e.lines).map((l) => JSON.parse(l) as { evt?: string; id?: number });
    const progress = pulses.filter((x) => x.evt === "pulses");
    expect(progress.length).toBeGreaterThan(0);
    for (const p of progress) expect(typeof p.id).toBe("number");
    for (const evt of ["released", "reading", "rule", "fault"]) expect(pulses.some((x) => x.evt === evt), evt).toBe(true);
  });
});
