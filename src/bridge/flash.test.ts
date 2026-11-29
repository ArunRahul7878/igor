import { createHash } from "node:crypto";
import fc from "fast-check";
import { describe, expect, it } from "vitest";

import { fcParams } from "../../tests/property/helpers/fc-config";
import type { ConnectOutcome } from "./client";
import type { FlashLoader, InstallDeps, InstallProgress } from "./flash";
import { INSTALL_FAILURE_TEXT, installIgor } from "./flash";
import { sha256Hex } from "./firmware-manifest";
import { md5Hex } from "./md5";
import { FW_VERSION } from "./sim-firmware";
import { PROTO_MAJOR, PROTO_MINOR } from "./protocol";

const sha = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");
const img = (n: number, seed: number) => Uint8Array.from({ length: n }, (_, i) => (i * 31 + seed) & 0xff);

const FILES = {
  "b/bootloader.bin": img(300, 1),
  "b/partitions.bin": img(64, 2),
  "b/boot_app0.bin": img(32, 3),
  "b/igor.bin": img(900, 4),
};
const MANIFEST = {
  firmware: "igor",
  fw_version: FW_VERSION,
  proto: PROTO_MAJOR,
  proto_minor: PROTO_MINOR,
  board: "esp32-devkit-v1-30pin",
  chip: "ESP32",
  flash: { mode: "keep", freq: "keep", size: "keep" },
  source_commit: "a".repeat(40),
  source_dirty: false,
  files: [
    { path: "b/igor.bin", role: "app", offset: 0x10000, offset_hex: "0x10000", size: 900, sha256: sha(FILES["b/igor.bin"]) },
    { path: "b/bootloader.bin", role: "bootloader", offset: 0x1000, offset_hex: "0x1000", size: 300, sha256: sha(FILES["b/bootloader.bin"]) },
    { path: "b/partitions.bin", role: "partition-table", offset: 0x8000, offset_hex: "0x8000", size: 64, sha256: sha(FILES["b/partitions.bin"]) },
    { path: "b/boot_app0.bin", role: "ota-data", offset: 0xe000, offset_hex: "0xe000", size: 32, sha256: sha(FILES["b/boot_app0.bin"]) },
  ],
};

const HELLO = { fw: "igor", fw_version: FW_VERSION, proto: PROTO_MAJOR, proto_minor: PROTO_MINOR, board: "esp32-devkit-v1-30pin", chip: "ESP32-D0WD-V3", mac: "x", mode: "test" as const, reset_reason: "external" as const, uptime_ms: 100, caps: [], config: null };

interface Rig {
  deps: InstallDeps;
  log: string[];
  written: { data: Uint8Array; address: number }[];
  progress: InstallProgress[];
}

function rig(over: {
  files?: Record<string, Uint8Array>;
  connect?: FlashLoader["connect"];
  write?: FlashLoader["write"];
  outcome?: ConnectOutcome | (() => Promise<ConnectOutcome>);
} = {}): Rig {
  const log: string[] = [];
  const written: { data: Uint8Array; address: number }[] = [];
  const files: Record<string, Uint8Array> = over.files ?? FILES;
  const loader: FlashLoader = {
    connect: over.connect ?? (async () => { log.push("connect"); return { chipFamily: "ESP32", description: "ESP32-D0WD-V3 (revision v3.1)" }; }),
    write:
      over.write ??
      (async (images, onProgress) => {
        log.push("write");
        images.forEach((im, i) => {
          written.push(im);
          for (let w = 0; w <= im.data.length; w += 128) onProgress(i, Math.min(w, im.data.length), im.data.length);
          onProgress(i, im.data.length, im.data.length);
        });
      }),
    reset: async () => { log.push("reset"); },
    close: async () => { log.push("close"); },
  };
  const deps: InstallDeps = {
    baseUrl: "/firmware/",
    fetchJson: async (u) => { log.push(`get ${u}`); return JSON.parse(JSON.stringify(MANIFEST)) as unknown; },
    fetchBytes: async (u) => {
      log.push(`get ${u}`);
      const b = files[u.replace("/firmware/", "")];
      if (b === undefined) throw new Error("404");
      return b;
    },
    sha256Hex,
    openLoader: async () => { log.push("open loader"); return loader; },
    openIgor: async () => {
      log.push("open igor");
      return {
        connect: async () => { log.push("hello"); const o = over.outcome ?? { status: "ready", boot: null, hello: HELLO, caps: [] }; return typeof o === "function" ? o() : o; },
        close: async () => { log.push("close igor"); },
      };
    },
  };
  return { deps, log, written, progress: [] };
}

async function run(r: Rig) {
  return installIgor(r.deps, (p) => r.progress.push(p));
}

