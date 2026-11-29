/**
 * "Install IGOR on my board": the flashing sequence, with every outside thing
 * injected (download, hashing, the esptool loader, the IGOR client), so the
 * whole sequence is tested against fakes. The browser wiring is in
 * `esptool-loader.ts`; the page is app/connect/install-panel.tsx.
 *
 * Order, and why:
 *  1. download the manifest and every file, and check each size and SHA-256
 *     before the board is touched (a broken download never reaches flash);
 *  2. connect to the ROM bootloader (esptool resets the board into it through
 *     DTR/RTS; if that fails, holding BOOT does it by hand);
 *  3. refuse anything that is not the chip the manifest is for;
 *  4. write every file at its offset; esptool checks each one by MD5 against
 *     what the flasher stub reads back from flash;
 *  5. hard reset, release the port, open it again as the IGOR link and run the
 *     normal handshake (boot event or `hello`): the board must report the
 *     manifest's firmware version and protocol.
 */
import type { ConnectOutcome } from "./client";
import type { FirmwareManifest, ManifestFile } from "./firmware-manifest";
import { parseManifest } from "./firmware-manifest";

export type InstallStage = "downloading" | "connecting" | "writing" | "verifying" | "restarting" | "checking";

export type InstallProgress =
  | { stage: Exclude<InstallStage, "writing"> }
  | { stage: "writing"; percent: number; file: string };

export type InstallFailure =
  | "download_failed"
  | "image_corrupt"
  | "connect_failed"
  | "wrong_chip"
  | "write_failed"
  | "verify_failed"
  | "no_answer"
  | "version_mismatch";

export type InstallResult =
  | { ok: true; fwVersion: string; proto: string; chip: string }
  | { ok: false; failure: InstallFailure; detail: string };

/** What the sequence needs from esptool-js (adapter in esptool-loader.ts). */
export interface FlashLoader {
  /** Reset into the ROM bootloader and sync. Returns the chip family, e.g. "ESP32". */
  connect(): Promise<{ chipFamily: string; description: string }>;
  /** Write and MD5-verify every image. `onProgress` gets the file index and bytes written of that file. */
  write(images: { data: Uint8Array; address: number }[], onProgress: (fileIndex: number, written: number, total: number) => void): Promise<void>;
  /** Hard reset into the new program. */
  reset(): Promise<void>;
  /** Release the serial port. */
  close(): Promise<void>;
}

export interface IgorProbe {
  connect(): Promise<ConnectOutcome>;
  close(): Promise<void>;
}

export interface InstallDeps {
  /** Folder that holds manifest.json, e.g. "/firmware/". */
  baseUrl: string;
  fetchBytes(url: string): Promise<Uint8Array>;
  fetchJson(url: string): Promise<unknown>;
  sha256Hex(bytes: Uint8Array): Promise<string>;
  openLoader(): Promise<FlashLoader>;
  /** Open the same port again as the IGOR link (after the loader released it). */
  openIgor(): Promise<IgorProbe>;
}

export class ImageError extends Error {}

const errText = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/** Download the manifest and the files and check them. Throws ImageError on a mismatch. */
export async function loadFirmware(deps: Pick<InstallDeps, "baseUrl" | "fetchBytes" | "fetchJson" | "sha256Hex">): Promise<{ manifest: FirmwareManifest; images: { file: ManifestFile; data: Uint8Array }[] }> {
  const parsed = parseManifest(await deps.fetchJson(`${deps.baseUrl}manifest.json`));
  if (!parsed.ok) throw new ImageError(`manifest: ${parsed.reason}`);
  const images: { file: ManifestFile; data: Uint8Array }[] = [];
  for (const file of [...parsed.manifest.files].sort((a, b) => a.offset - b.offset)) {
    const data = await deps.fetchBytes(`${deps.baseUrl}${file.path}`);
    if (data.length !== file.size) throw new ImageError(`${file.path}: ${data.length} bytes, expected ${file.size}`);
    const sha = await deps.sha256Hex(data);
    if (sha !== file.sha256) throw new ImageError(`${file.path}: SHA-256 ${sha}, expected ${file.sha256}`);
    images.push({ file, data });
  }
  return { manifest: parsed.manifest, images };
}

