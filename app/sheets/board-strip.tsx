"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { BridgeClient, LinkError, commandApi } from "../../src/bridge/client";
import type { CommandApi, ConnectOutcome } from "../../src/bridge/client";
import { liveLine, liveRows } from "../../src/bridge/live-panel";
import { linkErrorText } from "../../src/bridge/messages";
import { putOnBoard, stopBoard } from "../../src/bridge/board-session";
import { SIM_BOARD_PROFILE } from "../../src/bridge/sim-firmware";
import type { RunPlan } from "../../src/bridge/run-plan";
import { initialRunView, reduceRunEvents } from "../../src/bridge/run-view";
import type { RunViewState } from "../../src/bridge/run-view";
import type { Transport } from "../../src/bridge/transport";
import { WebSerialTransport, requestBoardPort, webSerialSupported } from "../../src/bridge/web-serial-transport";
import InstallPanel from "../connect/install-panel";
import type { InstallPanelProps } from "../connect/install-panel";

type Phase =
  | { kind: "idle" }
  | { kind: "working"; text: string }
  | { kind: "no_igor"; text: string }
  | { kind: "refused"; text: string }
  | { kind: "running" }
  | { kind: "stopped"; text: string }
  | { kind: "lost"; text: string };

export interface BoardStripProps {
  run: RunPlan;
  /** Override the browser check (tests). */
  supported?: boolean;
  /** Ask for the port and open it (tests give a simulator). */
  openLink?: () => Promise<Transport>;
  installProps?: Pick<InstallPanelProps, "requestPort" | "makeDeps">;
}

const subscribeNever = (): (() => void) => () => undefined;

async function openBoardLink(): Promise<Transport> {
  const port = await requestBoardPort(SIM_BOARD_PROFILE.usb_serial?.usb_ids ?? []);
  return WebSerialTransport.open(port);
}

const NO_IGOR_TEXT = "This board did not answer like IGOR. Check you chose the ESP32's port. If IGOR is not on the board yet, install it below, then press the button again.";

