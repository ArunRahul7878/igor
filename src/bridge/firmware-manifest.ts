/**
 * The firmware manifest (public/firmware/manifest.json, written by
 * scripts/firmware-build.ts) and its checks. Pure.
 */
import { sha256Hex as pureSha256Hex } from "./sha256";

export interface ManifestFile {
  /** Relative to the manifest's folder. */
  path: string;
  role: "bootloader" | "partition-table" | "ota-data" | "app";
  offset: number;
  offset_hex: string;
  size: number;
  sha256: string;
}

export interface FirmwareManifest {
  firmware: "igor";
  fw_version: string;
  proto: number;
  proto_minor: number;
  board: string;
  chip: string;
  flash: { mode: string; freq: string; size: string };
  source_commit: string;
  source_dirty: boolean;
  files: ManifestFile[];
}

const ROLES = ["bootloader", "partition-table", "ota-data", "app"] as const;
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** Parse and check the shape of a manifest. Overlapping files or a missing role make it invalid. */
export function parseManifest(json: unknown): { ok: true; manifest: FirmwareManifest } | { ok: false; reason: string } {
  if (!isObj(json)) return { ok: false, reason: "not an object" };
  if (json.firmware !== "igor") return { ok: false, reason: "firmware is not igor" };
  for (const k of ["fw_version", "board", "chip", "source_commit"] as const) if (typeof json[k] !== "string") return { ok: false, reason: `${k} missing` };
  for (const k of ["proto", "proto_minor"] as const) if (!Number.isInteger(json[k])) return { ok: false, reason: `${k} missing` };
  if (!isObj(json.flash)) return { ok: false, reason: "flash missing" };
  if (!Array.isArray(json.files) || json.files.length === 0) return { ok: false, reason: "files missing" };
  const files: ManifestFile[] = [];
  for (const f of json.files as unknown[]) {
    if (!isObj(f) || typeof f.path !== "string" || !Number.isInteger(f.offset) || !Number.isInteger(f.size) || typeof f.sha256 !== "string" || !/^[0-9a-f]{64}$/.test(f.sha256)) {
      return { ok: false, reason: "bad file entry" };
    }
    if (!(ROLES as readonly string[]).includes(f.role as string)) return { ok: false, reason: `unknown role ${String(f.role)}` };
    if (f.path.includes("..") || f.path.startsWith("/")) return { ok: false, reason: "file path leaves the folder" };
    files.push(f as unknown as ManifestFile);
  }
  for (const r of ROLES) if (!files.some((f) => f.role === r)) return { ok: false, reason: `no ${r} file` };
  const sorted = [...files].sort((a, b) => a.offset - b.offset);
  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i - 1]!.offset + sorted[i - 1]!.size > sorted[i]!.offset) return { ok: false, reason: `${sorted[i - 1]!.path} overlaps ${sorted[i]!.path}` };
  }
  return { ok: true, manifest: json as unknown as FirmwareManifest };
}

export function hex(bytes: ArrayBuffer | Uint8Array): string {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let s = "";
  for (const x of b) s += x.toString(16).padStart(2, "0");
  return s;
}

/**
 * SHA-256 of an image, in the asynchronous shape the installer's dependencies use.
 * One implementation: it is the pure `sha256Hex` of `./sha256` (spec
 * firmware-and-bridge task 2.1), no Web Crypto.
 */
export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  return pureSha256Hex(bytes);
}