export async function installIgor(deps: InstallDeps, report: (p: InstallProgress) => void): Promise<InstallResult> {
  report({ stage: "downloading" });
  let fw: Awaited<ReturnType<typeof loadFirmware>>;
  try {
    fw = await loadFirmware(deps);
  } catch (e) {
    return { ok: false, failure: e instanceof ImageError ? "image_corrupt" : "download_failed", detail: errText(e) };
  }
  const { manifest, images } = fw;

  report({ stage: "connecting" });
  let loader: FlashLoader | null = null;
  let chip: { chipFamily: string; description: string };
  try {
    loader = await deps.openLoader();
    chip = await loader.connect();
  } catch (e) {
    await loader?.close().catch(() => undefined);
    return { ok: false, failure: "connect_failed", detail: errText(e) };
  }
  if (chip.chipFamily !== manifest.chip) {
    await loader.close().catch(() => undefined);
    return { ok: false, failure: "wrong_chip", detail: `this board is an ${chip.description}; the IGOR firmware is for the ${manifest.chip}` };
  }

  const total = images.reduce((n, i) => n + i.data.length, 0);
  const before = images.map((_, i) => images.slice(0, i).reduce((n, x) => n + x.data.length, 0));
  let last = 0;
  let verifying = false;
  report({ stage: "writing", percent: 0, file: images[0]!.file.path });
  try {
    await loader.write(
      images.map((i) => ({ data: i.data, address: i.file.offset })),
      (fileIndex, written, of) => {
        const img = images[fileIndex];
        if (img === undefined) return;
        const done = before[fileIndex]! + (of > 0 ? (written / of) * img.data.length : 0);
        const percent = Math.min(100, Math.floor((done / total) * 100));
        if (percent > last) {
          last = percent;
          report({ stage: "writing", percent, file: img.file.path });
        }
        if (fileIndex === images.length - 1 && written >= of && !verifying) {
          verifying = true;
          report({ stage: "verifying" });
        }
      },
    );
  } catch (e) {
    await loader.close().catch(() => undefined);
    return { ok: false, failure: /md5/i.test(errText(e)) ? "verify_failed" : "write_failed", detail: errText(e) };
  }
  if (!verifying) report({ stage: "verifying" });

  report({ stage: "restarting" });
  try {
    await loader.reset();
  } finally {
    await loader.close().catch(() => undefined);
  }

  report({ stage: "checking" });
  let probe: IgorProbe | null = null;
  try {
    probe = await deps.openIgor();
    const outcome = await probe.connect();
    if (outcome.status === "no_firmware") return { ok: false, failure: "no_answer", detail: "the board did not answer after the reset" };
    if (outcome.status === "proto_mismatch") return { ok: false, failure: "version_mismatch", detail: `the board speaks protocol ${outcome.boardProto}; this firmware is protocol ${manifest.proto}` };
    const h = outcome.hello;
    if (h.fw !== "igor" || h.fw_version !== manifest.fw_version || h.proto !== manifest.proto || h.proto_minor !== manifest.proto_minor || h.board !== manifest.board) {
      return { ok: false, failure: "version_mismatch", detail: `the board reports ${h.fw} ${h.fw_version}, protocol ${h.proto}.${h.proto_minor}, board ${h.board}; expected igor ${manifest.fw_version}, protocol ${manifest.proto}.${manifest.proto_minor}, board ${manifest.board}` };
    }
    return { ok: true, fwVersion: h.fw_version, proto: `${h.proto}.${h.proto_minor}`, chip: chip.description };
  } catch (e) {
    return { ok: false, failure: "no_answer", detail: errText(e) };
  } finally {
    await probe?.close().catch(() => undefined);
  }
}

/** Plain-language text for each failure. The BOOT hint goes with a failed connection. */
export const INSTALL_FAILURE_TEXT: Record<InstallFailure, { title: string; next: string }> = {
  download_failed: { title: "IGOR could not download the firmware.", next: "Check this computer is online and try again. Nothing was written to the board." },
  image_corrupt: { title: "The downloaded firmware did not match its checksum.", next: "Nothing was written to the board. Reload the page and try again." },
  connect_failed: {
    title: "The board did not go into install mode.",
    next: "Hold down the button marked BOOT on the board, tap Try again, and let go of BOOT when the progress bar starts to move. If it still fails, try another USB cable: some cables only charge.",
  },
  wrong_chip: { title: "This is not the board IGOR's firmware is for.", next: "Nothing was written. IGOR's firmware is for the ESP32 DevKit V1 (30 pins)." },
  write_failed: { title: "Writing stopped part way.", next: "Keep the cable plugged in and try again. The board needs a complete install before it will run anything." },
  verify_failed: { title: "The board's memory did not read back what was written.", next: "Try again. If it fails twice, try another USB cable or another USB port." },
  no_answer: { title: "The firmware was written, but the board did not answer afterwards.", next: "Press the EN button on the board once, then tap Connect my board. If nothing answers, install again." },
  version_mismatch: { title: "The board answered with a different firmware version.", next: "Install again. If it keeps happening, tell IGOR's maintainers." },
};
