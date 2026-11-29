/**
 * Builds the IGOR firmware with PlatformIO and writes what the browser installer needs:
 *
 *   public/firmware/<board>/bootloader.bin, partitions.bin, boot_app0.bin, igor.bin
 *   public/firmware/manifest.json
 *
 *   npm run firmware:build
 *
 * The four files and their flash offsets are exactly what `pio run -t upload` writes for the
 * ESP32 (second-stage bootloader, partition table, OTA data that selects app0, the app). The
 * offsets are read from the build: the partition table's own entries give otadata and app0.
 * tests/contract/firmware-manifest.test.ts checks the committed files against the manifest.
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";

const ROOT = resolve(__dirname, "..");
/** Paths whose last commit is the manifest's `source_commit` (tests/contract/firmware-manifest.test.ts checks it). */
export const FIRMWARE_SOURCES = ["firmware/lib", "firmware/src", "firmware/platformio.ini", "scripts/gen-firmware-pins.ts"];
const FW = join(ROOT, "firmware");
const ENV = "esp32dev";
const BUILD = join(FW, ".pio/build", ENV);
const OUT_DIR = join(ROOT, "public/firmware");

/** ESP32 ROM loads the second-stage bootloader from here; the partition table sits at the IDF default. */
const BOOTLOADER_OFFSET = 0x1000;
const PARTITION_TABLE_OFFSET = 0x8000;

export interface PartitionEntry { name: string; type: number; subtype: number; offset: number; size: number }

/** Parse an ESP-IDF binary partition table (32-byte entries, magic 0xAA 0x50). */
export function parsePartitionTable(bin: Uint8Array): PartitionEntry[] {
  const out: PartitionEntry[] = [];
  const view = new DataView(bin.buffer, bin.byteOffset, bin.byteLength);
  for (let i = 0; i + 32 <= bin.length; i += 32) {
    if (bin[i] !== 0xaa || bin[i + 1] !== 0x50) break;
    const name = new TextDecoder().decode(bin.subarray(i + 12, i + 28)).replace(/\0[\s\S]*$/, "");
    out.push({ name, type: bin[i + 2]!, subtype: bin[i + 3]!, offset: view.getUint32(i + 4, true), size: view.getUint32(i + 8, true) });
  }
  return out;
}

function sha256(b: Uint8Array): string {
  return createHash("sha256").update(b).digest("hex");
}

function git(args: string[]): string {
  return execFileSync("git", args, { cwd: ROOT, encoding: "utf8" }).trim();
}

function coreConst(text: string, name: string): string {
  const m = new RegExp(`${name}\\s*=\\s*"?([^";]+)"?;`).exec(text);
  if (m === null) throw new Error(`firmware/lib/igor_core/core.h: ${name} not found`);
  return m[1]!.trim();
}

function bootApp0Path(): string {
  const core = process.env.PLATFORMIO_CORE_DIR ?? join(homedir(), ".platformio");
  const p = join(core, "packages/framework-arduinoespressif32/tools/partitions/boot_app0.bin");
  if (!existsSync(p)) throw new Error(`boot_app0.bin not found at ${p}; is the espressif32 platform installed?`);
  return p;
}

function main(): void {
  // Reproducible images (spec firmware-and-bridge task 8.1): the Arduino core prints __DATE__ and
  // __TIME__ in its chip report, and the app descriptor carries the ELF's hash, so a build depends on
  // the wall clock. GCC takes SOURCE_DATE_EPOCH for both; it is set to the time of the source commit,
  // and every object is rebuilt so no older timestamp survives in the build folder.
  const epoch = git(["log", "-1", "--format=%ct", "--", ...FIRMWARE_SOURCES]);
  // The checkout's own path (in __FILE__ of asserts and logs) is mapped away, so two clones in
  // different folders write the same bytes.
  const prefixMap = `-ffile-prefix-map=${ROOT}=.`;
  const env = { ...process.env, SOURCE_DATE_EPOCH: epoch, TZ: "UTC", PLATFORMIO_BUILD_FLAGS: [process.env.PLATFORMIO_BUILD_FLAGS, prefixMap].filter(Boolean).join(" ") };
  execFileSync("pio", ["run", "-d", FW, "-e", ENV, "-t", "clean"], { stdio: "inherit", env });
  execFileSync("pio", ["run", "-d", FW, "-e", ENV], { stdio: "inherit", env });

  const core = readFileSync(join(FW, "lib/igor_core/core.h"), "utf8");
  const pins = readFileSync(join(FW, "lib/igor_core/pins_generated.h"), "utf8");
  const board = /#define IGOR_BOARD_ID "([^"]+)"/.exec(pins)?.[1];
  if (board === undefined) throw new Error("IGOR_BOARD_ID not found in pins_generated.h");

  const partitions = new Uint8Array(readFileSync(join(BUILD, "partitions.bin")));
  const table = parsePartitionTable(partitions);
  const otadata = table.find((p) => p.type === 1 && p.subtype === 0);
  const app = table.find((p) => p.type === 0 && (p.subtype === 0x10 || p.subtype === 0x00));
  if (otadata === undefined || app === undefined) throw new Error("partition table has no otadata or app partition");

  const dir = join(OUT_DIR, board);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const parts: { name: string; src: string; offset: number; role: string }[] = [
    { name: "bootloader.bin", src: join(BUILD, "bootloader.bin"), offset: BOOTLOADER_OFFSET, role: "bootloader" },
    { name: "partitions.bin", src: join(BUILD, "partitions.bin"), offset: PARTITION_TABLE_OFFSET, role: "partition-table" },
    { name: "boot_app0.bin", src: bootApp0Path(), offset: otadata.offset, role: "ota-data" },
    { name: "igor.bin", src: join(BUILD, "firmware.bin"), offset: app.offset, role: "app" },
  ];
  const files = parts.map((p) => {
    copyFileSync(p.src, join(dir, p.name));
    const bytes = new Uint8Array(readFileSync(join(dir, p.name)));
    return { path: `${board}/${p.name}`, role: p.role, offset: p.offset, offset_hex: `0x${p.offset.toString(16)}`, size: bytes.length, sha256: sha256(bytes) };
  });
  const appSize = files.find((f) => f.role === "app")!.size;
  if (appSize > app.size) throw new Error(`app image ${appSize} bytes does not fit app0 (${app.size})`);

  // The image's inputs: the firmware sources and the generator of pins_generated.h (the board-profile
  // fields it reads reach the image only through that generated header, which lives in firmware/lib).
  const sourceFiles = FIRMWARE_SOURCES;
  const dirty = git(["status", "--porcelain", "--", ...sourceFiles]) !== "";
  const manifest = {
    note: "GENERATED by scripts/firmware-build.ts (npm run firmware:build). Do not edit.",
    firmware: "igor",
    fw_version: coreConst(core, "kFwVersion"),
    proto: Number(coreConst(core, "kProto")),
    proto_minor: Number(coreConst(core, "kProtoMinor")),
    board,
    chip: "ESP32",
    platformio_env: ENV,
    flash: { mode: "keep", freq: "keep", size: "keep", note: "esptool keeps the image headers PlatformIO wrote (dio, 40 MHz)." },
    source_commit: git(["log", "-1", "--format=%H", "--", ...sourceFiles]),
    source_dirty: dirty,
    files,
  };
  writeFileSync(join(OUT_DIR, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n");
  console.log(`wrote public/firmware/manifest.json and ${files.length} files for ${board}${dirty ? " (firmware sources have uncommitted changes)" : ""}`);
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === resolve(__filename)) main();
