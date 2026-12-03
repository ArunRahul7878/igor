"use client";

import { useRef, useState } from "react";
import type { InstallDeps, InstallFailure, InstallProgress, InstallResult, InstallStage } from "../../src/bridge/flash";
import { INSTALL_FAILURE_TEXT, installIgor } from "../../src/bridge/flash";
import { SIM_BOARD_PROFILE } from "../../src/bridge/sim-firmware";
import type { SerialPortLike } from "../../src/bridge/web-serial-transport";
import { requestBoardPort } from "../../src/bridge/web-serial-transport";
import { PortHelp } from "./port-help";

type Phase =
  | { kind: "idle" }
  /** noPort: the port list was closed with no port chosen, so the help for an empty list shows. */
  | { kind: "confirm"; noPort?: boolean }
  | { kind: "choosing" }
  | { kind: "running"; progress: InstallProgress }
  | { kind: "done"; fwVersion: string; chip: string }
  | { kind: "failed"; failure: InstallFailure; detail: string };

export interface InstallPanelProps {
  /** Web Serial is available (Chrome or Edge on a computer). */
  supported: boolean;
  /** Why installing is not possible right now (for example: the board is connected below). */
  blocked?: string | null;
  /** Ask the person for the port. Injected in tests. */
  requestPort?: () => Promise<SerialPortLike>;
  /** The installer's outside world for a chosen port. Injected in tests. */
  makeDeps?: (port: SerialPortLike) => InstallDeps | Promise<InstallDeps>;
  onFinished?: (r: InstallResult) => void;
}

const USB_CHIPS = (SIM_BOARD_PROFILE.usb_serial?.usb_ids ?? []).map((u) => u.chip);

const STAGES: { stage: InstallStage; label: string }[] = [
  { stage: "downloading", label: "Download and check the IGOR firmware" },
  { stage: "connecting", label: "Put the board into install mode" },
  { stage: "writing", label: "Write the firmware" },
  { stage: "verifying", label: "Check what the board stored" },
  { stage: "restarting", label: "Restart the board" },
  { stage: "checking", label: "Ask the board which firmware it runs" },
];

async function defaultDeps(port: SerialPortLike): Promise<InstallDeps> {
  const { browserInstallDeps } = await import("../../src/bridge/esptool-loader");
  return browserInstallDeps(port);
}

