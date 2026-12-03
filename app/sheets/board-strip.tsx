"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { BridgeClient, LinkError, commandApi } from "../../src/bridge/client";
import type { CommandApi, ConnectOutcome } from "../../src/bridge/client";
import { liveLine, liveRows, unitWords } from "../../src/bridge/live-panel";
import { linkErrorText } from "../../src/bridge/messages";
import { SKETCH_POINTER } from "../../src/bridge/problems";
import { putOnBoard, stopBoard } from "../../src/bridge/board-session";
import { SIM_BOARD_PROFILE } from "../../src/bridge/sim-firmware";
import type { RunPlan } from "../../src/bridge/run-plan";
import { initialRunView, reduceRunEvents } from "../../src/bridge/run-view";
import type { RunViewState } from "../../src/bridge/run-view";
import { thresholdLeaves, updateThreshold } from "../../src/bridge/thresholds";
import type { Transport } from "../../src/bridge/transport";
import { WebSerialTransport, requestBoardPort, webSerialSupported } from "../../src/bridge/web-serial-transport";
import type { RuleContext } from "../../src/rules";
import InstallPanel from "../connect/install-panel";
import type { InstallPanelProps } from "../connect/install-panel";
import { PortHelp, PortHelpToggle } from "../connect/port-help";

type Phase =
  | { kind: "idle" }
  | { kind: "no_port" }
  | { kind: "working"; text: string }
  | { kind: "no_igor"; text: string }
  | { kind: "refused"; text: string }
  | { kind: "running" }
  | { kind: "stopped"; text: string }
  | { kind: "lost"; text: string };

type OkRun = Extract<RunPlan, { ok: true }>;

export interface BoardStripProps {
  run: RunPlan;
  /** The rules' context, for building the config again when a number is changed. */
  context: RuleContext;
  /** Override the browser check (tests). */
  supported?: boolean;
  /** Ask for the port and open it (tests give a simulator). */
  openLink?: () => Promise<Transport>;
  installProps?: Pick<InstallPanelProps, "requestPort" | "makeDeps">;
  /** False when the page offers no sketch download: the sentence then does not point to one. */
  hasSketch?: boolean;
}

const subscribeNever = (): (() => void) => () => undefined;

async function openBoardLink(): Promise<Transport> {
  const port = await requestBoardPort(SIM_BOARD_PROFILE.usb_serial?.usb_ids ?? []);
  return WebSerialTransport.open(port);
}

const NO_IGOR_TEXT = "This board did not answer like IGOR. Check you chose the ESP32's port. If IGOR is not on the board yet, install it below, then press the button again.";

const OP_WORDS: Readonly<Record<string, string>> = { lt: "is under", le: "is at most", gt: "is above", ge: "is at least", eq: "is equal to", ne: "is not equal to" };

/** The screen-only "Put it on my board" strip of the wiring sheets page (spec firmware-and-bridge task 9.2, 9.3, 9.6). */
/** A different plan on the page is a different strip: the old one lets go of the board first (see the cleanup below). */
export default function BoardStrip(props: BoardStripProps) {
  return <BoardStripInner key={props.run.ok ? props.run.config.plan_hash : "none"} {...props} />;
}

/** Why the plan cannot go on a board, without the pointer to a sketch download the page does not offer. */
function unavailableSentence(sentence: string, hasSketch: boolean): string {
  return hasSketch ? sentence : sentence.replace(SKETCH_POINTER, "").trim();
}