/** The screen-only "Put it on my board" strip of the wiring sheets page (spec firmware-and-bridge task 9.2 and 9.3). */
export default function BoardStrip({ run, supported, openLink = openBoardLink, installProps }: BoardStripProps) {
  const detected = useSyncExternalStore(subscribeNever, () => webSerialSupported(), () => null);
  const hasSerial = supported ?? detected;
  const [phase, setPhase] = useState<Phase>({ kind: "idle" });
  const [view, setView] = useState<RunViewState | null>(null);
  const clientRef = useRef<BridgeClient | null>(null);
  const apiRef = useRef<CommandApi | null>(null);
  const busy = useRef(false);

  useEffect(
    () => () => {
      void clientRef.current?.close();
    },
    [],
  );

  const press = useCallback(async () => {
    if (!run.ok || busy.current) return;
    busy.current = true;
    setView(null);
    setPhase({ kind: "working", text: "Choose the board's port in the browser's list…" });
    await clientRef.current?.close();
    clientRef.current = null;
    apiRef.current = null;
    try {
      let transport: Transport;
      try {
        transport = await openLink();
      } catch (e) {
        if (e instanceof DOMException && e.name === "NotFoundError") setPhase({ kind: "idle" });
        else setPhase({ kind: "refused", text: "Could not open the port. Another program (a serial monitor, the Arduino IDE) may be using it." });
        return;
      }
      const client = new BridgeClient(transport);
      let outcome: ConnectOutcome;
      try {
        setPhase({ kind: "working", text: "Asking the board who it is…" });
        outcome = await client.connect();
      } catch (e) {
        void client.close();
        setPhase({ kind: "lost", text: e instanceof LinkError ? linkErrorText(e.kind) : "Something went wrong with the connection." });
        return;
      }
      if (outcome.status !== "ready") {
        void client.close();
        setPhase({
          kind: "no_igor",
          text: outcome.status === "proto_mismatch" ? `This board speaks protocol ${outcome.boardProto}; this IGOR speaks ${outcome.hostProto}. Install the current IGOR below, then press the button again.` : NO_IGOR_TEXT,
        });
        return;
      }
      const api = commandApi(client);
      clientRef.current = client;
      apiRef.current = api;
      let state = initialRunView("board", run.parts);
      setView(state);
      client.on((ev) => {
        state = reduceRunEvents(state, ev, true);
        setView(state);
      });
      client.onClosed((e) => {
        if (clientRef.current !== client) return;
        clientRef.current = null;
        apiRef.current = null;
        setPhase({ kind: "lost", text: `The link to the board dropped. ${linkErrorText(e.kind)}` });
      });
      setPhase({ kind: "working", text: "Storing the plan on the board and checking its pins…" });
      const out = await putOnBoard(api, run);
      if (out.status === "running") setPhase({ kind: "running" });
      else if (out.status === "link") setPhase({ kind: "lost", text: out.text });
      else setPhase({ kind: "refused", text: out.text });
    } finally {
      busy.current = false;
    }
  }, [run, openLink]);

  const stop = useCallback(async () => {
    const api = apiRef.current;
    if (api === null) return;
    const out = await stopBoard(api);
    setPhase(out.ok ? { kind: "stopped", text: out.text } : { kind: "lost", text: out.text });
  }, []);

  const btn = "cursor-pointer rounded-lg border border-[#4a5562] bg-[#1e242b] px-3.5 py-2 text-sm font-semibold text-[#ebe7db] hover:border-[#718096] hover:bg-[#272f38] disabled:cursor-wait disabled:opacity-60";
  const primary = "cursor-pointer rounded-lg bg-[#f2b33d] px-3.5 py-2 text-sm font-bold text-[#1a1405] hover:bg-[#f7c560] disabled:cursor-wait disabled:opacity-60";

  if (!run.ok) {
    return (
      <p className="text-sm text-[#9ba39c]" data-testid="board-unavailable">
        IGOR cannot put this plan on a board yet. {run.sentences[0] ?? ""}
      </p>
    );
  }
  if (hasSerial === null) return null;
  if (!hasSerial) {
    return (
      <p className="text-sm text-[#9ba39c]" data-testid="board-no-serial">
        To put this plan on your board from here, open this page in Chrome or Edge on a computer.
      </p>
    );
  }

  const rows = view === null ? null : liveRows({ config: run.config, parts: run.parts, units: run.units }, view);
  const faults = view === null ? [] : Object.values(view.faults);

  return (
    <div className="flex flex-col gap-2 border-t border-[#23282d] pt-2" data-testid="board-strip">
      {(phase.kind === "idle" || phase.kind === "stopped" || phase.kind === "refused" || phase.kind === "no_igor") && (
        <p className="text-sm text-[#9ba39c]">
          The board will start driving its pins as the plan says. Do the wiring and the meter checks on the sheets first.
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        {(phase.kind === "idle" || phase.kind === "stopped" || phase.kind === "refused" || phase.kind === "no_igor") && (
          <button type="button" data-testid="put-on-board" onClick={press} className={primary}>
            Put it on my board
          </button>
        )}
        {phase.kind === "working" && (
          <button type="button" disabled className={btn}>
            Working…
          </button>
        )}
        {phase.kind === "running" && (
          <button type="button" data-testid="stop-board" onClick={stop} className={btn}>
            Stop
          </button>
        )}
        {phase.kind === "lost" && (
          <button type="button" data-testid="reconnect-board" onClick={press} className={primary}>
            Reconnect
          </button>
        )}
        {phase.kind === "working" && <span className="text-sm text-[#c9c5b9]" role="status">{phase.text}</span>}
      </div>

      {(phase.kind === "refused" || phase.kind === "no_igor" || phase.kind === "lost") && (
        <p role="alert" data-testid="board-problem" className="rounded-lg border border-[#e5604d] bg-[#2a1714] px-3 py-2 text-sm text-[#ffd9d2]">
          {phase.text}
        </p>
      )}
      {phase.kind === "stopped" && (
        <p role="status" data-testid="board-stopped" className="text-sm text-[#c9c5b9]">
          {phase.text}
        </p>
      )}
      {phase.kind === "no_igor" && (
        <div data-testid="install-detour">
          <InstallPanel
            supported
            {...installProps}
            onFinished={(r) => {
              if (r.ok) setPhase({ kind: "idle" });
            }}
          />
        </div>
      )}

      {phase.kind === "running" && rows !== null && view !== null && (
        <section aria-label="Live from the board" data-testid="live-panel" className="rounded-lg border border-[#2a322e] bg-[#151a18] px-3 py-2 text-sm text-[#ebe7db]">
          <p data-testid="live-line" aria-live="polite">
            {rows.readings.length + rows.outputs.length === 0 ? "Running. This plan has no rule to show." : liveLine(rows)}
          </p>
          {view.alive && <p className="mt-1 font-semibold text-[#7fd18b]" data-testid="board-alive">It&apos;s alive!</p>}
          {faults.map((f) => (
            <p key={f.sentence} className="mt-1 text-[#ffd9d2]">
              {f.sentence}
            </p>
          ))}
        </section>
      )}
    </div>
  );
}