export default function InstallPanel({ supported, blocked = null, requestPort, makeDeps, onFinished }: InstallPanelProps) {
  const [phase, setPhase] = useState<Phase>({ kind: "idle" });
  const running = useRef(false);

  const box = "rounded-xl border border-[#2a322e] bg-[#151a18] p-4";
  const primary = "flex min-h-14 w-full items-center justify-center rounded-lg bg-[#f2b33d] px-5 text-lg font-bold text-[#1a1405] disabled:opacity-40";
  const secondary = "flex min-h-14 w-full items-center justify-center rounded-lg border border-[#3a443f] px-5 text-lg font-semibold text-[#ebe7db] disabled:opacity-40";

  // The only path to flashing: this runs from the "Yes, replace ..." or "Try again" tap.
  const start = async () => {
    if (running.current) return;
    running.current = true;
    setPhase({ kind: "choosing" });
    try {
      let port: SerialPortLike;
      try {
        port = await (requestPort ?? (() => requestBoardPort(SIM_BOARD_PROFILE.usb_serial?.usb_ids ?? [])))();
      } catch (e) {
        // The person closed the port chooser. With no port chosen, say what usually empties the list.
        setPhase({ kind: "confirm", noPort: e instanceof DOMException && e.name === "NotFoundError" });
        return;
      }
      const deps = await (makeDeps ?? defaultDeps)(port);
      const result = await installIgor(deps, (progress) => setPhase({ kind: "running", progress }));
      setPhase(result.ok ? { kind: "done", fwVersion: result.fwVersion, chip: result.chip } : { kind: "failed", failure: result.failure, detail: result.detail });
      onFinished?.(result);
    } catch (e) {
      setPhase({ kind: "failed", failure: "connect_failed", detail: e instanceof Error ? e.message : String(e) });
    } finally {
      running.current = false;
    }
  };

  const current = phase.kind === "running" ? phase.progress.stage : null;
  const currentIndex = current === null ? -1 : STAGES.findIndex((s) => s.stage === current);

  return (
    <section aria-label="Install IGOR" className={`${box} flex flex-col gap-3`}>
      <h2 className="text-[17px] font-semibold text-[#ebe7db]">Install IGOR on my board</h2>

      {!supported && (
        <p className="text-[15px] leading-snug text-[#cfcbbf]">Installing needs Chrome or Edge on a computer, like connecting does.</p>
      )}

      {supported && phase.kind === "idle" && (
        <>
          <p className="text-[15px] leading-snug text-[#cfcbbf]">
            A new board needs the IGOR program once. It takes about a minute, here in the browser; nothing gets installed on this computer.
          </p>
          {blocked !== null && <p className="text-[15px] text-[#9ba39c]">{blocked}</p>}
          <button type="button" className={secondary} disabled={blocked !== null} onClick={() => setPhase({ kind: "confirm" })}>
            Install IGOR on my board
          </button>
        </>
      )}

      {supported && phase.kind === "confirm" && (
        <>
          <ol className="flex list-decimal flex-col gap-2 pl-5 text-[16px] leading-snug text-[#ebe7db]">
            <li>Plug the board into this computer with a USB cable that carries data (some cables only charge).</li>
            <li>
              Tap the yellow button. The browser asks which port to use: pick the one named{" "}
              <strong className="text-[#f2b33d]">{USB_CHIPS[0] ?? "USB to UART"}</strong>
              {USB_CHIPS.length > 1 ? ` (on some boards it says ${USB_CHIPS.slice(1).join(" or ")})` : ""}.
            </li>
            <li>Keep the cable in until IGOR says it is done.</li>
          </ol>
          {phase.noPort === true && <PortHelp testId="install-port-help" />}
          <p role="note" className="rounded-lg border border-[#f2b33d] bg-[#2a2210] px-3 py-2.5 text-[15px] leading-snug text-[#ffe7b3]">
            <strong>This replaces whatever program is on the board now.</strong> Anything it was doing before stops for good.
          </p>
          <button type="button" className={primary} onClick={start}>Yes, replace the program on my board</button>
          <button type="button" className={secondary} onClick={() => setPhase({ kind: "idle" })}>Not now</button>
        </>
      )}

      {supported && phase.kind === "choosing" && <p className="text-[15px] text-[#cfcbbf]">Pick the board&apos;s port in the browser&apos;s list…</p>}

      {supported && phase.kind === "running" && (
        <>
          <ol aria-label="Install steps" className="flex flex-col gap-1.5 text-[15px]">
            {STAGES.map((s, i) => (
              <li key={s.stage} aria-current={i === currentIndex ? "step" : undefined} className={i < currentIndex ? "text-[#7fd18b]" : i === currentIndex ? "font-semibold text-[#ebe7db]" : "text-[#5c665f]"}>
                <span aria-hidden className="inline-block w-5">{i < currentIndex ? "✓" : i === currentIndex ? "›" : "·"}</span>
                {s.label}
              </li>
            ))}
          </ol>
          {phase.progress.stage === "writing" && (
            <div
              role="progressbar"
              aria-label="Writing the firmware"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={phase.progress.percent}
              className="h-3 w-full overflow-hidden rounded-full bg-[#2a322e]"
            >
              <div className="h-full bg-[#f2b33d] transition-[width]" style={{ width: `${phase.progress.percent}%` }} />
            </div>
          )}
          {phase.progress.stage === "writing" && <p className="text-[15px] text-[#cfcbbf]">{phase.progress.percent}% written. Do not unplug the board.</p>}
          {phase.progress.stage === "connecting" && (
            <p className="text-[15px] text-[#9ba39c]">If this takes more than a few seconds, hold the button marked BOOT on the board until the progress bar appears.</p>
          )}
        </>
      )}

      {phase.kind === "done" && (
        <>
          <p role="status" className="flex items-center gap-2 text-[16px] text-[#ebe7db]">
            <span className="inline-block h-2.5 w-2.5 rounded-full bg-[#7fd18b]" aria-hidden />
            <span><strong className="text-[#7fd18b]">IGOR {phase.fwVersion} is on your board</strong>, and the board answered.</span>
          </p>
          <p className="text-[15px] text-[#9ba39c]">Next: tap Connect my board. Chip: {phase.chip}.</p>
        </>
      )}

      {phase.kind === "failed" && (
        <>
          <div role="alert" className="rounded-lg border border-[#e5604d] bg-[#2a1714] px-3 py-2.5 text-[15px] leading-snug text-[#ffd9d2]">
            <p className="font-semibold">{INSTALL_FAILURE_TEXT[phase.failure].title}</p>
            <p className="mt-1">{INSTALL_FAILURE_TEXT[phase.failure].next}</p>
          </div>
          <details className="text-sm text-[#9ba39c]">
            <summary>What the installer saw</summary>
            <p className="mt-1 font-mono" style={{ fontFamily: "var(--font-plex-mono), monospace" }}>{phase.detail}</p>
          </details>
          <button type="button" className={primary} onClick={start}>Try again</button>
          <button type="button" className={secondary} onClick={() => setPhase({ kind: "idle" })}>Cancel</button>
        </>
      )}
    </section>
  );
}
