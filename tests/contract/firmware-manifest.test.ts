/**
 * The firmware the browser installs (public/firmware/, written by `npm run firmware:build`):
 * every committed file matches the manifest's size and SHA-256, the offsets match the build's own
 * partition table, and the versions agree with the bridge and the firmware source.
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

import { parseManifest } from "../../src/bridge/firmware-manifest";
import { PROTO_MAJOR, PROTO_MINOR } from "../../src/bridge/protocol";
import { FW_VERSION, SIM_BOARD_PROFILE } from "../../src/bridge/sim-firmware";
import { FIRMWARE_SOURCES, parsePartitionTable } from "../../scripts/firmware-build";

const DIR = resolve(__dirname, "../../public/firmware");
const raw = JSON.parse(readFileSync(resolve(DIR, "manifest.json"), "utf8")) as unknown;
const parsed = parseManifest(raw);
if (!parsed.ok) throw new Error(`manifest invalid: ${parsed.reason}`);
const m = parsed.manifest;
const bytes = (path: string) => new Uint8Array(readFileSync(resolve(DIR, path)));
const file = (role: string) => m.files.find((f) => f.role === role)!;

describe("public/firmware/manifest.json", () => {
  it("every file's size and SHA-256 match the committed file", () => {
    for (const f of m.files) {
      const b = bytes(f.path);
      expect(b.length, f.path).toBe(f.size);
      expect(createHash("sha256").update(b).digest("hex"), f.path).toBe(f.sha256);
      expect(f.offset_hex).toBe(`0x${f.offset.toString(16)}`);
    }
  });
  it("protocol and firmware version equal the bridge's and the firmware source's", () => {
    expect(m.proto).toBe(PROTO_MAJOR);
    expect(m.proto_minor).toBe(PROTO_MINOR);
    expect(m.fw_version).toBe(FW_VERSION);
    const core = readFileSync(resolve(__dirname, "../../firmware/lib/igor_core/core.h"), "utf8");
    expect(core).toContain(`kFwVersion = "${m.fw_version}"`);
  });
  it("is for this board and chip, built from a committed source", () => {
    expect(m.board).toBe(SIM_BOARD_PROFILE.id);
    expect(m.chip).toBe("ESP32");
    expect(m.source_commit).toMatch(/^[0-9a-f]{40}$/);
    expect(m.source_dirty).toBe(false);
  });
  it("was built from the latest firmware source (run npm run firmware:build after changing firmware/)", () => {
    let last: string;
    try {
      last = execFileSync("git", ["log", "-1", "--format=%H", "--", ...FIRMWARE_SOURCES], { cwd: resolve(__dirname, "../.."), encoding: "utf8" }).trim();
    } catch {
      return; // no git here: the hash and size checks above still hold
    }
    if (last === "") return; // history too shallow to see the firmware's last commit
    expect(m.source_commit).toBe(last);
  });
  it("staleness covers the firmware sources and the pin generator (spec firmware-and-bridge task 8.2)", () => {
    // The board-profile fields the generator reads reach the image only through
    // firmware/lib/igor_core/pins_generated.h, which firmware-pins-sync.test.ts keeps current.
    expect(FIRMWARE_SOURCES).toEqual(["firmware/lib", "firmware/src", "firmware/platformio.ini", "scripts/gen-firmware-pins.ts"]);
    const pins = readFileSync(resolve(__dirname, "../../firmware/lib/igor_core/pins_generated.h"), "utf8");
    expect(pins).toContain(`"${SIM_BOARD_PROFILE.id}"`);
  });
  it("fw_version disagreeing with FW_VERSION or core.h fails (checked both ways)", () => {
    const core = readFileSync(resolve(__dirname, "../../firmware/lib/igor_core/core.h"), "utf8");
    const inCore = /kFwVersion\s*=\s*"([^"]+)"/.exec(core)?.[1];
    expect(inCore).toBe(FW_VERSION);
    expect(m.fw_version).toBe(inCore);
  });
  it("offsets: bootloader at 0x1000, partition table at 0x8000, otadata and app where the table says", () => {
    expect(file("bootloader").offset).toBe(0x1000);
    expect(file("partition-table").offset).toBe(0x8000);
    const table = parsePartitionTable(bytes(file("partition-table").path));
    const otadata = table.find((p) => p.type === 1 && p.subtype === 0)!;
    const app = table.find((p) => p.type === 0 && (p.subtype === 0x10 || p.subtype === 0))!;
    expect(file("ota-data").offset).toBe(otadata.offset);
    expect(file("ota-data").size).toBe(otadata.size);
    expect(file("app").offset).toBe(app.offset);
    expect(file("app").size).toBeLessThanOrEqual(app.size);
  });
  it("the bootloader and the app are ESP32 images (magic 0xE9), boot_app0 selects app0", () => {
    expect(bytes(file("bootloader").path)[0]).toBe(0xe9);
    expect(bytes(file("app").path)[0]).toBe(0xe9);
    const ota = bytes(file("ota-data").path);
    expect(ota.every((x) => x === 0xff) || ota[0] === 0x01).toBe(true);
  });
  it("the app image carries the version string", () => {
    const text = Buffer.from(bytes(file("app").path)).toString("latin1");
    expect(text).toContain(m.fw_version);
  });
  it("parseManifest refuses overlaps, unknown roles and paths outside the folder", () => {
    const clone = () => JSON.parse(JSON.stringify(raw)) as { files: { offset: number; role: string; path: string }[] };
    const a = clone();
    a.files[1]!.offset = a.files[0]!.offset + 1;
    expect(parseManifest(a).ok).toBe(false);
    const b = clone();
    b.files[0]!.role = "mystery";
    expect(parseManifest(b).ok).toBe(false);
    const c = clone();
    c.files[0]!.path = "../secret.bin";
    expect(parseManifest(c).ok).toBe(false);
  });
});