describe("installIgor (fake esptool loader)", () => {
  it("downloads and checks everything, then connects, writes at the manifest offsets, verifies, resets, and confirms with hello", async () => {
    const r = rig();
    const res = await run(r);
    expect(res).toEqual({ ok: true, fwVersion: FW_VERSION, proto: `${PROTO_MAJOR}.${PROTO_MINOR}`, chip: "ESP32-D0WD-V3 (revision v3.1)" });
    expect(r.log).toEqual([
      "get /firmware/manifest.json",
      "get /firmware/b/bootloader.bin",
      "get /firmware/b/partitions.bin",
      "get /firmware/b/boot_app0.bin",
      "get /firmware/b/igor.bin",
      "open loader",
      "connect",
      "write",
      "reset",
      "close",
      "open igor",
      "hello",
      "close igor",
    ]);
    expect(r.written.map((w) => w.address)).toEqual([0x1000, 0x8000, 0xe000, 0x10000]);
    expect(r.written.map((w) => w.data)).toEqual([FILES["b/bootloader.bin"], FILES["b/partitions.bin"], FILES["b/boot_app0.bin"], FILES["b/igor.bin"]]);
    const stages = r.progress.map((p) => p.stage).filter((s, i, a) => i === 0 || s !== a[i - 1]);
    expect(stages).toEqual(["downloading", "connecting", "writing", "verifying", "restarting", "checking"]);
    const pct = r.progress.flatMap((p) => (p.stage === "writing" ? [p.percent] : []));
    expect(pct[0]).toBe(0);
    expect(pct.at(-1)).toBe(100);
    for (let i = 1; i < pct.length; i++) expect(pct[i]!).toBeGreaterThan(pct[i - 1]!);
  });

  it("a file that does not match its SHA-256 stops everything before the board is touched", async () => {
    const bad = { ...FILES, "b/igor.bin": img(900, 99) };
    const r = rig({ files: bad });
    expect(await run(r)).toMatchObject({ ok: false, failure: "image_corrupt" });
    expect(r.log).not.toContain("open loader");
    expect(r.written).toEqual([]);
  });

  it("a failed download stops before the board is touched", async () => {
    const { "b/igor.bin": _gone, ...rest } = FILES;
    void _gone;
    const r = rig({ files: rest });
    expect(await run(r)).toMatchObject({ ok: false, failure: "download_failed" });
    expect(r.log).not.toContain("open loader");
  });

  it("no answer from the ROM bootloader is connect_failed, with the BOOT hint, and the port is released", async () => {
    const r = rig({ connect: async () => { throw new Error("Failed to connect with the device"); } });
    expect(await run(r)).toMatchObject({ ok: false, failure: "connect_failed" });
    expect(r.log.at(-1)).toBe("close");
    expect(INSTALL_FAILURE_TEXT.connect_failed.next).toMatch(/BOOT/);
    expect(r.written).toEqual([]);
  });

  it("another chip is refused before anything is written", async () => {
    const r = rig({ connect: async () => ({ chipFamily: "ESP32-S3", description: "ESP32-S3 (QFN56)" }) });
    expect(await run(r)).toMatchObject({ ok: false, failure: "wrong_chip" });
    expect(r.written).toEqual([]);
    expect(r.log).not.toContain("write");
  });

  it("an MD5 mismatch is verify_failed; any other write error is write_failed; neither resets into a half image", async () => {
    const v = rig({ write: async () => { throw new Error("MD5 of file does not match data in flash!"); } });
    expect(await run(v)).toMatchObject({ ok: false, failure: "verify_failed" });
    expect(v.log).not.toContain("reset");
    const w = rig({ write: async () => { throw new Error("Timeout"); } });
    expect(await run(w)).toMatchObject({ ok: false, failure: "write_failed" });
  });

  it("silence after the reset is no_answer; a different version is version_mismatch", async () => {
    expect(await run(rig({ outcome: { status: "no_firmware" } }))).toMatchObject({ ok: false, failure: "no_answer" });
    expect(await run(rig({ outcome: { status: "ready", boot: null, hello: { ...HELLO, fw_version: "0.0.9" }, caps: [] } }))).toMatchObject({ ok: false, failure: "version_mismatch" });
    expect(await run(rig({ outcome: { status: "proto_mismatch", boardProto: 2, hostProto: 1, boot: null } }))).toMatchObject({ ok: false, failure: "version_mismatch" });
  });

  it("every failure has plain text", () => {
    for (const [k, v] of Object.entries(INSTALL_FAILURE_TEXT)) {
      expect(v.title.length, k).toBeGreaterThan(10);
      expect(v.next.length, k).toBeGreaterThan(10);
    }
  });
});

describe("md5Hex", () => {
  it("matches the RFC 1321 test vectors", () => {
    const t = (s: string) => md5Hex(new TextEncoder().encode(s));
    expect(t("")).toBe("d41d8cd98f00b204e9800998ecf8427e");
    expect(t("abc")).toBe("900150983cd24fb0d6963f7d28e17f72");
    expect(t("12345678901234567890123456789012345678901234567890123456789012345678901234567890")).toBe("57edf4a22be3c955ac49da2e2107b67a");
  });
  it("matches node:crypto for any bytes (property)", () => {
    fc.assert(
      fc.property(fc.uint8Array({ maxLength: 300 }), (b) => md5Hex(b) === createHash("md5").update(b).digest("hex")),
      fcParams(),
    );
  });
});
