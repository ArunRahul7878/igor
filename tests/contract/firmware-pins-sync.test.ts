/**
 * Pin sync for the firmware: the pin-policy header compiled into the board is generated from the
 * board profile (scripts/gen-firmware-pins.ts). This fails when the committed header is stale, and
 * checks the generated classes against the table in section 6 of the protocol contract.
 * Fix a failure with: npm run firmware:pins
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

import {
  CARDS_HEADER,
  PINS_HEADER,
  cardCommands,
  classify,
  loadBoard,
  renderCardsHeader,
  renderPinsHeader,
} from "../../scripts/gen-firmware-pins";

const CONTRACT = readFileSync(resolve(__dirname, "../../docs/contracts/firmware-serial-protocol.md"), "utf8");

/** GPIO lists per class from the section 6 table, e.g. "| Input only | 34, 35, 36, 39 | ...". */
function contractClass(label: string): number[] {
  const row = CONTRACT.split(/\r?\n/).find((l) => l.startsWith(`| ${label} |`));
  if (row === undefined) throw new Error(`row ${label} not found in contract section 6`);
  return (row.split("|")[2] ?? "").split(",").map((s) => Number.parseInt(s.trim(), 10)).filter((n) => Number.isInteger(n));
}

describe("firmware pin sync (generated pin table)", () => {
  it("pins_generated.h is up to date with the board profile", () => {
    expect(readFileSync(PINS_HEADER, "utf8")).toBe(renderPinsHeader(loadBoard()));
  });

  it("card_commands_generated.h is up to date with the part cards", () => {
    expect(readFileSync(CARDS_HEADER, "utf8")).toBe(renderCardsHeader(cardCommands()));
  });

  it("generated classes equal the contract's pin policy table", () => {
    const rows = classify(loadBoard());
    const of = (cls: string): number[] => rows.filter((r) => r.cls === cls).map((r) => r.gpio);
    expect(of("input_only")).toEqual(contractClass("Input only"));
    expect(of("strapping")).toEqual(contractClass("Strapping"));
    expect(of("general")).toEqual(contractClass("General"));
    const forbidden = of("forbidden");
    for (const g of contractClass("Forbidden")) expect(forbidden).toContain(g);
    // "and any number not on the headers": everything not usable is forbidden
    expect(forbidden.length + of("input_only").length + of("strapping").length + of("general").length).toBe(40);
  });
});