function BoardStripInner({ run, context, supported, openLink = openBoardLink, installProps, hasSketch = true }: BoardStripProps) {
  const detected = useSyncExternalStore(subscribeNever, () => webSerialSupported(), () => null);
  const hasSerial = supported ?? detected;
  const [phase, setPhase] = useState<Phase>({ kind: "idle" });
  const [view, setView] = useState<RunViewState | null>(null);
  // A number changed on the board: the plan it came from, and the run built from the changed plan.
  const [swap, setSwap] = useState<{ base: RunPlan; run: OkRun } | null>(null);
  const [edits, setEdits] = useState<Record<string, string>>({});
  const [updating, setUpdating] = useState(false);
  const [updateNote, setUpdateNote] = useState<string | null>(null);
  const clientRef = useRef<BridgeClient | null>(null);
  const apiRef = useRef<CommandApi | null>(null);
  const viewRef = useRef<RunViewState | null>(null);
  const busy = useRef(false);
  /** Counts leaves: a press that started before the strip went away must not carry on. */
  const epoch = useRef(0);

  const active: RunPlan = run.ok && swap !== null && swap.base === run ? swap.run : run;

  // Leaving the page, or a different plan on it: let go of the board. release_all is best effort; then the port is closed.
  useEffect(() => {
    const e = epoch;
    const c = clientRef;
    const a = apiRef;
    return () => {
      e.current += 1;
      const client = c.current;
      const api = a.current;
      c.current = null;
      a.current = null;
      if (client === null) return;
      void (async () => {
        try {
          if (api !== null) await api.release_all({});
        } catch {
          /* the link may already be gone */
        }
        await client.close();
      })();
    };
  }, []);

  const press = useCallback(async () => {
    if (!active.ok || busy.current) return;
    busy.current = true;
    const my = epoch.current;
    const gone = (): boolean => epoch.current !== my;
    viewRef.current = null;
    setView(null);
    setUpdateNote(null);
    setPhase({ kind: "working", text: "Choose the board's port in the browser's list…" });
    await clientRef.current?.close();
    clientRef.current = null;
    apiRef.current = null;
    try {
      let transport: Transport;
      try {
        transport = await openLink();
      } catch (e) {
        if (e instanceof DOMException && e.name === "NotFoundError") setPhase({ kind: "no_port" });
        else setPhase({ kind: "refused", text: "Could not open the port. Another program (a serial monitor, the Arduino IDE) may be using it." });
        return;
      }
      if (gone()) {
        await transport.close().catch(() => undefined);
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
      if (gone()) {
        await client.close();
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
      viewRef.current = initialRunView("board", active.parts);
      setView(viewRef.current);
      client.on((ev) => {
        if (viewRef.current === null) return;
        viewRef.current = reduceRunEvents(viewRef.current, ev, true);
        setView(viewRef.current);
      });
      client.onClosed((e) => {
        if (clientRef.current !== client) return;
        clientRef.current = null;
        apiRef.current = null;
        setPhase({ kind: "lost", text: `The link to the board dropped. ${linkErrorText(e.kind)}` });
      });
      setPhase({ kind: "working", text: "Storing the plan on the board and checking its pins…" });
      const out = await putOnBoard(api, active);
      if (gone()) {
        // The strip left while the plan was being stored: let go of whatever it started.
        try {
          await api.release_all({});
        } catch {
          /* the link may already be gone */
        }
        await client.close();
        clientRef.current = null;
        apiRef.current = null;
        return;
      }
      if (out.status === "running") setPhase({ kind: "running" });
      else if (out.status === "link") setPhase({ kind: "lost", text: out.text });
      else setPhase({ kind: "refused", text: out.text });
    } finally {
      busy.current = false;
    }
  }, [active, openLink]);

  const stop = useCallback(async () => {
    const api = apiRef.current;
    if (api === null) return;
    const out = await stopBoard(api);
    setPhase(out.ok ? { kind: "stopped", text: out.text } : { kind: "lost", text: out.text });
  }, []);

  const update = useCallback(
    async (rule: number, path: number[], key: string) => {
      const api = apiRef.current;
      if (api === null || !active.ok || updating) return;
      const value = Number(edits[key]);
      setUpdating(true);
      setUpdateNote(null);
      try {
        const out = await updateThreshold(api, context, active.plan, { rule, path }, value);
        if (out.status === "updated") {
          setSwap({ base: run, run: out.run });
          viewRef.current = initialRunView("board", out.run.parts);
          setView(viewRef.current);
          setEdits({});
          setUpdateNote("The board now runs with that number. The sheets and the plan text keep the old one.");
        } else if (out.status === "link") {
          setPhase({ kind: "lost", text: out.text });
        } else {
          setPhase({ kind: "refused", text: out.text });
        }
      } finally {
        setUpdating(false);
      }
    },
    [active, context, edits, run, updating],
  );

  const btn = "cursor-pointer rounded-lg border border-[#4a5562] bg-[#1e242b] px-3.5 py-2 text-sm font-semibold text-[#ebe7db] hover:border-[#718096] hover:bg-[#272f38] disabled:cursor-wait disabled:opacity-60";
  const primary = "cursor-pointer rounded-lg bg-[#f2b33d] px-3.5 py-2 text-sm font-bold text-[#1a1405] hover:bg-[#f7c560] disabled:cursor-wait disabled:opacity-60";

  if (!active.ok) {
    return (
      <p className="text-sm text-[#9ba39c]" data-testid="board-unavailable">
        IGOR cannot put this plan on a board yet. {unavailableSentence(active.sentences[0] ?? "", hasSketch)}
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

  const rows = view === null ? null : liveRows({ config: active.config, parts: active.parts, units: active.units }, view);
  const faults = view === null ? [] : Object.values(view.faults);
  const leaves = thresholdLeaves(active.plan).filter((l) => active.units[l.reading] !== "bool");
  const partName = (ref: string): string => active.parts.find((p) => p.ref === ref)?.name ?? ref;

  return (
    <div className="flex flex-col gap-2 border-t border-[#23282d] pt-2" data-testid="board-strip">
      {(phase.kind === "idle" || phase.kind === "no_port" || phase.kind === "stopped" || phase.kind === "refused" || phase.kind === "no_igor") && (
        <p className="text-sm text-[#9ba39c]">
          The board will start driving its pins as the plan says. Do the wiring and the meter checks on the sheets first.
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        {(phase.kind === "idle" || phase.kind === "no_port" || phase.kind === "stopped" || phase.kind === "refused" || phase.kind === "no_igor") && (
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
          <button type="button" data-testid="stop-board" onClick={stop} disabled={updating} className={btn}>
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
      {phase.kind === "no_port" ? <PortHelp /> : phase.kind !== "running" && <PortHelpToggle />}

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
          {leaves.length > 0 && (
            <div className="mt-2 flex flex-col gap-1.5 border-t border-[#23282d] pt-2" data-testid="threshold-edit">
              {leaves.map((l) => {
                const key = `${l.rule}.${l.path.join("-")}`;
                const unit = active.units[l.reading] ?? "";
                const label = `${partName(l.reading.split(".")[0]!)} ${OP_WORDS[l.op] ?? l.op}`;
                return (
                  <div key={key} className="flex flex-wrap items-center gap-2">
                    <label className="flex items-center gap-2">
                      <span>{label}</span>
                      <input
                        type="number"
                        aria-label={`New number: ${label}`}
                        value={edits[key] ?? String(l.value)}
                        onChange={(e) => setEdits((prev) => ({ ...prev, [key]: e.target.value }))}
                        className="w-24 rounded border border-[#3a443f] bg-[#0f1311] px-2 py-1 text-[#ebe7db]"
                      />
                      {unit !== "" && unit !== "counts" && (
                        <span className="text-[#9ba39c]" data-testid={`threshold-unit-${key}`}>
                          {unitWords(unit, active.descriptions?.[l.reading])}
                        </span>
                      )}
                    </label>
                    <button
                      type="button"
                      data-testid={`update-board-${key}`}
                      disabled={updating || edits[key] === undefined || edits[key] === String(l.value) || !Number.isFinite(Number(edits[key]))}
                      onClick={() => update(l.rule, l.path, key)}
                      className={btn}
                    >
                      {updating ? "Updating…" : "Update the board"}
                    </button>
                  </div>
                );
              })}
              {updateNote !== null && (
                <p role="status" data-testid="update-note" className="text-[#c9c5b9]">
                  {updateNote}
                </p>
              )}
            </div>
          )}
        </section>
      )}
    </div>
  );
}