import { describe, expect, it } from "vitest";
import { readPinConstants } from "./pin-constants";

describe("readPinConstants", () => {
  it("reads constants with and without a label comment; ignores other lines", () => {
    const text = ["// header", "#pragma once", "#define PIN_LED1_A 26  // D26", "#define PIN_U1_AOUT 34", "#define OTHER 5", ""].join("\n");
    expect(readPinConstants(text)).toEqual({
      ok: true,
      pins: [
        { ref: "LED1", pin: "A", gpio: 26, label: "D26" },
        { ref: "U1", pin: "AOUT", gpio: 34, label: null },
      ],
    });
  });
  it("a PIN_ line that does not match is an issue, never a guess", () => {
    const r = readPinConstants("#define PIN_LED1_A 26\n#define PIN_led1_A 26\n#define PIN_SW1_A D27\n#define PIN_SW1_A 0x1B");
    expect(r).toEqual({
      ok: false,
      issues: [
        { line: 2, text: "#define PIN_led1_A 26" },
        { line: 3, text: "#define PIN_SW1_A D27" },
        { line: 4, text: "#define PIN_SW1_A 0x1B" },
      ],
    });
  });
  it("imports nothing from src/bridge (Req 14.2, 14.6)", async () => {
    const { readFileSync } = await import("node:fs");
    const src = readFileSync(new URL("./pin-constants.ts", import.meta.url), "utf8");
    expect(src).not.toMatch(/from\s+["'][^"']*bridge/);
  });
});
